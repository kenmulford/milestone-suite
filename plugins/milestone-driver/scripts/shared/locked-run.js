"use strict";

// What gate.js and destination.js share to run a command under `gate.lock` of a run folder: the lock, the environment, the spawn and the kill of the process tree.

const fs = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");

const { gitEnv } = require("../../hooks/guard/profile.js");
const { pastRefusal, readPlain, writeAtomic } = require("./files.js");

const KILL_GRACE_MS = 2000;
const RENEW_ATTEMPTS = 100;
const RENEW_POLL_MS = 20;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// {kind: none | pid | unknown}. A lock holds `<pid>` or `<pid> <expires ms>`, and expires is null for a bare pid. An expiry is a 13-digit millisecond time, so a second number of any other length is a stray and the lock is held, not dead. A holder creates the file before it writes its id, so a file with no id is held, not dead.
function readLock(file) {
  // readPlain hands on no code, only the message of the fs error, which starts with it.
  const read = pastRefusal(
    () => readPlain(file, file, Error),
    (err) => /cannot be read: ([A-Z]+):/.exec(err.message)?.[1],
  );
  if (read === null) return { kind: "none" };
  const m = /^([1-9]\d*)(?: (\d{13}))?$/.exec(read.bytes.toString("utf8").trim());
  if (m !== null && Number.isSafeInteger(Number(m[1])) && (m[2] === undefined || Number.isSafeInteger(Number(m[2])))) {
    return { kind: "pid", pid: Number(m[1]), expires: m[2] === undefined ? null : Number(m[2]) };
  }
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

// A holder past its expiry is dead whoever holds its pid now: a worker killed by SIGKILL, the OOM killer or a reboot never releases what it held, and its pid may go to an unrelated process.
function holderDead({ pid, expires }) {
  return !isLive(pid) || (Number.isSafeInteger(expires) && Date.now() > expires);
}

function tryCreate(file, expires) {
  let fd;
  try {
    fd = pastRefusal(() => fs.openSync(file, "wx"));
  } catch (err) {
    if (err.code === "EEXIST") return false;
    throw new Error(`${file} cannot be created (${err.code || "error"})`);
  }
  try {
    fs.writeSync(fd, expires === undefined ? `${process.pid}\n` : `${process.pid} ${expires}\n`);
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw new Error(`${file} cannot be written (${err.code || "error"})`);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

// Runs `fn` while this call holds the exclusive file beside the lock, and returns undefined without running it when another call holds that file. The section is synchronous, so a signal cannot stop it half done.
function underGuard(file, opts, fn) {
  const guard = `${file}.replace`;
  let fd;
  try {
    fd = pastRefusal(() => fs.openSync(guard, "wx"));
  } catch (err) {
    if (err.code === "EEXIST") return undefined;
    throw new Error(`${guard} cannot be created (${err.code || "error"})`);
  }
  try {
    fs.writeSync(fd, `${process.pid}\n`);
    fs.closeSync(fd);
    if (opts.afterGuard) opts.afterGuard();
    return fn();
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

// Only the call that holds the exclusive file beside the lock replaces a dead one, and it reads the lock again under it: two waiters that read the same dead id would otherwise each take it, or one would remove a lock a live call took in between.
function replaceDead(file, opts) {
  return (
    underGuard(file, opts, () => {
      const now = readLock(file);
      if (now.kind === "none") return tryCreate(file, opts.expires);
      if (now.kind !== "pid" || !holderDead(now)) return false;
      fs.rmSync(file);
      return tryCreate(file, opts.expires);
    }) === true
  );
}

async function takeLock(file, st, opts) {
  for (;;) {
    if (tryCreate(file, opts.expires)) {
      st.lockFile = file;
      return;
    }
    const seen = readLock(file);
    if (seen.kind === "none") continue;
    if (seen.kind === "pid" && holderDead(seen) && replaceDead(file, opts)) {
      st.lockFile = file;
      return;
    }
    if (opts.onWait) opts.onWait();
    await sleep(opts.pollMs);
  }
}

// A holder that lives on past the expiry it wrote moves the expiry out under the file of the replacement, so no call replaces the lock between the read and the write. A lock another call replaced is that call's and is left alone, and true says this process still holds it. A call inside the replacement is waited out, because its section is short.
async function renewLock(st, expires) {
  const file = st.lockFile;
  if (file === null) return false;
  for (let attempt = 0; attempt < RENEW_ATTEMPTS; attempt++) {
    const out = underGuard(file, {}, () => {
      const seen = readLock(file);
      if (seen.kind !== "pid" || seen.pid !== process.pid) return false;
      writeAtomic(file, `${process.pid} ${expires}\n`, Error);
      return true;
    });
    if (out !== undefined) return out;
    await sleep(RENEW_POLL_MS);
  }
  return false;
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

// Resolves {code, timedOut} when the command ends. A start that cannot happen, a signal and a spawn error give no code. A command that outlasts `timeoutMs`, when one is given, is killed with its children. `st.child` holds the child for the signal handler, and once `st.stopping` is set nothing resolves, because the handler ends the process.
function runChild(command, options, st, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let closed = false;
    let swept = false;
    let timedOut = false;
    let code = null;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      st.child = null;
      if (!st.stopping) resolve({ code, timedOut });
    };
    const closing = (value) => {
      if (closed) return;
      closed = true;
      code = value;
      // A command that outlasts its timeout ends after the kill of its group, so a child that ignored SIGTERM does not outlive the lock.
      if (!timedOut || swept) finish();
    };
    let child;
    try {
      child = spawnCommand(command, options);
    } catch {
      closing(null);
      return;
    }
    st.child = child;
    child.on("error", () => closing(null));
    child.on("close", (value) => closing(typeof value === "number" ? value : null));
    if (timeoutMs === undefined) return;
    timer = setTimeout(() => {
      timedOut = true;
      killTree(child, "SIGTERM");
      timer = setTimeout(() => {
        killTree(child, "SIGKILL");
        swept = true;
        if (closed) finish();
      }, KILL_GRACE_MS);
    }, timeoutMs);
  });
}

module.exports = { sleep, takeLock, renewLock, releaseLock, readLock, holderDead, commandEnv, killTree, spawnCommand, runChild, isLive, KILL_GRACE_MS };
