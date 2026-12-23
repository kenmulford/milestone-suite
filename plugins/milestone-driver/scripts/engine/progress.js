"use strict";

// engine.js progress --run <branch> [--launched <n>,<n>]: the board of how far a run is, built from the run folder and the Issue trailers of the run branch with no GitHub call.
// A result prints {lines, watch} (exit 0), the lines ready to print and whether a watcher is needed. Anything else prints {stop} (exit 1) or {error} (exit 2). The only file written is progress.json of the run folder.
//
// engine.js progress --run <branch> --wait: the watcher. It reads local git every 30 seconds and ends with {result: "board", lines, watch, check} when a launched issue has finished since the last board, 10 minutes have passed since that board and another launched issue is left, with {result: "idle"} after 110 minutes of nothing, or with {result: "ended"} once the run branch is checked out. The issues of the last board are the done issues saved in progress.json.
// `check` is true when a mid-build check is due: testsAtEnd is on, a unit or preflight command is set, and at least 10 issues with a trailer on the run branch are not in the issues list of the check.json that `gate.js --check` wrote.
//
// engine.js progress --run <branch> --final [--shipped <n>,<n>] [--filed <k>:<n>,<k>:<n>]: the completed summary that opens the final board, printed as {lines}. The run branch may be deleted by then, so the notes and the done issues saved in progress.json stand in for it, and the file is written only when the branch was read.
// Every call but --launched reads the `Note:` lines of the run branch commits and saves them to progress.json beside the done issues, and --launched saves an empty list of notes.
// When the options.json that `engine.js options` wrote has an option set, the lines of a --launched call on a milestone- run branch and of every --final call start with an `Options:` line.

const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { estimate } = require("../../contracts/estimate.js");
const { parseWaves, capWaves, issueCount } = require("../../contracts/wave-summary.js");
const { flat, oneLine, isObject, stripBom } = require("../shared/text.js");
const { StopError } = require("../shared/cli.js");
const { plainFolder, readPlain, writeAtomic } = require("../shared/files.js");
const { DEFER_TO_CI, ProbeError, RUN_BRANCH, branchRef, readRunLog, issuesOf, trailerIssues, readRunFile, runFolderOf } = require("./state.js");
const { currentBranch } = require("./save.js");
const { sleep } = require("./ci.js");
const { FILE: OPTIONS, MAX_REASON } = require("./options.js");

const BOOLEAN = ["wait", "final"];
const INTERVAL_MS = 30000;
// A finished issue is reported at the first poll that is 10 minutes after the last board, so issues that finish close together share one update.
const QUIET_MS = 10 * 60 * 1000;
// An unattended session stops a background command at 2 hours, so the watcher ends before that and the session starts it again.
const IDLE_MS = 110 * 60 * 1000;
// The polls at 0, 30, ... 6,600 s. A clock that stands still never reaches IDLE_MS, so the count ends the wait as well.
const MAX_POLLS = IDLE_MS / INTERVAL_MS + 1;
const PROGRESS = "progress.json";
const LISTED = "milestone-issues.json";
const CHECK = "check.json";
// A check costs a run of both commands, so it waits until this many folded issues have had none.
const CHECK_AT = 10;
const LAUNCHED = /^[1-9]\d*(?:,[1-9]\d*)*$/;
const FILED = /^[1-9]\d*:[1-9]\d*(?:,[1-9]\d*:[1-9]\d*)*$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const PLAN_TAG = /^#([1-9]\d*)$/;
// Whole-line pattern that allows trailing white space, as state.js reads `Conflict:`, because an editor or a wrapped paste leaves it.
const NOTE_LINE = /^Note: ([\s\S]*?)\s*$/;
const GOAL_LINE = /^Goal: ([\s\S]*)$/;
// The red marker means a person must act, so a printed text never starts with it.
const LEADING_RED = /^(?:\u{1F534}\uFE0F?\s*)+/u;
const MAX_NOTE = 120;
const MAX_TITLE = 120;
const MAX_GOAL = 240;
// The caps of the brief: 3 notes in an update and 3 lines in each section of the final board.
const MAX_LISTED = 3;
const DONE = "\u2705";
const NEXT = "\u25B6";
const byNumber = (a, b) => a - b;

const isNumbers = (v) => Array.isArray(v) && v.every((n) => Number.isSafeInteger(n) && n > 0);
const isPair = (v) => v.length === 2 && v.every((n) => Number.isSafeInteger(Number(n)));

