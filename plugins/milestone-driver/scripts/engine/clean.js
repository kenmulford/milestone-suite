"use strict";

// engine.js clean --repo <dir> [--run <branch>]: lists what a run left behind, lists as unmerged the issues whose trailer sits on the local run branch above origin/<integrationBranch>, puts a checkout that is detached at the run branch tip back on the integration branch, and releases this session's run lock. It removes no worktree, stash, ref or branch.

const fs = require("node:fs");

const { oneLine } = require("../shared/text.js");
const { readConfig } = require("../read-config.js");
const { tryGit, currentBranch, trackedChanges } = require("./save.js");
const { git, verifyRef, readRunLog, issuesOf, readLock, lockPath, lockGuardPath, ownPid, byName, worktreeBlocks, listStashes, listSavedRefs, RUN_BRANCH } = require("./state.js");

const BOOLEAN = [];

// Every linked worktree, folded or not.
function listWorktrees(repo) {
  const found = [];
  for (const fields of worktreeBlocks(repo)) {
    const own = fields.find((f) => f.startsWith("worktree "));
    if (own === undefined) continue;
    found.push({ name: own.slice(9), sha: (fields.find((f) => f.startsWith("HEAD ")) ?? "HEAD ").slice(5) });
  }
  return found.sort(byName);
}

const sortedSavedRefs = (repo) => listSavedRefs(repo).sort(byName);

// Trailer issues of the local run branch above origin/<integrationBranch>; a remote-tracking branch alone is no run branch. Any throw is the caller's failed probe.
function unmergedIssues(repo, branch) {
  const config = readConfig(repo);
  const ref = `refs/heads/${branch}`;
  if (verifyRef(repo, ref) === null) return [];
  return [...issuesOf(readRunLog(repo, config, ref))].sort((a, b) => a - b);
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

// begin leaves HEAD detached at the run branch tip and save acts on such a checkout, so an end that skips steps 8 and 15 would let the next begin stash a person's edits made there. A tracked change, or a HEAD anywhere else, is left alone. The state after the switch decides, as begin's switchTo does, because a post-checkout hook can fail after git switched.
function reattach(repo, run) {
  const tip = verifyRef(repo, `refs/heads/${run}`);
  if (tip === null || verifyRef(repo, "HEAD") !== tip) return;
  if (currentBranch(repo) !== null || trackedChanges(repo).length > 0) return;
  const integ = readConfig(repo).integrationBranch;
  tryGit(repo, ["checkout", integ, "--"]);
  if (currentBranch(repo) !== `refs/heads/${integ}`) throw new Error(`cannot switch to ${oneLine(integ)}`);
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.repo !== "string" || args.repo === "") return "--repo <dir> is required";
  if (Object.hasOwn(args, "run") && (typeof args.run !== "string" || !RUN_BRANCH.test(args.run))) return "--run needs a run branch: milestone-<number>[-slug] or issue/<n>[-slug]";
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
    savedRefs: probe("savedRefs", sortedSavedRefs),
  };
  // A call without --run reads no profile, as before.
  const unmerged = args.run === undefined ? [] : probe("unmerged", () => unmergedIssues(repo, args.run));
  if (args.run !== undefined) probe("checkout", () => reattach(repo, args.run));
  let outcome;
  try {
    outcome = release(repo, ownPid());
  } catch {
    outcome = { lock: "kept", failed: true };
  }
  if (outcome.failed) failed.push("lock");
  return { left, unmerged, lock: outcome.lock, failed };
}

module.exports = { BOOLEAN, run, release };
