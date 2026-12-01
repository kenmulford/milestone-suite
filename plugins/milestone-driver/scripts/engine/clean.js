"use strict";

// engine.js clean --repo <dir>: lists what a run left behind and releases this session's run lock. It removes no worktree, stash, ref or branch.

const fs = require("node:fs");

const { git, readLock, lockPath, lockGuardPath } = require("./state.js");
const { oneLine } = require("./save.js");

const BOOLEAN = [];
const lines = (text) => text.split(/\r?\n/);
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// Every linked worktree, folded or not: the first block of the list is the main checkout, which is never listed.
function listWorktrees(repo) {
  const blocks = [];
  let block = [];
  for (const field of git(repo, ["worktree", "list", "--porcelain", "-z"], "git worktree list").split("\0")) {
    if (field === "") {
      if (block.length > 0) blocks.push(block);
      block = [];
    } else block.push(field);
  }
  if (block.length > 0) blocks.push(block);
  const found = [];
  for (const fields of blocks.slice(1)) {
    const own = fields.find((f) => f.startsWith("worktree "));
    if (own === undefined) continue;
    found.push({ name: own.slice(9), sha: (fields.find((f) => f.startsWith("HEAD ")) ?? "HEAD ").slice(5) });
  }
  return found.sort(byName);
}

// %gd prints a date instead of the index when log.date is set, so a stash is named by its place in the list.
function listStashes(repo) {
  return lines(git(repo, ["-c", "log.showSignature=false", "stash", "list", "--format=%H"], "git stash list"))
    .filter((sha) => sha !== "")
    .map((sha, index) => ({ name: `stash@{${index}}`, sha }));
}

function listSavedRefs(repo) {
  const found = [];
  for (const line of lines(git(repo, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/milestone-saved/"], "git for-each-ref"))) {
    const at = line.indexOf(" ");
    if (at > 0) found.push({ name: line.slice(at + 1), sha: line.slice(0, at) });
  }
  return found.sort(byName);
}

// CLAUDE_PID is read as takeLock reads it: a positive safe integer in plain digits, else this session has no id.
function ownPid() {
  const text = process.env.CLAUDE_PID;
  if (typeof text !== "string" || !/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) return null;
  return Number(text);
}

// The lock goes only while this process holds the file beside it that takeLock holds to replace a lock, and only after the lock is read again there. takeLock creates a lock without that file only when none exists, so a session that took the lock between the first read and the guard shows in the second read, and none can replace it before the unlink. A guard that exists means another session is replacing the lock, so the lock stays. hooks.afterRead and hooks.afterGuard let a test act inside the two windows.
function release(repo, pid, hooks = {}) {
  let file;
  let guard;
  try {
    file = lockPath(repo);
    guard = lockGuardPath(repo);
  } catch {
    return { lock: "kept", failed: true };
  }
  let first;
  try {
    first = readLock(repo);
  } catch {
    return { lock: "kept", failed: true };
  }
  if (first === null) return { lock: "none", failed: false };
  if (pid === null || first.pid !== pid) return { lock: "kept", failed: false };
  if (hooks.afterRead) hooks.afterRead();
  try {
    fs.writeFileSync(guard, `${process.pid}\n`, { flag: "wx" });
  } catch (err) {
    return { lock: "kept", failed: err.code !== "EEXIST" };
  }
  try {
    if (hooks.afterGuard) hooks.afterGuard();
    let now;
    try {
      now = readLock(repo);
    } catch {
      return { lock: "kept", failed: true };
    }
    if (now === null) return { lock: "none", failed: false };
    if (now.pid !== pid) return { lock: "kept", failed: false };
    try {
      fs.unlinkSync(file);
    } catch (err) {
      return err.code === "ENOENT" ? { lock: "none", failed: false } : { lock: "kept", failed: true };
    }
    return { lock: "removed", failed: false };
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.repo !== "string" || args.repo === "") return "--repo <dir> is required";
  return null;
}

// A probe that fails is named and the others still run, because the line is a result and the lock release does not wait for the lists.
function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const repo = args.repo;
  try {
    git(repo, ["rev-parse", "--git-common-dir"], "git rev-parse");
  } catch (err) {
    return { stop: err.message };
  }
  const failed = [];
  const probe = (name, fn) => {
    try {
      return fn(repo);
    } catch {
      failed.push(name);
      return [];
    }
  };
  const left = {
    worktrees: probe("worktrees", listWorktrees),
    stashes: probe("stashes", listStashes),
    savedRefs: probe("savedRefs", listSavedRefs),
  };
  let outcome;
  try {
    outcome = release(repo, ownPid());
  } catch {
    outcome = { lock: "kept", failed: true };
  }
  if (outcome.failed) failed.push("lock");
  return { left, lock: outcome.lock, failed };
}

function main(argv) {
  const flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--repo" && i + 1 < argv.length) flags.repo = argv[++i];
    else flags._.push(argv[i]);
  }
  const result = run(flags);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = Object.hasOwn(result, "error") ? 2 : Object.hasOwn(result, "stop") ? 1 : 0;
}

module.exports = { BOOLEAN, run, release };

if (require.main === module) main(process.argv.slice(2));
