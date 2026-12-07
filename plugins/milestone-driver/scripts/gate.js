"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readConfig } = require("./read-config.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { ProbeError, RUN_BRANCH, GATE_NAMES, GATE_STATUS, DEFER_TO_CI, readRunFile, readRunLog, issuesOf, verifyRef } = require("./engine/state.js");
const { runGit } = require("../hooks/guard/profile.js");
const { oneLine, isObject } = require("./shared/text.js");
const { NOFOLLOW, lstatOrNull } = require("./shared/files.js");
const { folderName } = require("./shared/run-folder.js");
const { resolveRepo: topFolder } = require("./shared/cli.js");
const { trackedChanges } = require("./engine/save.js");
const { takeLock, releaseLock, commandEnv, killTree, spawnCommand, KILL_GRACE_MS } = require("./shared/locked-run.js");

const EXIT_FAIL = 1;
const EXIT_REFUSED = 2;
const EXIT_PROFILE = 3;
// The main session's call has a timeout of 7200000 ms, so the wait for a live holder has none of its own.
const POLL_MS = 1000;
const NAMES = GATE_NAMES;
const COMMAND_KEY = { unit: "unitTestCmd", preflight: "preflightCmd", e2e: "e2eTestCmd" };
const STATUS = GATE_STATUS;
const FLAGS = ["run", "repo"];
const TREE = /^[0-9a-f]{40,64}$/;

class Refusal extends Error {}

function readText(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
  try {
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

// ---- arguments

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (m === null) throw new Refusal(`unknown argument ${oneLine(argv[i])}`);
    const name = m[1];
    if (!FLAGS.includes(name)) throw new Refusal(`unknown flag --${name}`);
    if (Object.hasOwn(flags, name)) throw new Refusal(`--${name} given twice`);
    let value = m[2];
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new Refusal(`--${name} needs a value`);
      value = next;
      i++;
    }
    flags[name] = value;
  }
  return flags;
}

// The top folder of a work tree, as engine.js requires, with the folder the command runs in as the default.
function resolveRepo(value) {
  const given = value ?? process.cwd();
  if (given === "") throw new Refusal("--repo needs a folder");
  return topFolder(given, Refusal);
}

// ---- refusals

// symbolic-ref names the branch in full, where --abbrev-ref prints heads/<name> when a tag has the same name. A call that fails is a refusal, never a pass.
// With `tree`, HEAD^{tree} must also be that key: a gate that commits leaves the tree clean but not the one that was tested.
function judge(repo, run, tree = null) {
  const head = runGit(repo, ["-C", repo, "--no-optional-locks", "symbolic-ref", "-q", "HEAD"]);
  if (head.error || (head.status !== 0 && head.status !== 1)) throw new Refusal("git symbolic-ref HEAD failed");
  if (head.status !== 0 || head.stdout.replace(/\r?\n$/, "") !== `refs/heads/${run}`) throw new Refusal(`HEAD is not on ${run}`);
  let changed;
  try {
    changed = trackedChanges(repo);
  } catch (err) {
    if (!(err instanceof ProbeError)) throw err;
    throw new Refusal("git status failed");
  }
  if (changed.length > 0) throw new Refusal("the tree is not clean: commit or revert the tracked changes first");
  if (tree !== null && treeOf(repo) !== tree) throw new Refusal(`HEAD^{tree} is no longer ${tree}`);
}

function treeOf(repo) {
  const out = runGit(repo, ["-C", repo, "--no-optional-locks", "rev-parse", "HEAD^{tree}"]);
  const tree = out.error || out.status !== 0 ? "" : out.stdout.trim();
  if (!TREE.test(tree)) throw new Refusal("git rev-parse HEAD^{tree} failed");
  return tree;
}

// ---- folded issues

// Every range starts at origin/<integrationBranch>, because a local branch can hold old commits.
function foldedIssues(repo, config, run) {
  if (verifyRef(repo, `refs/remotes/origin/${config.integrationBranch}`) === null) {
    throw new Refusal(`origin/${config.integrationBranch} does not exist: fetch it first`);
  }
  return [...issuesOf(readRunLog(repo, config, `refs/heads/${run}`))].sort((a, b) => a - b);
}

