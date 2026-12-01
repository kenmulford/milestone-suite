"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { ProbeError, trailerIssues } = require("./state.js");

// One more than the widest build (8), so a fold that loses to every other writer once still lands.
const ATTEMPTS = 10;
const RUN_BRANCH = /^(?:milestone-.+|issue\/.+)$/s;
// Control characters and whitespace, git's own forbidden characters, `..`, `@{` and a leading `-`: a name with one never reaches a git call.
const UNSAFE_NAME = /[\u0000- \u007f~^:?*[\\]|\.\.|@\{|^-/;
// gitEnv of hooks/guard/profile.js is not exported, so the same four variables are dropped here: a hook's or a shell's repo variables would point git elsewhere.
const DROPPED = ["GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS", "GIT_DIR", "GIT_WORK_TREE"];
// Explicit classes, not \s: the message is held as latin1 bytes, where \s matches the byte A0 inside a UTF-8 character.
const BLANK = /^[ \t\r]*$/;
const KEY_VALUE = /^[A-Za-z][A-Za-z0-9-]*:[ \t]+[^ \t\r]/;
const HEX = /^[0-9a-f]{40,64}$/;

const oneLine = (text) => String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, 300);
const text = (v) => (Buffer.isBuffer(v) ? v.toString("utf8") : typeof v === "string" ? v : "");
const firstLine = (s) => s.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";

function gitEnv(extra) {
  const key = (k) => (process.platform === "win32" ? k.toUpperCase() : k);
  const dropped = new Set(DROPPED.map(key));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!dropped.has(key(k))) env[k] = v;
  env.GIT_OPTIONAL_LOCKS = "0";
  return Object.assign(env, extra);
}

// The injected runner replaces spawnSync and nothing else: the same cwd, environment and limits reach it.
function start(ctx, args, { input, env } = {}) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = ctx.spawn("git", args, { cwd: ctx.repo, env: gitEnv(env), input, maxBuffer: Infinity, windowsHide: true });
  if (r.error) throw new ProbeError(`git ${args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? ""}`.trim(), r.error.message);
  return { status: r.status, bytes: r.stdout, out: text(r.stdout), err: text(r.stderr) };
}

function must(ctx, args, probe, o) {
  const r = start(ctx, args, o);
  if (r.status !== 0) throw new ProbeError(probe, firstLine(r.err) || `exit ${r.status}`);
  return r;
}

