"use strict";

// engine.js land --run <branch> --width <n> (--issue <n> | --group): the implementer's git steps after its commit. A call after a conflict goes on from the stopped rebase.

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { oneLine, firstLine } = require("../shared/text.js");
const { StopError } = require("../shared/cli.js");
const { start, must, verify } = require("../shared/git.js");
const { ProbeError } = require("./state.js");
const { fold } = require("./fold.js");
const { readNote, writeNote, unmergedFiles, flagProblem, isCount } = require("./prepare.js");

const BOOLEAN = ["group"];
// Over all land calls of one prepare: the count is in the start note.
const MAX_REBASES = 3;
const HEADS = "refs/heads/";

// The git dir of this checkout, because a linked worktree holds its rebase in its own.
function rebasing(ctx) {
  const dir = must(ctx, ["rev-parse", "--absolute-git-dir"], "git rev-parse").out.replace(/\r?\n$/, "");
  return ["rebase-merge", "rebase-apply"].some((name) => fs.existsSync(path.join(dir, name)));
}

// The implementer's own commit: the one a stopped rebase is applying, else HEAD. "" when git names none, so the line that reports a failure never fails itself.
function ownCommit(ctx) {
  try {
    return (rebasing(ctx) ? verify(ctx, "REBASE_HEAD") : null) ?? verify(ctx, "HEAD") ?? "";
  } catch (err) {
    if (err instanceof ProbeError) return "";
    throw err;
  }
}

function land({ repo, branch, width, issue, group = false }) {
  const ctx = { repo, spawn: childProcess.spawnSync };
  const out = (status, extra) => ({ command: "land", ...(group ? { mode: "group" } : {}), status, branch, ...(group ? {} : { issue }), ...extra });
  const refuse = (stop, extra) => out("refused", { ...extra, stop: oneLine(stop), commit: ownCommit(ctx) });
  const conflict = (files) => out("conflict", { files, stop: oneLine(`conflict in ${files.join(", ")}`), commit: ownCommit(ctx) });
  const stoppedRebase = (r, probe) => {
    const files = rebasing(ctx) ? unmergedFiles(ctx) : [];
    return files.length > 0 ? conflict(files) : refuse(`${probe}: ${firstLine(r.err) || `exit ${r.status}`}`);
  };
  try {
    const note = readNote(repo, branch);
    if (note === null) return refuse(`no readable start note of ${branch}, which engine.js prepare writes`);
    if (rebasing(ctx)) {
      const files = unmergedFiles(ctx);
      if (files.length > 0) return conflict(files);
      // GIT_EDITOR outranks core.editor, so both are set: no editor may open in an unattended run.
      const r = start(ctx, ["-c", "core.editor=true", "rebase", "--continue"], { env: { GIT_EDITOR: "true" } });
      if (r.status !== 0) return stoppedRebase(r, "git rebase --continue");
    }
    let folded = fold({ repo, branch, issue, group });
    while (folded.status === "conflict") {
      if (note.rebases >= MAX_REBASES) return refuse(`${folded.stop} after ${MAX_REBASES} rebases`, { files: folded.files });
      // Counted before the rebase starts, so a killed call still counts.
      note.rebases++;
      writeNote(repo, branch, note);
      const r = start(ctx, ["rebase", `${HEADS}${branch}`]);
      if (r.status !== 0) return stoppedRebase(r, "git rebase");
      folded = fold({ repo, branch, issue, group });
    }
    if (folded.status !== "folded" && folded.status !== "noop") return refuse(folded.stop);
    const done = out(folded.status, { commit: folded.commit });
    // Width 1 stays detached, because fold refuses a run branch that a worktree has checked out.
    const to = width === 1 ? ["--detach", `${HEADS}${branch}`] : note.branch === null ? ["--detach", note.commit] : ["--no-guess", note.branch];
    try {
      must(ctx, ["switch", ...to], "git switch");
    } catch (err) {
      if (!(err instanceof ProbeError)) throw err;
      // The fold stands, so the status and the commit stay.
      return { ...done, stop: oneLine(err.message) };
    }
    return done;
  } catch (err) {
    if (err instanceof ProbeError || err instanceof StopError) return refuse(err.message);
    throw err;
  }
}

function usageProblem(args) {
  const problem = flagProblem(args, ["issue", ...BOOLEAN]);
  if (problem !== null) return problem;
  if (Object.hasOwn(args, "issue") === Object.hasOwn(args, "group")) return "give one of --issue <n> and --group";
  if (Object.hasOwn(args, "issue") && !isCount(args.issue)) return "--issue must be a positive integer without a leading zero";
  return null;
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const group = args.group === true;
  return land({ repo: args.repo, branch: args.run, width: Number(args.width), group, ...(group ? {} : { issue: Number(args.issue) }) });
}

module.exports = { run, BOOLEAN };
