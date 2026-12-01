"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readProfile, runGit, showBranch } = require("./profile.js");
const { install } = require("./install.js");

const PREFIX = "milestone-driver: ";
const LOCK = "milestone-driver.lock";
const SAFE_BRANCH = /^[^\s'"`\\\x00-\x1f\x7f]+$/u;

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

function readInput() {
  try {
    if (process.stdin.isTTY) return {};
    const parsed = JSON.parse(fs.readFileSync(0, "utf8"));
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// The cwd field of the hook's stdin, then CLAUDE_PROJECT_DIR, as the old session hook did.
function projectDir(input, env) {
  if (typeof input.cwd === "string" && input.cwd !== "") return input.cwd;
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  return process.cwd();
}

// The lock is {"pid": <CLAUDE_PID>, "branch": "<run branch>"} in the common git folder. A link is never followed, and a branch with a control character or a quote is not printed, because the line enters the session.
function heldBranch(dir, env) {
  const pid = env.CLAUDE_PID;
  if (!pid) return null;
  const common = runGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.error || common.status !== 0) return null;
  const file = path.join(common.stdout.replace(/\r?\n$/, ""), LOCK);
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const lock = JSON.parse(stripBom(fs.readFileSync(file, "utf8")));
    if (!isObject(lock)) return null;
    if (typeof lock.pid !== "number" && typeof lock.pid !== "string") return null;
    if (String(lock.pid) !== pid) return null;
    return typeof lock.branch === "string" && SAFE_BRANCH.test(lock.branch)
      ? lock.branch
      : null;
  } catch {
    return null;
  }
}

function run(env, lines) {
  const dir = projectDir(readInput(), env);
  const profile = readProfile(dir);
  if (profile === null) return;
  install({
    dir,
    data: env.CLAUDE_PLUGIN_DATA,
    source: path.resolve(__dirname, ".."),
    envFile: env.CLAUDE_ENV_FILE,
    say: (line) => lines.push(line),
  });
  lines.push(
    `${PREFIX}Source files are written only by the milestone-driver:implementer agent.`,
    `${PREFIX}Agents stop at the integration branch '${showBranch(profile.integrationBranch)}'; anything past it is a human step.`,
  );
  const branch = heldBranch(dir, env);
  if (branch !== null)
    lines.push(
      `${PREFIX}This session holds the run lock for '${branch}'. Go on at the first open task item.`,
    );
}

// Never throws and always exits 0: a failed install step prints what the steps before it said, and nothing further.
function main(args, env = process.env) {
  const lines = [];
  try {
    run(env, lines);
  } catch {
    // The rules are pushed only after every install step has passed, so a failure leaves what the steps before it said.
  }
  try {
    if (lines.length > 0) process.stdout.write(`${lines.join("\n")}\n`);
  } catch {
    // A closed stdout is not an install failure.
  }
  return 0;
}

module.exports = { main };
