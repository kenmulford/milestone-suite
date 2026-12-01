"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../../hooks/guard/profile.js");
const { readConfig } = require("../read-config.js");
const { runtimeDir } = require("../../contracts/runtime-dir.js");
const { ProbeError, git, verifyRef, resolveTarget, loadIssues, runBranchName, hasOpenPullRequest, ghJson, commitMessages, trailerIssues, readRunLog, runFolderOf } = require("./state.js");
const { saveRun, LIST, BUILDER_HEAD, oneLine, tryGit, trackedChanges, untrackedFiles, lstatOrNull } = require("./save.js");

const EXCLUDE_LINE = ".claude/worktrees/";
const PR_LIMIT = 1000;
const ISSUE_HEAD = /^issue\/([1-9]\d*)(?:-.*)?$/;
// Operations that leave a marker in the git folder while they wait for the person.
const UNFINISHED = [["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"], ["sequencer", "cherry-pick or revert"]];

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const firstLine = (r) => oneLine((r.error ? r.error.message : (r.stderr || "").split(/\r?\n/)[0]) || `exit ${r.status}`);

function unfinishedOperation(repo) {
  const dir = git(repo, ["rev-parse", "--absolute-git-dir"]).replace(/\r?\n$/, "");
  const found = UNFINISHED.find(([marker]) => lstatOrNull(path.join(dir, marker)) !== null);
  return found === undefined ? null : found[1];
}

const realOrSame = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

// A linked worktree has a git dir of its own below the common one.
function isLinkedWorktree(repo) {
  const own = git(repo, ["rev-parse", "--path-format=absolute", "--absolute-git-dir"]).replace(/\r?\n$/, "");
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).replace(/\r?\n$/, "");
  return realOrSame(own) !== realOrSame(common);
}

const STOP_MAX = 300;

// The stop line holds whole names only: the list is cut where the next name would pass 300 characters, and says how many it left out.
function trackedStop(changed) {
  const names = changed.map((n) => oneLine(n));
  const head = `tracked changes remain, so commit or stash them first (${names.length} files): `;
  const room = STOP_MAX - head.length - ` and ${names.length} more`.length;
  const shown = [];
  let used = 0;
  for (const name of names) {
    const next = used + (shown.length === 0 ? 0 : 2) + name.length;
    if (next > room) break;
    shown.push(name);
    used = next;
  }
  const left = names.length - shown.length;
  return `${head}${shown.join(", ")}${left === 0 ? "" : `${shown.length === 0 ? "" : " "}and ${left} more`}`;
}

function fetchOrigin(repo) {
  const had = Object.hasOwn(process.env, "GIT_TERMINAL_PROMPT");
  const saved = process.env.GIT_TERMINAL_PROMPT;
  // A credential prompt would hold an unattended run. No prune: it could drop the only ref of a commit.
  process.env.GIT_TERMINAL_PROMPT = "0";
  try {
    return tryGit(repo, ["-c", "fetch.prune=false", "-c", "fetch.pruneTags=false", "fetch", "--no-prune", "origin"]);
  } finally {
    if (had) process.env.GIT_TERMINAL_PROMPT = saved;
    else delete process.env.GIT_TERMINAL_PROMPT;
  }
}

// Heads of merged pull requests into the integration branch that are not from a fork, of any run: a merged head is not a builder.
function mergedHeads(repo, config) {
  const probe = "gh pr list";
  const args = ["pr", "list", "--state", "merged", "--base", config.integrationBranch, "--limit", String(PR_LIMIT), "--json", "number,headRefName,isCrossRepository,mergedAt,body"];
  const rows = ghJson(repo, args, (v) => Array.isArray(v) && v.every((p) => isObject(p) && typeof p.headRefName === "string" && typeof p.isCrossRepository === "boolean"), probe);
  if (rows.length >= PR_LIMIT) throw new ProbeError(probe, `${rows.length} merged pull requests came back, so the list may be cut`);
  return new Set(rows.filter((p) => !p.isCrossRepository).map((p) => p.headRefName));
}

function openPullRequests(repo, config) {
  const probe = "gh pr list";
  const args = ["pr", "list", "--state", "open", "--base", config.integrationBranch, "--limit", String(PR_LIMIT), "--json", "number,headRefName,isCrossRepository,body"];
  const rows = ghJson(repo, args, (v) => Array.isArray(v) && v.every((p) => isObject(p) && Number.isSafeInteger(p.number) && typeof p.headRefName === "string" && typeof p.isCrossRepository === "boolean" && (p.body === null || typeof p.body === "string")), probe);
  if (rows.length >= PR_LIMIT) throw new ProbeError(probe, `${rows.length} open pull requests came back, so the list may be cut`);
  return rows.filter((p) => !p.isCrossRepository);
}

