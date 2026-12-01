"use strict";

// engine.js ready --run <branch>: the last check before a push.
// It merges what the remote run branch and the integration branch hold and the run branch lacks, confirms that finish.json and gates.json describe the tree to push, and writes pr-body.md.
// A result prints {commit, tree, merged} (exit 0). Anything else prints {stop, action} (exit 1) with action `stop`, `fix` or `step9`, because the main session branches on it.

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { ProbeError, RUN_BRANCH, runCanaries, readRunFile, readRunLog, runFolderOf, trailerIssues } = require("./state.js");
const { trackedChanges } = require("./save.js");

const LIMIT = 20000;
const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const NAMES = ["unit", "preflight", "e2e"];
const STATUS = ["pass", "fail", "n/a"];
const SAFE_NAME = /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/;
const GATE_JS = path.join(__dirname, "..", "gate.js");
const FINISH_JS = path.join(__dirname, "..", "finish.js");
// What a person can leave half done in this checkout, by the git-dir entry that says so.
const OPEN_OPERATIONS = [
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
];
// The same four variables as engine/fold.js: a shell's or a hook's repo variables would point git elsewhere.
const DROPPED = ["GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS", "GIT_DIR", "GIT_WORK_TREE"];

const oneLine = (text) => String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, 300);
const text = (v) => (Buffer.isBuffer(v) ? v.toString("utf8") : typeof v === "string" ? v : "");
const firstLine = (s) => s.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const cpLength = (s) => Array.from(s).length;

// ---- file shapes: an unknown shape is stale, never a pass

const validGates = (v) =>
  isObject(v) &&
  typeof v.tree === "string" &&
  Array.isArray(v.gates) &&
  v.gates.length === NAMES.length &&
  NAMES.every((n) => v.gates.filter((g) => isObject(g) && g.name === n).length === 1) &&
  v.gates.every(
    (g) =>
      isObject(g) &&
      STATUS.includes(g.status) &&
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
    (f) => isObject(f) && ["id", "source", "severity", "where", "text"].every((k) => typeof f[k] === "string") && typeof f.mustFix === "boolean" && (f.state === "open" || f.state === "fixed"),
  );

// ---- pr-body.md

