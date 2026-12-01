"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const { runGit } = require("../hooks/guard/profile.js");
const { readConfig } = require("./read-config.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { RUN_BRANCH, readRunFile, readRunLog, trailerIssues, verifyRef } = require("./engine/state.js");

const EXIT_FAIL = 1;
const EXIT_REFUSED = 2;
const EXIT_PROFILE = 3;
// The main session's call has a timeout of 7200000 ms, so the wait for a live holder has none of its own.
const POLL_MS = 1000;
const KILL_GRACE_MS = 2000;
const DEFER_TO_CI = "github-ci";
const NAMES = ["unit", "preflight", "e2e"];
const COMMAND_KEY = { unit: "unitTestCmd", preflight: "preflightCmd", e2e: "e2eTestCmd" };
const STATUS = ["pass", "fail", "n/a"];
const FLAGS = ["run", "repo"];
const TREE = /^[0-9a-f]{40,64}$/;
// gitEnv of hooks/guard/profile.js is not exported: the same four variables.
const GIT_VARS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"];
// Windows has no O_NOFOLLOW; there the lstat before each open is the only check.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

class Refusal extends Error {}

const oneLine = (text) => String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, 300);
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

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

// The top folder of a work tree, as engine.js requires; its own check is not exported.
function resolveRepo(value) {
  const given = value ?? process.cwd();
  if (given === "") throw new Refusal("--repo needs a folder");
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(given));
  } catch {
    throw new Refusal(`--repo ${oneLine(given)} does not exist`);
  }
  const top = runGit(real, ["rev-parse", "--show-toplevel"]);
  let topReal = null;
  if (!top.error && top.status === 0) {
    try {
      topReal = fs.realpathSync.native(top.stdout.replace(/\r?\n$/, ""));
    } catch {
      topReal = null;
    }
  }
  if (topReal !== real) throw new Refusal(`--repo ${oneLine(given)} is not the top folder of a git work tree`);
  return real;
}

// ---- refusals

// symbolic-ref names the branch in full, where --abbrev-ref prints heads/<name> when a tag has the same name. A call that fails is a refusal, never a pass.
// With `tree`, HEAD^{tree} must also be that key: a gate that commits leaves the tree clean but not the one that was tested.
function judge(repo, run, tree = null) {
  const head = runGit(repo, ["-C", repo, "--no-optional-locks", "symbolic-ref", "-q", "HEAD"]);
  if (head.error || (head.status !== 0 && head.status !== 1)) throw new Refusal("git symbolic-ref HEAD failed");
  if (head.status !== 0 || head.stdout.replace(/\r?\n$/, "") !== `refs/heads/${run}`) throw new Refusal(`HEAD is not on ${run}`);
  const status = runGit(repo, ["-C", repo, "--no-optional-locks", "status", "--porcelain", "--untracked-files=no"]);
  if (status.error || status.status !== 0) throw new Refusal("git status failed");
  if (status.stdout !== "") throw new Refusal("the tree is not clean: commit or revert the tracked changes first");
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
  const found = new Set();
  for (const message of readRunLog(repo, config, `refs/heads/${run}`)) for (const n of trailerIssues(message)) found.add(n);
  return [...found].sort((a, b) => a - b);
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
  return line.slice("Labels:".length).replace(/^ /, "").split(", ").includes("ui");
}

// ---- the lock

// {kind: none | pid | unknown}. A holder creates the file before it writes its id, so a file with no id is held, not dead.
function readLock(file) {
  const st = lstatOrNull(file);
  if (st === null) return { kind: "none" };
  if (!st.isFile()) throw new Refusal(`${file} is not a regular file`);
  let text;
  try {
    text = readText(file);
  } catch (err) {
    if (err.code === "ENOENT") return { kind: "none" };
    throw new Refusal(`${file} cannot be read (${err.code || "error"})`);
  }
  const id = text.trim();
  if (/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) return { kind: "pid", pid: Number(id) };
  return { kind: "unknown" };
}

// EPERM is a live process of another user, and any other error is not proof of death.
function isLive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== "ESRCH";
  }
}

