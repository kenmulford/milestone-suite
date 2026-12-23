"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readConfig } = require("./read-config.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { ProbeError, RUN_BRANCH, GATE_NAMES, GATE_STATUS, commandOf, validDestinationRuns, isDiagnose, validFinish, openMustFix, readRunFile, readRunLog, issuesOf, verifyRef, runFolderOf } = require("./engine/state.js");
const { runGit } = require("../hooks/guard/profile.js");
const { oneLine, isObject, stripBom } = require("./shared/text.js");
const { documentsOnly } = require("./shared/documents.js");
const { NOFOLLOW, lstatOrNull, readPlain, writeAtomic, plainFolder } = require("./shared/files.js");
const { folderName } = require("./shared/run-folder.js");
const { resolveRepo: topFolder } = require("./shared/cli.js");
const { trackedChanges } = require("./engine/save.js");
const { takeLock, releaseLock, commandEnv, killTree, runChild, KILL_GRACE_MS } = require("./shared/locked-run.js");

const EXIT_FAIL = 1;
const EXIT_REFUSED = 2;
const EXIT_PROFILE = 3;
// The main session's call has a timeout of 7200000 ms, so the wait for a live holder has none of its own.
const POLL_MS = 1000;
// The destination commands end this long after the start of the call at the latest, so gates.json is written inside the 7200000 ms of the call. The 300000 ms left over also cover the work of engine.js ready, which starts this script inside a call of that length.
const DEADLINE_MS = 7200000 - 300000;
const NAMES = GATE_NAMES;
const COMMAND_KEY = { unit: "unitTestCmd", preflight: "preflightCmd", e2e: "e2eTestCmd" };
const STATUS = GATE_STATUS;
const FLAGS = ["run", "repo", "answers"];
// The flags that take no value.
const BOOLEAN = ["check"];
const CHECKED = ["unit", "preflight"];
// Both commands of a check together, from the start of the first.
const CHECK_MS = 30 * 60 * 1000;
const CHECK_TREE = "check-tree";
const TREE = /^[0-9a-f]{40,64}$/;
const PLACEHOLDER = "{files}";
// A failed test path enters a shell command with no quotes, so it holds nothing a shell reads and starts with no `-`.
const PLAIN_PATH = /^[\p{L}\p{N}_.][\p{L}\p{N}_./@+-]*$/u;

class Refusal extends Error {}

