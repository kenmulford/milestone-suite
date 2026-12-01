"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
const fs = require("node:fs");
const path = require("node:path");
const { SEED_STEPS, isDir, copy, runSteps, report } = require("../seed-lib.js");

const USAGE = "usage: node scaffold.js <case folder> [<branch> <issue>]";
const ISSUE = /^[1-9]\d*$/;
const STUB = path.join(__dirname, "gh-stub.js");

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

  const steps = [copy(project, cwd), ...SEED_STEPS];
  if (hasTable) steps.push(...stubSteps(table, cwd));
  if (branch) {
    steps.push(
      ["checkout", "-q", "-b", branch],
      copy(change, cwd),
      ["add", "-A"],
      ["commit", "-q", "-m", "Add CSV export", "-m", `Issue: #${issue}`],
      ["checkout", "-q", "develop"],
    );
  }
  return runSteps(steps, cwd);
}

function main() {
  const [caseDir, branch, issue] = process.argv.slice(2);
  report("scaffold", scaffold(caseDir, branch, issue, process.cwd()));
}

module.exports = { scaffold };

if (require.main === module) main();
