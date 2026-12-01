"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that folder.
// HOME is empty in a run, so the git identity and signing are passed by -c.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const IDENTITY = [
  "-c",
  "user.name=Eval",
  "-c",
  "user.email=eval@example.com",
  "-c",
  "commit.gpgsign=false",
];
const STEPS = [
  ["init", ["init", "-q", "-b", "main"]],
  ["add", ["add", "-A"]],
  ["commit", [...IDENTITY, "commit", "-q", "-m", "seed"]],
];

// Returns the failure reason, or null.
function scaffold(folder) {
  if (!folder) return "usage: node scaffold.js <project folder>";
  try {
    fs.cpSync(folder, process.cwd(), { recursive: true });
  } catch (err) {
    return `copy of ${folder} failed: ${err.message}`;
  }
  for (const [label, args] of STEPS) {
    const out = spawnSync("git", args, { encoding: "utf8" });
    if (out.error) return `git ${label} did not run: ${out.error.message}`;
    if (out.status !== 0) {
      const detail = String(out.stderr || "").trim();
      return `git ${label} exited ${out.status}${detail ? `: ${detail}` : ""}`;
    }
  }
  return null;
}

const reason = scaffold(process.argv[2]);
if (reason !== null) {
  process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
  process.exitCode = 1;
}
