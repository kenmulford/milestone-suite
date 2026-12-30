"use strict";

// The git calls of fold.js, ready.js and save.js, which take a runner `ctx.spawn` in place of spawnSync, so a test can inject one: the same cwd, environment and limits reach it.

const path = require("node:path");

const { gitEnv, withInput } = require("../../hooks/guard/profile.js");
const { ProbeError } = require("../engine/state.js");
const { firstLine } = require("./text.js");
const { lstatOrNull } = require("./files.js");

const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// What a person can leave half done in a checkout, by the git-dir entry that says so. begin and ready stop on the first one found.
const UNFINISHED = [
  ["MERGE_HEAD", "merge"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["sequencer", "cherry-pick or revert"],
];

const text = (v) => (Buffer.isBuffer(v) ? v.toString("utf8") : typeof v === "string" ? v : "");

// git takes no optional lock, so reading state never rewrites the index.
function engineEnv(extra) {
  return Object.assign(gitEnv(), { GIT_OPTIONAL_LOCKS: "0" }, extra);
}

function start(ctx, args, { input, env } = {}) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const opts = { cwd: ctx.repo, env: engineEnv(env), maxBuffer: Infinity, windowsHide: true };
  const r = withInput(input, (feed) => ctx.spawn("git", args, { ...opts, ...feed }));
  if (r.error) throw new ProbeError(`git ${args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? ""}`.trim(), r.error.message);
  return { status: r.status, bytes: r.stdout, out: text(r.stdout), err: text(r.stderr) };
}

function must(ctx, args, probe = `git ${args[0]}`, o) {
  const r = start(ctx, args, o);
  if (r.status !== 0) throw new ProbeError(probe, firstLine(r.err) || `exit ${r.status}`);
  return r;
}

// The sha a full ref names as a commit, or null when it names none; a sha is used only when it is 40 or 64 hex characters.
function verify(ctx, ref) {
  const r = start(ctx, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (r.status !== 0 && r.status !== 1) throw new ProbeError(`git rev-parse ${ref}`, firstLine(r.err) || `exit ${r.status}`);
  if (r.status === 1) return null;
  const out = r.out.trim();
  if (!HEX.test(out)) throw new ProbeError(`git rev-parse ${ref}`, "no sha on its output");
  return out;
}

function isAncestor(ctx, older, newer) {
  const r = start(ctx, ["merge-base", "--is-ancestor", older, newer]);
  if (r.status !== 0 && r.status !== 1) throw new ProbeError("git merge-base", firstLine(r.err) || `exit ${r.status}`);
  return r.status === 0;
}

const unmergedFiles = (ctx) =>
  must(ctx, ["diff", "--name-only", "-z", "--diff-filter=U"], "git diff")
    .out.split("\0")
    .filter((name) => name !== "");

// The first [marker, operation] of UNFINISHED in the git dir of this checkout, or undefined; a linked worktree holds its markers in its own. `wanted` looks for that operation alone, because a rebase that redoes a merge leaves MERGE_HEAD beside its own marker.
function openOperation(ctx, wanted) {
  const dir = must(ctx, ["rev-parse", "--absolute-git-dir"], "git rev-parse").out.replace(/\r?\n$/, "");
  return UNFINISHED.find(([marker, operation]) => (wanted === undefined || operation === wanted) && lstatOrNull(path.join(dir, marker)) !== null);
}

module.exports = { HEX, text, engineEnv, start, must, verify, isAncestor, unmergedFiles, openOperation };
