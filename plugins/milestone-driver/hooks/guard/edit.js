"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readProfile, runGit } = require("./profile.js");
const { matchesGlob } = require("./glob.js");

const REASON =
  "milestone-driver: edits to source are blocked outside the implementer. Dispatch the milestone-driver:implementer agent to make this change.";
const IMPLEMENTER = "milestone-driver:implementer";
const SUITE_PREFIX = "milestone-";
const EXEMPT = new Set(["docs", ".claude", ".milestone-config"]);

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// An unreadable payload names no path, so the edit goes ahead.
function readInput() {
  try {
    if (process.stdin.isTTY) return null;
    const parsed = JSON.parse(fs.readFileSync(0, "utf8"));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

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

// A project root as named and by its real path, so a path given either way is found below it.
function projectOf(dir) {
  const root = topLevel(dir);
  const real = realPath(root) || root;
  return { real, forms: real === root ? [root] : [root, real] };
}

// The payload cwd and CLAUDE_PROJECT_DIR are both roots, because a session that moved to another folder must not unguard the project.
function projectsOf(input, env) {
  const named = [input.cwd, env.CLAUDE_PROJECT_DIR].filter((d) => typeof d === "string" && d !== "");
  if (named.length === 0) named.push(process.cwd());
  const projects = [];
  for (const dir of named) {
    const project = projectOf(path.resolve(dir));
    if (!projects.some((p) => p.real === project.real)) projects.push(project);
  }
  return projects;
}

// Every root that holds the path, with the checkout dir and the segments below it. A folder in .claude/worktrees/ is a checkout of its own, and a file directly in .claude/worktrees/ is under .claude/. A root with a profile inside another root judges its own paths alone, so its exempt folders are not read against the outer base; one without a profile judges nothing, so the outer root still does.
function locate(projects, target, profiles) {
  const hits = [];
  for (const project of projects) {
    for (const base of project.forms) {
      let segments = below(base, target);
      if (segments === null) continue;
      let dir = base;
      while (segments[0] === ".claude" && segments[1] === "worktrees" && segments.length >= 4) {
        dir = path.join(dir, ".claude", "worktrees", segments[2]);
        segments = segments.slice(3);
      }
      hits.push({ project, dir, segments });
      break;
    }
  }
  return hits.filter(
    (hit) =>
      !hits.some(
        (other) =>
          other !== hit &&
          below(hit.project.real, other.project.real) !== null &&
          profileOf(other.dir, profiles) !== null,
      ),
  );
}

// A path that is ~ or starts ~/ or ~\ is also the path in the home folder, because a shell would expand it there.
function withHome(given) {
  if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) {
    return [given, path.join(os.homedir(), given.slice(2))];
  }
  return [given];
}

function profileOf(dir, profiles) {
  if (!profiles.has(dir)) profiles.set(dir, readProfile(dir));
  return profiles.get(dir);
}

function denies(found, profiles) {
  if (found === null) return false;
  const { dir, segments } = found;
  if (segments.length >= 2 && EXEMPT.has(segments[0])) return false;
  const profile = profileOf(dir, profiles);
  if (profile === null) return false;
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
  const projects = projectsOf(input, env);
  const start = typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : env.CLAUDE_PROJECT_DIR || process.cwd();
  const profiles = new Map();
  for (const given of named.flatMap(withHome)) {
    const resolved = path.resolve(start, given);
    const real = realPath(resolved);
    if (real === null) {
      // A cycle or too long a chain has no place to land, so with a profile it is judged as source.
      const hits = locate(projects, resolved, profiles);
      const dirs = hits.length > 0 ? hits.map((h) => h.dir) : projects.map((p) => p.forms[0]);
      if (dirs.some((dir) => profileOf(dir, profiles) !== null)) return true;
      continue;
    }
    // Each form is judged with its own exemption, so a path through a link into source is denied although the link sits under docs/.
    for (const form of resolved === real ? [resolved] : [resolved, real]) {
      if (locate(projects, form, profiles).some((hit) => denies(hit, profiles))) return true;
    }
  }
  return false;
}

function main(args, env = process.env) {
  try {
    const input = readInput();
    if (input === null || !run(input, env)) return 0;
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: REASON,
        },
      })}\n`,
    );
  } catch {
    // The entry sets no onFailure: a throw leaves the edit alone.
  }
  return 0;
}

module.exports = { main };
