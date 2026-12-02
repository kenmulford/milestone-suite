"use strict";

const { spawnSync } = require("node:child_process");

const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath";
const REPO_LOCATING = new Set([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_GLOB_PATHSPECS",
  "GIT_NOGLOB_PATHSPECS",
  "GIT_ICASE_PATHSPECS",
  "GIT_LITERAL_PATHSPECS",
]);

// A git hook sets the variables that locate the repository, and they would point gh and git at the hook's repository, so the child gets none of them. The config and transport variables stay, because gh needs them to resolve remotes. Windows would start a git.exe or gh.exe found in the current folder, so the child gets the variable that stops that search, and the parent holds it for the call because the search reads the parent's value.
function spawnTool(cmd, args, { cwd, input = "" } = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!REPO_LOCATING.has(key.toUpperCase())) env[key] = value;
  }
  env[NO_CWD_EXE] = "1";
  const had = Object.hasOwn(process.env, NO_CWD_EXE);
  const saved = process.env[NO_CWD_EXE];
  process.env[NO_CWD_EXE] = "1";
  let r;
  try {
    r = spawnSync(cmd, args, { cwd, env, input, encoding: "utf8", maxBuffer: Infinity, windowsHide: true });
  } finally {
    if (had) process.env[NO_CWD_EXE] = saved;
    else delete process.env[NO_CWD_EXE];
  }
    const stderr = (r.stderr || "").replace(/\r/g, "");
  return {
    ok: !r.error && r.status === 0,
    status: r.error ? null : r.status,
    stdout: r.stdout || "",
    stderr,
    problem: r.error ? r.error.message : stderr.split("\n").find((l) => l.trim() !== "") || `exit ${r.status}`,
  };
}

module.exports = { spawnTool };