// The first Labels line above `## Body`, so a body that holds a Labels line changes nothing. brief.js writes `Labels:` with no space for an issue with no label, and that one is readable and not ui. A file that is missing, is no regular file, cannot be read or has no such line counts as ui, because skipping e2e on a guess would pass a suite that never ran.
function isUi(folder, n) {
  const file = path.join(folder, `issue-${n}.md`);
  let text;
  try {
    if (!fs.lstatSync(file).isFile()) return true;
    text = readText(file);
  } catch {
    return true;
  }
  const all = text.split(/\r?\n/);
  const end = all.indexOf("## Body");
  const line = (end === -1 ? all : all.slice(0, end)).find((l) => l.startsWith("Labels:"));
  if (line === undefined) return true;
  return line.slice("Labels:".length).replace(/^ /, "").split(", ").some((label) => label.toLowerCase() === "ui");
}

// ---- running a gate

// A log is opened without following a link, so a link at its name is never written through.
function openLog(log) {
  const seen = lstatOrNull(log);
  if (seen !== null && !seen.isFile()) throw new Error("not a regular file");
  return fs.openSync(log, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NOFOLLOW, 0o666);
}

// The child's stdout and stderr are `fd` and its stdin is closed. A start that cannot happen, a signal and a spawn error give no exit code.
function runOn(fd, command, env, repo, st, opts) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      st.child = null;
      if (!st.stopping) resolve(code);
    };
    let child;
    try {
      child = spawnCommand(command, { shell: opts.shell, cwd: repo, env, fd });
    } catch {
      finish(null);
      return;
    }
    st.child = child;
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(typeof code === "number" ? code : null));
  });
}

// A start that cannot happen, a signal and a spawn error are `fail` with no exit code.
async function runGate(name, command, env, repo, folder, st, opts) {
  const log = path.join(folder, `${name}.log`);
  const entry = (status, exitCode) => ({ name, command, status, exitCode, log });
  let fd;
  try {
    fd = openLog(log);
  } catch {
    return entry("fail", null);
  }
  try {
    const code = await runOn(fd, command, env, repo, st, opts);
    return entry(code === 0 ? "pass" : "fail", code);
  } finally {
    fs.closeSync(fd);
  }
}

// ---- the destination gate

// The pattern destination.js holds a selector to, restated because a record that breaks it was not written by that script.
const SELECTOR = /^[A-Za-z0-9_][A-Za-z0-9_./:@-]{0,199}$/;

const validRun = (r) =>
  isObject(r) &&
  Number.isSafeInteger(r.issue) &&
  typeof r.destination === "string" &&
  typeof r.phase === "string" &&
  Array.isArray(r.tests) &&
  r.tests.length > 0 &&
  r.tests.every((t) => typeof t === "string" && SELECTOR.test(t)) &&
  typeof r.status === "string" &&
  (r.exitCode === null || Number.isSafeInteger(r.exitCode)) &&
  typeof r.log === "string";

// One entry that is not of the recorded shape makes the whole file untrusted, as it does for destination.js.
const validRuns = (v) => isObject(v) && Array.isArray(v.runs) && v.runs.every(validRun);

// The newest entry of each folded issue for the destination, whatever its status, because the last call of an issue lists every test of it. Sorted by code unit so the text is the same on every machine.
function selectorsOf(runs, folded, name) {
  const newest = new Map();
  for (const r of runs) if (r.destination === name && folded.has(r.issue)) newest.set(r.issue, r);
  return [...new Set([...newest.values()].flatMap((r) => r.tests))].sort();
}

// The destinations of the profile, in its order, that have a selector.
function destinationPlan(config, folded, runs) {
  if (!isObject(config.testDestinations) || runs === null) return [];
  return Object.entries(config.testDestinations)
    .map(([name, dest]) => ({ name, dest, tests: selectorsOf(runs.runs, folded, name) }))
    .filter((p) => p.tests.length > 0);
}

