"use strict";

const { runGit } = require("../../hooks/guard/profile.js");
const { readConfig } = require("../read-config.js");
const { oneLine } = require("../shared/text.js");
const { ProbeError, git, verifyRef, branchRef, runFolderOf, readRunFile, RUN_BRANCH } = require("./state.js");

const LIST = "untracked.json";
const SAVED = "refs/milestone-saved/";
// The heads another run can hold: issue/*, and milestone-<number> with or without a slug.
const BUILDER_HEAD = /^(?:issue\/.+|milestone-[1-9]\d*(?:-.*)?)$/;
// What a person can leave half done in this checkout, by the git-dir entry that says so. begin and ready stop on the first one found.
const UNFINISHED = [
  ["MERGE_HEAD", "merge"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["sequencer", "cherry-pick or revert"],
];

const lines = (text) => text.split(/\r?\n/);

// A git call whose exit code the caller reads itself.
function tryGit(repo, args, input) {
  process.env.GIT_OPTIONAL_LOCKS = "0";
  return runGit(repo, ["-C", repo, ...args], { input });
}

function must(repo, args, probe = `git ${args[0]}`, input) {
  const r = tryGit(repo, args, input);
  if (r.error || r.status !== 0) throw new ProbeError(probe, r.error ? r.error.message : lines(r.stderr || "")[0] || `exit ${r.status}`);
  return r.stdout;
}

// Tracked paths with a change in the index or the work tree. The flags, not the user's status settings, decide what is listed.
function trackedChanges(repo) {
  const out = git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--no-renames", "--ignore-submodules=untracked"], "git status");
  return out.split("\0").filter((entry) => entry !== "").map((entry) => entry.slice(3));
}

// -z keeps every name literal; --exclude-standard leaves ignored files out.
function untrackedFiles(repo) {
  return git(repo, ["ls-files", "-z", "--others", "--exclude-standard"], "git ls-files").split("\0").filter((name) => name !== "");
}

// True when a commit of origin..HEAD that the run branch lacks is held by another run's head, local or of origin: HEAD is then above that run, not this one. Two rev-list calls, with the heads over stdin so no list is cut by a command line.
function aboveAnotherRun(repo, run, originRef, tipRef) {
  const not = [...(originRef === null ? [] : [`^${originRef}`]), ...(tipRef === null ? [] : [`^${tipRef}`])];
  const revs = (tops) => must(repo, ["rev-list", "--stdin"], "git rev-list", [...tops, ...not, ""].join("\n")).split("\n").filter((l) => l !== "");
  const mine = revs(["HEAD"]);
  if (mine.length === 0) return false;
  const heads = [];
  for (const ref of git(repo, ["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/origin/"], "git for-each-ref").split("\n")) {
    const name = ref.startsWith("refs/heads/") ? ref.slice(11) : ref.startsWith("refs/remotes/origin/") ? ref.slice(20) : null;
    if (name !== null && name !== run && BUILDER_HEAD.test(name)) heads.push(ref);
  }
  if (heads.length === 0) return false;
  const theirs = new Set(revs(heads));
  return mine.some((c) => theirs.has(c));
}

function isAncestor(repo, a, b) {
  const r = tryGit(repo, ["merge-base", "--is-ancestor", a, b]);
  if (r.error || (r.status !== 0 && r.status !== 1)) throw new ProbeError("git merge-base", r.error ? r.error.message : lines(r.stderr || "")[0] || `exit ${r.status}`);
  return r.status === 0;
}

function currentBranch(repo) {
  const r = tryGit(repo, ["symbolic-ref", "-q", "HEAD"]);
  if (r.error || (r.status !== 0 && r.status !== 1)) throw new ProbeError("git symbolic-ref", r.error ? r.error.message : lines(r.stderr || "")[0] || `exit ${r.status}`);
  return r.status === 0 ? r.stdout.trim() : null;
}

// A detached commit that no ref holds would be lost by the next switch.
function keepCommit(repo, sha) {
  const holders = git(repo, ["for-each-ref", "--format=%(refname)", "--contains", sha], "git for-each-ref").trim();
  if (holders !== "") return null;
  const name = `${SAVED}${sha}`;
  must(repo, ["update-ref", name, sha, "0".repeat(sha.length)], "git update-ref");
  return name;
}

// Stashes the paths (tracked changes when paths is null) and checks that the stash took them: refs/stash moved and the status after no longer shows them.
function stash(repo, run, paths) {
  const before = verifyRef(repo, "refs/stash");
  const message = `milestone-saved: ${run}`;
  if (paths === null) {
    must(repo, ["stash", "push", "-m", message], "git stash");
  } else {
    // Each name is a literal pathspec, and the names go over stdin so no list is cut by the length of a command line.
    const input = paths.map((p) => `:(literal)${p}\0`).join("");
    must(repo, ["stash", "push", "--include-untracked", "-m", message, "--pathspec-from-file=-", "--pathspec-file-nul"], "git stash", input);
  }
  const moved = verifyRef(repo, "refs/stash") !== before;
  const left = paths === null ? trackedChanges(repo) : untrackedFiles(repo).filter((f) => paths.includes(f));
  if (!moved || left.length > 0) throw new ProbeError("git stash", `the stash did not take ${paths === null ? "the tracked changes" : "the untracked files"}`);
}

// Acts on the checkout only where a killed try leaves it, else keeps only a detached commit no ref holds.
function saveRun(repo, config, run) {
  const detachedAt = currentBranch(repo) === null ? verifyRef(repo, "HEAD") : null;
  const onRun = currentBranch(repo) === `refs/heads/${run}`;
  const tipRef = branchRef(repo, run);
  const tip = tipRef === null ? null : verifyRef(repo, tipRef);
  const origin = verifyRef(repo, `refs/remotes/origin/${config.integrationBranch}`);
  let acts = onRun;
  if (detachedAt !== null && tip !== null) {
    const onRunBranch = isAncestor(repo, tip, detachedAt) || (isAncestor(repo, detachedAt, tip) && !(origin !== null && isAncestor(repo, detachedAt, origin)));
    acts = onRunBranch && !aboveAnotherRun(repo, run, origin === null ? null : `refs/remotes/origin/${config.integrationBranch}`, tipRef);
  }
  const kept = [];
  if (detachedAt !== null) {
    const name = keepCommit(repo, detachedAt);
    if (name !== null) kept.push(name);
  }
  if (!acts) return { kept };

  let made = 0;
  if (trackedChanges(repo).length > 0) {
    stash(repo, run, null);
    made++;
  }
  const list = readRunFile(repo, runFolderOf(repo, run), LIST);
  if (Array.isArray(list) && list.every((n) => typeof n === "string")) {
    const had = new Set(list);
    const mine = untrackedFiles(repo).filter((f) => !had.has(f));
    if (mine.length > 0) {
      stash(repo, run, mine);
      made++;
    }
  }
  for (let i = made - 1; i >= 0; i--) kept.push(`stash@{${i}}`);
  return { kept };
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || !RUN_BRANCH.test(args.run)) return "--run needs a run branch: milestone-<number>[-slug] or issue/<n>[-slug]";
  return null;
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const config = readConfig(args.repo);
  try {
    return saveRun(args.repo, config, args.run);
  } catch (err) {
    if (err instanceof ProbeError) return { stop: err.message };
    throw err;
  }
}

module.exports = { run, saveRun, LIST, BUILDER_HEAD, UNFINISHED, tryGit, currentBranch, trackedChanges, untrackedFiles };
