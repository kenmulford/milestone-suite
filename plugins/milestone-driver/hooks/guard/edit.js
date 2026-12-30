"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readProfile, runGit } = require("./profile.js");
const { isObject, readInput, denyPreTool } = require("./input.js");
const { matchesGlob } = require("./glob.js");

const REASON =
  "milestone-driver: edits to source are blocked outside the implementer. Run /milestone-driver:solve-issue for an issue and /milestone-driver:solve-milestone for a milestone. Outside a running skill, launch the milestone-driver:implementer agent directly only for a small fix the user asked for in chat.";
const IMPLEMENTER = "milestone-driver:implementer";
const SUITE_PREFIX = "milestone-";
const EXEMPT = new Set(["docs", ".claude", ".milestone-config"]);

// The agent_id is the mark of a subagent, so a payload without one is the main session whatever its agent_type says. A suite agent other than the implementer is denied by its exact type.
function mainOrOtherSuiteAgent(input) {
  if (typeof input.agent_id !== "string" || input.agent_id === "") return true;
  const type = input.agent_type;
  return typeof type === "string" && type.startsWith(SUITE_PREFIX) && type !== IMPLEMENTER;
}

// A Write follows a link, so a link whose target does not exist yet lands the file in the target's folder.
const MAX_LINKS = 40;

// The path itself where it exists, else the nearest existing parent with the rest appended, so a file that is not written yet is judged by the folder it will land in. A link met on the way up is read against the real parent and followed. null is a link cycle or more than MAX_LINKS links, which the caller judges as source.
function realPath(p, state = { links: MAX_LINKS }) {
  const rest = [];
  let cur = p;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest);
    } catch {
      let target = null;
      try {
        if (fs.lstatSync(cur).isSymbolicLink()) target = fs.readlinkSync(cur);
      } catch {
        // Not a link, or not readable: the walk goes up a folder.
      }
      const parent = path.dirname(cur);
      if (target !== null) {
        state.links -= 1;
        if (state.links < 0) return null;
        const realParent = realPath(parent, state);
        if (realParent === null) return null;
        cur = path.resolve(realParent, target);
      } else {
        if (parent === cur) return p;
        rest.unshift(path.basename(cur));
        cur = parent;
      }
    }
  }
}

function topLevel(dir) {
  const r = runGit(dir, ["rev-parse", "--show-toplevel"]);
  if (r.error || r.status !== 0) return dir;
  const top = r.stdout.replace(/\r?\n$/, "");
  return top === "" ? dir : top;
}

// The segments of target below base, or null when target is base itself or outside it.
function below(base, target) {
  const rel = path.relative(base, target);
  if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).filter((s) => s !== "");
}

const isText = (v) => typeof v === "string" && v !== "";

// The repo the session started in, CLAUDE_PROJECT_DIR, because a person keeps different settings in different repos and a session that moved to another folder keeps its start repo's profile. The payload cwd stands in only where CLAUDE_PROJECT_DIR is unset or empty, then the process cwd.
function startDir(input, env) {
  if (isText(env.CLAUDE_PROJECT_DIR)) return env.CLAUDE_PROJECT_DIR;
  if (isText(input.cwd)) return input.cwd;
  return process.cwd();
}

// The top level of the start repo and of every worktree that shares its git common dir, each as named and by its real path, so a path given either way is found below it. A linked worktree is a checkout of the start repo wherever it sits.
function basesOf(root) {
  const tops = [root];
  const r = runGit(root, ["worktree", "list", "--porcelain"]);
  if (!r.error && r.status === 0) {
    for (const line of r.stdout.split(/\r?\n/)) if (line.startsWith("worktree ")) tops.push(path.resolve(line.slice(9)));
  }
  const bases = [];
  for (const top of tops) {
    for (const form of [top, realPath(top) || top]) if (!bases.includes(form)) bases.push(form);
  }
  return bases;
}

// The segments of the path below the innermost base that holds it, or null outside them all. A folder in .claude/worktrees/ that git does not list is a checkout too, and a file directly in .claude/worktrees/ is under .claude/.
function locate(bases, target) {
  let segments = null;
  for (const base of bases) {
    const found = below(base, target);
    if (found !== null && (segments === null || found.length < segments.length)) segments = found;
  }
  if (segments === null) return null;
  while (segments[0] === ".claude" && segments[1] === "worktrees" && segments.length >= 4) segments = segments.slice(3);
  return segments;
}

// A path that is ~ or starts ~/ or ~\ is also the path in the home folder, because a shell would expand it there.
function withHome(given) {
  if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) {
    return [given, path.join(os.homedir(), given.slice(2))];
  }
  return [given];
}

function denies(segments, profile) {
  if (segments === null) return false;
  if (segments.length >= 2 && EXEMPT.has(segments[0])) return false;
  const rel = segments.join("/");
  return profile.sourceGlobs.some((glob) => matchesGlob(glob, rel));
}

function run(input, env) {
  if (!mainOrOtherSuiteAgent(input)) return false;
  const toolInput = isObject(input.tool_input) ? input.tool_input : {};
  const named = [toolInput.file_path, toolInput.notebook_path].filter(
    (p) => typeof p === "string" && p !== "",
  );
  if (named.length === 0) return false;
  // The start repo's profile is read once and judges every checkout, because a worktree or a clone in .claude/worktrees/ can hold another driver.json or none.
  const root = topLevel(path.resolve(startDir(input, env)));
  const profile = readProfile(root);
  if (profile === null) return false;
  const bases = basesOf(root);
  // A relative path resolves against the payload cwd, where the tool writes it, and one that lands outside the start repo and its worktrees is not judged.
  const here = isText(input.cwd) ? input.cwd : startDir(input, env);
  for (const given of named.flatMap(withHome)) {
    const resolved = path.resolve(here, given);
    const real = realPath(resolved);
    // A cycle or too long a chain has no place to land, so it is judged as source.
    if (real === null) return true;
    // Each form is judged with its own exemption, so a path through a link into source is denied although the link sits under docs/.
    for (const form of resolved === real ? [resolved] : [resolved, real]) {
      if (denies(locate(bases, form), profile)) return true;
    }
  }
  return false;
}

function main(args, env = process.env) {
  try {
    const input = readInput();
    if (input === null || !run(input, env)) return 0;
    denyPreTool(REASON);
  } catch {
    // The entry sets no onFailure: a throw leaves the edit alone.
  }
  return 0;
}

module.exports = { main, startDir, topLevel, IMPLEMENTER };
