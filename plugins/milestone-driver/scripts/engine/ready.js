"use strict";

// engine.js ready --run <branch>: the last check before a push.
// It merges what the remote run branch and the integration branch hold and the run branch lacks, makes the version commit that sets every version file to the version step 8 resolved over the integration branch as it is after the fetch, confirms that finish.json and gates.json describe the tree to push, and writes pr-body.md.
// A result prints {commit, tree, merged} (exit 0). Anything else prints {stop, action} (exit 1) with action `stop`, `fix` or `step9`, because the main session branches on it.

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { flat, oneLine, isObject, firstLine } = require("../shared/text.js");
const { lstatOrNull, plainFolder } = require("../shared/files.js");
const { StopError } = require("../shared/cli.js");
const { documentsOnly } = require("../shared/documents.js");
const { readTargets, targetsOf, versionedBytes, readHeld, replan, setTargets } = require("../version.js");
const { renameHeading, headingRenamed } = require("../changelog.js");
const { HEX, text, engineEnv, start, must, verify, unmergedFiles, openOperation } = require("../shared/git.js");
const { ProbeError, RUN_BRANCH, SAFE_NAME, GATE_NAMES, GATE_STATUS, LISTED, runCanaries, readRunFile, readRunLog, conflictsOf, runFolderOf, issuesOf, openMustFix, FINDING_STATE } = require("./state.js");
const { trackedChanges } = require("./save.js");

const LIMIT = 20000;
const GATE_JS = path.join(__dirname, "..", "gate.js");
const FINISH_JS = path.join(__dirname, "..", "finish.js");

const cpLength = (s) => Array.from(s).length;

// ---- file shapes: an unknown shape is stale, never a pass

const validGates = (v) =>
  isObject(v) &&
  typeof v.tree === "string" &&
  Array.isArray(v.gates) &&
  v.gates.length === GATE_NAMES.length &&
  GATE_NAMES.every((n) => v.gates.filter((g) => isObject(g) && g.name === n).length === 1) &&
  v.gates.every(
    (g) =>
      isObject(g) &&
      GATE_STATUS.includes(g.status) &&
      (g.command === null || typeof g.command === "string") &&
      (g.exitCode === null || Number.isSafeInteger(g.exitCode)) &&
      (g.log === null || typeof g.log === "string"),
  );

const validFinish = (v) =>
  isObject(v) &&
  typeof v.commit === "string" &&
  typeof v.tree === "string" &&
  Number.isSafeInteger(v.round) &&
  v.round > 0 &&
  Object.hasOwn(v, "coherence") &&
  Array.isArray(v.notices) &&
  v.notices.every((n) => typeof n === "string") &&
  Array.isArray(v.findings) &&
  v.findings.every(
    (f) => isObject(f) && ["id", "source", "severity", "where", "text"].every((k) => typeof f[k] === "string") && typeof f.mustFix === "boolean" && FINDING_STATE.includes(f.state),
  );

// `to` stands in a commit message, so it holds only what a version holds. A record that no title stands in is one of an older step 8.
const validVersion = (v) =>
  isObject(v) &&
  typeof v.to === "string" &&
  /^[0-9A-Za-z.+-]+$/.test(v.to) &&
  (v.title === undefined || typeof v.title === "string") &&
  (v.shipped === undefined || typeof v.shipped === "string") &&
  Array.isArray(v.files) &&
  v.files.every((f) => typeof f === "string");

// ---- pr-body.md