// ---- arguments

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (m === null) throw new Refusal(`unknown argument ${oneLine(argv[i])}`);
    const name = m[1];
    if (!FLAGS.includes(name) && !BOOLEAN.includes(name)) throw new Refusal(`unknown flag --${name}`);
    if (Object.hasOwn(flags, name)) throw new Refusal(`--${name} given twice`);
    let value = m[2];
    if (BOOLEAN.includes(name)) {
      if (value !== undefined) throw new Refusal(`--${name} takes no value`);
      flags[name] = true;
      continue;
    }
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
// With `commit`, which a check gives for its worktree, HEAD must be detached at that commit in place of on the run branch.
function judge(repo, run, tree = null, commit = null) {
  const head = runGit(repo, ["-C", repo, "--no-optional-locks", "symbolic-ref", "-q", "HEAD"]);
  if (head.error || (head.status !== 0 && head.status !== 1)) throw new Refusal("git symbolic-ref HEAD failed");
  if (commit !== null) {
    if (head.status !== 1 || verifyRef(repo, "HEAD") !== commit) throw new Refusal(`HEAD is not detached at ${commit}`);
  } else if (head.status !== 0 || head.stdout.replace(/\r?\n$/, "") !== `refs/heads/${run}`) {
    throw new Refusal(`HEAD is not on ${run}`);
  }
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

// A judgement that fails after a gate names that gate.
function judgeAs(label, repo, run, tree, commit) {
  try {
    judge(repo, run, tree, commit);
  } catch (err) {
    if (err instanceof Refusal) throw new Refusal(`${label}: ${err.message}`);
    throw err;
  }
}

function treeOf(repo, commit = "HEAD") {
  const out = runGit(repo, ["-C", repo, "--no-optional-locks", "rev-parse", `${commit}^{tree}`]);
  const tree = out.error || out.status !== 0 ? "" : out.stdout.trim();
  if (!TREE.test(tree)) throw new Refusal(`git rev-parse ${commit}^{tree} failed`);
  return tree;
}

// ---- folded issues

// Every range starts at origin/<integrationBranch>, because a local branch can hold old commits.
function foldedIssues(repo, config, ref) {
  if (verifyRef(repo, `refs/remotes/origin/${config.integrationBranch}`) === null) {
    throw new Refusal(`origin/${config.integrationBranch} does not exist: fetch it first`);
  }
  return [...issuesOf(readRunLog(repo, config, ref))].sort((a, b) => a - b);
}

// The first Labels line above `## Body`, so a body that holds a Labels line changes nothing. brief.js writes `Labels:` with no space for an issue with no label, and that one is readable and not ui. A file that is missing, is no regular file, cannot be read or has no such line counts as ui, because skipping e2e on a guess would pass a suite that never ran.
function isUi(folder, n) {
  const file = path.join(folder, `issue-${n}.md`);
  let text;
  try {
    const read = readPlain(file, file, Error);
    if (read === null) return true;
    text = read.bytes.toString("utf8");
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

// A start that cannot happen, a signal and a spawn error are `fail` with no exit code. `end`, which only a check gives, is when the command is stopped as a `timeout`; with no time left it is not started, and its log is emptied all the same.
async function runGate(name, command, env, cwd, log, st, opts, end) {
  const entry = (status, exitCode) => ({ name, command, status, exitCode, log });
  let fd;
  try {
    fd = openLog(log);
  } catch {
    return entry("fail", null);
  }
  try {
    const left = end === undefined ? undefined : Math.floor(end - Date.now());
    if (left <= 0) return entry("timeout", null);
    if (left !== undefined && opts.onStart) opts.onStart({ name, timeoutMs: left });
    const { code, timedOut } = await runChild(command, { shell: opts.shell, cwd, env, fd }, st, left);
    if (timedOut) return entry("timeout", null);
    return entry(code === 0 ? "pass" : "fail", code);
  } finally {
    fs.closeSync(fd);
  }
}

// ---- the destination gate

// No file means that no run was recorded. A file that cannot be trusted may hold a deferred test, which only this gate runs, so it is never read as no record.
function recordedRuns(repo, folder) {
  const file = path.join(folder, "destinations.json");
  if (lstatOrNull(file) === null) return [];
  const read = readRunFile(repo, folder, "destinations.json", validDestinationRuns);
  if (read === null) throw new Refusal(`${file} is not a readable record of runs, so a deferred test in it would not run`);
  return read.runs;
}

// The newest full run of each folded issue for the destination, whatever its status, because a full run lists every test of the issue and a rerun only some, so an entry with `rerun` is skipped. An entry of a `diagnose-` phase is skipped too, because a diagnosis can list a temporary test that it deletes, and one that finds no cause leaves that run the newest.
function fullRuns(runs, folded, name) {
  const newest = new Map();
  for (const r of runs) if (r.destination === name && folded.has(r.issue) && !r.rerun && !isDiagnose(r.phase)) newest.set(r.issue, r);
  return [...newest.values()];
}

// The destinations of the profile, in its order, that have a selector, each with the count of the issues whose tests it runs. Sorted by code unit so the text is the same on every machine.
function destinationPlan(config, folded, runs) {
  if (!isObject(config.testDestinations)) return [];
  return Object.entries(config.testDestinations)
    .map(([name, dest]) => {
      const full = fullRuns(runs, folded, name);
      return { name, dest, tests: [...new Set(full.flatMap((r) => r.tests))].sort(), issues: full.length };
    })
    .filter((p) => p.tests.length > 0);
}

// A deferred test has run nowhere, so a destination that the profile dropped would leave it unproved under a green gate.
function refuseDropped(config, folded, runs) {
  const held = isObject(config.testDestinations) ? config.testDestinations : {};
  for (const name of new Set(runs.map((r) => r.destination))) {
    if (Object.hasOwn(held, name)) continue;
    const lost = fullRuns(runs, folded, name).find((r) => r.status === "deferred");
    if (lost !== undefined) throw new Refusal(`the deferred tests of issue ${lost.issue} name ${oneLine(name)}, which is not an entry of testDestinations`);
  }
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

// A destination that fails does not stop the next, because one fix round takes one `gate-destination` entry. The tree is judged after each, so a destination never runs on a tree another one changed. One command runs the tests of several issues, so its limit is `timeoutSeconds` once for each of them. A command is stopped only by that limit or by the end of the gate's time, `opts.deadline`, so a test that hangs is a fail in gates.json and not a call that is killed before the file is written. The time is not divided between destinations, because a division can kill a healthy command whose total still fits. A destination with no time left is not started and is a fail.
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
    for (const { name, dest, tests, issues } of plan) {
      fs.writeSync(fd, `${codes.length > 0 && needsBreak(log) ? "\n" : ""}${name}\n`);
      const left = opts.deadline - Date.now();
      if (left <= 0) {
        fs.writeSync(fd, `${name} was not started: the gate had no time left\n`);
        codes.push(1);
        continue;
      }
      // The two variables come last, so a key of either name in `env` never wins.
      const env = commandEnv(baseEnv, { ...dest.env, MILESTONE_TESTS: tests.join(" "), MILESTONE_DESTINATION: name });
      const timeoutMs = Math.floor(Math.min(opts.timeoutMs ?? dest.timeoutSeconds * 1000 * issues, left));
      if (opts.onStart) opts.onStart({ name, timeoutMs });
      const { code, timedOut } = await runChild(dest.cmd, { shell: opts.shell, cwd: repo, env, fd }, st, timeoutMs);
      if (timedOut) fs.writeSync(fd, `${needsBreak(log) ? "\n" : ""}${name} timed out after ${Math.round(timeoutMs / 1000)} seconds\n`);
      // A command that exits 0 on the kill is still a fail.
      codes.push(timedOut ? 1 : code);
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
        if (st.cleanup !== null) st.cleanup();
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

// A signal that came during a synchronous git call reaches its handler only after the event loop has polled, which two turns make sure of.
const readSignals = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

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
      (g.log === null || typeof g.log === "string") &&
      [g.rerunOf, g.fullCommand, g.rerunTemplate].every((v) => v === undefined || typeof v === "string") &&
      (g.failed === undefined || (Array.isArray(g.failed) && g.failed.every((f) => typeof f === "string"))),
  );

const reusable = (prior, command) => prior.status === "pass" && prior.exitCode === 0 && prior.command === command;

// A rerun entry records the two commands it rests on, because its `command` has the files filled in and a later call cannot rebuild it.
const sameCommands = (config, entry) => entry.fullCommand === commandOf(config, "unitTestCmd") && entry.rerunTemplate === commandOf(config, "unitTestRerunCmd");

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

// ---- the rerun of the failed unit tests

// The test files that the fix answer for gate-unit names. A file that cannot be read or has another shape names none.
function namedTests(file) {
  try {
    const at = path.resolve(file);
    const answers = JSON.parse(stripBom(readPlain(at, at, Error).bytes.toString("utf8")));
    const tests = answers.find((a) => a.id === "gate-unit").failedTests;
    return Array.isArray(tests) && tests.every((t) => typeof t === "string") ? tests : [];
  } catch {
    return [];
  }
}

function trackedIn(repo, tree) {
  const out = runGit(repo, ["-C", repo, "--no-optional-locks", "ls-tree", "-r", "-z", "--name-only", tree]);
  if (out.error || out.status !== 0) throw new Refusal(`git ls-tree ${tree} failed`);
  return new Set(out.stdout.split("\0"));
}

// {command, mark} of a rerun, or null for the full suite. `mark` is what the gate entry records, and its `rerunOf` is the tree of the last full run. A fix round that committed nothing leaves the previous tree, so it runs the full suite.
function planRerun(repo, config, previous, tree, answers) {
  const template = commandOf(config, "unitTestRerunCmd");
  if (answers === undefined || template === null || !template.includes(PLACEHOLDER) || previous === null || previous.gates[0].status !== "fail") return null;
  const [unit] = previous.gates;
  const full = commandOf(config, "unitTestCmd");
  // A red run of another command says nothing of which tests the current one fails.
  if (!(unit.rerunOf === undefined ? unit.command === full : sameCommands(config, unit))) return null;
  const base = unit.rerunOf ?? previous.tree;
  if (previous.tree === tree || !documentsOnly(repo, base, tree)) return null;
  const named = namedTests(answers);
  if (named.length === 0) return null;
  // The log of a failed rerun holds only that run, so a file that passed it and that a later fix breaks again is named nowhere.
  const files = [...new Set([...(unit.failed ?? []), ...named])];
  const tracked = trackedIn(repo, tree);
  if (!files.every((f) => PLAIN_PATH.test(f) && tracked.has(f))) return null;
  const mark = { rerunOf: base, fullCommand: full, rerunTemplate: template, failed: files };
  return { command: template.replaceAll(PLACEHOLDER, () => files.join(" ")), mark };
}

// ---- the worktree of a check

// The second --force removes a locked worktree. git removes only a worktree it lists, so a failure here proves nothing.
const removeWorktree = (repo, dir) => runGit(repo, ["-C", repo, "worktree", "remove", "--force", "--force", dir]);

// No `git worktree prune`, because a prune drops the records of other worktrees. True when nothing is left at the path.
function dropWorktree(repo, dir) {
  removeWorktree(repo, dir);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // The return value says whether the folder is gone.
  }
  return lstatOrNull(dir) === null;
}

// A killed check leaves its worktree and git's record of it, so every call removes them here.
function openRunFolder(repo, run) {
  const left = path.join(runFolderOf(repo, run), CHECK_TREE);
  if (plainFolder(repo, left)) removeWorktree(repo, left);
  let driver;
  try {
    driver = runtimeDir("driver", repo);
  } catch (err) {
    throw new Refusal(`run folder: ${oneLine(err.message)}`);
  }
  const folder = path.join(driver, folderName(run));
  ensureFolder(folder);
  return folder;
}

// The commands run in a detached worktree of the tested commit, because the main checkout can hold the work of a person or of an implementer.
async function runInWorktree(repo, run, folder, commands, commit, tree, env, opts, st) {
  const dir = path.join(folder, CHECK_TREE);
  if (lstatOrNull(dir) !== null && !dropWorktree(repo, dir)) throw new Refusal(`${dir} cannot be removed`);
  // Set before the add, so the signal handler also removes what a stopped add left.
  st.cleanup = () => dropWorktree(repo, dir);
  const gates = [];
  let gone;
  try {
    // The doubled --force takes over a record, locked or not, whose folder is gone.
    const add = runGit(repo, ["-C", repo, "worktree", "add", "--force", "--force", "--detach", dir, commit]);
    if (add.error || add.status !== 0) throw new Refusal(`the worktree ${dir} cannot be made`);
    const end = Date.now() + (opts.deadlineMs ?? CHECK_MS);
    for (const [name, command] of commands) {
      gates.push(await runGate(name, command, env, dir, path.join(folder, `check-${name}.log`), st, opts, end));
      judgeAs(`the ${name} gate changed the check worktree`, dir, run, tree, commit);
    }
  } catch (err) {
    // A signal sent to the process group also fails the git call in flight, and the signal then decides the exit.
    await readSignals();
    throw err;
  } finally {
    gone = st.cleanup();
    st.cleanup = null;
  }
  if (!gone) throw new Refusal(`${dir} cannot be removed`);
  return gates;
}

// ---- the call

// A check takes no gate.lock and judges nothing of the main checkout, so it runs beside a build. It neither reads nor writes gates.json, so the final gate runs in full.
async function checkCall(repo, run, config, env, opts, st) {
  // Read once, so a fold during the check changes neither the commit, its tree nor its issues.
  const commit = verifyRef(repo, `refs/heads/${run}`);
  if (commit === null) throw new Refusal(`${run} has no local branch`);
  const tree = treeOf(repo, commit);
  const issues = foldedIssues(repo, config, commit);
  const commands = CHECKED.map((name) => [name, commandOf(config, COMMAND_KEY[name])]).filter(([, command]) => command !== null);
  const folder = openRunFolder(repo, run);
  const gates = commands.length === 0 ? [] : await runInWorktree(repo, run, folder, commands, commit, tree, env, opts, st);
  await readSignals();
  const text = `${JSON.stringify({ commit, tree, issues, gates })}\n`;
  writeAtomic(path.join(folder, "check.json"), text, Refusal);
  return { status: gates.some((g) => g.status === "fail") ? EXIT_FAIL : 0, stdout: text, stderr: "" };
}

async function gateCall(argv, opts, st) {
  const baseEnv = { ...process.env };
  const flags = parseFlags(argv);
  const run = flags.run;
  if (run === undefined) throw new Refusal("--run <branch> is required");
  if (!RUN_BRANCH.test(run)) throw new Refusal(`--run ${oneLine(run)} is not a run branch name`);
  const repo = resolveRepo(flags.repo);
  // Read here so a profile that cannot be read ends the call (exit 3) before any file; for a gate, the reading under the lock is the one that decides.
  const first = readConfig(repo);
  if (flags.check) return checkCall(repo, run, first, commandEnv(baseEnv, {}), opts, st);

  judge(repo, run);
  const folder = openRunFolder(repo, run);

  await takeLock(path.join(folder, "gate.lock"), st, opts);
  try {
    // The wait can last two hours, so the tree and HEAD are judged again, and the tree key is the one this call will run.
    judge(repo, run);
    const tree = treeOf(repo);
    // The first reading only made exit 3 come before any file; a waiting call may have been handed a new profile, so this reading decides.
    const config = readConfig(repo);
    let previous = readRunFile(repo, folder, "gates.json", validPrevious);
    // A mark that does not hold puts every pass of the file in doubt, because the passes beside it were kept on its word.
    const mark = previous?.gates[0].rerunOf;
    if (mark !== undefined && !documentsOnly(repo, mark, previous.tree)) previous = null;
    const commands = NAMES.map((name) => (name === "destination" ? null : commandOf(config, COMMAND_KEY[name])));
    let folded = null;
    const foldedOnce = () => (folded ??= foldedIssues(repo, config, `refs/heads/${run}`));
    // Read under the lock, because destination.js takes it to add a record. `command` holds each destination with its selectors, so a pass is reused only for the same ones.
    let plan = [];
    const destinationRuns = recordedRuns(repo, folder);
    // The range is read only when it can matter, so a repo with no testDestinations needs no origin branch.
    if (isObject(config.testDestinations) || destinationRuns.some((r) => r.status === "deferred")) {
      const issues = new Set(foldedOnce());
      refuseDropped(config, issues, destinationRuns);
      plan = destinationPlan(config, issues, destinationRuns);
      if (plan.length > 0) commands[3] = JSON.stringify(plan.map(({ name, dest, tests }) => [name, dest.cmd, tests]));
    }
    // Only a boolean true skips the suite, so a missing or doubtful options.json runs it.
    if (readRunFile(repo, folder, "options.json", (v) => isObject(v) && v.light === true) !== null) commands[2] = null;
    let deferE2e = false;
    if (commands[2] !== null) {
      // The skip tests each ui issue with a plan of its own, because the pooled plan holds a selector when only one of two issues has one, and the other would merge with no ui check. It tests for a selector and never for a pass, so a failing destination still ends the call with exit 1. The run's branch name does not matter, because its scope is the issues it folds.
      const ui = foldedOnce().filter((n) => isUi(folder, n));
      const quick = config.quickIssueGate === true && ui.every((n) => destinationPlan(config, new Set([n]), destinationRuns).length > 0);
      if (quick || ui.length === 0) commands[2] = null;
      else {
        // An open must-fix finding on this tree means another fix round, which throws this suite's result away. Only a finish.json that is usable and for this tree counts, so a doubtful file never skips a suite that would have run.
        const finish = readRunFile(repo, folder, "finish.json", validFinish);
        deferE2e = finish !== null && finish.tree === tree && openMustFix(finish.findings).length > 0;
      }
    }

    const rerun = commands[0] === null ? null : planRerun(repo, config, previous, tree, flags.answers);
    const verify = (label) => judgeAs(label, repo, run, tree);
    const gates = [];
    for (let i = 0; i < NAMES.length; i++) {
      const name = NAMES[i];
      const command = commands[i];
      const prior = previous?.gates[i];
      // A pass of a rerun is compared with its own command, so the two recorded commands are what a changed profile breaks.
      const rerunPass = name === "unit" && prior?.rerunOf !== undefined && sameCommands(config, prior);
      if (command === null) {
        gates.push({ name, command: null, status: "n/a", exitCode: null, log: null });
      } else if (previous !== null && (previous.tree === tree || rerun !== null) && reusable(prior, rerunPass ? prior.command : command)) {
        // A rerun keeps the passes of the tree before it, because only documents changed since.
        gates.push(prior);
      } else if (name === "e2e" && deferE2e) {
        gates.push({ name, command: null, status: "deferred", exitCode: null, log: null });
      } else {
        const env = commandEnv(baseEnv, name === "e2e" && isObject(config.e2eEnv) ? config.e2eEnv : {});
        const log = path.join(folder, `${name}.log`);
        if (name === "destination") gates.push(await runDestinations(plan, command, baseEnv, repo, folder, st, opts, verify));
        else if (name === "unit" && rerun !== null) gates.push({ ...(await runGate(name, rerun.command, env, repo, log, st, opts)), ...rerun.mark });
        else gates.push(await runGate(name, command, env, repo, log, st, opts));
        // A pass recorded for a tree the command changed would name a tree that was not tested, and the next gate would run on it.
        verify(`the ${name} gate changed the repo`);
      }
    }
    if (opts.beforeWrite) opts.beforeWrite();
    verify("before gates.json was written");
    const text = `${JSON.stringify({ tree, gates })}\n`;
    writeAtomic(path.join(folder, "gates.json"), text, Refusal);
    return { status: gates.some((g) => g.status === "fail") ? EXIT_FAIL : 0, stdout: text, stderr: "" };
  } finally {
    releaseLock(st);
  }
}

// `options` is for tests: pollMs shortens the wait, shell names a shell, deadlineMs shortens the time the destination commands or the commands of a check have, timeoutMs stands in for the limit of each destination command because a profile holds none under 60 seconds, onStart is called with {name, timeoutMs} before each destination command and each command of a check, and onWait, afterGuard and beforeWrite are called at the points a race is made in.
async function execute(argv, options = {}) {
  // `cleanup` removes the worktree of a check, and is null while the call holds none.
  const st = { child: null, lockFile: null, stopping: false, cleanup: null };
  const deadlineMs = Number.isSafeInteger(options.deadlineMs) && options.deadlineMs > 0 ? options.deadlineMs : undefined;
  const opts = {
    deadlineMs,
    // Fixed here, so the wait for the lock counts against it.
    deadline: Date.now() + (deadlineMs ?? DEADLINE_MS),
    onStart: options.onStart,
    timeoutMs: Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : undefined,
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
