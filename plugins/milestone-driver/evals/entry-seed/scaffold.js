"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
// HOME is empty in a run and a hook can point git at another repo, so every git call carries its identity by -c and none of the caller's GIT_ variables.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const USAGE = "usage: node scaffold.js <case folder> [<branch> <issue>]";
const ISSUE = /^[1-9]\d*$/;
const STUB = path.join(__dirname, "gh-stub.js");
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

// Returns the failure reason, or null.
function checkTable(file) {
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    return `${file} is no JSON: ${err.message}`;
  }
  return Array.isArray(rows) ? null : `${file} is no JSON array`;
}

// The stub and its table live under .eval/, which the repo excludes, so the run's own git calls never see them.
function stubSteps(table, cwd) {
  const eval_ = path.join(cwd, ".eval");
  const origin = path.join(eval_, "origin.git");
  return [
    () => {
      fs.mkdirSync(path.join(cwd, ".git", "info"), { recursive: true });
      fs.appendFileSync(path.join(cwd, ".git", "info", "exclude"), "/.eval/\n");
      fs.mkdirSync(path.join(eval_, "bin"), { recursive: true });
      const gh = path.join(eval_, "bin", "gh");
      fs.copyFileSync(STUB, gh);
      fs.chmodSync(gh, 0o755);
      fs.copyFileSync(table, path.join(eval_, "bin", "table.json"));
    },
    ["init", "-q", "--bare", origin],
    ["remote", "add", "origin", origin],
    ["push", "-q", "origin", "develop"],
  ];
}

// Returns the failure reason, or null. Every check runs before anything is written.
function scaffold(caseDir, branch, issue, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  const change = path.join(caseDir, "change");
  const table = path.join(caseDir, "gh.json");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;
  if (Boolean(branch) !== Boolean(issue))
    return "a branch and an issue are given together";
  if (isDir(change) && !branch) return `${change} needs a branch and an issue`;
  if (branch && !isDir(change)) return `branch ${branch} needs ${change}`;
  // A leading - would be read by git as an option.
  if (branch && branch.startsWith("-")) return `branch ${branch} starts with -`;
  if (issue && !ISSUE.test(issue)) return `issue ${issue} must match ${ISSUE}`;
  const hasTable = fs.existsSync(table);
  if (hasTable) {
    const reason = checkTable(table);
    if (reason !== null) return reason;
  }

  const steps = [
    () => fs.cpSync(project, cwd, { recursive: true }),
    ["init", "-q", "-b", "develop"],
    // The -c flags above reach only this script's own git calls; the run's own `git commit` reads the repo's local config.
    ["config", "user.name", "Eval"],
    ["config", "user.email", "eval@example.com"],
    ["config", "commit.gpgsign", "false"],
    ["add", "-A", "-f"],
    ["commit", "-q", "-m", "seed"],
  ];
  if (hasTable) steps.push(...stubSteps(table, cwd));
  if (branch) {
    steps.push(
      ["checkout", "-q", "-b", branch],
      () => fs.cpSync(change, cwd, { recursive: true }),
      ["add", "-A"],
      ["commit", "-q", "-m", "Add CSV export", "-m", `Issue: #${issue}`],
      ["checkout", "-q", "develop"],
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
  const [caseDir, branch, issue] = process.argv.slice(2);
  const reason = scaffold(caseDir, branch, issue, process.cwd());
  if (reason !== null) {
    process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

module.exports = { scaffold };

if (require.main === module) main();
