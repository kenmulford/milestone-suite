"use strict";

// engine.js progress --run <branch> [--launched <n>,<n>]: the board of how far a run is, built from the run folder and the Issue trailers of the run branch with no GitHub call.
// A result prints {lines, watch} (exit 0), the lines ready to print and whether a watcher is needed. Anything else prints {stop} (exit 1) or {error} (exit 2). The only file written is progress.json of the run folder.
//
// engine.js progress --run <branch> --wait: the watcher. It reads local git every 30 seconds and ends with {result: "wave", lines, watch} when a wave is finished and not yet reported, with {result: "idle"} after 110 minutes of nothing, or with {result: "ended"} once the run branch is checked out.

const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { estimate } = require("../../contracts/estimate.js");
const { parseWaves, capWaves, issueCount } = require("../../contracts/wave-summary.js");
const { oneLine, isObject, stripBom } = require("../shared/text.js");
const { StopError } = require("../shared/cli.js");
const { plainFolder, readPlain, writeAtomic } = require("../shared/files.js");
const { ProbeError, RUN_BRANCH, branchRef, readRunLog, issuesOf, readRunFile, runFolderOf } = require("./state.js");
const { currentBranch } = require("./save.js");
const { sleep } = require("./ci.js");

const BOOLEAN = ["wait"];
const INTERVAL_MS = 30000;
// A wave is reported at the first poll that is 10 minutes after the last board, so waves that finish close together share one update.
const QUIET_MS = 10 * 60 * 1000;
// An unattended session stops a background command at 2 hours, so the watcher ends before that and the session starts it again.
const IDLE_MS = 110 * 60 * 1000;
// The polls at 0, 30, ... 6,600 s. A clock that stands still never reaches IDLE_MS, so the count ends the wait as well.
const MAX_POLLS = IDLE_MS / INTERVAL_MS + 1;
const PROGRESS = "progress.json";
const LISTED = "milestone-issues.json";
const LAUNCHED = /^[1-9]\d*(?:,[1-9]\d*)*$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const PLAN_TAG = /^#([1-9]\d*)$/;
const DONE = "\u2705";
const NEXT = "\u25B6";
const byNumber = (a, b) => a - b;

const isNumbers = (v) => Array.isArray(v) && v.every((n) => Number.isSafeInteger(n) && n > 0);

// The time is read back through the formatter, because Date.parse rolls 30 February over to March.
const stampOf = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const validStamp = (v) => typeof v === "string" && STAMP.test(v) && !Number.isNaN(Date.parse(v)) && stampOf(Date.parse(v)) === v;

const validListed = (v) =>
  Array.isArray(v) &&
  v.every((i) => isObject(i) && Number.isSafeInteger(i.number) && i.number > 0 && typeof i.title === "string" && (i.state === "open" || i.state === "closed") && (i.state_reason === null || typeof i.state_reason === "string")) &&
  new Set(v.map((i) => i.number)).size === v.length;

// `notes` is held as it was read, because the notes belong to the issue that writes them.
const validProgress = (v) => isObject(v) && isNumbers(v.launched) && isNumbers(v.reported) && validStamp(v.at) && isNumbers(v.done) && Array.isArray(v.notes);

// True from step 8 of a run, the first checkout after `build` returns; the watcher's `ended` exit asks the same question, so the answer has one home.
const runBranchCheckedOut = (repo, runBranch) => currentBranch(repo) === `refs/heads/${runBranch}`;

// The numbers a Wave line names as plan tags. A tag that is no number is a row the plan keeps and no issue holds.
const numbersOf = (tags) => tags.flatMap((tag) => (PLAN_TAG.exec(tag) === null ? [] : [Number(tag.slice(1))]));

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "launched", "wait"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (args.run === undefined) return "--run <run branch> is required";
  if (typeof args.run !== "string" || !RUN_BRANCH.test(args.run)) return "--run needs a run branch: milestone-<number>[-slug] or issue/<number>[-slug]";
  if (args.wait !== undefined) {
    if (args.wait !== true) return "--wait takes no value";
    // The launch call replaces progress.json whole and the watcher keeps its other keys, so no other flag rides with --wait.
    const other = Object.keys(args).find((key) => !["_", "repo", "run", "wait"].includes(key));
    if (other !== undefined) return `--${other} cannot be used with --wait`;
  }
  if (args.launched !== undefined && (typeof args.launched !== "string" || !LAUNCHED.test(args.launched) || !args.launched.split(",").every((n) => Number.isSafeInteger(Number(n))))) {
    return "--launched needs issue numbers in plain digits joined by commas";
  }
  return null;
}