// A text read from a commit, a file or GitHub is data: one line, no leading red marker, at most `max` code points. The contract's foldLabel cuts at 80, so this folds the same way with the limit of each value.
const printable = (text, max) => [...flat(text).replace(LEADING_RED, "").trim()].slice(0, max).join("").trimEnd();

// A note is `{issue, text}`, with `issue` null for a fix note.
const validNote = (n) => isObject(n) && (n.issue === null || (Number.isSafeInteger(n.issue) && n.issue > 0)) && typeof n.text === "string";

// A list over its cap ends with how many entries it leaves out.
function capped(entries, max = MAX_LISTED) {
  if (entries.length <= max) return entries;
  return [...entries.slice(0, max), `and ${entries.length - max} more`];
}

// The time is read back through the formatter, because Date.parse rolls 30 February over to March.
const stampOf = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const validStamp = (v) => typeof v === "string" && STAMP.test(v) && !Number.isNaN(Date.parse(v)) && stampOf(Date.parse(v)) === v;

const validListed = (v) =>
  Array.isArray(v) &&
  v.every((i) => isObject(i) && Number.isSafeInteger(i.number) && i.number > 0 && typeof i.title === "string" && (i.state === "open" || i.state === "closed") && (i.state_reason === null || typeof i.state_reason === "string")) &&
  new Set(v.map((i) => i.number)).size === v.length;

// `launched` is null in a file that a --final call wrote when it knew no launch, because the final board then names no issue as outside the run.
const validProgress = (v) => isObject(v) && (v.launched === null || isNumbers(v.launched)) && validStamp(v.at) && isNumbers(v.done) && Array.isArray(v.notes) && v.notes.every(validNote);

const validCoherence = (v) => isObject(v) && typeof v.title === "string";
const validCheck = (v) => isObject(v) && isNumbers(v.issues);

// The options of an options.json that differ from a default run, as they are typed and in one order.
const setOptions = (v) => [...(v.until === "pr" ? ["--until pr"] : []), ...(v.keepOpen ? ["--keep-open"] : []), ...(v.light ? ["--light"] : [])];
const validOptions = (v) =>
  isObject(v) && typeof v.light === "boolean" && typeof v.keepOpen === "boolean" && (v.until === "pr" || v.until === "merge") && (typeof v.reason === "string" || (v.reason === null && setOptions(v).length === 0));

// The Note lines of the messages, which come newest first, as notes oldest first. A commit with an Issue trailer gives issue notes and one with none gives fix notes, because a fix commit carries no trailer.
function notesOf(messages) {
  const found = [];
  for (const message of [...messages].reverse()) {
    const [issue = null] = trailerIssues(message);
    for (const line of message.split(/\r?\n/)) {
      const m = NOTE_LINE.exec(line);
      if (m === null) continue;
      const text = printable(m[1], MAX_NOTE);
      if (text !== "") found.push({ issue, text });
    }
  }
  return found;
}

