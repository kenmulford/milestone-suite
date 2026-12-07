"use strict";

// What gate.js and destination.js share to run a command under `gate.lock` of a run folder: the lock, the environment, the spawn and the kill of the process tree.

const fs = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");

const { gitEnv } = require("../../hooks/guard/profile.js");
const { NOFOLLOW, lstatOrNull } = require("./files.js");

const KILL_GRACE_MS = 2000;

class Refusal extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readText(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
  try {
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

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

function commandEnv(base, extra) {
  const env = gitEnv({}, base);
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

// The child's stdout and stderr are `fd` and its stdin is closed. A process group on POSIX, so a signal stops the shell and everything it started.
function spawnCommand(command, { shell, cwd, env, fd }) {
  return spawn(command, { shell, cwd, env, stdio: ["ignore", fd, fd], windowsHide: true, detached: process.platform !== "win32" });
}

module.exports = { takeLock, releaseLock, readLock, commandEnv, killTree, spawnCommand, isLive, KILL_GRACE_MS };
