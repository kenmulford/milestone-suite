"use strict";

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { readProfile, isDenied, denyText } = require("./profile.js");

const TOOL = /^mcp__.*[Gg]it[Hh]ub.*__(create_pull_request|update_pull_request|merge_pull_request|push_files|create_or_update_file|delete_file)$/;
const NAME = /^[A-Za-z0-9_.-]+$/;
const DIGITS = /^[1-9][0-9]*$/;
const HEAD_PREFIXES = ["refs/heads/", "heads/"];
const UNKNOWN_BASE = "unknown base";
const UNKNOWN_BRANCH = "unknown branch";
const GH_TIMEOUT_MS = 20000;
const EXIT_BLOCK = 2;

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const present = (v) => v !== undefined && v !== null;

function readInput() {
  try {
    if (process.stdin.isTTY) return null;
    const parsed = JSON.parse(fs.readFileSync(0, "utf8"));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validRepo(owner, repo) {
  const ok = (s) =>
    typeof s === "string" && NAME.test(s) && s !== "." && s !== ".." && !s.startsWith("-");
  return ok(owner) && ok(repo);
}

function pullNumber(n) {
  if (typeof n === "number") return Number.isSafeInteger(n) && n > 0 ? String(n) : null;
  return typeof n === "string" && DIGITS.test(n) ? n : null;
}

// The values are data: gh starts only on a well formed owner, repo and number, by argv with no shell. Only exit 0 with exactly one non-empty line is an answer, and a timeout or any other result is none.
function gh(args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: Infinity,
    timeout: GH_TIMEOUT_MS,
    windowsHide: true,
  });
  if (r.error || r.status !== 0 || typeof r.stdout !== "string") return null;
  const lines = r.stdout.split(/\r?\n/).filter((line) => line !== "");
  return lines.length === 1 ? lines[0] : null;
}

function prBase(owner, repo, number) {
  const n = pullNumber(number);
  if (n === null || !validRepo(owner, repo)) return null;
  return gh(["pr", "view", n, "-R", `${owner}/${repo}`, "--json", "baseRefName", "--jq", ".baseRefName"]);
}

function defaultBranch(owner, repo) {
  if (!validRepo(owner, repo)) return null;
  return gh(["api", `repos/${owner}/${repo}`, "--jq", ".default_branch"]);
}

// A branch is judged without a leading refs/heads/ or heads/, repeated, so a doubled prefix cannot hide a protected name.
function bare(branch) {
  let name = branch;
  for (let again = true; again; ) {
    again = false;
    for (const prefix of HEAD_PREFIXES) {
      if (name.startsWith(prefix)) {
        name = name.slice(prefix.length);
        again = true;
      }
    }
  }
  return name;
}

// Returns null to let the call pass, else the action and the branch the deny text names.
function judge(action, input, profile) {
  const baseOf = (verb, value) => {
    if (typeof value !== "string" || value === "") return { action: verb, branch: UNKNOWN_BASE };
    return value === profile.integrationBranch ? null : { action: verb, branch: value };
  };
  switch (action) {
    case "create_pull_request":
      return baseOf("opening a PR", input.base);
    case "update_pull_request":
      return present(input.base) ? baseOf("retargeting a PR", input.base) : null;
    case "merge_pull_request": {
      const found = prBase(input.owner, input.repo, input.pullNumber);
      return found === null ? { action: "merging a PR", branch: UNKNOWN_BASE } : baseOf("merging a PR", found);
    }
    default: {
      let branch = input.branch;
      if (branch === undefined || branch === "") branch = defaultBranch(input.owner, input.repo);
      if (typeof branch !== "string") return { action: "pushing", branch: UNKNOWN_BRANCH };
      branch = bare(branch);
      if (branch === "") return { action: "pushing", branch: UNKNOWN_BRANCH };
      return isDenied(branch, profile) ? { action: "pushing", branch } : null;
    }
  }
}

function block(profile) {
  const tail = profile
    ? ` Agents stop at the integration branch '${profile.integrationBranch}'; anything past it is a human step.`
    : "";
  process.stderr.write(
    `milestone-driver: the GitHub call is blocked because it could not be judged.${tail}\n`,
  );
  return EXIT_BLOCK;
}

// Where a profile exists, an unreadable payload or a throw ends in a non-zero exit, which the hooks.json entry's onFailure turns into a block. With none, the call passes without output.
function main(args, env = process.env) {
  const input = readInput();
  const payloadDir = input && typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : null;
  // The payload cwd's own profile decides where it has one, and CLAUDE_PROJECT_DIR's where it has none, so a session that moved to a folder without a profile stays guarded.
  const dirs = [payloadDir, env.CLAUDE_PROJECT_DIR].filter((d) => typeof d === "string" && d !== "");
  if (dirs.length === 0) dirs.push(process.cwd());
  const name = input && typeof input.tool_name === "string" ? input.tool_name : null;
  if (name !== null && !TOOL.test(name)) return 0;
  let profile = null;
  try {
    for (const dir of dirs) {
      profile = readProfile(dir);
      if (profile !== null) break;
    }
    if (profile === null) return 0;
    if (name === null) return block(profile);
    const toolInput = isObject(input.tool_input) ? input.tool_input : {};
    const verdict = judge(TOOL.exec(name)[1], toolInput, profile);
    if (verdict === null) return 0;
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: denyText(verdict.action, verdict.branch, profile),
        },
      })}\n`,
    );
    return 0;
  } catch {
    return block(profile);
  }
}

module.exports = { main };
