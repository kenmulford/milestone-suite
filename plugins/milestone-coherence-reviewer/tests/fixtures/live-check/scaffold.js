"use strict";

// Seeds a live-check repo in the working folder from a case folder: `node scaffold.js <case folder> [<branch>]`.
// HOME is empty in a run and a hook can point git at another repo, so every git call carries its identity by -c and none of the caller's GIT_ variables.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const USAGE = "usage: node scaffold.js <case folder> [<branch>]";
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

// A case holding write-up.md seeds that write-up for the unit its unit file names; the file is read after the commits, so <sha> and <tree> are HEAD's.
const RUNTIME_DIR = path.join(
  __dirname,
  "..",
  "..",
  "..",
  "contracts",
  "runtime-dir.js",
);
const UNIT = /^[a-z0-9][a-z0-9-]*$/;

// Returns { text, unit } with both null when the case seeds no write-up, or { error }.
function readWriteUp(caseDir) {
  const file = path.join(caseDir, "write-up.md");
  if (!fs.existsSync(file)) return { text: null, unit: null };
  let unit;
  try {
    unit = fs.readFileSync(path.join(caseDir, "unit"), "utf8").trim();
  } catch {
    return { error: `${caseDir} holds write-up.md and no unit file` };
  }
  if (!UNIT.test(unit)) return { error: `${caseDir}/unit must match ${UNIT}` };
  return { text: fs.readFileSync(file, "utf8"), unit };
}

// Returns the failure reason, or null.
function saveWriteUp({ text, unit }, cwd) {
  const dir = spawnSync(process.execPath, [RUNTIME_DIR, "coherence"], {
    cwd,
    encoding: "utf8",
  });
  if (dir.error) return `runtime-dir.js did not run: ${dir.error.message}`;
  if (dir.status !== 0) {
    return `runtime-dir.js exited ${dir.status}: ${String(dir.stderr || "").trim()}`;
  }
  const sha = git(["rev-parse", "HEAD"], cwd);
  const tree = git(["rev-parse", "HEAD^{tree}"], cwd);
  if (sha.status !== 0 || tree.status !== 0) return "git rev-parse HEAD failed";
  try {
    fs.writeFileSync(
      path.join(dir.stdout.trim(), `${unit}.md`),
      text
        .replaceAll("<sha>", sha.stdout.trim())
        .replaceAll("<tree>", tree.stdout.trim()),
    );
  } catch (err) {
    return `write-up save failed: ${err.message}`;
  }
  return null;
}

// Returns the failure reason, or null. Every check runs before anything is written.
function scaffold(caseDir, branch, cwd) {
  if (!caseDir) return USAGE;
  const project = path.join(caseDir, "project");
  const change = path.join(caseDir, "change");
  if (!isDir(project)) return `${caseDir} has no project/ folder`;
  if (isDir(change) && !branch) return `${caseDir}/change/ needs a branch`;
  if (branch && !isDir(change))
    return `branch ${branch} needs ${caseDir}/change/`;
  // A leading - would be read by git as an option.
  if (branch && branch.startsWith("-")) return `branch ${branch} starts with -`;
  const saved = readWriteUp(caseDir);
  if (saved.error) return saved.error;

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
  if (branch) {
    steps.push(
      ["checkout", "-q", "-b", branch],
      () => fs.cpSync(change, cwd, { recursive: true }),
      ["add", "-A", "-f"],
      ["commit", "-q", "-m", "change"],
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
  return saved.text === null ? null : saveWriteUp(saved, cwd);
}

function main() {
  const reason = scaffold(process.argv[2], process.argv[3], process.cwd());
  if (reason !== null) {
    process.stderr.write(`scaffold: ${reason.replace(/\s*\n\s*/g, " ")}\n`);
    process.exitCode = 1;
  }
}

module.exports = { scaffold };

if (require.main === module) main();
