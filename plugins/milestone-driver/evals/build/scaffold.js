"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
// The run branch is detached at its tip because `fold` refuses a checked-out branch, and no commit carries an Issue: trailer because `fold` skips a folded issue.
const path = require("node:path");
const { SEED_STEPS, isDir, copy, runSteps, report } = require("../seed-lib.js");

const USAGE = "usage: node scaffold.js <case folder>";
const BASE = path.join(__dirname, "base");

// Returns the failure reason, or null. Every check runs before anything is written.
function scaffold(caseDir, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  const change = path.join(caseDir, "change");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;

  const steps = [
    copy(BASE, cwd),
    copy(project, cwd),
    ...SEED_STEPS,
    ["branch", "milestone-1-build"],
    ["switch", "-q", "--detach", "milestone-1-build"],
  ];
  if (isDir(change)) {
    steps.push(
      copy(change, cwd),
      ["add", "-A", "-f"],
      ["commit", "-q", "-m", "try 1"],
      ["tag", "try-1"],
      ["branch", "-f", "milestone-1-build", "HEAD"],
    );
  }
  return runSteps(steps, cwd);
}

function main() {
  report("scaffold", scaffold(process.argv[2], process.cwd()));
}

module.exports = { scaffold };

if (require.main === module) main();