function locate(repo, runBranch) {
  const ref = branchRef(repo, runBranch);
  if (ref === null) throw new StopError(`the run branch ${oneLine(runBranch)} does not exist`);
  return ref;
}

// What a board is made of: the run folder and the trailers of the run branch. `given` is the launch of a --launched call, null for a call that reads progress.json.
function readRun(repo, config, runBranch, ref, given) {
  const folder = runFolderOf(repo, runBranch);
  if (!plainFolder(repo, folder)) throw new StopError("the run folder is missing or holds a link");
  const where = path.relative(repo, folder).split(path.sep).join("/");

  const milestone = readPlain(path.join(folder, "milestone.md"), `${where}/milestone.md`, StopError);
  if (milestone === null) throw new StopError(`${where}/milestone.md is missing`);
  const listed = readRunFile(repo, folder, LISTED, validListed);
  if (listed === null) throw new StopError(`${where}/${LISTED} is missing, a link or not the expected shape`);
  // A launch replaces the file whole and never reads it, because the run folder outlives a run and its old file may be damaged.
  let prior = null;
  if (given === null) {
    prior = readRunFile(repo, folder, PROGRESS, validProgress);
    if (prior === null) throw new StopError(`${where}/${PROGRESS} is missing, a link or not the expected shape`);
  }

  const known = new Set(listed.map((i) => i.number));
  for (const n of given ?? []) if (!known.has(n)) throw new StopError(`launched issue #${n} is not in ${where}/${LISTED}`);

  // An issue closed for another reason is not part of the run, so it is neither counted nor done.
  const counted = new Set(listed.filter((i) => i.state === "open" || i.state_reason === "completed").map((i) => i.number));
  const closed = new Set(listed.filter((i) => i.state === "closed").map((i) => i.number));
  const folded = issuesOf(readRunLog(repo, config, ref));
  const isDone = (n) => counted.has(n) && (folded.has(n) || closed.has(n));
  const done = [...counted].filter(isDone).sort(byNumber);

  const waves = parseWaves(stripBom(milestone.bytes.toString("utf8")));
  const members = waves.map((w) => ({ number: w.number, label: w.label, issues: numbersOf(w.tags).filter((n) => counted.has(n)) })).filter((w) => w.issues.length > 0);
  return { folder, prior, counted, isDone, done, waves, members };
}

// The lines of the board. The wave result of the watcher and the call without --wait print the same lines because both come from here. `checkedOut` is asked only when the issues left line is due, so a call with nothing left starts no git.
function boardLines(run, launched, { repo, now, checkedOut }) {
  const { counted, isDone, done, waves, members } = run;
  const launchedSet = new Set(launched);
  const lines = [];
  if (waves.length === 0) {
    lines.push(`Issues (${done.length} of ${counted.size} done)`);
  } else {
    const first = members.findIndex((w) => !w.issues.every(isDone));
    const entries = members.map((w, i) => {
      const d = w.issues.filter(isDone).length;
      const finished = d === w.issues.length;
      const next = !finished && (i === first || d > 0);
      const marker = finished ? `${DONE} ` : next ? `${NEXT} ` : "   ";
      const outside = w.issues.filter((n) => !isDone(n) && !launchedSet.has(n)).length;
      const size = next ? `${d} of ${issueCount(w.issues.length)}` : issueCount(w.issues.length);
      const label = w.label ?? w.issues.map((n) => `#${n}`).join(", ");
      return { number: w.number, issues: w.issues.length, finished, line: `${marker}Wave ${w.number} (${size}${outside > 0 ? `, ${outside} not in this run` : ""}): ${label}` };
    });
    lines.push(...capWaves(entries));
    const named = new Set(waves.flatMap((w) => numbersOf(w.tags)));
    const added = [...counted].filter((n) => !named.has(n)).length;
    if (added > 0) lines.push(`   Added after the plan (${issueCount(added)})`);
  }
  const mine = launched.filter((n) => counted.has(n));
  const left = mine.filter((n) => !isDone(n)).length;
  if (left > 0 && !checkedOut()) {
    const time = estimate(repo, left, now);
    lines.push(`${left} of ${issueCount(mine.length)} left${time === null ? "" : `, ${time}`}`);
  }
  return lines;
}

// Per listed wave, its launched issues and the ones of them not done. A wave of no launched issue is never reported.
function launchedOf(run, launched) {
  const launchedSet = new Set(launched);
  return run.members.map((w) => {
    const mine = w.issues.filter((n) => launchedSet.has(n));
    return { number: w.number, mine, left: mine.filter((n) => !run.isDone(n)) };
  });
}

