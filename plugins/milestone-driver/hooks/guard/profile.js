"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const EXIT_PROFILE = 3;

// Release branches and the like are listed as globs, and a `*` spans `/` as it does in a git refspec.
const DENYLIST = [
  "main",
  "master",
  "production",
  "prod",
  "staging",
  "stage",
  "testing",
  "test",
  "qa",
  "uat",
  "release/*",
  "hotfix/*",
];

// The git variables that point a child git at another repo, index or pathspec mode. A git hook keeps the first two, because it has no other way to name its repo.
const ALWAYS_DROPPED = ["GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"];
const REPO_VARS = ["GIT_DIR", "GIT_WORK_TREE"];

// The data copy holds read-config.js beside guard.js, the plugin folder holds it under scripts/.
function readerFiles() {
  return [
    path.join(__dirname, "..", "read-config.js"),
    path.join(__dirname, "..", "..", "scripts", "read-config.js"),
  ];
}

let reader;
function loadReader() {
  if (reader) return reader;
  for (const file of readerFiles()) {
    if (fs.existsSync(file)) {
      reader = require(file).readConfig;
      return reader;
    }
  }
  throw new Error("read-config.js is in neither the hooks folder nor scripts/");
}

function gitEnv({ hook = false } = {}, base = process.env, platform = process.platform) {
  const fold = (key) => (platform === "win32" ? key.toUpperCase() : key);
  const dropped = new Set(
    (hook ? ALWAYS_DROPPED : [...ALWAYS_DROPPED, ...REPO_VARS]).map(fold),
  );
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (!dropped.has(fold(key))) env[key] = value;
  }
  return env;
}

// The one place the plugin starts git. Windows would otherwise run a git.exe that the checkout holds.
function runGit(dir, args, { hook = false, input } = {}) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  return spawnSync("git", args, {
    cwd: dir,
    env: gitEnv({ hook }),
    encoding: "utf8",
    input,
    maxBuffer: Infinity,
    windowsHide: true,
  });
}

const succeeded = (r) => !r.error && r.status === 0;
const oneLine = (text) => text.replace(/\r?\n$/, "");

const realOrSame = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

// True when git, run in folder without GIT_DIR and GIT_WORK_TREE, finds the same common .git folder as the hook's.
function sameRepo(folder, hookCommon) {
  const own = runGit(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!succeeded(own)) return false;
  return realOrSame(oneLine(own.stdout)) === realOrSame(hookCommon);
}

// The git top level of dir, or dir itself outside git, then the folder that holds the common .git folder: a hook that git runs with --git-dir from another folder finds the profile only there.
function profileFolders(dir, hook) {
  const folders = [];
  const top = runGit(dir, ["rev-parse", "--show-toplevel"], { hook });
  const topFolder = succeeded(top) && top.stdout.trim() ? oneLine(top.stdout) : dir;
  const common = runGit(
    dir,
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { hook },
  );
  const hookCommon = succeeded(common) ? oneLine(common.stdout) : null;
  // With --git-dir from the folder of another repo the top level is that folder's, and the push is of the other repo.
  if (!(hook && hookCommon !== null && !sameRepo(topFolder, hookCommon))) {
    folders.push(topFolder);
  }
  if (hookCommon !== null && path.basename(hookCommon) === ".git") {
    folders.push(path.dirname(hookCommon));
  }
  // A repo with a separate git folder names its checkout nowhere else: install.js wrote it to milestone-guard.root. A failed read adds nothing.
  if (hook && hookCommon !== null) {
    const root = runGit(dir, ["config", "--local", "--get", "milestone-guard.root"], { hook });
    if (succeeded(root)) {
      const folder = oneLine(root.stdout);
      if (path.isAbsolute(folder) && sameRepo(folder, hookCommon)) folders.push(folder);
    }
  }
  return folders.filter((folder, i) => folders.indexOf(folder) === i);
}

// null is no profile: a missing file and one read-config.js rejects (exit 3) read the same, and anything else, such as a missing read-config.js, throws so a guard can fail closed.
function readProfile(dir, { hook = false } = {}) {
  const readConfig = loadReader();
  for (const folder of profileFolders(dir, hook)) {
    try {
      return readConfig(folder);
    } catch (err) {
      if (!err || err.exitCode !== EXIT_PROFILE) throw err;
    }
  }
  return null;
}

function globToRegExp(pattern) {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\s\\S]*");
  return new RegExp(`^${source}$`);
}

function isDenied(branch, profile) {
  if (typeof branch !== "string" || branch === "") return true;
  if (branch === profile.integrationBranch) return false;
  const patterns = [
    ...DENYLIST,
    profile.protectedBranch,
    ...(profile.protectedBranches || []),
  ];
  return patterns.some(
    (pattern) => typeof pattern === "string" && globToRegExp(pattern).test(branch),
  );
}

// A branch name enters the session text, so each whitespace, control, format, separator or space character, quote, backtick and each of `~ ^ : ? * [ \` becomes `?` (a branch holds none of them, and a sentence would otherwise enter the session), and the text is cut to 200 characters (code points, so no surrogate pair is split).
const UNSAFE_IN_TEXT = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}'"`~^:?*[\\]/gu;
// The two action words that stand where a branch is expected print as they are.
const ACTION_WORDS = ["unknown base", "unknown branch"];
function showBranch(value) {
  const text = String(value);
  if (ACTION_WORDS.includes(text)) return text;
  return [...text.replace(UNSAFE_IN_TEXT, "?")].slice(0, 200).join("");
}

function denyText(action, branch, profile) {
  return `milestone-driver: ${action} into '${showBranch(branch)}' is blocked. Agents stop at the integration branch '${showBranch(profile.integrationBranch)}'; anything past it is a human step.`;
}

module.exports = { readProfile, isDenied, denyText, runGit, showBranch };
