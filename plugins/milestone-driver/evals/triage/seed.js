"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
const path = require("node:path");
const { isDir, copy, runSteps, report } = require("../seed-lib.js");

const USAGE = "usage: node seed.js <case folder>";

// Returns the failure reason, or null. The check runs before anything is written.
function seed(caseDir, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;
  return runSteps([copy(project, cwd)], cwd);
}

function main() {
  report("seed", seed(process.argv[2], process.cwd()));
}

module.exports = { seed };

if (require.main === module) main();
