"use strict";

// The code every bootstrapper script shares, so a fix to a read, a path check, a write, a gh call, a driver.json read or a branch-name check lands once. A script keeps its own `main` and its own exit code.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath";

// A Failure message is the run's one stderr line; each script's main adds its own prefix.
class Failure extends Error {}

const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();

const isPlainObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isFolder(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    // ENOTDIR: a file stands where a folder must be, so nothing is at p.
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return null;
    throw err;
  }
}

// A consumer read strips one leading BOM and folds CRLF.
function foldText(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}

function readText(file) {
  return foldText(fs.readFileSync(file, "utf8"));
}

// path.relative, not startsWith: a name such as ..foo inside the repo is inside, and a path on another drive is outside.
function isInside(root, p) {
  const rel = path.relative(root, p);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

function realpathOrThrow(p, shown, why) {
  try {
    return fs.realpathSync.native(p);
  } catch (err) {
    throw new Error(`${shown} ${why}: ${err.message}`);
  }
}

// Returns the path to read and write for repo/relPath. An existing target resolves to its real path; an absent one goes under the real path of its nearest existing folder. A target outside the real repo, a dangling link, an existing target that is not a regular file or a file standing where a folder must be throws one Error naming the path.
function resolveInside(repo, relPath) {
  const shown = path.join(repo, relPath);
  const realRepo = realpathOrThrow(repo, repo, "is not a readable folder");
  const target = path.join(realRepo, relPath);
  const outside = () =>
    new Error(`${shown} leads outside the repo ${realRepo}`);

  if (lstatOrNull(target) !== null) {
    const real = realpathOrThrow(
      target,
      shown,
      "is a link that points nowhere",
    );
    if (!isInside(realRepo, real)) throw outside();
    if (!fs.statSync(real).isFile()) throw new Error(`${shown} is not a file`);
    return { file: real, exists: true };
  }

  let dir = path.dirname(target);
  while (lstatOrNull(dir) === null) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const realDir = realpathOrThrow(
    dir,
    shown,
    "is on a link that points nowhere",
  );
  if (!fs.statSync(realDir).isDirectory()) {
    throw new Error(`${shown} has a file where a folder must be: ${dir}`);
  }
  if (!isInside(realRepo, realDir)) throw outside();
  return {
    file: path.join(realDir, path.relative(dir, target)),
    exists: false,
  };
}

// The temp file sits beside the target so the rename never crosses a volume. It is created with at most the owner bits, so a private target's new text is never readable by others before the chmod; the chmod is explicit because the umask would otherwise change the mode bits of an existing target.
function writeFileAtomic(file, text) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const existing = lstatOrNull(file);
  const bits = existing === null ? undefined : existing.mode & 0o777;
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`,
  );
  try {
    fs.writeFileSync(tmp, text, {
      flag: "wx",
      mode: bits === undefined ? 0o666 : bits & 0o600,
    });
    if (bits !== undefined) fs.chmodSync(tmp, bits);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// The rules of git check-ref-format for a branch, so a name such as a..b never reaches a gh endpoint path.
function refFormatProblem(name) {
  if (name === "@") return "is @";
  if (name.startsWith("-")) return "starts with -";
  if (name.startsWith("/") || name.endsWith("/"))
    return "starts or ends with /";
  if (name.endsWith(".")) return "ends with .";
  if (name.includes("..")) return "holds ..";
  if (name.includes("@{")) return "holds @{";
  if (/[\u0000- \u007f~^:?*[\\]/.test(name)) {
    return "holds a space, a control character or one of ~^:?*[\\";
  }
  for (const part of name.split("/")) {
    if (part === "") return "holds an empty component";
    if (part.startsWith(".")) return "holds a component starting with .";
    if (part.endsWith(".lock")) return "holds a component ending in .lock";
  }
  return null;
}

function checkBranchName(name, where) {
  const problem = refFormatProblem(name);
  if (problem !== null) {
    throw new Failure(
      `${where} ${JSON.stringify(name)} is not a valid branch name, it ${problem}`,
    );
  }
}

// Returns the path of .milestone-config/driver.json and its parsed object.
function readDriver(repo) {
  const file = path.join(repo, ".milestone-config", "driver.json");
  let driver;
  try {
    driver = JSON.parse(readText(file));
  } catch (err) {
    throw new Failure(`${file} could not be read: ${oneLine(err.message)}`);
  }
  if (!isPlainObject(driver))
    throw new Failure(`${file} must hold a JSON object`);
  return { file, driver };
}

// Windows otherwise starts a gh or git found in the current folder, which may be the consumer repo.
function start(command, args, options = {}) {
  process.env[NO_CWD_EXE] = "1";
  const spawnOptions = { encoding: "utf8", ...options };
  if (spawnOptions.env) {
    spawnOptions.env = { ...spawnOptions.env, [NO_CWD_EXE]: "1" };
  }
  return spawnSync(command, args, spawnOptions);
}

// ENOENT from the spawn is a missing gh, answered as a failed call; any other spawn error throws.
function gh(args, cwd, input) {
  const r = start("gh", args, { cwd, input });
  if (r.error) {
    if (r.error.code === "ENOENT") {
      return { status: null, stdout: "", stderr: "gh is missing" };
    }
    throw new Failure(
      `gh ${args.slice(0, 2).join(" ")} could not start: ${oneLine(r.error.message)}`,
    );
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const ghReady = (cwd) => gh(["auth", "status"], cwd).status === 0;

const authLine = (what) =>
  `🔴 ${what} skipped: gh is missing or signed out; run gh auth login, then run this step again`;

module.exports = {
  Failure,
  oneLine,
  isPlainObject,
  isFolder,
  lstatOrNull,
  foldText,
  readText,
  resolveInside,
  writeFileAtomic,
  checkBranchName,
  readDriver,
  start,
  gh,
  ghReady,
  authLine,
};
