"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
const fs = require("node:fs");
const path = require("node:path");

const USAGE = "usage: node seed.js <case folder>";

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// Returns the failure reason, or null. The check runs before anything is written.
function seed(caseDir, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;
  try {
    fs.cpSync(project, cwd, { recursive: true });
  } catch (err) {
    return `copy into ${cwd} failed: ${err.message}`;
  }
  return null;
}

function main() {
  const reason = seed(process.argv[2], process.cwd());
  if (reason !== null) {
    process.stderr.write(`seed: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

module.exports = { seed };

if (require.main === module) main();