// A watcher is worth starting when 2 waves have launched issues left, because the end of `build` reports the last one. A solve-issue run has no waves to report.
const watchOf = (runBranch, states) => !runBranch.startsWith("issue/") && states.filter((s) => s.left.length > 0).length >= 2;

function progress(repo, config, args, now) {
  const runBranch = args.run;
  const ref = locate(repo, runBranch);
  const given = args.launched === undefined ? null : [...new Set(args.launched.split(",").map(Number))].sort(byNumber);
  const run = readRun(repo, config, runBranch, ref, given);
  const launched = given ?? run.prior.launched;
  const lines = boardLines(run, launched, { repo, now, checkedOut: () => runBranchCheckedOut(repo, runBranch) });
  const watch = watchOf(runBranch, launchedOf(run, launched));

  const launchedSet = new Set(launched);
  const reported = given === null ? run.prior.reported : [...new Set(run.members.filter((w) => !w.issues.some((n) => launchedSet.has(n))).map((w) => w.number))].sort(byNumber);
  const record = { launched, reported, at: stampOf(now), done: run.done, notes: given === null ? run.prior.notes : [] };
  writeAtomic(path.join(run.folder, PROGRESS), `${JSON.stringify(record, null, 2)}\n`, StopError);
  // A solve-issue run has no waves to print, though its progress.json holds the done issues the final board reads.
  return { lines: runBranch.startsWith("issue/") ? [] : lines, watch };
}

// One poll of the watcher: null when nothing is to be reported yet. The run branch ref and the checkout are read before the files, so a run that has ended is never a stop on a file.
function pollWave(repo, config, runBranch, polls, now) {
  const ref = locate(repo, runBranch);
  if (runBranchCheckedOut(repo, runBranch)) return { result: "ended" };
  const run = readRun(repo, config, runBranch, ref, null);
  const { prior } = run;
  const states = launchedOf(run, prior.launched);
  const watch = watchOf(runBranch, states);
  if (polls === 1 && !watch) throw new StopError("no watcher is needed: fewer than 2 waves have launched issues left");
  // A finished wave is reported only while another wave has launched issues left, because the end of `build` reports the last one. A wave held back by an issue that never folds is simply not finished, so a later wave still is.
  const finished = states.filter((s) => s.mine.length > 0 && s.left.length === 0 && !prior.reported.includes(s.number));
  const another = states.some((s) => s.left.length > 0);
  if (finished.length === 0 || !another || now - Date.parse(prior.at) < QUIET_MS) return null;

  // Every other key is kept as read, because the notes and the done issues belong to the calls that write them.
  const reported = [...new Set([...prior.reported, ...finished.map((s) => s.number)])].sort(byNumber);
  const lines = boardLines(run, prior.launched, { repo, now, checkedOut: () => false });
  // The write comes before the result is returned, so a failed write prints no lines and the next watcher does not report the same waves again.
  writeAtomic(path.join(run.folder, PROGRESS), `${JSON.stringify({ ...prior, reported, at: stampOf(now) }, null, 2)}\n`, StopError);
  return { result: "wave", lines, watch };
}

function wait(repo, config, args, deps) {
  const read = deps.now ?? Date.now;
  const pause = deps.sleep ?? sleep;
  let start = null;
  let previous = null;
  for (let polls = 1; ; polls++) {
    const t = read();
    // A clock that goes backwards or is no time ends the wait as a stop and never as idle, because the session starts the watcher again after idle and would loop.
    if (typeof t !== "number" || Number.isNaN(new Date(t).getTime())) throw new StopError("the clock is not a number of milliseconds");
    if (previous !== null && t < previous) throw new StopError(`the clock went backwards, from ${previous} to ${t}`);
    previous = t;
    start ??= t;

    const found = pollWave(repo, config, args.run, polls, t);
    if (found !== null) return found;
    if (t - start >= IDLE_MS || polls >= MAX_POLLS) return { result: "idle" };
    pause(INTERVAL_MS);
  }
}

function run(args, deps = {}) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const config = readConfig(args.repo);
  try {
    if (args.wait === true) return wait(args.repo, config, args, deps);
    return progress(args.repo, config, args, (deps.now ?? Date.now)());
  } catch (err) {
    if (err instanceof ProbeError || err instanceof StopError) return { stop: oneLine(err.message) };
    throw err;
  }
}

module.exports = { BOOLEAN, run, runBranchCheckedOut };