// The name stands on a line of its own, also after output that has no final newline.
function needsBreak(log) {
  let fd;
  try {
    fd = fs.openSync(log, fs.constants.O_RDONLY | NOFOLLOW);
    const size = fs.fstatSync(fd).size;
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Every destination runs to its end with no timeout, as the other gates have none, and one that fails does not stop the next, because one fix round takes one `gate-destination` entry. The tree is judged after each, so a destination never runs on a tree another one changed.
async function runDestinations(plan, command, baseEnv, repo, folder, st, opts, verify) {
  const log = path.join(folder, "destination.log");
  const entry = (status, exitCode) => ({ name: "destination", command, status, exitCode, log });
  let fd;
  try {
    fd = openLog(log);
  } catch {
    return entry("fail", null);
  }
  const codes = [];
  try {
    for (const { name, dest, tests } of plan) {
      fs.writeSync(fd, `${codes.length > 0 && needsBreak(log) ? "\n" : ""}${name}\n`);
      // The two variables come last, so a key of either name in `env` never wins.
      const env = commandEnv(baseEnv, { ...dest.env, MILESTONE_TESTS: tests.join(" "), MILESTONE_DESTINATION: name });
      codes.push(await runOn(fd, dest.cmd, env, repo, st, opts));
      verify("the destination gate changed the repo");
    }
  } finally {
    fs.closeSync(fd);
  }
  const failed = codes.filter((code) => code !== 0);
  if (failed.length === 0) return entry("pass", 0);
  return entry("fail", failed.find((code) => code !== null) ?? null);
}

// SIGINT and SIGTERM handlers do not run during spawnSync, which is why the commands are asynchronous.
function installSignals(st) {
  const handlers = ["SIGINT", "SIGTERM"].map((signal) => {
    const handler = () => {
      if (st.stopping) return;
      st.stopping = true;
      const code = 128 + (os.constants.signals[signal] ?? 0);
      const leave = () => {
        releaseLock(st);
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

// ---- gates.json

const validPrevious = (v) =>
  isObject(v) &&
  typeof v.tree === "string" &&
  TREE.test(v.tree) &&
  Array.isArray(v.gates) &&
  v.gates.length === NAMES.length &&
  v.gates.every(
    (g, i) =>
      isObject(g) &&
      g.name === NAMES[i] &&
      STATUS.includes(g.status) &&
      (g.command === null || typeof g.command === "string") &&
      (g.exitCode === null || Number.isSafeInteger(g.exitCode)) &&
      (g.log === null || typeof g.log === "string"),
  );

const reusable = (prior, command) => prior.status === "pass" && prior.exitCode === 0 && prior.command === command;

// Written beside and renamed, so a reader never sees half a file and a link at the name is replaced, never written through.
function writeGates(folder, text) {
  const file = path.join(folder, "gates.json");
  const beside = `${file}.${process.pid}.tmp`;
  try {
    fs.rmSync(beside, { force: true });
    fs.writeFileSync(beside, text, { flag: "wx" });
    fs.renameSync(beside, file);
  } catch (err) {
    fs.rmSync(beside, { force: true });
    throw new Refusal(`${file} cannot be written (${err.code || "error"})`);
  }
}

function ensureFolder(folder) {
  if (lstatOrNull(folder) === null) {
    try {
      fs.mkdirSync(folder);
    } catch (err) {
      if (err.code !== "EEXIST") throw new Refusal(`${folder} cannot be made (${err.code || "error"})`);
    }
  }
  const st = lstatOrNull(folder);
  if (st === null || st.isSymbolicLink() || !st.isDirectory()) throw new Refusal(`${folder} is not a plain folder`);
}

// ---- the call

async function gateCall(argv, opts, st) {
  const baseEnv = { ...process.env };
  const flags = parseFlags(argv);
  const run = flags.run;
  if (run === undefined) throw new Refusal("--run <branch> is required");
  if (!RUN_BRANCH.test(run)) throw new Refusal(`--run ${oneLine(run)} is not a run branch name`);
  const repo = resolveRepo(flags.repo);
  // Read here so a profile that cannot be read ends the call (exit 3) before any file; the reading under the lock is the one that decides.
  readConfig(repo);

  judge(repo, run);
  let driver;
  try {
    driver = runtimeDir("driver", repo);
  } catch (err) {
    throw new Refusal(`run folder: ${oneLine(err.message)}`);
  }
  const folder = path.join(driver, folderName(run));
  ensureFolder(folder);

  await takeLock(path.join(folder, "gate.lock"), st, opts);
  try {
    // The wait can last two hours, so the tree and HEAD are judged again, and the tree key is the one this call will run.
    judge(repo, run);
    const tree = treeOf(repo);
    // The first reading only made exit 3 come before any file; a waiting call may have been handed a new profile, so this reading decides.
    const config = readConfig(repo);
    const previous = readRunFile(repo, folder, "gates.json", validPrevious);
    const commands = NAMES.map((name) => {
      if (name === "destination") return null;
      const set = config[COMMAND_KEY[name]];
      if (typeof set !== "string" || set.trim() === "") return null;
      // contracts/driver.schema.json defines this value of preflightCmd as deferring to the pull request's own CI, so it is an unset key here and no other key has such a value.
      return name === "preflight" && set.trim() === DEFER_TO_CI ? null : set;
    });
    let folded = null;
    const foldedOnce = () => (folded ??= foldedIssues(repo, config, run));
    // Read under the lock, because destination.js takes it to add a record. `command` holds each destination with its selectors, so a pass is reused only for the same ones.
    let plan = [];
    if (isObject(config.testDestinations)) {
      const issues = new Set(foldedOnce());
      plan = destinationPlan(config, issues, readRunFile(repo, folder, "destinations.json", validRuns));
      if (plan.length > 0) commands[3] = JSON.stringify(plan.map(({ name, dest, tests }) => [name, dest.cmd, tests]));
    }
    // The plan comes first because the skip of e2e tests it. The skip tests for a selector and never for a pass, so a failing destination still ends the call with exit 1, and a milestone run keeps the whole suite.
    const quick = config.quickIssueGate === true && run.startsWith("issue/") && plan.length > 0;
    if (commands[2] !== null && (quick || !foldedOnce().some((n) => isUi(folder, n)))) commands[2] = null;

    const verify = (label) => {
      try {
        judge(repo, run, tree);
      } catch (err) {
        if (err instanceof Refusal) throw new Refusal(`${label}: ${err.message}`);
        throw err;
      }
    };
    const gates = [];
    for (let i = 0; i < NAMES.length; i++) {
      const name = NAMES[i];
      const command = commands[i];
      if (command === null) {
        gates.push({ name, command: null, status: "n/a", exitCode: null, log: null });
      } else if (previous !== null && previous.tree === tree && reusable(previous.gates[i], command)) {
        gates.push(previous.gates[i]);
      } else {
        const env = commandEnv(baseEnv, name === "e2e" && isObject(config.e2eEnv) ? config.e2eEnv : {});
        if (name === "destination") gates.push(await runDestinations(plan, command, baseEnv, repo, folder, st, opts, verify));
        else gates.push(await runGate(name, command, env, repo, folder, st, opts));
        // A pass recorded for a tree the command changed would name a tree that was not tested, and the next gate would run on it.
        verify(`the ${name} gate changed the repo`);
      }
    }
    if (opts.beforeWrite) opts.beforeWrite();
    verify("before gates.json was written");
    const text = `${JSON.stringify({ tree, gates })}\n`;
    writeGates(folder, text);
    return { status: gates.some((g) => g.status === "fail") ? EXIT_FAIL : 0, stdout: text, stderr: "" };
  } finally {
    releaseLock(st);
  }
}

// `options` is for tests: pollMs shortens the wait, shell names a shell, onWait, afterGuard and beforeWrite are called at the points a race is made in.
async function execute(argv, options = {}) {
  const st = { child: null, lockFile: null, stopping: false };
  const opts = {
    pollMs: Number.isSafeInteger(options.pollMs) && options.pollMs > 0 ? options.pollMs : POLL_MS,
    shell: options.shell ?? true,
    onWait: options.onWait,
    afterGuard: options.afterGuard,
    beforeWrite: options.beforeWrite,
  };
  const off = installSignals(st);
  try {
    return await gateCall(argv, opts, st);
  } catch (err) {
    if (err && err.exitCode === EXIT_PROFILE) return { status: EXIT_PROFILE, stdout: "", stderr: `${err.message}\n` };
    return { status: EXIT_REFUSED, stdout: "", stderr: `${oneLine(err && err.message)}\n` };
  } finally {
    releaseLock(st);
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