// The stop line when another head or pull request builds an issue of the list; null when none does.
function otherBuilder(repo, config, runBranch, list) {
  const inList = new Set(list);
  const origin = `refs/remotes/origin/${config.integrationBranch}`;
  const merged = mergedHeads(repo, config);
  const heads = [];
  for (const row of git(repo, ["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/origin/"], "git for-each-ref").split("\n")) {
    const name = row.startsWith("refs/heads/") ? row.slice(11) : row.startsWith("refs/remotes/origin/") ? row.slice(20) : null;
    if (name !== null && name !== runBranch && BUILDER_HEAD.test(name) && !merged.has(name)) heads.push({ name, ref: row });
  }
  for (const { name, ref } of heads) {
    const m = ISSUE_HEAD.exec(name);
    const holdsCommit = Number(git(repo, ["rev-list", "--count", `${origin}..${ref}`, "--"], "git rev-list").trim()) > 0;
    if (m !== null && inList.has(Number(m[1])) && holdsCommit) return `${name} already holds a commit for #${m[1]}, so two builders would build it`;
    for (const message of readRunLog(repo, config, ref)) {
      for (const n of trailerIssues(message)) if (inList.has(n)) return `${name} holds a commit with the trailer of #${n}, so two builders would build it`;
    }
  }
  for (const pr of openPullRequests(repo, config)) {
    const name = pr.headRefName;
    if (name === runBranch || !BUILDER_HEAD.test(name)) continue;
    const m = ISSUE_HEAD.exec(name);
    if (m !== null && inList.has(Number(m[1]))) return `pull request #${pr.number} of ${oneLine(name)} is open for #${m[1]}, so two builders would build it`;
    const found = trailerIssues(pr.body ?? "");
    for (const message of commitMessages(repo, pr.number)) for (const n of trailerIssues(message)) found.add(n);
    for (const n of found) if (inList.has(n)) return `pull request #${pr.number} of ${oneLine(name)} names #${n}, so two builders would build it`;
  }
  return null;
}

function excludeFile(repo) {
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).replace(/\r?\n$/, "");
  return { dir: path.join(common, "info"), file: path.join(common, "info", "exclude") };
}

// null when the file may be written, else the stop line. A link is never followed.
function excludeProblem(repo) {
  const { dir, file } = excludeFile(repo);
  const dirStat = lstatOrNull(dir);
  if (dirStat !== null && (dirStat.isSymbolicLink() || !dirStat.isDirectory())) return `${oneLine(dir)} is not a plain folder, so ${EXCLUDE_LINE} cannot be added to it`;
  const st = lstatOrNull(file);
  if (st !== null && (st.isSymbolicLink() || !st.isFile())) return `${oneLine(file)} is a link or not a regular file, so ${EXCLUDE_LINE} cannot be added to it`;
  return null;
}

// Appends the line once and leaves every other byte as it was.
function addExclude(repo) {
  const { dir, file } = excludeFile(repo);
  fs.mkdirSync(dir, { recursive: true });
  const text = lstatOrNull(file) === null ? "" : fs.readFileSync(file, "utf8");
  if (text.split(/\r?\n/).includes(EXCLUDE_LINE)) return;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lead = text === "" || text.endsWith("\n") ? "" : eol;
  fs.appendFileSync(file, `${lead}${EXCLUDE_LINE}${eol}`);
}

function writeBeside(file, text) {
  const st = lstatOrNull(file);
  if (st !== null && (st.isSymbolicLink() || !st.isFile())) throw new ProbeError("run folder", `${oneLine(file)} is a link or not a regular file`);
  const beside = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(beside, text, { flag: "wx" });
    fs.renameSync(beside, file);
  } catch (err) {
    fs.rmSync(beside, { force: true });
    throw new ProbeError("run folder", `${oneLine(file)} cannot be written (${err.code || "error"})`);
  }
}

// Made under runtimeDir, which refuses a folder with a tracked file or a link in it.
function makeRunFolder(repo, run) {
  let driver;
  try {
    driver = runtimeDir("driver", repo);
  } catch (err) {
    throw new ProbeError("run folder", err.message);
  }
  const folder = path.join(driver, run.replaceAll("/", "-"));
  const st = lstatOrNull(folder);
  if (st === null) fs.mkdirSync(folder);
  else if (st.isSymbolicLink() || !st.isDirectory()) throw new ProbeError("run folder", `${oneLine(folder)} is not a plain folder`);
  return folder;
}

function updateRef(repo, ref, next, expected, run) {
  const r = tryGit(repo, ["update-ref", ref, next, expected]);
  if (r.error || r.status !== 0) throw new ProbeError("git update-ref", `${oneLine(run)} changed while begin ran (${firstLine(r)})`);
}

