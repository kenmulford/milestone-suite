"use strict";

// node destination.js run --repo <checkout> --run <run branch> --issue <n> --destination <name> --phase <phase> --test <selector> [--test ...] [--rerun] [--defer]
// Runs the chosen tests of one testDestinations entry under gate.lock and appends the run to destinations.json of the run folder. --rerun marks a run of some of the tests of the newest full run. --defer records the selectors as a `deferred` entry and starts no command, on a build phase of a profile with testsAtEnd true, because the gate then runs them. `work` is the detached worker that `run` starts.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { readConfig } = require("./read-config.js");
const { runGit } = require("../hooks/guard/profile.js");
const { RUN_BRANCH, SELECTOR, validDestinationRuns, isDiagnose, EARLIER_RUNS, runFolderOf } = require("./engine/state.js");
const { oneLine, isObject } = require("./shared/text.js");
const { NOFOLLOW, lstatOrNull, readPlain, writeAtomic, plainFolder } = require("./shared/files.js");
const { resolveRepo: topFolder } = require("./shared/cli.js");
const { sleep, takeLock, renewLock, releaseLock, holderDead, commandEnv, killTree, runChild, KILL_GRACE_MS } = require("./shared/locked-run.js");

const EXIT_FAIL = 1;
const EXIT_REFUSED = 2;
const EXIT_PROFILE = 3;
const EXIT_OF = { pass: 0, running: 0, busy: 0, deferred: 0, fail: EXIT_FAIL, timeout: EXIT_FAIL, bound: EXIT_FAIL };
// Each cycle of a device test costs minutes, so six runs of one issue, destination and phase end a loop that does not converge. A diagnose phase gets 7, one breadcrumb run and six narrowing runs, and is counted apart from the fix's runs because a phase keys the count.
const BOUND = 6;
const DIAGNOSE_BOUND = 7;
const boundOf = (phase) => (isDiagnose(phase) ? DIAGNOSE_BOUND : BOUND);
// Each try opens new phases, so without a total over them every try of one issue gets the phase limits again. The build phases share one total with their diagnose phases, and the fix phases with theirs.
const TOTAL = 13;
const sideOf = (phase) => phase.replace(/^diagnose-/, "").split("-")[0];
const MAX_TESTS = 20;
// A foreground Bash call ends at 600000 ms, so the wait stays under it.
const WAIT_MS = 540000;
const POLL_MS = 500;
const ATTEMPTS = 5;
// A worker's pid says nothing once the worker is killed by SIGKILL, the OOM killer or a reboot and the pid goes to another process, so each holder a worker leaves behind (its live word, its claim and gate.lock) carries the time after which the worker cannot still be at work, and that grace covers the slow ends of a wait and of a kill.
const EXPIRY_GRACE_MS = 60000;
const PHASE = /^(build-[1-3]|fix-[1-9][0-9]?|diagnose-build-[1-3]|diagnose-fix-[1-9][0-9]?)$/;
const COUNT = /^[1-9][0-9]*$/;
const RUN_FLAGS = ["repo", "run", "issue", "destination", "phase", "test"];
// Flags that take no value, accepted by `run` and `work`.
const BARE_FLAGS = ["rerun", "defer"];
const WORKER_FLAGS = [...RUN_FLAGS, "until", "poll-ms", "timeout-ms", "shell"];
const NEEDED = ["repo", "run", "issue", "destination", "phase"];
const USAGE = "usage: node destination.js run --repo <dir> --run <run branch> --issue <n> --destination <name> --phase <phase> --test <selector> [--test <selector> ...] [--rerun] [--defer]";
const LIVE = ["waiting", "running"];
const FINAL = ["done", "busy", "refused"];
const GONE = Symbol("gone");

class Refusal extends Error {
  constructor(message, exitCode = EXIT_REFUSED) {
    super(message);
    this.exitCode = exitCode;
  }
}

// The worker leaves a wait it may not finish: another worker of the issue holds the claim, or the run's lock stayed held until the end of the wait.
class Stop extends Error {}

// ---- arguments

