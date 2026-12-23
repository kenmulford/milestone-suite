"use strict";

// engine.js prepare --run <branch> --width <n> [--earlier <sha>]: the implementer's git steps before its build.

const childProcess = require("node:child_process");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { oneLine, firstLine, isObject } = require("../shared/text.js");
const { StopError } = require("../shared/cli.js");
const { HEX, start, must, verify, isAncestor, unmergedFiles } = require("../shared/git.js");
const { folderName, ensureRunFolder } = require("../shared/run-folder.js");
const { writeAtomic } = require("../shared/files.js");
const { ProbeError, RUN_BRANCH, runFolderOf, readRunFile } = require("./state.js");
const { saveRun, currentBranch } = require("./save.js");

// land runs in a later process, so where prepare started stands in a file: {branch, commit, rebases}, with branch null for a detached HEAD.
const NOTE = "start.json";
const HEADS = "refs/heads/";
const EARLIER = /^[0-9a-f]{7,64}$/;

// A branch that starts with `-` would reach git switch as a flag.
const validNote = (v) =>
  isObject(v) &&
  (v.branch === null || (typeof v.branch === "string" && /^[^-]/.test(v.branch))) &&
  typeof v.commit === "string" &&
  HEX.test(v.commit) &&
  Number.isSafeInteger(v.rebases) &&
  v.rebases >= 0;

const readNote = (repo, branch) => readRunFile(repo, runFolderOf(repo, branch), NOTE, validNote);

function writeNote(repo, branch, note) {
  const folder = ensureRunFolder(repo, folderName(branch), (message) => new StopError(message));
  writeAtomic(path.join(folder, NOTE), `${JSON.stringify(note)}\n`, StopError);
}

const isCount = (v) => typeof v === "string" && /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v));

// The flags prepare and land share; `known` names the command's own besides them.
function flagProblem(args, known) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "width", ...known].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || !RUN_BRANCH.test(args.run)) return "--run needs a run branch: milestone-<number>[-slug] or issue/<n>[-slug]";
  if (!isCount(args.width)) return "--width must be a positive integer without a leading zero";
  return null;
}

function bring(ctx, sha, tip) {
  // An agent reports the sha, so it can name no commit or more than one. merge-base exits 128 on either, which would refuse every later try.
  const commit = verify(ctx, sha);
  if (commit === null) return { earlier: "unknown" };
  if (isAncestor(ctx, commit, tip)) return { earlier: "held" };
  const pick = start(ctx, ["cherry-pick", "--no-commit", commit]);
  if (pick.status === 0) {
    // The pick stages what it brings, and the implementer stages by name.
    must(ctx, ["restore", "--staged", "--", "."]);
    return { earlier: "brought" };
  }
  const files = unmergedFiles(ctx);
  if (files.length === 0) throw new ProbeError("git cherry-pick", firstLine(pick.err) || `exit ${pick.status}`);
  // --no-commit leaves no cherry-pick to abort, and restore stops on a file that one side deleted.
  must(ctx, ["reset", "--merge"], "git reset");
  return { earlier: "conflict", files };
}

function prepare({ repo, branch, width, earlier }) {
  const ctx = { repo, spawn: childProcess.spawnSync };
  const out = (status, extra) => ({ command: "prepare", status, branch, ...extra });
  const refuse = (stop) => out("refused", { stop: oneLine(stop) });
  // Outside the try, because a profile error is exit 3 and not a refusal.
  const config = width === 1 ? readConfig(repo) : null;
  try {
    const tip = verify(ctx, `${HEADS}${branch}`);
    if (tip === null) return refuse(`branch ${branch} does not exist`);
    // Before HEAD moves: saveRun judges what a killed try left by where HEAD stands. A higher width builds in a fresh worktree.
    const kept = width === 1 ? saveRun(repo, config, branch).kept : [];
    const commit = verify(ctx, "HEAD");
    if (commit === null) return refuse("HEAD has no commit");
    const from = currentBranch(repo);
    // Written before the switch, after which the start can no longer be read.
    writeNote(repo, branch, { branch: from?.startsWith(HEADS) ? from.slice(HEADS.length) : null, commit, rebases: 0 });
    must(ctx, ["switch", "--detach", tip], "git switch");
    return out("ready", { commit: tip, kept, ...(earlier === undefined ? { earlier: "none" } : bring(ctx, earlier, tip)) });
  } catch (err) {
    if (err instanceof ProbeError || err instanceof StopError) return refuse(err.message);
    throw err;
  }
}

function usageProblem(args) {
  const problem = flagProblem(args, ["earlier"]);
  if (problem !== null) return problem;
  if (Object.hasOwn(args, "earlier") && (typeof args.earlier !== "string" || !EARLIER.test(args.earlier))) return "--earlier must be 7 to 64 hex characters";
  return null;
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  return prepare({ repo: args.repo, branch: args.run, width: Number(args.width), earlier: args.earlier });
}

module.exports = { run, readNote, writeNote, flagProblem, isCount };