function checkedOutElsewhere(repo, ref) {
  return git(repo, ["worktree", "list", "--porcelain", "-z"], "git worktree list").split("\0").includes(`branch ${ref}`);
}

// The checkout's state after the switch decides, because a post-checkout hook can fail after git switched.
function switchTo(repo, integ) {
  const headNow = () => {
    const r = tryGit(repo, ["symbolic-ref", "-q", "HEAD"]);
    return r.status === 0 ? r.stdout.trim() : null;
  };
  if (headNow() === `refs/heads/${integ}`) return;
  const exists = verifyRef(repo, `refs/heads/${integ}`) !== null;
  const r = tryGit(repo, exists ? ["checkout", integ, "--"] : ["checkout", "-b", integ, `refs/remotes/origin/${integ}`, "--"]);
  if (headNow() !== `refs/heads/${integ}`) throw new ProbeError("git checkout", `cannot switch to ${oneLine(integ)} (${firstLine(r)})`);
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "milestone", "issue"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  const given = ["milestone", "issue"].filter((k) => args[k] !== undefined);
  if (given.length !== 1) return "begin takes exactly one of --milestone <number or exact title> or --issue <n>";
  if (given[0] === "milestone" && (typeof args.milestone !== "string" || args.milestone === "")) return "--milestone needs a number or an exact title";
  if (given[0] === "issue" && !/^[1-9]\d*$/.test(String(args.issue))) return "--issue needs an issue number";
  return null;
}

// Order: usage, profile, the run branch's name, save, tracked changes, fetch, the other builders, then the moves. A stop before the moves leaves every branch and HEAD as they were.
function begin(repo, config, args) {
  const target = args.issue !== undefined ? { issue: args.issue } : { milestone: args.milestone };
  const t = resolveTarget(repo, target);
  const list = loadIssues(repo, t).filter((i) => i.state === "open").map((i) => i.number);
  const runBranch = runBranchName(repo, config, target);
  const integ = config.integrationBranch;
  const origin = `refs/remotes/origin/${integ}`;

  // Switching to the integration branch there would fail, or leave the main checkout where it was.
  if (isLinkedWorktree(repo)) return { stop: "--repo is a linked worktree, so run begin in the main checkout" };
  saveRun(repo, config, runBranch);
  const unfinished = unfinishedOperation(repo);
  if (unfinished !== null) return { stop: `a ${unfinished} is unfinished in this checkout, so finish or abort it first` };
  const changed = trackedChanges(repo);
  if (changed.length > 0) return { stop: trackedStop(changed) };
  const present = untrackedFiles(repo);

  const fetched = fetchOrigin(repo);
  if (fetched.error || fetched.status !== 0) return { stop: `fetch failed: ${firstLine(fetched)}` };
  const originSha = verifyRef(repo, origin);
  if (originSha === null) return { stop: `${origin} is missing after the fetch` };

  const other = otherBuilder(repo, config, runBranch, list);
  if (other !== null) return { stop: other };
  const problem = excludeProblem(repo);
  if (problem !== null) return { stop: problem };

  const ahead = (ref) => Number(git(repo, ["rev-list", "--count", `${origin}..${ref}`, "--"], "git rev-list").trim()) > 0;
  const local = verifyRef(repo, `refs/heads/${runBranch}`);
  const remote = verifyRef(repo, `refs/remotes/origin/${runBranch}`);
  const recutCandidate = local !== null && local !== originSha && !ahead(`refs/heads/${runBranch}`) && !(remote !== null && ahead(`refs/remotes/origin/${runBranch}`));
  const hasPr = recutCandidate && hasOpenPullRequest(repo, config, runBranch);

  const folder = makeRunFolder(repo, runBranch);
  writeBeside(path.join(folder, LIST), `${JSON.stringify(present)}\n`);

  switchTo(repo, integ);
  // A fast-forward that cannot be done leaves the branch as it is.
  tryGit(repo, ["merge", "--ff-only", origin]);

  const ref = `refs/heads/${runBranch}`;
  const zero = "0".repeat(originSha.length);
  let action = "attached";
  if (local === null) {
    if (remote !== null) updateRef(repo, ref, remote, zero, runBranch);
    else {
      updateRef(repo, ref, originSha, zero, runBranch);
      action = "cut";
    }
  } else if (recutCandidate && !hasPr && !checkedOutElsewhere(repo, ref)) {
    updateRef(repo, ref, originSha, local, runBranch);
    action = "recut";
  }
  addExclude(repo);
  return { runBranch, runFolder: runFolderOf(repo, runBranch), action };
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const config = readConfig(args.repo);
  try {
    return begin(args.repo, config, args);
  } catch (err) {
    if (err instanceof ProbeError) return { stop: err.message };
    throw err;
  }
}

module.exports = { run };