function parseFlags(argv, names) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (m === null) throw new Refusal(`unknown argument ${oneLine(argv[i])}`);
    const name = m[1];
    const bare = BARE_FLAGS.includes(name);
    if (!bare && !names.includes(name)) throw new Refusal(`unknown flag --${name}`);
    let value = m[2];
    if (bare) {
      if (value !== undefined) throw new Refusal(`--${name} takes no value`);
      value = true;
    } else if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new Refusal(`--${name} needs a value`);
      value = next;
      i++;
    }
    if (name === "test") {
      (flags.test ??= []).push(value);
      continue;
    }
    if (Object.hasOwn(flags, name)) throw new Refusal(`--${name} given twice`);
    flags[name] = value;
  }
  return flags;
}

const number = (flags, name) => {
  if (!Object.hasOwn(flags, name)) return undefined;
  if (!/^\d{1,15}$/.test(flags[name])) throw new Refusal(`--${name} is not a number`);
  return Number(flags[name]);
};

function judgeFlags(flags, internal) {
  for (const name of NEEDED) if (!Object.hasOwn(flags, name)) throw new Refusal(`--${name} is required`);
  const tests = flags.test ?? [];
  if (tests.length === 0) throw new Refusal("--test is required");
  if (tests.length > MAX_TESTS) throw new Refusal(`--test is given more than ${MAX_TESTS} times`);
  if (!RUN_BRANCH.test(flags.run)) throw new Refusal(`--run ${oneLine(flags.run)} is not a run branch name`);
  if (!COUNT.test(flags.issue) || !Number.isSafeInteger(Number(flags.issue))) throw new Refusal(`--issue ${oneLine(flags.issue)} is not a positive integer`);
  if (!PHASE.test(flags.phase)) throw new Refusal(`--phase ${oneLine(flags.phase)} is not build-1 to build-3, fix-1 to fix-99, diagnose-build-1 to diagnose-build-3 or diagnose-fix-1 to diagnose-fix-99`);
  for (const selector of tests) if (!SELECTOR.test(selector)) throw new Refusal(`--test ${oneLine(selector)} is not a test selector`);
  const call = { repo: flags.repo, run: flags.run, issue: Number(flags.issue), destination: flags.destination, phase: flags.phase, tests, rerun: flags.rerun === true, defer: flags.defer === true };
  if (call.defer && call.rerun) throw new Refusal("--defer cannot be given with --rerun");
  if (call.defer && !call.phase.startsWith("build-")) throw new Refusal(`--defer refused: --phase ${call.phase} is not a build phase`);
  if (internal) {
    call.until = number(flags, "until");
    call.pollMs = number(flags, "poll-ms");
    call.timeoutMs = number(flags, "timeout-ms");
    call.shell = flags.shell;
    if (call.until === undefined) throw new Refusal("--until is required");
  }
  return call;
}

// ---- where things are