function tryCreate(file) {
  let fd;
  try {
    fd = fs.openSync(file, "wx");
  } catch (err) {
    if (err.code === "EEXIST") return false;
    throw new Refusal(`${file} cannot be created (${err.code || "error"})`);
  }
  try {
    fs.writeSync(fd, `${process.pid}\n`);
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw new Refusal(`${file} cannot be written (${err.code || "error"})`);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

// Only the call that holds the exclusive file beside the lock replaces a dead one, and it reads the lock again under it: two waiters that read the same dead id would otherwise each take it, or one would remove a lock a live call took in between. The section is synchronous, so a signal cannot stop it half done.
function replaceDead(file, opts) {
  const guard = `${file}.replace`;
  let fd;
  try {
    fd = fs.openSync(guard, "wx");
  } catch (err) {
    if (err.code === "EEXIST") return false;
    throw new Refusal(`${guard} cannot be created (${err.code || "error"})`);
  }
  try {
    fs.writeSync(fd, `${process.pid}\n`);
    fs.closeSync(fd);
    if (opts.afterGuard) opts.afterGuard();
    const now = readLock(file);
    if (now.kind === "none") return tryCreate(file);
    if (now.kind !== "pid" || isLive(now.pid)) return false;
    fs.rmSync(file);
    return tryCreate(file);
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

async function takeLock(file, st, opts) {
  for (;;) {
    if (tryCreate(file)) {
      st.lockFile = file;
      return;
    }
    const seen = readLock(file);
    if (seen.kind === "none") continue;
    if (seen.kind === "pid" && !isLive(seen.pid) && replaceDead(file, opts)) {
      st.lockFile = file;
      return;
    }
    if (opts.onWait) opts.onWait();
    await sleep(opts.pollMs);
  }
}

// A lock another call replaced is that call's, so this one goes only when it still names this process.
function releaseLock(st) {
  const file = st.lockFile;
  st.lockFile = null;
  if (file === null) return;
  try {
    const seen = readLock(file);
    if (seen.kind === "pid" && seen.pid === process.pid) fs.rmSync(file, { force: true });
  } catch {
    // A lock that cannot be read is left for its owner.
  }
}

// ---- running a gate

function commandEnv(base, extra) {
  const fold = (key) => (process.platform === "win32" ? key.toUpperCase() : key);
  const dropped = new Set(GIT_VARS.map(fold));
  const env = {};
  for (const [key, value] of Object.entries(base)) if (!dropped.has(fold(key))) env[key] = value;
  for (const [key, value] of Object.entries(extra)) {
    if (key !== "__proto__" && ["string", "number", "boolean"].includes(typeof value)) env[key] = String(value);
  }
  return env;
}

function killTree(child, signal) {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else process.kill(-child.pid, signal);
  } catch {
    // The group is already gone.
  }
}

// The child's stdout and stderr are the log file, opened without following a link, and its stdin is closed. A start that cannot happen, a signal and a spawn error are `fail` with no exit code.
function runGate(name, command, env, repo, folder, st, opts) {
  const log = path.join(folder, `${name}.log`);
  const entry = (status, exitCode) => ({ name, command, status, exitCode, log });
  let fd;
  try {
    const seen = lstatOrNull(log);
    if (seen !== null && !seen.isFile()) throw new Error("not a regular file");
    fd = fs.openSync(log, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NOFOLLOW, 0o666);
  } catch {
    return Promise.resolve(entry("fail", null));
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      fs.closeSync(fd);
      st.child = null;
      if (!st.stopping) resolve(entry(code === 0 ? "pass" : "fail", code));
    };
    let child;
    try {
      // A process group on POSIX, so a signal stops the shell and everything it started.
      child = spawn(command, { shell: opts.shell, cwd: repo, env, stdio: ["ignore", fd, fd], windowsHide: true, detached: process.platform !== "win32" });
    } catch {
      finish(null);
      return;
    }
    st.child = child;
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(typeof code === "number" ? code : null));
  });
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
  const config = readConfig(repo);

  judge(repo, run);
  let driver;
  try {
    driver = runtimeDir("driver", repo);
  } catch (err) {
    throw new Refusal(`run folder: ${oneLine(err.message)}`);
  }
  const folder = path.join(driver, run.replaceAll("/", "-"));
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
      const set = config[COMMAND_KEY[name]];
      if (typeof set !== "string" || set.trim() === "") return null;
      // contracts/driver.schema.json defines this value of preflightCmd as deferring to the pull request's own CI, so it is an unset key here and no other key has such a value.
      return name === "preflight" && set.trim() === DEFER_TO_CI ? null : set;
    });
    if (commands[2] !== null && !foldedIssues(repo, config, run).some((n) => isUi(folder, n))) commands[2] = null;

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
        gates.push(await runGate(name, command, env, repo, folder, st, opts));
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

module.exports = { main, execute, POLL_MS };

if (require.main === module) main(process.argv.slice(2));
