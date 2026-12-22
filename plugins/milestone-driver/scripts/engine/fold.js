"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { oneLine, firstLine } = require("../shared/text.js");
const { HEX, start, must, verify } = require("../shared/git.js");
const { ProbeError, trailerIssues } = require("./state.js");
const { saveRun } = require("./save.js");

// --fix, --redesign, --halt and --group are flags with no value.
const BOOLEAN = ["fix", "redesign", "halt", "group"];
// 3 implementer dispatches and 1 planner dispatch per milestone end (Ken, 2026-11-23).
const FIX_CAP = 3;
const REDESIGN_CAP = 1;
const SUBJECT = { fix: /^Milestone-End-Fix: [1-9]\d*$/, redesign: "Milestone-End-Redesign: 1", halt: "Milestone-End-Halt: 1" };
const RUN_NUMBER = /^(?:milestone-|issue\/)([1-9]\d*)(?:-|$)/;
// Built from its code point, because the Edit and Write tools rewrite an escape.
const RED_CIRCLE = String.fromCodePoint(0x1f534);

// One more than the widest build (8), so a fold that loses to every other writer once still lands.
const ATTEMPTS = 10;
const RUN_BRANCH = /^(?:milestone-.+|issue\/.+)$/s;
// Control characters and whitespace, git's own forbidden characters, `..`, `@{` and a leading `-`: a name with one never reaches a git call.
const UNSAFE_NAME = /[\u0000- \u007f~^:?*[\\]|\.\.|@\{|^-/;
// Explicit classes, not \s: the message is held as latin1 bytes, where \s matches the byte A0 inside a UTF-8 character.
const BLANK = /^[ \t\r]*$/;
const KEY_VALUE = /^[A-Za-z][A-Za-z0-9-]*:[ \t]+[^ \t\r]/;

// The ref that moves must be the ref that was read: the pattern also matches refs below it, and rev-parse resolves a letter-case variant on a case-folding volume, so only the row whose name equals `ref` byte for byte counts. The object name is read in the same call, so no second probe names the tip.
function branchRow(ctx, ref) {
  const listed = must(ctx, ["for-each-ref", "--format=%(refname)%00%(symref)%00%(objectname)", ref], "git for-each-ref").out;
  for (const row of listed.split("\n")) {
    const [name, symref = "", sha = ""] = row.split("\0");
    if (name !== ref) continue;
    if (symref === "" && !HEX.test(sha)) throw new ProbeError("git for-each-ref", "no sha on its output");
    return { symref, sha };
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

function isAncestor(ctx, older, newer) {
  const r = start(ctx, ["merge-base", "--is-ancestor", older, newer]);
  if (r.status !== 0 && r.status !== 1) throw new ProbeError("git merge-base", firstLine(r.err) || `exit ${r.status}`);
  return r.status === 0;
}

function buildCommit(ctx, tip, head, tree, rewrite) {
  // The author and the date come first and the message after the third NUL, which the message itself never holds.
  const log = must(ctx, ["-c", "log.showSignature=false", "log", "-1", "-z", "--format=%an%x00%ae%x00%ad%x00%B", "--date=raw", "--encoding=UTF-8", head, "--"], "git log");
  const bytes = Buffer.isBuffer(log.bytes) ? log.bytes : Buffer.from(log.out, "utf8");
  let end = -1;
  for (let i = 0; i < 3 && (i === 0 || end !== -1); i++) end = bytes.indexOf(0, end + 1);
  if (end === -1) throw new ProbeError("git log", "the author of HEAD could not be read");
  const meta = bytes.subarray(0, end).toString("utf8").split("\0");
  if (meta.length < 3 || (meta[0] === "" && meta[1] === "")) throw new ProbeError("git log", "the author of HEAD could not be read");
  const message = bytes.subarray(end + 1).toString("latin1").replace(/\0$/, "");
  // i18n.commitEncoding is forced to UTF-8 because the message is written as UTF-8 whatever the user's setting is; --no-gpg-sign because commit.gpgSign would start a signing program.
  const made = must(
    ctx,
    ["-c", "i18n.commitEncoding=UTF-8", "commit-tree", "--no-gpg-sign", "-p", tip, "-F", "-", tree],
    "git commit-tree",
    { input: Buffer.from(rewrite(message), "latin1"),env: { GIT_AUTHOR_NAME: meta[0], GIT_AUTHOR_EMAIL: meta[1], GIT_AUTHOR_DATE: meta[2] } },
  ).out.trim();
  if (!HEX.test(made)) throw new ProbeError("git commit-tree", "no commit on its output");
  return made;
}

// With `group`, the commit is one of a milestone-end fix: it closes no issue, so it gets no trailer and no noop check.
function fold(options) {
  const { repo, branch, issue, group = false } = options;
  const ctx = { repo, spawn: options.git ?? childProcess.spawnSync };
  const out = (status, extra) => ({ command: "fold", ...(group ? { mode: "group" } : {}), status, branch, ...(group ? {} : { issue }), ...extra });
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
      const tip = row.sha;
      if (checkedOut(ctx, ref)) return refuse(`branch ${branch} is checked out in a worktree`);
      if (!group) {
        config ??= readConfig(repo);
        const origin = `refs/remotes/origin/${config.integrationBranch}`;
        if (verify(ctx, origin) === null) return refuse(`origin/${config.integrationBranch} is missing; fetch it first`);
        const existing = noopCommit(ctx, `${origin}..${ref}`, issue);
        if (existing !== null) return out("noop", { commit: existing });
      }
      const head = verify(ctx, "HEAD");
      if (head === null) return refuse("HEAD has no commit");
      const beyond = (...flags) => Number(must(ctx, ["rev-list", "--count", ...flags, `${tip}..${head}`, "--"], "git rev-list").out.trim());
      if (beyond() === 0) return refuse(`HEAD has no commit beyond the tip of ${branch}`);
      // A group's commit that already stands on the tip moves the ref as it is, so a merge commit keeps both parents.
      let commit = group && isAncestor(ctx, tip, head) ? head : null;
      if (commit === null) {
        if (group && beyond("--merges") > 0) return refuse(`HEAD holds a merge commit and ${branch} moved, so a rebuilt commit would drop a parent`);
        let merged;
        try {
          merged = mergeTree(ctx, tip, head);
        } catch (err) {
          if (err instanceof ProbeError) return refuse(err.message);
          throw err;
        }
        if (merged.files !== undefined) return out("conflict", { files: merged.files, stop: oneLine(`conflict in ${merged.files.join(", ")}`) });
        commit = buildCommit(ctx, tip, head, merged.tree, group ? (message) => message : (message) => foldedMessage(message, issue));
      }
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

// No limit and no control character: the halt line is printed to a person whole, and oneLine would cut it at 300.
const flat = (value) => String(value).replace(/[\s\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim();
const itemsOf = (value) => value.split(",").map(flat).filter((part) => part !== "").join(", ");

// One log of `range` as {sha, subject} rows, newest first. The subject is git's %s, so a body line never reads as one and a second line of the subject makes the whole subject longer than the exact text.
function rows(ctx, range) {
  const raw = must(ctx, ["-c", "log.showSignature=false", "log", "-z", "--topo-order", "--encoding=UTF-8", "--format=%H%x00%s", range, "--"], "git log").out;
  const parts = raw.split("\0");
  if (parts[parts.length - 1] === "") parts.pop();
  if (parts.length % 2 !== 0) throw new ProbeError("git log", "its output is not in the fixed format");
  const found = [];
  for (let i = 0; i < parts.length; i += 2) {
    if (!HEX.test(parts[i])) throw new ProbeError("git log", "a record does not start with a commit name");
    found.push({ sha: parts[i], subject: parts[i + 1] });
  }
  return found;
}

// The bound window runs from the newest Halt commit, else from the merge base with origin/<integrationBranch>. A Halt commit below the merge base is in the integration branch's own history and never restarts it.
function windowOf(ctx, origin, tip) {
  const mb = start(ctx, ["merge-base", origin, tip]);
  const base = mb.out.trim();
  if (mb.status !== 0 || !HEX.test(base)) throw new ProbeError("git merge-base", firstLine(mb.err) || "no merge base with the integration branch");
  const all = rows(ctx, `${base}..${tip}`);
  const halt = all.find((r) => r.subject === SUBJECT.halt);
  const inside = halt === undefined ? all : rows(ctx, `${halt.sha}..${tip}`);
  return {
    tipSubject: all.find((r) => r.sha === tip)?.subject ?? null,
    fix: inside.filter((r) => SUBJECT.fix.test(r.subject)).length,
    redesign: inside.filter((r) => r.subject === SUBJECT.redesign).length,
  };
}

// fold --fix | --redesign | --halt: an empty commit on the run branch's own tree, so no git hook runs and the checked-out files still match. Every dispatch of the milestone end is counted by these commits, so one that dies still counts.
function endFold(options) {
  const { repo, branch, mode, items } = options;
  const ctx = { repo, spawn: options.git ?? childProcess.spawnSync };
  const save = options.save ?? saveRun;
  const out = (status, extra) => ({ command: "fold", mode, status, branch, ...extra });
  const refuse = (stop, extra) => out("refused", { ...extra, stop: oneLine(stop) });
  const problem = branchProblem(branch);
  if (problem !== null) return refuse(problem);
  const number = RUN_NUMBER.exec(branch);
  if (number === null) return refuse("the run branch has no number after milestone- or issue/");
  try {
    if (start(ctx, ["check-ref-format", `refs/heads/${branch}`]).status !== 0) return refuse("the run branch name is not a valid ref name");
    const ref = `refs/heads/${branch}`;
    const config = readConfig(repo);
    const integration = `refs/remotes/origin/${config.integrationBranch}`;
    // HEAD is read with symbolic-ref and must be the run branch byte for byte; every read below is repeated after a lost swap and after save.
    const read = () => {
      const head = start(ctx, ["symbolic-ref", "--quiet", "HEAD"]);
      if (head.status === 1) return { stop: `HEAD is detached, not the run branch ${branch}` };
      if (head.status !== 0) throw new ProbeError("git symbolic-ref", firstLine(head.err) || `exit ${head.status}`);
      if (head.out !== `${ref}\n`) return { stop: `HEAD is not the run branch ${branch}` };
      const row = branchRow(ctx, ref);
      if (row === null) return { stop: `branch ${branch} does not exist` };
      if (row.symref !== "") return { stop: `branch ${branch} is a symbolic ref` };
      const tip = row.sha;
      const origin = verify(ctx, integration);
      if (origin === null) return { stop: `origin/${config.integrationBranch} is missing; fetch it first` };
      return { tip, ...windowOf(ctx, origin, tip) };
    };
    const spent = (s) => {
      if (mode === "fix" && s.fix >= FIX_CAP) return `${s.fix} fix commits are in the window: the bound of ${FIX_CAP} implementer dispatches is spent`;
      if (mode === "redesign" && s.redesign >= REDESIGN_CAP) return "a redesign commit is in the window: the bound of 1 planner dispatch is spent";
      if (mode === "redesign" && s.fix >= FIX_CAP) return `${s.fix} fix commits are in the window: no implementer dispatch is left to build a redesign`;
      return null;
    };
    const line = `${RED_CIRCLE} Milestone ${number[1]} halted before the PR (cap spent): ${items}`;
    if (mode !== "halt") {
      const before = read();
      if (before.stop !== undefined) return refuse(before.stop);
      const over = spent(before);
      if (over !== null) return refuse(over, { refused: "bound" });
      try {
        save(repo, config, branch);
      } catch (err) {
        if (err instanceof ProbeError) return refuse(err.message);
        throw err;
      }
    }
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const s = read();
      if (s.stop !== undefined) return refuse(s.stop);
      const over = spent(s);
      if (over !== null) return refuse(over, { refused: "bound" });
      if (mode === "halt" && s.tipSubject === SUBJECT.halt) return out("folded", { commit: s.tip, count: 1, line });
      const count = mode === "fix" ? s.fix + 1 : 1;
      const subject = mode === "fix" ? `Milestone-End-Fix: ${count}` : SUBJECT[mode];
      const tree = must(ctx, ["rev-parse", "--verify", `${s.tip}^{tree}`], "git rev-parse").out.trim();
      // --no-gpg-sign because commit.gpgSign would start a signing program; i18n.commitEncoding is forced because the subject is written as UTF-8.
      const commit = must(ctx, ["-c", "i18n.commitEncoding=UTF-8", "commit-tree", "--no-gpg-sign", "-p", s.tip, "-F", "-", tree], "git commit-tree", { input: Buffer.from(`${subject}\n`) }).out.trim();
      if (!HEX.test(commit)) throw new ProbeError("git commit-tree", "no commit on its output");
      const swap = start(ctx, ["update-ref", "--no-deref", ref, commit, s.tip]);
      if (swap.status === 0) return out("folded", { commit, count, ...(mode === "halt" ? { line } : {}) });
      if (attempt === ATTEMPTS && verify(ctx, ref) === s.tip) return refuse(firstLine(swap.err) || `git update-ref: exit ${swap.status}`);
    }
    return refuse(`branch ${branch} moved ${ATTEMPTS} times while folding`);
  } catch (err) {
    if (err instanceof ProbeError) return refuse(err.message);
    throw err;
  }
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "issue", "items", ...BOOLEAN].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || args.run === "") return "--run <branch> is required";
  const modes = BOOLEAN.filter((m) => Object.hasOwn(args, m));
  if (modes.length > 1) return "give one of --fix, --redesign, --halt and --group";
  if (modes.length === 1) {
    const [mode] = modes;
    if (args[mode] !== true) return `--${mode} takes no value`;
    if (Object.hasOwn(args, "issue")) return `--${mode} cannot be given with --issue`;
    if (mode === "halt") return typeof args.items === "string" && itemsOf(args.items) !== "" ? null : "--halt needs --items <ids> with at least one id";
    return Object.hasOwn(args, "items") ? "--items is for --halt only" : null;
  }
  if (Object.hasOwn(args, "items")) return "--items is for --halt only";
  if (typeof args.issue !== "string" || args.issue === "") return "--issue <n> is required";
  if (!/^[1-9]\d*$/.test(args.issue) || !Number.isSafeInteger(Number(args.issue))) return "--issue must be a positive integer without a leading zero";
  return null;
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const mode = BOOLEAN.find((m) => args[m] === true);
  if (mode === "group") return fold({ repo: args.repo, branch: args.run, group: true });
  if (mode !== undefined) return endFold({ repo: args.repo, branch: args.run, mode, items: mode === "halt" ? itemsOf(args.items) : null });
  return fold({ repo: args.repo, branch: args.run, issue: Number(args.issue) });
}

module.exports = { run, fold, endFold, foldedMessage, ATTEMPTS, BOOLEAN };