// Text of a finding, a notice or a command is somebody else's text in a pull request body. It stands in a code span longer than any backtick run in it, on one line, so it opens no heading, mentions no account, closes no issue by a keyword and forges no Issue line.
function span(value) {
  const clean = flat(value);
  if (clean === "") return "`(empty)`";
  const longest = Math.max(0, ...(clean.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const pad = clean.startsWith("`") || clean.endsWith("`") ? " " : "";
  return `${fence}${pad}${clean}${pad}${fence}`;
}

// A hand-check entry is a person's follow-up after the merge, so it gets neither an open item nor a red line.
const decisions = (findings) => findings.filter((f) => f.state === "decision" && f.severity !== "hand-check");

// The criterion stands between plain quotes, because the red line is pinned byte for byte by the skill and a code span would change it. A zero-width space after the `@` and inside each word that GitHub reads as a closing keyword keeps the quote from mentioning an account or closing an issue by the number it names, and the words stay readable.
const ZWSP = "\u200b";
const quoted = (value) =>
  flat(value)
    .replace(/@/g, `@${ZWSP}`)
    .replace(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b/gi, (word) => `${word[0]}${ZWSP}${word.slice(1)}`);

// The issue lines, the gate lines, the red lines of the decision findings and the notices are never cut. The open findings are listed in finish.json order until the next would pass the limit; a fixed part that is over the limit by itself is still written whole. A hand-check entry is a person's follow-up after the merge, so no part of the body lists it. `ready` stops before it calls this when a decision finding has no entry in conflicts.
// `closing` lists the issues of the run's milestone list. Each gets a `Closes #<n>` line beside its Issue line, so GitHub links the pull request to it and closes it at the merge when the integration branch is the default branch. A trailer outside that list gets its Issue line alone, because a keyword would close an issue the run does not own.
function prBody(trailers, gates, finish, conflicts = new Map(), closing = []) {
  const closes = new Set(closing);
  const issues = [...new Set(trailers)].sort((a, b) => a - b).map((n) => `Issue: #${n}\n${closes.has(n) ? `Closes #${n}\n` : ""}`);
  const gateLines = GATE_NAMES.map((name) => gates.gates.find((g) => g.name === name)).map((g) => `- ${g.name}: ${g.status}${typeof g.command === "string" ? ` ${span(g.command)}` : ""}\n`);
  const reds = decisions(finish.findings).map((f) => {
    const c = conflicts.get(f.id);
    return `🔴 conflict: ${f.id} asks for ${span(f.text)}, #${c.n} says "${quoted(c.criterion)}". Default: the criterion stands.\n`;
  });
  const head = `${issues.length > 0 ? `${issues.join("")}\n` : ""}## Gates\n\n${gateLines.join("")}\n## Code Review\n\nRound: ${finish.round}\n${reds.join("")}`;
  const tail = finish.notices.length > 0 ? `\n## Notices\n\n${finish.notices.map((n) => `- ${span(n)}\n`).join("")}` : "";
  const items = finish.findings.filter((f) => f.state === "open" && f.severity !== "hand-check").map((f) => `- ${f.mustFix ? "must-fix " : ""}${span(`${f.id} (${f.severity}) ${f.where}: ${f.text}`)}\n`);
  const prefix = [0];
  for (const item of items) prefix.push(prefix[prefix.length - 1] + cpLength(item));
  const note = (k) => `${k} more open items are in finish.json.\n`;
  const total = items.length;
  const mid = (n) => (n === 0 && total === 0 ? "" : `\n${items.slice(0, n).join("")}${n < total ? note(total - n) : ""}`);
  const fixed = cpLength(head) + cpLength(tail);
  let n = total;
  while (n > 0 && fixed + (prefix[n] + 1 + (n < total ? cpLength(note(total - n)) : 0)) > LIMIT) n--;
  return `${head}${mid(n)}${tail}`;
}

// ---- git

// gate.js and finish.js run with the Node that runs this script, no stdin and no time limit: a stale gates.json runs the unit suite inside this call.
function child(ctx, script, args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = ctx.spawn(process.execPath, [script, ...args], { cwd: ctx.repo, env: engineEnv(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: Infinity, windowsHide: true });
  if (r.error) throw new ProbeError(path.basename(script), r.error.message);
  return { status: r.status, out: text(r.stdout), err: text(r.stderr) };
}

// A sha read back is used only when it is 40 or 64 hex characters.
function shaOf(ctx, rev) {
  const out = must(ctx, ["rev-parse", "--verify", rev]).out.trim();
  if (!HEX.test(out)) throw new ProbeError(`git rev-parse ${rev}`, "no sha on its output");
  return out;
}

// HEAD is judged by symbolic-ref and must equal the full ref byte for byte.
function headProblem(ctx, branch) {
  const r = start(ctx, ["symbolic-ref", "--quiet", "HEAD"]);
  if (r.status === 1) return `HEAD is detached, not the run branch ${branch}`;
  if (r.status !== 0) throw new ProbeError("git symbolic-ref", firstLine(r.err) || `exit ${r.status}`);
  return r.out.replace(/\n$/, "") === `refs/heads/${branch}` ? null : `HEAD is not the run branch ${branch}`;
}

function operationProblem(ctx) {
  const found = openOperation(ctx);
  return found === undefined ? null : `an unfinished ${found[1]} is in progress (${found[0]})`;
}

function list(names) {
  return names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ");
}

// What a merge or a commit made here must leave, read from the state it left and never from the exit code of git, because a hook or a signing program can change either: HEAD still the run branch, its parents the expected ones (`parentsOk` gets them, each already known to be a sha), a clean tracked tree and no operation in progress. It returns the reason one of them fails, or null.
function landedProblem(ctx, branch, parentsOk, wrongParents, openWhat) {
  const parents = must(ctx, ["rev-list", "--parents", "-n", "1", "HEAD", "--"]).out.trim().split(" ");
  if (headProblem(ctx, branch) !== null) return `HEAD is no longer the run branch ${branch}`;
  if (!(parents.every((p) => HEX.test(p)) && parentsOk(parents))) return wrongParents;
  const changed = trackedChanges(ctx.repo);
  if (changed.length > 0) return `the tree has tracked changes: ${list(changed)}`;
  return operationProblem(ctx) === null ? null : openWhat;
}

// ---- merges

// A person's git config must not change what the merge does, and -c beats every config file. Each pair below is a setting that changes the merged tree, the parents or the commit header: an empty mergeOptions is read as no option (a -s ours or --squash there drops the remote's changes or makes no merge commit); rerere would resolve a conflict and leave no unmerged path, turning a fix into a stop; merge.renames, merge.directoryRenames and merge.renormalize decide which paths conflict; i18n.commitEncoding adds an encoding header. merge.ff, merge.autoStash, merge.log, merge.suppressDest, commit.template, core.editor and commit.cleanup need no pair, because the flags below or -m and --no-edit already beat them.
function pinnedConfig(branch) {
  const pinned = [
    [`branch.${branch}.mergeOptions`, ""],
    ["rerere.enabled", "false"],
    ["merge.renames", "true"],
    ["merge.directoryRenames", "conflict"],
    ["merge.renormalize", "false"],
    ["i18n.commitEncoding", "UTF-8"],
  ];
  return pinned.flatMap(([key, value]) => ["-c", `${key}=${value}`]);
}

// The merge runs the repo's own hooks and signing setting, so it is judged by the state it leaves. No flag skips a hook, and --no-gpg-sign keeps commit.gpgsign from starting a signing program. --no-ff makes every merge a merge commit with the two parents checked below, also where the remote run branch is strictly ahead.
function mergeOne(ctx, branch, ref, tip) {
  const stop = (why, extra) => ({ stop: oneLine(why), action: "stop", ...extra });
  const headBefore = shaOf(ctx, "HEAD^{commit}");
  const subject = `Merge ${ref.replace(/^refs\/remotes\//, "")}`;
  const merged = start(ctx, [...pinnedConfig(branch), "merge", "--no-ff", "--no-edit", "--no-gpg-sign", "--no-autostash", "--no-verify-signatures", "--no-log", "-m", subject, tip], { env: { GIT_TERMINAL_PROMPT: "0" } });
  const inProgress = () => operationProblem(ctx) !== null;
  const restored = () => shaOf(ctx, "HEAD^{commit}") === headBefore && headProblem(ctx, branch) === null && trackedChanges(ctx.repo).length === 0 && unmergedFiles(ctx).length === 0 && !inProgress();

  if (merged.status !== 0) {
    const files = unmergedFiles(ctx);
    const detail = firstLine(merged.err) || firstLine(merged.out) || `exit ${merged.status}`;
    if (files.length === 0) {
      // A hook that refused leaves the merge half done; it was started here, so it is ended here.
      if (inProgress()) {
        const abort = start(ctx, ["merge", "--abort"]);
        if (abort.status !== 0 || !restored()) return { result: stop(`git merge ${ref} failed (${detail}) and the merge could not be ended`) };
      }
      return { result: stop(`git merge ${ref} failed: ${detail}`) };
    }
    const abort = start(ctx, ["merge", "--abort"]);
    if (abort.status !== 0) return { result: stop(`merge of ${ref} conflicts in ${list(files)} and git merge --abort failed: ${firstLine(abort.err) || `exit ${abort.status}`}`) };
    if (!restored()) return { result: stop(`merge of ${ref} conflicts in ${list(files)} and git merge --abort left the tree changed`) };
    return { result: { stop: oneLine(`merge of ${ref} conflicts in ${files.join(", ")}`), action: "fix", ref, files } };
  }

  const bad = landedProblem(ctx, branch, (parents) => parents.length === 3 && parents[1] === headBefore && parents[2] === tip, "HEAD is not a merge commit with exactly the two parents expected", "a merge is still in progress");
  if (bad !== null) return { result: stop(`after the merge of ${ref}: ${bad}`) };
  return {};
}

function stamp(ctx, branch) {
  const r = child(ctx, FINISH_JS, ["stamp", "--run", branch, "--repo", ctx.repo]);
  if (r.status === 0) return null;
  let detail = "";
  try {
    const line = JSON.parse(firstLine(r.out));
    detail = String(line.stop ?? line.error ?? "");
  } catch {
    detail = "";
  }
  return `finish.js stamp failed: ${detail || firstLine(r.err) || `exit ${r.status}`}`;
}

// ---- files

// Beside the target and renamed over it, so a reader never sees half a file and a link at the target is replaced, never written through. A file that already holds the bytes is left alone.
function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    let st = null;
    try {
      st = fs.lstatSync(file);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
    if (st !== null && st.isDirectory()) throw new Error("it is a folder");
    if (st !== null && st.isFile() && fs.readFileSync(file, "utf8") === data) return;
    const fd = fs.openSync(tmp, "wx", 0o644);
    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // never created, or already renamed
    }
    throw new ProbeError(path.basename(file), `could not be written: ${err.code ?? err.message}`);
  }
}

// ---- the version

const restore = (ctx, paths) => start(ctx, ["restore", "--staged", "--worktree", "--source=HEAD", "--", ...paths]);

// One commit of `paths` on the run branch, judged by the state it leaves as mergeOne judges a merge: the pinned config, no skipped hook, and HEAD one commit above the old head with a clean tracked tree. It returns null once it landed. A commit that did not land puts the files back, so the tree is as the call found it.
function commitVersion(ctx, branch, paths, to) {
  const stop = (why) => ({ stop: oneLine(`version: ${why}`), action: "stop" });
  const headBefore = shaOf(ctx, "HEAD^{commit}");
  const undone = (why) => {
    restore(ctx, paths);
    return stop(why);
  };
  const added = start(ctx, ["add", "--", ...paths]);
  if (added.status !== 0) return undone(`git add failed: ${firstLine(added.err) || `exit ${added.status}`}`);
  const made = start(ctx, [...pinnedConfig(branch), "commit", "--no-gpg-sign", "-m", `Set the version to ${to}`], { env: { GIT_TERMINAL_PROMPT: "0" } });
  if (made.status !== 0) return undone(`the version commit did not land (${firstLine(made.err) || firstLine(made.out) || `exit ${made.status}`})`);

  const bad = landedProblem(ctx, branch, (parents) => parents.length === 2 && parents[1] === headBefore, "HEAD is not one commit above the old head", "an operation is still in progress");
  return bad === null ? null : stop(`after the version commit: ${bad}`);
}

// The version commit sits on HEAD while finish.json still describes the tree below it, which is what a stamp that failed or a kill between the commit and the rewrite of finish.json leaves. The commit changes only the version files of the record and the CHANGELOG heading, which no review reads, so that finish.json still matches.
// A subject and a file list are claims, and a version file such as plugin.json can declare hooks, so a HEAD commit is taken for the version commit only when its content is what the version commit writes: each changed file is a plain modified file of the profile's targets (version.json is a run-folder file, so its list is checked against the profile too) or CHANGELOG.md, a target holds the parent's bytes passed through the rewrite of setTargets at the recorded version, and CHANGELOG.md holds the parent's with the heading renamed to the recorded title. Anything else is false, which sends the call to step9 and a full review.
function versionCommitOver(ctx, folder, finishTree, config) {
  const record = readRunFile(ctx.repo, folder, "version.json", validVersion);
  if (record === null) return false;
  const [parents, subject] = must(ctx, ["log", "-1", "--format=%P%n%s", "HEAD", "--"]).out.split("\n");
  if (subject !== `Set the version to ${record.to}` || !HEX.test(parents) || shaOf(ctx, `${parents}^{tree}`) !== finishTree) return false;
  const targets = targetsOf(ctx.repo, config).map(([name]) => name);
  if (!record.files.every((f) => targets.includes(f))) return false;
  const fields = must(ctx, ["diff-tree", "-r", "--raw", "--no-abbrev", "--no-renames", "--no-commit-id", "-z", "HEAD", "--"]).out.split("\0").filter((n) => n !== "");
  if (fields.length === 0 || fields.length % 2 !== 0) return false;
  const blob = (id) => must(ctx, ["cat-file", "blob", id]).bytes;
  for (let i = 0; i < fields.length; i += 2) {
    const m = /^:(100644|100755) (\1) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) M$/.exec(fields[i]);
    const name = fields[i + 1];
    if (m === null) return false;
    const [was, now] = [m[3], m[4]];
    try {
      if (name === "CHANGELOG.md") {
        if (typeof record.title !== "string" || !headingRenamed(blob(was), blob(now), record.title)) return false;
      } else if (!(record.files.includes(name) && targets.includes(name) && versionedBytes(ctx.repo, config, name, blob(was), record.to)?.equals(blob(now)) === true)) {
        return false;
      }
    } catch (err) {
      if (err instanceof StopError) return false;
      throw err;
    }
  }
  return true;
}

// version.json is what step 8 resolved from the milestone title. The integration branch may have moved since, so the version set is worked out again from the blobs of origin/<integration>, after the merges, and set in one commit: every target that differs, and the CHANGELOG heading when the title changed. A call that finds every target at the version set makes no commit, which is what a rerun finds. The record then holds the version and title that were set, because a call after a kill reads it back.
function setVersion(ctx, branch, folder, config) {
  const stop = (why) => ({ result: { stop: oneLine(why), action: "stop" } });
  if (lstatOrNull(path.join(folder, "version.json")) === null) return { made: false };
  const record = readRunFile(ctx.repo, folder, "version.json", validVersion);
  if (record === null) return stop("version: version.json is unreadable");
  const paths = [];
  let plan;
  try {
    plan = replan(record, readHeld(ctx.spawn, ctx.repo, config, config.integrationBranch));
    paths.push(...setTargets(ctx.repo, config, plan.to));
    if (typeof record.title === "string" && plan.title !== record.title && renameHeading(ctx.repo, record.title, plan.title)) paths.push("CHANGELOG.md");
  } catch (err) {
    if (!(err instanceof StopError)) throw err;
    const changed = [...paths, ...(err.kept ?? [])];
    let left = [];
    if (changed.length > 0) {
      restore(ctx, changed);
      // git prints a path normalized, and a key of versionFiles may be written as ./name.
      const dirty = new Set(trackedChanges(ctx.repo));
      left = changed.filter((f) => dirty.has(path.posix.normalize(f)));
    }
    return stop([`version: ${err.message}`, ...left.map((f) => `${f} kept ${plan.to}`)].join("; "));
  }
  if (paths.length > 0) {
    const refused = commitVersion(ctx, branch, paths, plan.to);
    if (refused !== null) return { result: refused };
  }
  if (plan.to !== record.to || plan.title !== record.title) writeAtomic(path.join(folder, "version.json"), `${JSON.stringify({ ...record, to: plan.to, title: plan.title }, null, 2)}\n`);
  return { made: paths.length > 0 };
}

// version.json is what the last step 8 resolved, so a run without one has nothing to check against. The files are read from the tree as it will be pushed, with the edit type of the profile alone, because a path that version.json supplies names no edit type and is never opened.
function versionProblem(repo, folder, config) {
  if (lstatOrNull(path.join(folder, "version.json")) === null) return null;
  const record = readRunFile(repo, folder, "version.json", validVersion);
  if (record === null) return "version: version.json is unreadable";
  let targets;
  try {
    targets = readTargets(repo, config);
  } catch (err) {
    if (err instanceof StopError) return `version: ${err.message}`;
    throw err;
  }
  for (const file of record.files) {
    const target = targets.find((t) => t.path === file);
    if (target === undefined) return `version: ${file} is not a version file of the profile`;
    // Every span must hold `to`: a pattern or a second pointer can read a lower value beside the highest, such as an extension target of a pbxproj that a merge brought in.
    const off = target.value !== record.to ? target.value : target.values.find((v) => v !== record.to);
    if (off !== undefined) return `version: ${file} holds ${off}, the title names ${record.to}`;
  }
  return null;
}

// ---- the call

function ready(options) {
  const { repo, branch } = options;
  const ctx = { repo, spawn: options.spawn ?? ((...args) => childProcess.spawnSync(...args)) };
  const canaries = options.canaries ?? ((r) => runCanaries(r));
  const stop = (why, extra) => ({ stop: oneLine(why), action: "stop", ...extra });
  if (typeof branch !== "string" || !RUN_BRANCH.test(branch)) return stop("the run branch must be milestone-<number>[-slug] or issue/<number>[-slug]");
  try {
    return check(ctx, branch, canaries, stop);
  } catch (err) {
    if (err instanceof ProbeError) return stop(err.message);
    throw err;
  }
}

function check(ctx, branch, canaries, stop) {
  const { repo } = ctx;
  const step9 = (why) => ({ stop: oneLine(why), action: "step9" });

  const problem = headProblem(ctx, branch) ?? operationProblem(ctx);
  if (problem !== null) return stop(problem);
  const conflicted = unmergedFiles(ctx);
  if (conflicted.length > 0) return stop(`unmerged paths: ${list(conflicted)}`);
  const changed = trackedChanges(repo);
  if (changed.length > 0) return stop(`tracked changes in the tree: ${list(changed)}`);

  const config = readConfig(repo);
  const integration = config.integrationBranch;
  if (typeof integration !== "string" || !SAFE_NAME.test(integration) || start(ctx, ["check-ref-format", `refs/remotes/origin/${integration}`]).status !== 0) {
    return stop("integrationBranch is not a safe branch name");
  }
  const canary = canaries(repo);
  if (canary !== null) return stop(canary);

  const fetched = start(ctx, ["fetch", "--no-recurse-submodules", "origin"], { env: { GIT_TERMINAL_PROMPT: "0" } });
  if (fetched.status !== 0) return stop(`git fetch origin failed: ${firstLine(fetched.err) || `exit ${fetched.status}`}`);

  const runRef = `refs/remotes/origin/${branch}`;
  const intRef = `refs/remotes/origin/${integration}`;
  if (verify(ctx, intRef) === null) return stop(`origin/${integration} is missing after the fetch`);

  const folder = runFolderOf(repo, branch);
  const tree0 = shaOf(ctx, "HEAD^{tree}");
  const before = readRunFile(repo, folder, "finish.json", validFinish);
  const matchedBefore = before !== null && before.tree === tree0;
  const resumed = before !== null && !matchedBefore && versionCommitOver(ctx, folder, before.tree, config);

  const merged = [];
  for (const ref of [runRef, intRef]) {
    const tip = verify(ctx, ref);
    if (tip === null) continue;
    const lacks = Number(must(ctx, ["rev-list", "--count", `${shaOf(ctx, "HEAD^{commit}")}..${tip}`, "--"]).out.trim());
    if (!Number.isSafeInteger(lacks)) throw new ProbeError("git rev-list", "no count on its output");
    if (lacks === 0) continue;
    const made = mergeOne(ctx, branch, ref, tip);
    if (made.result !== undefined) return made.result;
    merged.push(ref);
  }

  // The version commit follows the merges and comes before the tree is read, so the tree that is pushed holds the version set and the review and the gates are judged against it.
  const versioned = setVersion(ctx, branch, folder, config);
  if (versioned.result !== undefined) return versioned.result;

  // finish.json moves, and the write-up is stamped, only after the one merge of the integration branch that matched before it, or after the version commit that matched before it, whether that commit was made by this call or by an earlier one whose stamp failed or that was killed before finish.json moved. A merge of the run branch brings in commits no review saw, so stamping after it would record a review that never happened. The version commit changes only the version files and the CHANGELOG heading, which no review reads.
  const moves = (matchedBefore || resumed) && !merged.includes(runRef) && (merged.length === 1 || versioned.made || resumed);

  const head = shaOf(ctx, "HEAD^{commit}");
  const tree = shaOf(ctx, "HEAD^{tree}");

  // finish.json describes the tree that was reviewed. A merge of the run branch brings in work nobody reviewed, so it is stale after it; a call that merged both refs leaves it stale. It moves only when the one merge of this call was the integration branch and it matched the tree right before it. A killed call leaves a HEAD that is a merge commit and a finish.json of the first parent's tree: the next call has no merge of its own to tell the two apart, so the answer is step9.
  const finish = merged.length === 0 ? before : readRunFile(repo, folder, "finish.json", validFinish);
  let rewrite = null;
  let usable = false;
  if (finish !== null && !merged.includes(runRef)) {
    if (finish.tree === tree) {
      usable = true;
      if (finish.commit !== head) rewrite = { ...finish, commit: head };
    } else if (moves) {
      usable = true;
      rewrite = { ...finish, commit: head, tree };
    }
  }
  if (!usable) return step9("finish.json is missing, unreadable or for another tree: review the tree again");
  if (!plainFolder(repo, folder)) return stop("the run folder is missing or holds a link");
  const finishFile = path.join(folder, "finish.json");
  const prior = rewrite !== null ? fs.readFileSync(finishFile, "utf8") : null;
  if (rewrite !== null) writeAtomic(finishFile, `${JSON.stringify(rewrite, null, 2)}\n`);
  // The stamp follows the rewrite, so a rewrite that fails leaves the write-up as it was. A failed stamp puts the old finish.json back, so the two files move together or not at all.
  if (moves) {
    let stamped = "finish.js stamp did not finish";
    try {
      stamped = stamp(ctx, branch);
    } finally {
      if (stamped !== null && prior !== null) writeAtomic(finishFile, prior);
    }
    if (stamped !== null) return stop(stamped);
  }
  const reviewed = rewrite ?? finish;
  const open = openMustFix(reviewed.findings);
  if (open.length > 0) return step9(`${open.length} must-fix findings are open: review again`);

  const wrongVersion = versionProblem(repo, folder, config);
  if (wrongVersion !== null) return stop(wrongVersion);

  let gates = readRunFile(repo, folder, "gates.json", validGates);
  // A unit gate that reran only the failed tests rests on the full run of another tree, and only documents may lie between the two. gate.js keeps nothing of a file whose mark does not hold, so the call below runs every gate.
  const badMark = (held) => {
    const { rerunOf } = held.gates.find((g) => g.name === "unit");
    return rerunOf !== undefined && !documentsOnly(repo, rerunOf, held.tree);
  };
  // A deferred gate holds no result, and the push needs every gate's, so the gate runs again now that no must-fix finding is open.
  if (gates === null || gates.tree !== tree || badMark(gates) || gates.gates.some((g) => g.status === "deferred")) {
    const r = child(ctx, GATE_JS, ["--run", branch, "--repo", repo]);
    if (r.status !== 0 && r.status !== 1) return stop(firstLine(r.err) || (typeof r.status === "number" ? `gate.js exit ${r.status}` : "gate.js did not exit"));
    if (shaOf(ctx, "HEAD^{commit}") !== head || headProblem(ctx, branch) !== null) return stop("HEAD moved while gate.js ran");
    const now = shaOf(ctx, "HEAD^{tree}");
    gates = readRunFile(repo, folder, "gates.json", validGates);
    if (gates === null || gates.tree !== now || badMark(gates)) return stop(`gate.js left no readable gates.json for ${now}`);
    if (r.status === 1 && !gates.gates.some((g) => g.status === "fail")) return stop("gate.js exited 1 but gates.json holds no failed gate");
  }
  const failed = GATE_NAMES.filter((n) => gates.gates.some((g) => g.name === n && g.status === "fail"));
  if (failed.length > 0) return { stop: `gate failed: ${failed.join(", ")}`, action: "fix", gates: failed };

  const log = readRunLog(repo, config, `refs/heads/${branch}`);
  const conflicts = conflictsOf(log);
  const unanswered = decisions(reviewed.findings).find((f) => !conflicts.has(f.id));
  if (unanswered !== undefined) return stop(`decision finding ${unanswered.id} has no Conflict: line in the run branch log`);
  const trailers = [...issuesOf(log)];
  // `brief` lists the open issues of the run's milestone list, or the one issue of a solve-issue run, in issues.json on every call, so a trailer outside that list closes nothing. No issue-<n>.md says this: brief never deletes the file of an issue that a person moved out of the milestone, and the run folder outlives a rerun. A folder with no list closes nothing.
  const listed = readRunFile(repo, folder, LISTED, (v) => Array.isArray(v) && v.every((n) => Number.isSafeInteger(n) && n > 0)) ?? [];
  writeAtomic(path.join(folder, "pr-body.md"), prBody(trailers, gates, reviewed, conflicts, listed));
  return { commit: head, tree, merged };
}

// ---- entry

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || args.run === "") return "--run <branch> is required";
  if (!RUN_BRANCH.test(args.run)) return "--run must be a run branch: milestone-<number>[-slug] or issue/<number>[-slug]";
  return null;
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  return ready({ repo: args.repo, branch: args.run });
}

module.exports = { run, ready, prBody, LIMIT };
