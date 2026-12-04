"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { runGit } = require("./profile.js");

const MIN_CONFIG_HOOKS = [2, 54];
const SOURCE_BRANCH_HOOK = "pre-push";

// "git version 2.54.0 (Apple Git-157)" and "2.53.1.windows.1" both read as [major, minor]; anything else is null.
function parseGitVersion(text) {
  const m = /(\d+)\.(\d+)/.exec(String(text));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function supportsConfigHooks(version) {
  const v = parseGitVersion(version);
  if (!v) return false;
  return v[0] !== MIN_CONFIG_HOOKS[0]
    ? v[0] > MIN_CONFIG_HOOKS[0]
    : v[1] >= MIN_CONFIG_HOOKS[1];
}

// A single quote inside a single-quoted word is written '\''. Windows git's sh takes forward slashes in a drive path.
function shellData(data, platform = process.platform) {
  return platform === "win32" ? data.replace(/\\/g, "/") : data;
}

// A PATH entry reads its `:` as the separator, so `C:/x` splits into `C` and `/x` and neither resolves; Git Bash takes `/c/x`. A file argument, as in gitEntry and the gh function line, takes the drive path.
function pathEntry(data, platform) {
  const dir = shellData(data, platform);
  return platform === "win32" ? dir.replace(/^([A-Za-z]):(?=\/|$)/, (_, drive) => `/${drive.toLowerCase()}`) : dir;
}

function quoteSingle(text) {
  return text.replace(/'/g, "'\\''");
}

// Ends in `:` because git appends its arguments to a hook command.
function gitEntry(data, platform) {
  const file = quoteSingle(`${shellData(data, platform)}/guard.js`);
  return `[ -z "$CLAUDE_CODE_CHILD_SESSION" ] || [ ! -f '${file}' ] || exec node '${file}' pre-push "$@"; :`;
}

// Runs in a subshell inside the PATH line, so no variable but PATH changes. It drops the shim folders of other plugin versions (the 1.35.0 cache `shims` and a marketplace `milestone-driver-<name>/shim`), because two shims on PATH took each other for the real gh. Each case pattern opens with `(`, which bash 3.2 needs for a `)` inside `$( )`; ${} cuts the entries without a glob or a word split, and the empty entry is kept.
const DROP_STALE_SHIMS = `r=$PATH:; o=; while [ -n "$r" ]; do d=\${r%%:*}; r=\${r#*:}; case $d in (*/milestone-driver/*/shims|*/milestone-driver-*/shim) ;; (*) o=$o:$d ;; esac; done; printf %s "$o"`;

// The gh function line keeps the Design's double-quoted form, so a double quote, dollar sign or backtick in the data path breaks it.
function envLines(data, platform) {
  const dir = shellData(data, platform);
  return [
    `export PATH='${quoteSingle(pathEntry(data, platform))}/shim'"$(${DROP_STALE_SHIMS})"`,
    "unalias gh 2>/dev/null || true",
    `function gh { "${dir}/shim/gh" "$@"; }`,
  ];
}

const lstatOrNull = (file) => {
  try {
    return fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
};

// True for a regular file that already holds the bytes and the mode, so a run on an installed folder writes nothing.
function holdsAlready(src, dest, mode) {
  try {
    const st = fs.lstatSync(dest);
    return st.isFile() && (st.mode & 0o777) === mode && fs.readFileSync(src).equals(fs.readFileSync(dest));
  } catch {
    return false;
  }
}

// A link at the destination is replaced and never written through: rename swaps the entry itself.
function replaceFile(src, dest, mode) {
  if (holdsAlready(src, dest, mode)) return;
  const tmp = `${dest}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.copyFileSync(src, tmp, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function ensureDir(dir) {
  const st = lstatOrNull(dir);
  if (st && !st.isDirectory()) fs.unlinkSync(dir);
  fs.mkdirSync(dir, { recursive: true });
}

// Only regular files and folders are copied, so a link in hooks/ is skipped.
function copyTree(src, dest) {
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isFile()) {
      const executable = fs.statSync(from).mode & 0o111;
      replaceFile(from, to, executable ? 0o755 : 0o644);
    }
  }
}

function copyGuard(source, dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const same = fs.realpathSync(source) === fs.realpathSync(dataDir);
  if (same) return;
  const rel = path.relative(source, dataDir);
  if (rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel))
    throw new Error("the data folder is inside the hooks folder");
  // read-config.js goes first, so a guard.js in the data folder always has its reader.
  const reader = path.join(source, "..", "scripts", "read-config.js");
  replaceFile(reader, path.join(dataDir, "read-config.js"), 0o644);
  copyTree(source, dataDir);
}

// A key that already holds exactly the value, once, is left alone: a repeated key or another value is rewritten.
function setConfig(dir, key, value) {
  const have = runGit(dir, ["config", "--local", "--get-all", key]);
  if (!have.error && have.status === 0 && have.stdout === `${value}\n`) return;
  const r = runGit(dir, ["config", "--local", "--replace-all", key, value]);
  if (r.error || r.status !== 0)
    throw new Error(`git config ${key} failed: ${r.stderr || r.error}`);
}

function hooksFolder(dir) {
  const r = runGit(dir, ["rev-parse", "--git-path", "hooks"]);
  if (r.error || r.status !== 0) throw new Error("git gave no hooks folder");
  // git's top level is a real path, so the folder is resolved from the real path of dir or a link would read as outside the work tree.
  return path.resolve(fs.realpathSync.native(dir), r.stdout.replace(/\r?\n$/, ""));
}

// Tracked when git lists a file under it or cannot say; a folder outside the work tree holds no tracked file.
function isTracked(dir, folder) {
  const top = runGit(dir, ["rev-parse", "--show-toplevel"]);
  if (top.error || top.status !== 0) return true;
  const root = top.stdout.replace(/\r?\n$/, "");
  const rel = path.relative(root, folder);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const r = runGit(root, ["--literal-pathspecs", "ls-files", "-z", "--", rel]);
  return r.error || r.status !== 0 || r.stdout !== "";
}

// A hook that git runs with --git-dir from another folder finds a repo with a separate git folder only through this key. A linked worktree is skipped: its git folder is not the common one, and the main checkout writes the key.
function recordRoot(dir) {
  const dirs = runGit(dir, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
  if (dirs.error || dirs.status !== 0) return;
  const [gitDir, commonDir] = dirs.stdout.split(/\r?\n/);
  if (!gitDir || gitDir !== commonDir) return;
  const top = runGit(dir, ["rev-parse", "--show-toplevel"]);
  if (top.error || top.status !== 0) return;
  const root = top.stdout.replace(/\r?\n$/, "");
  if (root !== "") setConfig(dir, "milestone-guard.root", root);
}

function installGitHook({ dir, dataDir, version, say, platform }) {
  const inRepo = runGit(dir, ["rev-parse", "--git-dir"]);
  if (inRepo.error || inRepo.status !== 0) return;
  recordRoot(dir);
  const entry = gitEntry(dataDir, platform);
  if (supportsConfigHooks(version)) {
    setConfig(dir, "hook.milestone-guard.event", "pre-push");
    setConfig(dir, "hook.milestone-guard.command", entry);
    return;
  }
  const folder = hooksFolder(dir);
  const file = path.join(folder, SOURCE_BRANCH_HOOK);
  const content = `#!/bin/sh\n${entry}\n`;
  const refuse = () =>
    say(
      `milestone-driver: the push guard is not installed because git is older than 2.54 and '${folder}' already holds a pre-push hook or is tracked.`,
    );
  if (isTracked(dir, folder)) return refuse();
  if (lstatOrNull(file)) {
    const st = fs.lstatSync(file);
    if (st.isFile() && fs.readFileSync(file, "utf8") === content) return;
    return refuse();
  }
  fs.mkdirSync(folder, { recursive: true });
  try {
    fs.writeFileSync(file, content, { flag: "wx", mode: 0o755 });
  } catch (err) {
    if (err.code === "EEXIST") return refuse();
    throw err;
  }
  fs.chmodSync(file, 0o755);
}

// A gh function that points at a missing file breaks every gh call, so nothing is written until the shim exists.
function installEnv({ dataDir, envFile, platform }) {
  if (!envFile) return;
  const shim = lstatOrNull(path.join(dataDir, "shim", "gh"));
  if (!shim || !shim.isFile()) return;
  const lines = envLines(dataDir, platform);
  const existing = lstatOrNull(envFile) ? fs.readFileSync(envFile, "utf8") : "";
  if (existing.split(/\r?\n/).includes(lines[0])) return;
  const lead = existing !== "" && !existing.endsWith("\n") ? "\n" : "";
  fs.appendFileSync(envFile, `${lead}${lines.join("\n")}\n`);
}

function detectGitVersion(dir) {
  const r = runGit(dir, ["--version"]);
  return r.error || r.status !== 0 ? "" : r.stdout;
}

// Throws on a failed step after saying the lines of the steps before it; the caller decides what a failure prints.
function install({ dir, data, source, gitVersion, envFile, say, platform }) {
  if (typeof data !== "string" || !path.isAbsolute(data))
    throw new Error("the plugin data folder is not an absolute path");
  const dataDir = path.resolve(data);
  copyGuard(source, dataDir);
  const version = gitVersion === undefined ? detectGitVersion(dir) : gitVersion;
  installGitHook({ dir, dataDir, version, say, platform });
  installEnv({ dataDir, envFile, platform });
}

module.exports = {
  install,
  gitEntry,
  envLines,
  parseGitVersion,
  supportsConfigHooks,
};
