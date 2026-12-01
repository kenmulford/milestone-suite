"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
// HOME is empty in a run and a hook can point git at another repo, so every git call carries its identity by -c and none of the caller's GIT_ variables.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const USAGE = "usage: node scaffold.js <case folder> [<branch>]";
const CONFIG = [
  "-c",
  "user.name=Eval",
  "-c",
  "user.email=eval@example.com",
  "-c",
  "init.defaultBranch=develop",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "core.autocrlf=false",
];

function gitEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  // git documents /dev/null as "no file" on every system, so os.devNull is not used.
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
}

function git(args, cwd) {
  return spawnSync("git", [...CONFIG, ...args], {
    cwd,
    env: gitEnv(),
    encoding: "utf8",
  });
}

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// Returns the failure reason, or null.
function step(args, cwd) {
  const out = git(args, cwd);
  if (out.error) return `git ${args[0]} did not run: ${out.error.message}`;
  if (out.status !== 0) {
    const detail = String(out.stderr || "").trim();
    return `git ${args[0]} exited ${out.status}${detail ? `: ${detail}` : ""}`;
  }
  return null;
}

// Returns the failure reason, or null. Every check runs before anything is written.
function scaffold(caseDir, branch, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  const change = path.join(caseDir, "change");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;
  if (isDir(change) && !branch) return `${caseDir}/change/ needs a branch`;
  if (branch && !isDir(change)) return `branch ${branch} needs ${caseDir}/change/`;

  const steps = [
    () => fs.cpSync(project, cwd, { recursive: true }),
    ["init", "-q", "-b", "develop"],
    ["add", "-A", "-f"],
    ["commit", "-q", "-m", "seed"],
  ];
  if (branch) {
    steps.push(
      ["checkout", "-q", "-b", branch],
      () => fs.cpSync(change, cwd, { recursive: true }),
      ["add", "-A", "-f"],
      ["commit", "-q", "-m", "change"],
    );
  }
  for (const item of steps) {
    if (typeof item === "function") {
      try {
        item();
      } catch (err) {
        return `copy into ${cwd} failed: ${err.message}`;
      }
      continue;
    }
    const reason = step(item, cwd);
    if (reason !== null) return reason;
  }
  return null;
}

function main() {
  const reason = scaffold(process.argv[2], process.argv[3], process.cwd());
  if (reason !== null) {
    process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

module.exports = { scaffold, git };

if (require.main === module) main();
