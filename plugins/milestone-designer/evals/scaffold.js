"use strict";

// Nothing copies a case's project/ into the run, so each case's scaffold.sh starts this script with that case folder.
// HOME is empty in a run and a hook can point git at another repo, so every git call carries its identity by -c and none of the caller's GIT_ variables.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// A Windows run would otherwise start a git.exe that the checkout holds.
process.env.NoDefaultCurrentDirectoryInExePath = "1";

const USAGE = "usage: node scaffold.js <case folder>";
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

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// Returns the failure reason, or null.
function step(args, cwd) {
  const out = spawnSync("git", [...CONFIG, ...args], {
    cwd,
    env: gitEnv(),
    encoding: "utf8",
  });
  if (out.error) return `git ${args[0]} did not run: ${out.error.message}`;
  if (out.status !== 0) {
    const detail = String(out.stderr || "").trim();
    return `git ${args[0]} exited ${out.status}${detail ? `: ${detail}` : ""}`;
  }
  return null;
}

// Returns the failure reason, or null. Every check runs before anything is written.
function scaffold(caseDir, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;
  try {
    fs.cpSync(project, cwd, { recursive: true });
  } catch (err) {
    return `copy into ${cwd} failed: ${err.message}`;
  }
  const steps = [
    ["init", "-q", "-b", "develop"],
    // The -c flags above reach only this script's own git calls; the run's own `git commit` reads the repo's local config.
    ["config", "user.name", "Eval"],
    ["config", "user.email", "eval@example.com"],
    ["config", "commit.gpgsign", "false"],
    ["add", "-A", "-f"],
    ["commit", "-q", "-m", "seed"],
  ];
  for (const args of steps) {
    const reason = step(args, cwd);
    if (reason !== null) return reason;
  }
  return null;
}

function main() {
  const reason = scaffold(process.argv[2], process.cwd());
  if (reason !== null) {
    process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

module.exports = { scaffold };

if (require.main === module) main();