// What an earlier call saved comes first and is never dropped, and a note held twice is held once.
function mergeNotes(earlier, read) {
  const seen = new Set();
  const merged = [];
  for (const note of [...earlier, ...read]) {
    const key = `${note.issue ?? "fix"}\n${note.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(note);
  }
  return merged;
}

// True from step 8 of a run, the first checkout after `build` returns; the watcher's `ended` exit asks the same question, so the answer has one home.
const runBranchCheckedOut = (repo, runBranch) => currentBranch(repo) === `refs/heads/${runBranch}`;

// The numbers a Wave line names as plan tags. A tag that is no number is a row the plan keeps and no issue holds.
const numbersOf = (tags) => tags.flatMap((tag) => (PLAN_TAG.exec(tag) === null ? [] : [Number(tag.slice(1))]));

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "launched", "wait", "final", "shipped", "filed"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (args.run === undefined) return "--run <run branch> is required";
  if (typeof args.run !== "string" || !RUN_BRANCH.test(args.run)) return "--run needs a run branch: milestone-<number>[-slug] or issue/<number>[-slug]";
  if (args.final !== undefined) {
    if (args.final !== true) return "--final takes no value";
    if (args.wait !== undefined) return "--final cannot be used with --wait";
    if (args.launched !== undefined) return "--final cannot be used with --launched";
  }
  for (const key of ["shipped", "filed"]) if (args[key] !== undefined && args.final !== true) return `--${key} needs --final`;
  if (args.shipped !== undefined && (typeof args.shipped !== "string" || !LAUNCHED.test(args.shipped) || !args.shipped.split(",").every((n) => Number.isSafeInteger(Number(n))))) {
    return "--shipped needs issue numbers in plain digits joined by commas";
  }
  if (args.filed !== undefined && (typeof args.filed !== "string" || !FILED.test(args.filed) || !args.filed.split(",").every((pair) => isPair(pair.split(":"))))) {
    return "--filed needs <k>:<n> pairs in plain digits joined by commas";
  }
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

// What a board is made of: the run folder and the trailers and Note lines of the run branch. `given` is the launch of a --launched call, null for a call that reads progress.json. A final board reads a progress.json that is missing as no file, and `shipped` names its done issues then.
function readRun(repo, config, runBranch, ref, { given = null, final = false, shipped = null } = {}) {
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
    if (prior === null && !final) throw new StopError(`${where}/${PROGRESS} is missing, a link or not the expected shape`);
  }

  const known = new Set(listed.map((i) => i.number));
  for (const n of given ?? []) if (!known.has(n)) throw new StopError(`launched issue #${n} is not in ${where}/${LISTED}`);

  // An issue closed for another reason is not part of the run, so it is neither counted nor done.
  const counted = new Set(listed.filter((i) => i.state === "open" || i.state_reason === "completed").map((i) => i.number));
  const closed = new Set(listed.filter((i) => i.state === "closed").map((i) => i.number));
  const messages = readRunLog(repo, config, ref);
  const trailers = issuesOf(messages);
  // What an earlier call saved counts as folded, because the merge deletes the run branch and a call that reads fewer commits drops nothing. A saved progress.json wins over --shipped.
  const folded = new Set([...trailers, ...(prior === null ? shipped ?? [] : prior.done)]);
  const isDone = (n) => counted.has(n) && (folded.has(n) || closed.has(n));
  const done = [...counted].filter(isDone).sort(byNumber);
  const saveDone = [...new Set([...done, ...(prior?.done ?? [])])].sort(byNumber);
  const notes = mergeNotes(prior?.notes ?? [], notesOf(messages));

  const text = stripBom(milestone.bytes.toString("utf8"));
  const waves = parseWaves(text);
  const members = waves.map((w) => ({ number: w.number, label: w.label, issues: numbersOf(w.tags).filter((n) => counted.has(n)) })).filter((w) => w.issues.length > 0);
  return { folder, prior, listed, text, counted, trailers, isDone, done, saveDone, notes, waves, members };
}

// A `<d> of <n>` count always says "issues", because the noun belongs to the whole and `issueCount` agrees it with `n` alone, which would print "0 of 1 issue".
const ofCount = (d, n) => `${d} of ${n} issues`;

// The wave lines of the board, capped. `launched` is null when the launch is not known, and no wave then says that issues are outside the run.
function waveLines(run, launched) {
  const { isDone, members } = run;
  const launchedSet = launched === null ? null : new Set(launched);
  const first = members.findIndex((w) => !w.issues.every(isDone));
  const entries = members.map((w, i) => {
    const d = w.issues.filter(isDone).length;
    const finished = d === w.issues.length;
    const next = !finished && (i === first || d > 0);
    const marker = finished ? `${DONE} ` : next ? `${NEXT} ` : "   ";
    const outside = launchedSet === null ? 0 : w.issues.filter((n) => !isDone(n) && !launchedSet.has(n)).length;
    const size = next ? ofCount(d, w.issues.length) : issueCount(w.issues.length);
    const label = w.label ?? w.issues.map((n) => `#${n}`).join(", ");
    return { number: w.number, issues: w.issues.length, finished, line: `${marker}Wave ${w.number} (${size}${outside > 0 ? `, ${outside} not in this run` : ""}): ${label}` };
  });
  return capWaves(entries);
}

// The launched issues that are counted, and those of them not done.
function launchedIssues(run, launched) {
  const mine = launched.filter((n) => run.counted.has(n));
  return { mine, left: mine.filter((n) => !run.isDone(n)) };
}

// The lines of the board. The board result of the watcher and the call without --wait print the same lines because both come from here. `noteLines` sit before the issues left line, and `checkedOut` is asked only when that line is due, so a call with nothing left starts no git.
function boardLines(run, launched, { repo, now, checkedOut, noteLines = [] }) {
  const { counted, done, waves } = run;
  const lines = [];
  if (waves.length === 0) {
    lines.push(`Issues (${done.length} of ${counted.size} done)`);
  } else {
    lines.push(...waveLines(run, launched));
    const named = new Set(waves.flatMap((w) => numbersOf(w.tags)));
    const added = [...counted].filter((n) => !named.has(n)).length;
    if (added > 0) lines.push(`   Added after the plan (${issueCount(added)})`);
  }
  lines.push(...noteLines);
  const { mine, left } = launchedIssues(run, launched);
  if (left.length > 0 && !checkedOut()) {
    const time = estimate(repo, left.length, now);
    lines.push(`${ofCount(left.length, mine.length)} left${time === null ? "" : `, ${time}`}`);
  }
  return lines;
}

// One `Note: #<n> <text>` line for each issue note of the issues, in commit order, and at most 3 of them.
function updateNotes(notes, issues) {
  const lines = [];
  for (const note of notes) {
    if (note.issue === null || !issues.has(note.issue)) continue;
    const text = printable(note.text, MAX_NOTE);
    if (text !== "") lines.push(`Note: #${note.issue} ${text}`);
  }
  return capped(lines);
}

// The first `Goal:` line of the milestone description, as the feeder writes it above the Wave lines.
function goalOf(text) {
  for (const line of text.split(/\r\n|\n/)) {
    const m = GOAL_LINE.exec(line);
    if (m !== null) return printable(m[1], MAX_GOAL);
  }
  return "";
}

// A coherence issue that close-out filed. The title is read from the file close-out wrote, so no title enters a command line.
function filedLines(repo, folder, filed) {
  return filed.map(([k, n]) => {
    const record = readRunFile(repo, folder, `coherence-${k}.json`, validCoherence);
    const title = record === null ? "" : printable(record.title, MAX_TITLE);
    return title === "" ? `- Filed #${n}` : `- Filed #${n}: ${title}`;
  });
}

// A section with no line is left out with its heading.
const section = (heading, entries) => (entries.length === 0 ? [] : ["", heading, ...capped(entries)]);

// No line for a default run. A file that cannot be trusted prints none either, because the line only informs and never stops a board.
function optionsLines(repo, folder) {
  const options = readRunFile(repo, folder, OPTIONS, validOptions);
  const set = options === null ? [] : setOptions(options);
  return set.length === 0 ? [] : [`Options: ${set.join(" ")} - ${printable(options.reason, MAX_REASON)}`];
}

// The completed summary: the options of the run, the goal and the waves, then what changed from the plan and what was added. A solve-issue run has no goal or waves.
function finalLines(repo, run, runBranch, filed) {
  const head = optionsLines(repo, run.folder);
  if (!runBranch.startsWith("issue/")) {
    const goal = goalOf(run.text);
    if (goal !== "") head.push(`Goal: ${goal}`);
    head.push(...waveLines(run, run.prior?.launched ?? null));
  }

  const changed = [];
  const fixes = [];
  for (const note of run.notes) {
    const text = printable(note.text, MAX_NOTE);
    if (text === "") continue;
    if (note.issue === null) fixes.push(`- Fix: ${text}`);
    else changed.push(`- #${note.issue} ${text}`);
  }
  const named = new Set(run.waves.flatMap((w) => numbersOf(w.tags)));
  const titles = new Map(run.listed.map((i) => [i.number, i.title]));
  // A milestone with no Wave line names no issue, so none is an addition to it.
  const unnamed = run.waves.length === 0 ? [] : run.done.filter((n) => !named.has(n));
  const added = unnamed.map((n) => {
    const title = printable(titles.get(n), MAX_TITLE);
    return title === "" ? `- #${n}` : `- #${n} ${title}`;
  });

  const lines = [...head, ...section("Changed from the plan:", changed), ...section("Added during the build:", [...added, ...fixes, ...filedLines(repo, run.folder, filed)])];
  if (lines[0] === "") lines.shift();
  return lines;
}

// A watcher is worth starting when 2 launched issues are left, because the end of `build` reports the last one. A solve-issue run has no watcher.
const watchOf = (runBranch, left) => !runBranch.startsWith("issue/") && left.length >= 2;

const numbersOfFlag = (value) => (value === undefined ? null : [...new Set(value.split(",").map(Number))].sort(byNumber));

function progress(repo, config, args, now) {
  const runBranch = args.run;
  const final = args.final === true;
  // The merge and the close-out on an empty range delete the run branch, so only a final board may find it gone.
  const ref = final ? branchRef(repo, runBranch) : locate(repo, runBranch);
  const given = numbersOfFlag(args.launched);
  const filed = args.filed === undefined ? [] : args.filed.split(",").map((pair) => pair.split(":").map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const run = readRun(repo, config, runBranch, ref, { given, final, shipped: numbersOfFlag(args.shipped) });
  // Null is a launch no call has given, and it stays null in the saved file. Only a call that prints the board of a launch reads it as no issue.
  const known = given ?? run.prior?.launched ?? null;
  const launched = known ?? [];
  let result;
  if (final) {
    result = { lines: finalLines(repo, run, runBranch, filed) };
  } else {
    const lines = boardLines(run, launched, { repo, now, checkedOut: () => runBranchCheckedOut(repo, runBranch) });
    // Only the first board of a run shows its options, so a later board does not repeat them.
    const head = given === null ? [] : optionsLines(repo, run.folder);
    // A solve-issue run has no waves to print, though its progress.json holds the done issues the final board reads.
    result = { lines: runBranch.startsWith("issue/") ? [] : [...head, ...lines], watch: watchOf(runBranch, launchedIssues(run, launched).left) };
  }

  // A final board of a deleted run branch read only what an earlier call saved, so it writes nothing.
  if (ref !== null) {
    // A launch saves no note, because the notes are read from the run branch again at each later call.
    const record = { launched: known, at: stampOf(now), done: run.saveDone, notes: given === null ? run.notes : [] };
    writeAtomic(path.join(run.folder, PROGRESS), `${JSON.stringify(record, null, 2)}\n`, StopError);
  }
  return result;
}

const isCommand = (v) => typeof v === "string" && v.trim() !== "";

// A command is set as gate.js commandOf reads it. A check.json that cannot be trusted covers no issue, because the worst result is one extra check.
function checkDue(repo, config, run) {
  const { testsAtEnd, unitTestCmd, preflightCmd } = config;
  const preflight = isCommand(preflightCmd) && preflightCmd.trim() !== DEFER_TO_CI;
  if (testsAtEnd !== true || !(isCommand(unitTestCmd) || preflight)) return false;
  const checked = new Set(readRunFile(repo, run.folder, CHECK, validCheck)?.issues);
  return [...run.trailers].filter((n) => !checked.has(n)).length >= CHECK_AT;
}

// One poll of the watcher: null when nothing is to be reported yet. The run branch ref and the checkout are read before the files, so a run that has ended is never a stop on a file.
function pollBoard(repo, config, runBranch, polls, now) {
  const ref = locate(repo, runBranch);
  if (runBranchCheckedOut(repo, runBranch)) return { result: "ended" };
  const run = readRun(repo, config, runBranch, ref);
  const { prior } = run;
  const launched = prior.launched ?? [];
  const { left } = launchedIssues(run, launched);
  const watch = watchOf(runBranch, left);
  if (polls === 1 && !watch) throw new StopError("no watcher is needed: fewer than 2 launched issues are left");
  // The saved done issues are those of the last board. A board needs a launched issue among the ones finished since then, and another one left, because the end of `build` reports the last one.
  const saved = new Set(prior.done);
  const finished = new Set(run.done.filter((n) => !saved.has(n)));
  if (!launched.some((n) => finished.has(n)) || left.length === 0 || now - Date.parse(prior.at) < QUIET_MS) return null;

  const lines = boardLines(run, launched, { repo, now, checkedOut: () => false, noteLines: updateNotes(run.notes, finished) });
  // The write comes before the result is returned, so a failed write prints no lines and the next watcher does not report the same issues again. `reported`, which an earlier version wrote, is dropped, and every other key is kept as read.
  const { reported, ...kept } = prior;
  writeAtomic(path.join(run.folder, PROGRESS), `${JSON.stringify({ ...kept, at: stampOf(now), done: run.saveDone, notes: run.notes }, null, 2)}\n`, StopError);
  return { result: "board", lines, watch, check: checkDue(repo, config, run) };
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

    const found = pollBoard(repo, config, args.run, polls, t);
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