// The sha a full ref names as a commit, or null when it names none.
function verify(ctx, ref) {
  const r = start(ctx, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (r.status !== 0 && r.status !== 1) throw new ProbeError(`git rev-parse ${ref}`, firstLine(r.err) || `exit ${r.status}`);
  return r.status === 0 ? r.out.trim() : null;
}

// The ref that moves must be the ref that was read: the pattern also matches refs below it, and rev-parse resolves a letter-case variant on a case-folding volume, so only the row whose name equals `ref` byte for byte counts.
function branchRow(ctx, ref) {
  const listed = must(ctx, ["for-each-ref", "--format=%(refname)%00%(symref)", ref], "git for-each-ref").out;
  for (const row of listed.split("\n")) {
    const [name, symref = ""] = row.split("\0");
    if (name === ref) return { symref };
  }
  return null;
}

const readOrNull = (file) => {
  try {
    return fs.readFileSync(file, "utf8").replace(/\r?\n$/, "");
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return null;
    throw new ProbeError("worktree state", `${file}: ${err.code ?? err.message}`);
  }
};

// git lists a worktree that is in a rebase as detached, so each git dir (the main one and every linked one, a prunable worktree's included) is asked what it is rebasing.
function checkedOut(ctx, ref) {
  const list = must(ctx, ["worktree", "list", "--porcelain", "-z"], "git worktree list");
  if (list.out.split("\0").includes(`branch ${ref}`)) return true;
  const common = must(ctx, ["rev-parse", "--path-format=absolute", "--git-common-dir"], "git rev-parse").out.replace(/\r?\n$/, "");
  const dirs = [common];
  try {
    for (const name of fs.readdirSync(path.join(common, "worktrees"))) dirs.push(path.join(common, "worktrees", name));
  } catch (err) {
    if (err.code !== "ENOENT" && err.code !== "ENOTDIR") throw new ProbeError("worktree state", String(err.code ?? err.message));
  }
  return dirs.some((dir) => ["rebase-merge", "rebase-apply"].some((sub) => readOrNull(path.join(dir, sub, "head-name")) === ref));
}

function branchProblem(branch) {
  if (typeof branch !== "string" || !RUN_BRANCH.test(branch)) return "the run branch must be milestone-* or issue/*";
  if (UNSAFE_NAME.test(branch)) return "the run branch name is not a safe ref name";
  return null;
}

// Every Issue: # line goes, wherever it stands, and one Issue: #<n> stands last: in the last paragraph when that paragraph is trailers and not the subject, else as a paragraph of its own.
function foldedMessage(message, issue) {
  const input = message.split("\n");
  const kept = [];
  for (let i = 0; i < input.length; i++) {
    if (input[i].startsWith("Issue: #")) {
      if (i + 1 < input.length && BLANK.test(input[i + 1]) && (kept.length === 0 || BLANK.test(kept[kept.length - 1]))) i++;
      continue;
    }
    kept.push(input[i]);
  }
  while (kept.length > 0 && BLANK.test(kept[kept.length - 1])) kept.pop();
  while (kept.length > 0 && BLANK.test(kept[0])) kept.shift();
  if (kept.length === 0) kept.push(`Fold of #${issue}`);
  const trailers = KEY_VALUE.test(kept[kept.length - 1]) && kept.some((l) => BLANK.test(l));
  return `${[...kept, ...(trailers ? [] : [""]), `Issue: #${issue}`].join("\n")}\n`;
}

// merge-tree --write-tree -z prints `<tree>\0` and then each conflicted file name, NUL-ended.
function mergeTree(ctx, tip, head) {
  const r = start(ctx, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", tip, head]);
  const parts = r.out.split("\0");
  if (r.status === 0) {
    if (!HEX.test(parts[0])) throw new ProbeError("git merge-tree", "no tree on its first line");
    return { tree: parts[0] };
  }
  if (r.status === 1) {
    const files = [...new Set(parts.slice(1).filter((n) => n !== ""))];
    if (files.length > 0) return { files };
  }
  throw new ProbeError("git merge-tree", firstLine(r.err) || (r.status === 1 ? "exit 1 without a file name" : `exit ${r.status}`));
}

function noopCommit(ctx, range, issue) {
  const log = must(ctx, ["-c", "log.showSignature=false", "log", "-z", "--format=%H%n%B", "--encoding=UTF-8", range, "--"], "git log");
  for (const record of log.out.split("\0")) {
    const nl = record.indexOf("\n");
    if (nl !== -1 && trailerIssues(record.slice(nl + 1)).has(issue)) return record.slice(0, nl);
  }
  return null;
}

function buildCommit(ctx, tip, head, tree, issue) {
  const meta = must(ctx, ["-c", "log.showSignature=false", "log", "-1", "-z", "--format=%an%x00%ae%x00%ad", "--date=raw", "--encoding=UTF-8", head, "--"], "git log").out.split("\0");
  if (meta.length < 3 || meta[0] === "" && meta[1] === "") throw new ProbeError("git log", "the author of HEAD could not be read");
  const raw = must(ctx, ["-c", "log.showSignature=false", "log", "-1", "-z", "--format=%B", "--encoding=UTF-8", head, "--"], "git log");
  const message = (Buffer.isBuffer(raw.bytes) ? raw.bytes.toString("latin1") : raw.out).replace(/\0$/, "");
  // i18n.commitEncoding is forced to UTF-8 because the message is written as UTF-8 whatever the user's setting is; --no-gpg-sign because commit.gpgSign would start a signing program.
  const made = must(
    ctx,
    ["-c", "i18n.commitEncoding=UTF-8", "commit-tree", "--no-gpg-sign", "-p", tip, "-F", "-", tree],
    "git commit-tree",
    { input: Buffer.from(foldedMessage(message, issue), "latin1"), env: { GIT_AUTHOR_NAME: meta[0], GIT_AUTHOR_EMAIL: meta[1], GIT_AUTHOR_DATE: meta[2] } },
  ).out.trim();
  if (!HEX.test(made)) throw new ProbeError("git commit-tree", "no commit on its output");
  return made;
}

function fold(options) {
  const { repo, branch, issue } = options;
  const ctx = { repo, spawn: options.git ?? childProcess.spawnSync };
  const out = (status, extra) => ({ command: "fold", status, branch, issue, ...extra });
  const refuse = (stop) => out("refused", { stop: oneLine(stop) });
  const problem = branchProblem(branch);
  if (problem !== null) return refuse(problem);
  try {
    if (start(ctx, ["check-ref-format", `refs/heads/${branch}`]).status !== 0) return refuse("the run branch name is not a valid ref name");
    const ref = `refs/heads/${branch}`;
    let config = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const row = branchRow(ctx, ref);
      if (row === null) return refuse(`branch ${branch} does not exist`);
      if (row.symref !== "") return refuse(`branch ${branch} is a symbolic ref`);
      const tip = verify(ctx, ref);
      if (tip === null) return refuse(`branch ${branch} does not exist`);
      if (checkedOut(ctx, ref)) return refuse(`branch ${branch} is checked out in a worktree`);
      config ??= readConfig(repo);
      const origin = `refs/remotes/origin/${config.integrationBranch}`;
      if (verify(ctx, origin) === null) return refuse(`origin/${config.integrationBranch} is missing; fetch it first`);
      const existing = noopCommit(ctx, `${origin}..${ref}`, issue);
      if (existing !== null) return out("noop", { commit: existing });
      const head = verify(ctx, "HEAD");
      if (head === null) return refuse("HEAD has no commit");
      if (Number(must(ctx, ["rev-list", "--count", `${tip}..${head}`, "--"], "git rev-list").out.trim()) === 0) {
        return refuse(`HEAD has no commit beyond the tip of ${branch}`);
      }
      let merged;
      try {
        merged = mergeTree(ctx, tip, head);
      } catch (err) {
        if (err instanceof ProbeError) return refuse(err.message);
        throw err;
      }
      if (merged.files !== undefined) return out("conflict", { files: merged.files, stop: oneLine(`conflict in ${merged.files.join(", ")}`) });
      const commit = buildCommit(ctx, tip, head, merged.tree, issue);
      const swap = start(ctx, ["update-ref", "--no-deref", ref, commit, tip]);
      if (swap.status === 0) return out("folded", { commit });
      // Every failed swap is a lost attempt, the tip moved or not: git gives up on a ref's lock after 100 ms, so the loser of a lock race still reads the old tip. Only after the last one does the tip say which line to print.
      if (attempt === ATTEMPTS && verify(ctx, ref) === tip) return refuse(firstLine(swap.err) || `git update-ref: exit ${swap.status}`);
    }
    return refuse(`branch ${branch} moved ${ATTEMPTS} times while folding`);
  } catch (err) {
    if (err instanceof ProbeError) return refuse(err.message);
    throw err;
  }
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "issue"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || args.run === "") return "--run <branch> is required";
  if (typeof args.issue !== "string" || args.issue === "") return "--issue <n> is required";
  if (!/^[1-9]\d*$/.test(args.issue) || !Number.isSafeInteger(Number(args.issue))) return "--issue must be a positive integer without a leading zero";
  return null;
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  return fold({ repo: args.repo, branch: args.run, issue: Number(args.issue), git: childProcess.spawnSync });
}

module.exports = { run, fold, foldedMessage, ATTEMPTS };
