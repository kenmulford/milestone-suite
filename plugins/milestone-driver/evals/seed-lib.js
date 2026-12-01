"use strict";

// Shared by the seed scripts of the entry, build and triage evals. Each starts from a case folder, so none of them may read a file outside the plugin.
// HOME is empty in a run and a hook can point git at another repo, so every git call carries its identity by -c and none of the caller's GIT_ variables.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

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

// The seed commit on `develop`. The -c flags above reach only this script's own git calls; the run's own `git commit` reads the repo's local config.
const SEED_STEPS = [
  ["init", "-q", "-b", "develop"],
  ["config", "user.name", "Eval"],
  ["config", "user.email", "eval@example.com"],
  ["config", "commit.gpgsign", "false"],
  ["add", "-A", "-f"],
  ["commit", "-q", "-m", "seed"],
];

function gitEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  // git documents /dev/null as "no file" on every system, so os.devNull is not used.
  // Windows would otherwise run a git.exe that the folder of the run holds.
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    NoDefaultCurrentDirectoryInExePath: "1",
  };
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

// A step that copies a folder into the run.
const copy = (from, cwd) => () => fs.cpSync(from, cwd, { recursive: true });

// Returns the failure reason, or null.
function gitStep(args, cwd) {
  const out = git(args, cwd);
  if (out.error) return `git ${args[0]} did not run: ${out.error.message}`;
  if (out.status !== 0) {
    const detail = String(out.stderr || "").trim();
    return `git ${args[0]} exited ${out.status}${detail ? `: ${detail}` : ""}`;
  }
  return null;
}

// A step is a function or the argv of one git call. Returns the failure reason of the first that fails, or null.
function runSteps(steps, cwd) {
  for (const item of steps) {
    if (typeof item === "function") {
      try {
        item();
      } catch (err) {
        return `copy into ${cwd} failed: ${err.message}`;
      }
      continue;
    }
    const reason = gitStep(item, cwd);
    if (reason !== null) return reason;
  }
  return null;
}

// A failure is one stderr line that starts with the script's name, and exit code 1.
function report(name, reason) {
  if (reason !== null) {
    process.stderr.write(`${name}: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

module.exports = { SEED_STEPS, isDir, copy, runSteps, report };
