"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readProfile, runGit, boundaryText, trimEol } = require("./profile.js");
const { isObject, readInput } = require("./input.js");
const { install } = require("./install.js");

const PREFIX = "milestone-driver: ";
const LOCK = "milestone-driver.lock";
const SAFE_BRANCH = /^[^\s'"`\\\x00-\x1f\x7f]+$/u;

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

// The repo the session started in, CLAUDE_PROJECT_DIR, because a person keeps different settings in different repos. The cwd field of the hook's stdin stands in only where CLAUDE_PROJECT_DIR is unset or empty, then the process cwd.
function projectDir(input, env) {
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  if (typeof input.cwd === "string" && input.cwd !== "") return input.cwd;
  return process.cwd();
}

// The lock is {"pid": <CLAUDE_PID>, "branch": "<run branch>"} in the common git folder. A link is never followed, and a branch with a control character or a quote is not printed, because the line enters the session.
function heldBranch(dir, env) {
  const pid = env.CLAUDE_PID;
  if (!pid) return null;
  const common = runGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.error || common.status !== 0) return null;
  const file = path.join(trimEol(common.stdout), LOCK);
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
  const dir = projectDir(readInput() ?? {}, env);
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
    `${PREFIX}Run /milestone-driver:solve-issue for an issue and /milestone-driver:solve-milestone for a milestone.`,
    `${PREFIX}Give a whole plan or brief to /milestone-feeder:plan and then /milestone-feeder:create, and a milestone made outside the suite to /milestone-feeder:adopt.`,
    `${PREFIX}The feeder decides between one milestone and an epic, and an epic is built with /milestone-driver:solve-issue <epic number>.`,
    `${PREFIX}Run each skill whole, never by calling its workflows, scripts or agents one at a time.`,
    `${PREFIX}Outside a running skill, launch the milestone-driver:implementer agent directly only for a small fix the user asked for in chat.`,
    `${PREFIX}${boundaryText(profile)}`,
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
