"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that folder.
// The folder holds no graders/, so the run cannot read its answer key.
// HOME is empty in a run, so the git identity and signing are passed by -c.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

// A Windows run would otherwise start a git.exe that the checkout holds.
process.env.NoDefaultCurrentDirectoryInExePath = "1";

const IDENTITY = [
  "-c",
  "user.name=Eval",
  "-c",
  "user.email=eval@example.com",
  "-c",
  "commit.gpgsign=false",
];
const STEPS = [
  ["init", "-q", "-b", "develop"],
  ["add", "-A"],
  ["commit", "-q", "-m", "seed"],
];

// Returns the failure reason, or null.
function scaffold(folder) {
  if (!folder) return "usage: node scaffold-project.js <project folder>";
  try {
    fs.cpSync(folder, process.cwd(), { recursive: true });
  } catch (err) {
    return `copy of ${folder} failed: ${err.message}`;
  }
  // plan reads the checkout and the integrationBranch of driver.json, so the repo carries both.
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"])
    delete env[key];
  for (const args of STEPS) {
    const out = spawnSync("git", [...IDENTITY, ...args], { encoding: "utf8", env });
    if (out.error) return `git ${args[0]} did not run: ${out.error.message}`;
    if (out.status !== 0) {
      const detail = String(out.stderr || "").trim();
      return `git ${args[0]} exited ${out.status}${detail ? `: ${detail}` : ""}`;
    }
  }
  return null;
}

function main() {
  const reason = scaffold(process.argv[2]);
  if (reason !== null) {
    process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { scaffold };