// Text of a finding, a notice or a command is somebody else's text in a pull request body. It stands in a code span longer than any backtick run in it, on one line, so it opens no heading, mentions no account, closes no issue by a keyword and forges no Issue line.
function span(value) {
  const clean = String(value).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim();
  if (clean === "") return "`(empty)`";
  const longest = Math.max(0, ...(clean.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const pad = clean.startsWith("`") || clean.endsWith("`") ? " " : "";
  return `${fence}${pad}${clean}${pad}${fence}`;
}

// The issue lines, the gate lines and the notices are never cut. The open findings are listed in finish.json order until the next would pass the limit; a fixed part that is over the limit by itself is still written whole.
function prBody(trailers, gates, finish) {
  const issues = [...new Set(trailers)].sort((a, b) => a - b).map((n) => `Issue: #${n}\n`);
  const gateLines = NAMES.map((name) => gates.gates.find((g) => g.name === name)).map((g) => `- ${g.name}: ${g.status}${typeof g.command === "string" ? ` ${span(g.command)}` : ""}\n`);
  const head = `${issues.length > 0 ? `${issues.join("")}\n` : ""}## Gates\n\n${gateLines.join("")}\n## Code Review\n\nRound: ${finish.round}\n`;
  const tail = finish.notices.length > 0 ? `\n## Notices\n\n${finish.notices.map((n) => `- ${span(n)}\n`).join("")}` : "";
  const items = finish.findings.filter((f) => f.state === "open").map((f) => `- ${f.mustFix ? "must-fix " : ""}${span(`${f.id} (${f.severity}) ${f.where}: ${f.text}`)}\n`);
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

function gitEnv(extra) {
  const key = (k) => (process.platform === "win32" ? k.toUpperCase() : k);
  const dropped = new Set(DROPPED.map(key));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!dropped.has(key(k))) env[k] = v;
  env.GIT_OPTIONAL_LOCKS = "0";
  return Object.assign(env, extra);
}

// The injected runner replaces spawnSync and nothing else: the same cwd, environment and limits reach it.
function start(ctx, args, env) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = ctx.spawn("git", args, { cwd: ctx.repo, env: gitEnv(env), maxBuffer: Infinity, windowsHide: true });
  if (r.error) throw new ProbeError(`git ${args[0]}`, r.error.message);
  return { status: r.status, out: text(r.stdout), err: text(r.stderr) };
}

function must(ctx, args, probe = `git ${args[0]}`) {
  const r = start(ctx, args);
  if (r.status !== 0) throw new ProbeError(probe, firstLine(r.err) || `exit ${r.status}`);
  return r;
}

// gate.js and finish.js run with the Node that runs this script, no stdin and no time limit: a stale gates.json runs the unit suite inside this call.
function child(ctx, script, args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = ctx.spawn(process.execPath, [script, ...args], { cwd: ctx.repo, env: gitEnv(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: Infinity, windowsHide: true });
  if (r.error) throw new ProbeError(path.basename(script), r.error.message);
  return { status: r.status, out: text(r.stdout), err: text(r.stderr) };
}

// A sha read back is used only when it is 40 or 64 hex characters.
function shaOf(ctx, rev) {
  const out = must(ctx, ["rev-parse", "--verify", rev]).out.trim();
  if (!HEX.test(out)) throw new ProbeError(`git rev-parse ${rev}`, "no sha on its output");
  return out;
}

function verify(ctx, ref) {
  const r = start(ctx, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (r.status !== 0 && r.status !== 1) throw new ProbeError(`git rev-parse ${ref}`, firstLine(r.err) || `exit ${r.status}`);
  if (r.status === 1) return null;
  const out = r.out.trim();
  if (!HEX.test(out)) throw new ProbeError(`git rev-parse ${ref}`, "no sha on its output");
  return out;
}

// HEAD is judged by symbolic-ref and must equal the full ref byte for byte.
function headProblem(ctx, branch) {
  const r = start(ctx, ["symbolic-ref", "--quiet", "HEAD"]);
  if (r.status === 1) return `HEAD is detached, not the run branch ${branch}`;
  if (r.status !== 0) throw new ProbeError("git symbolic-ref", firstLine(r.err) || `exit ${r.status}`);
  return r.out.replace(/\n$/, "") === `refs/heads/${branch}` ? null : `HEAD is not the run branch ${branch}`;
}

function openOperation(ctx) {
  const args = ["rev-parse", "--path-format=absolute"];
  for (const [name] of OPEN_OPERATIONS) args.push("--git-path", name);
  const paths = must(ctx, args).out.split(/\r?\n/);
  const found = OPEN_OPERATIONS.find(([name], i) => paths[i] !== undefined && paths[i] !== "" && fs.existsSync(paths[i]));
  return found === undefined ? null : `an unfinished ${found[1]} is in progress (${found[0]})`;
}

const unmerged = (ctx) => must(ctx, ["diff", "--name-only", "-z", "--diff-filter=U"], "git diff").out.split("\0").filter((n) => n !== "");

function list(names) {
  return names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ");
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
  const merged = start(ctx, [...pinnedConfig(branch), "merge", "--no-ff", "--no-edit", "--no-gpg-sign", "--no-autostash", "--no-verify-signatures", "--no-log", "-m", subject, tip], { GIT_TERMINAL_PROMPT: "0" });
  const inProgress = () => openOperation(ctx) !== null;
  const restored = () => shaOf(ctx, "HEAD^{commit}") === headBefore && headProblem(ctx, branch) === null && trackedChanges(ctx.repo).length === 0 && unmerged(ctx).length === 0 && !inProgress();

  if (merged.status !== 0) {
    const files = unmerged(ctx);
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

  const parents = must(ctx, ["rev-list", "--parents", "-n", "1", "HEAD", "--"]).out.trim().split(" ");
  const bad =
    headProblem(ctx, branch) !== null
      ? `HEAD is no longer the run branch ${branch}`
      : !(parents.length === 3 && parents.every((p) => HEX.test(p)) && parents[1] === headBefore && parents[2] === tip)
        ? "HEAD is not a merge commit with exactly the two parents expected"
        : trackedChanges(ctx.repo).length > 0
          ? `the tree has tracked changes: ${list(trackedChanges(ctx.repo))}`
          : inProgress()
            ? "a merge is still in progress"
            : null;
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

function plainFolder(repo, folder) {
  let at = repo;
  for (const part of path.relative(repo, folder).split(path.sep)) {
    at = path.join(at, part);
    try {
      const st = fs.lstatSync(at);
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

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

  const problem = headProblem(ctx, branch) ?? openOperation(ctx);
  if (problem !== null) return stop(problem);
  const conflicted = unmerged(ctx);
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

  const fetched = start(ctx, ["fetch", "--no-recurse-submodules", "origin"], { GIT_TERMINAL_PROMPT: "0" });
  if (fetched.status !== 0) return stop(`git fetch origin failed: ${firstLine(fetched.err) || `exit ${fetched.status}`}`);

  const runRef = `refs/remotes/origin/${branch}`;
  const intRef = `refs/remotes/origin/${integration}`;
  if (verify(ctx, intRef) === null) return stop(`origin/${integration} is missing after the fetch`);

  const folder = runFolderOf(repo, branch);
  const tree0 = shaOf(ctx, "HEAD^{tree}");
  const before = readRunFile(repo, folder, "finish.json", validFinish);
  const matchedBefore = before !== null && before.tree === tree0;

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
    const stamped = stamp(ctx, branch);
    if (stamped !== null) return stop(stamped);
  }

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
    } else if (merged.length === 1 && merged[0] === intRef && matchedBefore) {
      usable = true;
      rewrite = { ...finish, commit: head, tree };
    }
  }
  if (!usable) return step9("finish.json is missing, unreadable or for another tree: review the tree again");
  if (!plainFolder(repo, folder)) return stop("the run folder is missing or holds a link");
  if (rewrite !== null) writeAtomic(path.join(folder, "finish.json"), `${JSON.stringify(rewrite, null, 2)}\n`);
  const reviewed = rewrite ?? finish;
  const open = reviewed.findings.filter((f) => f.mustFix && f.state === "open");
  if (open.length > 0) return step9(`${open.length} must-fix findings are open: review again`);

  let gates = readRunFile(repo, folder, "gates.json", validGates);
  if (gates === null || gates.tree !== tree) {
    const r = child(ctx, GATE_JS, ["--run", branch, "--repo", repo]);
    if (r.status !== 0 && r.status !== 1) return stop(firstLine(r.err) || (typeof r.status === "number" ? `gate.js exit ${r.status}` : "gate.js did not exit"));
    if (shaOf(ctx, "HEAD^{commit}") !== head || headProblem(ctx, branch) !== null) return stop("HEAD moved while gate.js ran");
    const now = shaOf(ctx, "HEAD^{tree}");
    gates = readRunFile(repo, folder, "gates.json", validGates);
    if (gates === null || gates.tree !== now) return stop(`gate.js left no readable gates.json for ${now}`);
    if (r.status === 1 && !gates.gates.some((g) => g.status === "fail")) return stop("gate.js exited 1 but gates.json holds no failed gate");
  }
  const failed = NAMES.filter((n) => gates.gates.some((g) => g.name === n && g.status === "fail"));
  if (failed.length > 0) return { stop: `gate failed: ${failed.join(", ")}`, action: "fix", gates: failed };

  const issues = new Set();
  for (const message of readRunLog(repo, config, `refs/heads/${branch}`)) for (const n of trailerIssues(message)) issues.add(n);
  writeAtomic(path.join(folder, "pr-body.md"), prBody([...issues], gates, reviewed));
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
