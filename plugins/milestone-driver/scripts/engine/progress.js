"use strict";

// engine.js progress --run <branch> [--launched <n>,<n>]: the board of how far a run is, built from the run folder and the Issue trailers of the run branch with no GitHub call.
// A result prints {lines} (exit 0), the lines ready to print. Anything else prints {stop} (exit 1) or {error} (exit 2). The only file written is progress.json of the run folder.

const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { estimate } = require("../../contracts/estimate.js");
const { parseWaves, capWaves, issueCount } = require("../../contracts/wave-summary.js");
const { oneLine, isObject, stripBom } = require("../shared/text.js");
const { StopError } = require("../shared/cli.js");
const { plainFolder, readPlain, writeAtomic } = require("../shared/files.js");
const { ProbeError, RUN_BRANCH, branchRef, readRunLog, issuesOf, readRunFile, runFolderOf } = require("./state.js");
const { currentBranch } = require("./save.js");

const BOOLEAN = [];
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
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "launched"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (args.run === undefined) return "--run <run branch> is required";
  if (typeof args.run !== "string" || !RUN_BRANCH.test(args.run)) return "--run needs a run branch: milestone-<number>[-slug] or issue/<number>[-slug]";
  if (args.launched !== undefined && (typeof args.launched !== "string" || !LAUNCHED.test(args.launched) || !args.launched.split(",").every((n) => Number.isSafeInteger(Number(n))))) {
    return "--launched needs issue numbers in plain digits joined by commas";
  }
  return null;
}

function progress(repo, config, args, now) {
  const runBranch = args.run;
  const ref = branchRef(repo, runBranch);
  if (ref === null) throw new StopError(`the run branch ${oneLine(runBranch)} does not exist`);
  const folder = runFolderOf(repo, runBranch);
  if (!plainFolder(repo, folder)) throw new StopError("the run folder is missing or holds a link");
  const where = path.relative(repo, folder).split(path.sep).join("/");

  const milestone = readPlain(path.join(folder, "milestone.md"), `${where}/milestone.md`, StopError);
  if (milestone === null) throw new StopError(`${where}/milestone.md is missing`);
  const listed = readRunFile(repo, folder, LISTED, validListed);
  if (listed === null) throw new StopError(`${where}/${LISTED} is missing, a link or not the expected shape`);
  // A launch replaces the file whole and never reads it, because the run folder outlives a run and its old file may be damaged.
  let prior = null;
  if (args.launched === undefined) {
    prior = readRunFile(repo, folder, PROGRESS, validProgress);
    if (prior === null) throw new StopError(`${where}/${PROGRESS} is missing, a link or not the expected shape`);
  }

  const known = new Set(listed.map((i) => i.number));
  const given = args.launched === undefined ? null : [...new Set(args.launched.split(",").map(Number))].sort(byNumber);
  for (const n of given ?? []) if (!known.has(n)) throw new StopError(`launched issue #${n} is not in ${where}/${LISTED}`);

  // An issue closed for another reason is not part of the run, so it is neither counted nor done.
  const counted = new Set(listed.filter((i) => i.state === "open" || i.state_reason === "completed").map((i) => i.number));
  const closed = new Set(listed.filter((i) => i.state === "closed").map((i) => i.number));
  const folded = issuesOf(readRunLog(repo, config, ref));
  const isDone = (n) => counted.has(n) && (folded.has(n) || closed.has(n));
  const done = [...counted].filter(isDone).sort(byNumber);

  const launched = given ?? prior.launched;
  const launchedSet = new Set(launched);
  const waves = parseWaves(stripBom(milestone.bytes.toString("utf8")));
  const members = waves.map((w) => ({ number: w.number, label: w.label, issues: numbersOf(w.tags).filter((n) => counted.has(n)) })).filter((w) => w.issues.length > 0);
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
  if (left > 0 && !runBranchCheckedOut(repo, runBranch)) {
    const time = estimate(repo, left, now);
    lines.push(`${left} of ${issueCount(mine.length)} left${time === null ? "" : `, ${time}`}`);
  }

  const reported = given === null ? prior.reported : [...new Set(members.filter((w) => !w.issues.some((n) => launchedSet.has(n))).map((w) => w.number))].sort(byNumber);
  const record = { launched, reported, at: stampOf(now), done, notes: given === null ? prior.notes : [] };
  writeAtomic(path.join(folder, PROGRESS), `${JSON.stringify(record, null, 2)}\n`, StopError);
  // A solve-issue run has no waves to print, though its progress.json holds the done issues the final board reads.
  return { lines: runBranch.startsWith("issue/") ? [] : lines };
}

function run(args, deps = {}) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const config = readConfig(args.repo);
  const now = (deps.now ?? Date.now)();
  try {
    return progress(args.repo, config, args, now);
  } catch (err) {
    if (err instanceof ProbeError || err instanceof StopError) return { stop: oneLine(err.message) };
    throw err;
  }
}

module.exports = { BOOLEAN, run, runBranchCheckedOut };
