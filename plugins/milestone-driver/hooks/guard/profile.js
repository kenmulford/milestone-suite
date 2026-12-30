"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const EXIT_PROFILE = 3;
// Node's spawnSync can hang on macOS when `input` is above this many bytes (measured on Node 26.15.0), so a longer input reaches the child as a file.
const INPUT_LIMIT = 65536;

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

// `input` is a string, a Buffer or undefined. `call` gets the spawn options that feed the child and starts it. When the file cannot be made, no child starts and the answer has the shape of a failed spawn.
function withInput(input, call) {
  if (input === undefined) return call({});
  if (Buffer.byteLength(input) <= INPUT_LIMIT) return call({ input });
  let dir;
  let fd;
  try {
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "driver-input-"));
      const file = path.join(dir, "input");
      fs.writeFileSync(file, input, { mode: 0o600 });
      fd = fs.openSync(file, "r");
    } catch (error) {
      return { error, status: null, stdout: "", stderr: "" };
    }
    return call({ stdio: [fd, "pipe", "pipe"] });
  } finally {
    // A failed removal must not replace the result of a child that has already run.
    try {
      if (fd !== undefined) fs.closeSync(fd);
      if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

// The one place the plugin starts git. Windows would otherwise run a git.exe that the checkout holds.
function runGit(dir, args, { hook = false, input } = {}) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  return withInput(input, (feed) =>
    spawnSync("git", args, {
      cwd: dir,
      env: gitEnv({ hook }),
      encoding: "utf8",
      ...feed,
      maxBuffer: Infinity,
      windowsHide: true,
    }),
  );
}

const succeeded = (r) => !r.error && r.status === 0;
const trimEol = (text) => text.replace(/\r?\n$/, "");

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
  return realOrSame(trimEol(own.stdout)) === realOrSame(hookCommon);
}

// The git top level of dir, or dir itself outside git, then the folder that holds the common .git folder: a hook that git runs with --git-dir from another folder finds the profile only there. Outside a hook the top level is yielded before the common folder is asked for, so a profile found there costs no second call.
function* profileFolders(dir, hook) {
  const seen = new Set();
  const fresh = (folder) => !seen.has(folder) && seen.add(folder);
  const top = runGit(dir, ["rev-parse", "--show-toplevel"], { hook });
  const topFolder = succeeded(top) && top.stdout.trim() ? trimEol(top.stdout) : dir;
  const commonOf = () => {
    const common = runGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { hook });
    return succeeded(common) ? trimEol(common.stdout) : null;
  };
  let hookCommon;
  if (hook) {
    hookCommon = commonOf();
    // With --git-dir from the folder of another repo the top level is that folder's, and the push is of the other repo.
    if (!(hookCommon !== null && !sameRepo(topFolder, hookCommon)) && fresh(topFolder)) yield topFolder;
  } else {
    if (fresh(topFolder)) yield topFolder;
    hookCommon = commonOf();
  }
  if (hookCommon !== null && path.basename(hookCommon) === ".git" && fresh(path.dirname(hookCommon))) yield path.dirname(hookCommon);
  // A repo with a separate git folder names its checkout nowhere else: install.js wrote it to milestone-guard.root. A failed read adds nothing.
  if (hook && hookCommon !== null) {
    const root = runGit(dir, ["config", "--local", "--get", "milestone-guard.root"], { hook });
    if (succeeded(root)) {
      const folder = trimEol(root.stdout);
      if (path.isAbsolute(folder) && sameRepo(folder, hookCommon) && fresh(folder)) yield folder;
    }
  }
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

function boundaryText(profile) {
  return `Agents stop at the integration branch '${showBranch(profile.integrationBranch)}'; anything past it is a human step.`;
}

function denyText(action, branch, profile) {
  return `milestone-driver: ${action} into '${showBranch(branch)}' is blocked. ${boundaryText(profile)}`;
}

// `subject` ends where the sentence says what could not be judged. With no profile the sentence has no boundary part.
function unjudgedText(subject, profile) {
  return `milestone-driver: ${subject} could not be judged.${profile ? ` ${boundaryText(profile)}` : ""}`;
}

module.exports = { readProfile, isDenied, denyText, boundaryText, unjudgedText, runGit, showBranch, gitEnv, trimEol, withInput };
