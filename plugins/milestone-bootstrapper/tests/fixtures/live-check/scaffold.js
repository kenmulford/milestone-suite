"use strict";

// Seeds a live-check repo in the working folder from a case's project/ folder: `node scaffold.js <case>/project`.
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
  ["init", "-q", "-b", "main"],
  ["add", "-A"],
  ["commit", "-q", "-m", "seed"],
];

// Returns the failure reason, or null.
function scaffold(folder) {
  if (!folder) return "usage: node scaffold.js <project folder>";
  try {
    fs.cpSync(folder, process.cwd(), { recursive: true });
  } catch (err) {
    return `copy of ${folder} failed: ${err.message}`;
  }
  for (const args of STEPS) {
    const out = spawnSync("git", [...IDENTITY, ...args], { encoding: "utf8" });
    if (out.error) return `git ${args[0]} did not run: ${out.error.message}`;
    if (out.status !== 0) {
      const detail = String(out.stderr || "").trim();
      return `git ${args[0]} exited ${out.status}${detail ? `: ${detail}` : ""}`;
    }
  }
  return null;
}

const reason = scaffold(process.argv[2]);
if (reason !== null) {
  process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
  process.exitCode = 1;
}