// The profile and the run folder are the main working folder's, found through the common git folder, because a build that edits driver.json in its own checkout would otherwise choose its own command.
function mainFolder(repo) {
  const out = runGit(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const common = !out.error && out.status === 0 ? out.stdout.replace(/\r?\n$/, "") : "";
  if (path.basename(common) !== ".git") throw new Refusal(`the common git folder of ${oneLine(repo)} is not named .git, so it names no main working folder`, EXIT_PROFILE);
  return path.dirname(common);
}

// The profile entry of the call's destination. A deferral is allowed only while a later gate still runs the tests in full.
function entryOf(main, call) {
  const config = readConfig(main);
  if (call.defer && config.testsAtEnd !== true) throw new Refusal("--defer refused: testsAtEnd is not true in driver.json of the main working folder");
  const all = config.testDestinations;
  if (!isObject(all) || !Object.hasOwn(all, call.destination)) throw new Refusal(`--destination ${oneLine(call.destination)} is not an entry of testDestinations`);
  return all[call.destination];
}

function runFolder(main, run) {
  const folder = runFolderOf(main, run);
  if (!plainFolder(main, folder)) throw new Refusal(`the run folder ${oneLine(folder)} does not exist or is a link`);
  return folder;
}

function locate(call) {
  const repo = topFolder(call.repo, Refusal);
  const main = mainFolder(repo);
  return { repo, main };
}

function readRuns(folder) {
  const read = readPlain(path.join(folder, "destinations.json"), "destinations.json", Refusal);
  if (read === null) return [];
  let parsed;
  try {
    parsed = JSON.parse(read.bytes.toString("utf8"));
  } catch {
    throw new Refusal("destinations.json does not parse");
  }
  if (!validDestinationRuns(parsed)) throw new Refusal('destinations.json is not {"runs": [...]} of runs');
  return parsed.runs;
}

// With no record of a start, or one that holds no count, every entry counts, so a doubt never adds runs.
function earlierRuns(folder) {
  const read = readPlain(path.join(folder, EARLIER_RUNS), EARLIER_RUNS, Refusal);
  if (read === null) return 0;
  try {
    const { earlier } = JSON.parse(read.bytes.toString("utf8"));
    return Number.isSafeInteger(earlier) && earlier > 0 ? earlier : 0;
  } catch {
    return 0;
  }
}

// The bounds limit the commands this run of the driver started, so neither a deferred entry nor an entry of an earlier run is one of them.
const spentRuns = (runs, call) => runs.slice(call.earlier).filter((r) => r.status !== "deferred" && r.issue === call.issue && r.destination === call.destination);
// A diagnose phase leaves 1 run of the total, because the full run that proves its fix is made in a build or fix phase.
const totalLeftOf = (runs, call) => Math.max(0, TOTAL - (isDiagnose(call.phase) ? 1 : 0) - spentRuns(runs, call).filter((r) => sideOf(r.phase) === sideOf(call.phase)).length);
const leftOf = (runs, call) => Math.max(0, Math.min(boundOf(call.phase) - spentRuns(runs, call).filter((r) => r.phase === call.phase).length, totalLeftOf(runs, call)));
// `spent` says the total, whatever the phase limit holds, leaves the asking phase no run.
const boundResult = (runs, call) => ({ status: "bound", exitCode: null, log: null, left: 0, ...(totalLeftOf(runs, call) === 0 ? { spent: true } : {}) });
// The mark of a rerun on its entry and its worker file, and of a deferral on its worker file alone, because the status of a deferred entry marks it. A full run has neither key, so a record of an earlier driver reads as a full run.
const markOf = (call) => ({ ...(call.rerun ? { rerun: true } : {}), ...(call.defer ? { defer: true } : {}) });

// A rerun runs part of the set of the newest full run, in whatever phase and with whatever status that run was, so the set has to be known first. Outside a diagnose phase the runs of a diagnose phase are left out, because a diagnosis can list a temporary test that it deletes. Inside one they count, because a diagnosis reruns one test of its own full run. A diagnose phase may rerun on its last run, because its fix is proved in another phase.
function judgeRerun(runs, call) {
  const diagnosing = isDiagnose(call.phase);
  const full = runs.findLast((r) => r.issue === call.issue && r.destination === call.destination && !r.rerun && (diagnosing || !isDiagnose(r.phase)));
  const where = `issue ${call.issue} on ${oneLine(call.destination)}`;
  if (full === undefined) throw new Refusal(`--rerun needs a full run of ${where} first: run every test without --rerun`);
  const outside = call.tests.find((t) => !full.tests.includes(t));
  if (outside !== undefined) throw new Refusal(`--rerun refused: ${outside} is not in the newest full run of ${where}`);
  if (!diagnosing && leftOf(runs, call) === 1) throw new Refusal(`--rerun refused: the last run of ${call.phase} is kept for the full set: run every test without --rerun`);
}

// ---- the worker's file

// What a repeated line finds its worker by: {pid, destination, phase, tests, rerun (a rerun only), defer (a --defer call only), status} and, by status, expires (waiting, running, in ms since the epoch), log and left (running), result (done, busy) or code and message (refused).
function readState(file) {
  let value;
  try {
    const read = readPlain(file, "the worker file", Error);
    if (read === null) return null;
    value = JSON.parse(read.bytes.toString("utf8"));
  } catch {
    return null;
  }
  const fine =
    isObject(value) &&
    Number.isSafeInteger(value.pid) &&
    value.pid > 0 &&
    typeof value.destination === "string" &&
    typeof value.phase === "string" &&
    Array.isArray(value.tests) &&
    value.tests.every((t) => typeof t === "string") &&
    [...LIVE, ...FINAL].includes(value.status) &&
    (!LIVE.includes(value.status) || Number.isSafeInteger(value.expires)) &&
    (value.status !== "running" || (typeof value.log === "string" && Number.isSafeInteger(value.left))) &&
    (!["done", "busy"].includes(value.status) || (isObject(value.result) && typeof value.result.status === "string")) &&
    (value.status !== "refused" || (typeof value.message === "string" && typeof value.code === "number"));
  return fine ? value : null;
}

const sameKey = (s, call) =>
  s.destination === call.destination && s.phase === call.phase && (s.rerun === true) === call.rerun && (s.defer === true) === call.defer && JSON.stringify(s.tests) === JSON.stringify(call.tests);

function reply({ status, exitCode = null, log = null, left, spent }) {
  return { status: EXIT_OF[status] ?? EXIT_FAIL, stdout: `${JSON.stringify({ status, exitCode, log, left, ...(spent ? { spent: true } : {}) })}\n`, stderr: "" };
}

// ---- the call

function startWorker(call, opts, repo) {
  const args = [__filename, "work", "--repo", repo, "--run", call.run, "--issue", String(call.issue), "--destination", call.destination, "--phase", call.phase];
  for (const test of call.tests) args.push("--test", test);
  if (call.rerun) args.push("--rerun");
  if (call.defer) args.push("--defer");
  args.push("--until", String(call.until), "--poll-ms", String(opts.pollMs));
  if (opts.timeoutMs !== undefined) args.push("--timeout-ms", String(opts.timeoutMs));
  if (typeof opts.shell === "string") args.push("--shell", opts.shell);
  const child = spawn(process.execPath, args, { cwd: repo, detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  return child;
}

// The worker's last word is its file. A worker that is gone with no word of its own either lost the claim of the issue to another worker or never started, and the caller looks again.
async function follow(ctx, pid, child) {
  let exited = false;
  if (child !== null) {
    child.once("exit", () => (exited = true));
    child.once("error", () => (exited = true));
  }
  const alive = (s) => (child !== null ? !exited : !holderDead(s ?? { pid, expires: null }));
  const ownWord = () => {
    const s = readState(ctx.stateFile);
    return s !== null && s.pid === pid ? s : null;
  };
  for (;;) {
    let s = ownWord();
    if ((s === null || !FINAL.includes(s.status)) && !alive(s)) {
      // Its last word can land between the read and the check of its life.
      s = ownWord();
      if (s === null) return GONE;
      if (!FINAL.includes(s.status)) throw new Refusal(`the worker of issue ${ctx.call.issue} ended without a result`);
    }
    if (s !== null) {
      if (FINAL.includes(s.status)) {
        fs.rmSync(ctx.stateFile, { force: true });
        if (s.status === "refused") throw new Refusal(s.message, s.code);
        return reply(s.result);
      }
      if (s.status === "running" && Date.now() >= ctx.call.until) return reply({ status: "running", log: s.log, left: s.left });
    }
    await sleep(ctx.pollMs);
  }
}

async function runCall(argv, opts) {
  const until = Date.now() + opts.waitMs;
  const call = { ...judgeFlags(parseFlags(argv, RUN_FLAGS), false), until };
  const { repo, main } = locate(call);
  entryOf(main, call);
  const folder = runFolder(main, call.run);
  readRuns(folder);
  call.earlier = earlierRuns(folder);
  const ctx = { call, pollMs: opts.pollMs, stateFile: path.join(folder, `destination-${call.issue}.worker`) };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const runs = readRuns(folder);
    const state = readState(ctx.stateFile);
    let seen = null;
    if (state !== null && LIVE.includes(state.status) && !holderDead(state)) {
      if (!sameKey(state, call)) return reply({ status: "busy", left: leftOf(runs, call) });
      seen = state.pid;
    } else if (state !== null && state.status === "done" && sameKey(state, call)) {
      // A run that ended after the wait of the call that started it is delivered once, to the same line.
      fs.rmSync(ctx.stateFile, { force: true });
      return reply(state.result);
    }
    let child = null;
    if (seen === null) {
      if (!call.defer && leftOf(runs, call) === 0) return reply(boundResult(runs, call));
      // Judged only before a new worker, because the repeated line of a rerun at work or just finished must get its result.
      if (call.rerun) judgeRerun(runs, call);
      child = startWorker(call, opts, repo);
      seen = child.pid;
    }
    const out = await follow(ctx, seen, child);
    if (out !== GONE) return out;
    await sleep(opts.pollMs);
  }
  throw new Refusal(`the worker of issue ${call.issue} ended without a result`);
}

// ---- the worker

// The log is opened without following a link. A start that cannot happen, a signal and a spawn error are `fail` with no exit code. A command that outlasts `timeoutMs` is killed with its children and is `timeout`, with exit 1 as its code.
async function runCommand(command, env, repo, log, st, timeoutMs, shell) {
  let fd;
  try {
    const seen = lstatOrNull(log);
    if (seen !== null && !seen.isFile()) throw new Error("not a regular file");
    fd = fs.openSync(log, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NOFOLLOW, 0o666);
  } catch {
    return { status: "fail", exitCode: null };
  }
  const { code, timedOut } = await runChild(command, { shell, cwd: repo, env, fd }, st, timeoutMs);
  fs.closeSync(fd);
  if (timedOut) return { status: "timeout", exitCode: 1 };
  return { status: code === 0 ? "pass" : "fail", exitCode: code };
}

// SIGINT and SIGTERM handlers do not run during spawnSync, which is why the command is asynchronous. A lock another call replaced is that call's, as releaseLock keeps.
function installSignals(st, claim) {
  const handlers = ["SIGINT", "SIGTERM"].map((signal) => {
    const handler = () => {
      if (st.stopping) return;
      st.stopping = true;
      const code = 128 + (os.constants.signals[signal] ?? 0);
      const leave = () => {
        releaseLock(st);
        releaseLock(claim);
        process.exit(code);
      };
      const child = st.child;
      if (child === null) return leave();
      killTree(child, "SIGTERM");
      const timer = setTimeout(() => {
        killTree(child, "SIGKILL");
        leave();
      }, KILL_GRACE_MS);
      child.once("close", () => {
        clearTimeout(timer);
        leave();
      });
    };
    process.on(signal, handler);
    return [signal, handler];
  });
  return () => {
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
  };
}

// The profile is read again under the lock and that reading decides, as gate.js does, because a worker that waited may have been handed a new profile.
async function underLock(ctx, st, say, opts) {
  const { call, main, repo, folder, claim } = ctx;
  const entry = entryOf(main, call);
  const runs = readRuns(folder);
  let outcome;
  if (call.defer) {
    outcome = { status: "deferred", exitCode: null, log: "", left: leftOf(runs, call) };
  } else {
    const open = leftOf(runs, call);
    if (open === 0) return { status: "done", result: boundResult(runs, call) };
    // Judged again, because a worker that waited for the lock can find entries its caller did not.
    if (call.rerun) judgeRerun(runs, call);
    const log = path.join(folder, `destination-${call.issue}-${runs.filter((r) => r.issue === call.issue).length + 1}.log`);
    const left = open - 1;
    const timeoutMs = call.timeoutMs ?? entry.timeoutSeconds * 1000;
    // The two variables come last, so a key of either name in `env` never wins.
    const env = commandEnv({ ...process.env }, { ...entry.env, MILESTONE_TESTS: call.tests.join(" "), MILESTONE_DESTINATION: call.destination });
    if (opts.onStart) opts.onStart({ timeoutMs });
    // The waiting expiry may pass during a long command, so the three holders move out together before the word does. A holder another call replaced means that call judged this worker dead, and the command does not start.
    const expires = Date.now() + timeoutMs + 2 * KILL_GRACE_MS + EXPIRY_GRACE_MS;
    if (!(await renewLock(st, expires)) || !(await renewLock(claim, expires))) throw new Refusal(`a lock of issue ${call.issue} was replaced before its command started`);
    say({ status: "running", log, left, expires });
    const { status, exitCode } = await runCommand(entry.cmd, env, repo, log, st, timeoutMs, call.shell ?? true);
    outcome = { status, exitCode, log, marks: markOf(call), left };
  }
  const { status, exitCode, log, marks, left } = outcome;
  runs.push({ issue: call.issue, destination: call.destination, phase: call.phase, tests: call.tests, status, exitCode, log, ...marks });
  writeAtomic(path.join(folder, "destinations.json"), `${JSON.stringify({ runs })}\n`, Refusal);
  // A deferred entry holds an empty log, and its line names none.
  return { status: "done", result: { status, exitCode, log: log || null, left } };
}

async function workCall(argv, opts, st, claim) {
  const call = judgeFlags(parseFlags(argv, WORKER_FLAGS), true);
  const { repo, main } = locate(call);
  const folder = runFolder(main, call.run);
  call.earlier = earlierRuns(folder);
  const pollMs = call.pollMs ?? POLL_MS;
  const stateFile = path.join(folder, `destination-${call.issue}.worker`);
  const say = (patch) => writeAtomic(stateFile, `${JSON.stringify({ pid: process.pid, destination: call.destination, phase: call.phase, tests: call.tests, ...markOf(call), ...patch })}\n`, Refusal);

  // The claim, gate.lock and the waiting word expire together, because a worker killed in its wait leaves all three.
  const expires = call.until + EXPIRY_GRACE_MS;

  // One worker per issue: a worker that finds the claim held leaves at once, and the call that started it looks again.
  try {
    await takeLock(path.join(folder, `destination-${call.issue}.lock`), claim, {
      pollMs,
      expires,
      onWait: () => {
        throw new Stop();
      },
    });
  } catch (err) {
    if (err instanceof Stop) return;
    throw err;
  }

  let word;
  try {
    say({ status: "waiting", expires });
    try {
      await takeLock(path.join(folder, "gate.lock"), st, {
        pollMs,
        expires,
        onWait: () => {
          if (Date.now() >= call.until) throw new Stop();
        },
      });
    } catch (err) {
      if (!(err instanceof Stop)) throw err;
      let left = boundOf(call.phase);
      try {
        left = leftOf(readRuns(folder), call);
      } catch {
        // The count only fills the line.
      }
      return say({ status: "busy", result: { status: "busy", exitCode: null, log: null, left } });
    }
    word = await underLock({ call, main, repo, folder, claim }, st, say, opts);
  } catch (err) {
    word = { status: "refused", code: err && err.exitCode === EXIT_PROFILE ? EXIT_PROFILE : EXIT_REFUSED, message: oneLine(err && err.message) };
  } finally {
    // The lock of the run goes before the word does, so a caller that has the result finds the lock free.
    releaseLock(st);
  }
  if (word !== undefined) say(word);
}

// ---- entry points

// `options` is for tests: waitMs, pollMs, timeoutMs and shell reach the worker through its argument line, and onStart is called by an in-process worker with {timeoutMs} before it starts the command.
async function execute(argv, options = {}) {
  const st = { child: null, lockFile: null, stopping: false };
  const claim = { lockFile: null };
  const opts = {
    waitMs: Number.isSafeInteger(options.waitMs) && options.waitMs >= 0 ? options.waitMs : WAIT_MS,
    pollMs: Number.isSafeInteger(options.pollMs) && options.pollMs > 0 ? options.pollMs : POLL_MS,
    timeoutMs: Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : undefined,
    shell: options.shell,
    onStart: options.onStart,
  };
  const [command, ...rest] = argv;
  let off = () => {};
  try {
    if (command === "run") return await runCall(rest, opts);
    if (command === "work") {
      off = installSignals(st, claim);
      await workCall(rest, opts, st, claim);
      return { status: 0, stdout: "", stderr: "" };
    }
    throw new Refusal(USAGE);
  } catch (err) {
    if (err && err.exitCode === EXIT_PROFILE) return { status: EXIT_PROFILE, stdout: "", stderr: `${err.message}\n` };
    return { status: EXIT_REFUSED, stdout: "", stderr: `${oneLine(err && err.message)}\n` };
  } finally {
    releaseLock(st);
    releaseLock(claim);
    off();
  }
}

async function main(argv, options) {
  const { status, stdout, stderr } = await execute(argv, options);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
