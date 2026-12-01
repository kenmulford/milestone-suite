"use strict";

// The code every bootstrapper script shares, so a fix to a read, a path check, a write, a gh call, a driver.json read or a branch-name check lands once. A script keeps its own `main` and its own exit code.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath";
// Each of these points a gh or git child at another repo than the one asked for, or colors its output.
const DROPPED_ENV = [
  "GH_REPO",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_NAMESPACE",
  "GIT_OBJECT_DIRECTORY",
  "CLICOLOR_FORCE",
  "GH_FORCE_TTY",
];

// A Failure message is the run's one stderr line; each script's main adds its own prefix.
class Failure extends Error {}

const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();

// One line or many. A run of white space that holds a line break folds to one space and the ends are trimmed, so a path or name holding a line break stays one line while two spaces inside a name print as typed; an empty line is dropped. The pieces are cut at the breaks and trimmed one by one, because a pattern for "white space around a break" backtracks over a long run of spaces.
const LINE_BREAKS = new RegExp(
  `[\\r\\n\\v\\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]+`,
);
const foldBreaks = (text) =>
  String(text)
    .split(LINE_BREAKS)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "")
    .join(" ");
const printed = (lines) =>
  [lines]
    .flat()
    .map(foldBreaks)
    .filter((line) => line !== "")
    .map((line) => `${line}\n`)
    .join("");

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
  const BOM = String.fromCharCode(0xfeff);
  return (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n/g, "\n");
}

// A file decoded with U+FFFD would be written back changed, so bytes that are not UTF-8 are refused.
function readText(file) {
  const bytes = fs.readFileSync(file);
  try {
    return foldText(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    );
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    throw Object.assign(new Error(`${file} is not UTF-8`), {
      code: "ENOTUTF8",
    });
  }
}

// The exact value of a JSON number literal as `<sign><digits>e<exponent>` with no leading or trailing zeros in the digits, "0" for any zero, or null when the text is no number literal.
function decimal(literal) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(literal);
  if (m === null) return null;
  const [, sign, whole, fraction = "", exponent = "0"] = m;
  const digits = `${whole}${fraction}`.replace(/^0+/, "");
  if (digits === "") return "0";
  // Counted from the end: a pattern for trailing zeros is quadratic on a long run of zeros inside the digits.
  let end = digits.length;
  while (digits[end - 1] === "0") end -= 1;
  const power =
    BigInt(exponent) - BigInt(fraction.length) + BigInt(digits.length - end);
  return `${sign}${digits.slice(0, end)}e${power}`;
}

// A script that rewrites a JSON file prints every number again, and a literal whose printed form is another number (an integer past the safe range, `1e400`, `0.1000000000000000055`) is refused. A syntax error is the parser's own; `who` names the file or the flag value in the refusal.
function parseExactJson(text, who) {
  let unsafe = null;
  const value = JSON.parse(text, (key, val, context) => {
    if (
      unsafe === null &&
      typeof val === "number" &&
      decimal(context.source) !== decimal(JSON.stringify(val))
    ) {
      unsafe = context.source;
    }
    return val;
  });
  if (unsafe !== null) {
    throw new Failure(
      `${who} holds a number JavaScript cannot hold exactly: ${unsafe}`,
    );
  }
  return value;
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
  if (!name.isWellFormed()) return "is not well-formed Unicode";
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

// Returns the path of .milestone-config/driver.json and its parsed object. The parse error is never quoted, because it holds a slice of the file.
function readDriver(repo) {
  const file = path.join(repo, ".milestone-config", "driver.json");
  let text;
  try {
    text = readText(
      resolveInside(repo, path.join(".milestone-config", "driver.json")).file,
    );
  } catch (err) {
    throw new Failure(
      err.code === "ENOTUTF8"
        ? oneLine(err.message)
        : `${file} could not be read: ${oneLine(err.message)}`,
    );
  }
  let driver;
  try {
    driver = JSON.parse(text);
  } catch {
    throw new Failure(`${file} is not valid JSON`);
  }
  if (!isPlainObject(driver))
    throw new Failure(`${file} must hold a JSON object`);
  return { file, driver };
}

// The child env of start: the redirect variables are gone (any letter case on Windows, where names are case-insensitive), output is uncolored and Windows never starts a gh or git found in the current folder.
function childEnv(env, platform = process.platform) {
  const fold = (key) => (platform === "win32" ? key.toUpperCase() : key);
  const dropped = new Set(DROPPED_ENV.map(fold));
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (!dropped.has(fold(key))) out[key] = value;
  }
  return { ...out, NO_COLOR: "1", [NO_CWD_EXE]: "1" };
}

function start(command, args, options = {}) {
  process.env[NO_CWD_EXE] = "1";
  return spawnSync(command, args, {
    encoding: "utf8",
    ...options,
    env: childEnv(options.env ?? process.env),
  });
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

// The host of a `gh api` call, from the url `gh repo view` prints: the hostname without a port, because gh refuses a port in --hostname.
function hostFromUrl(url, call) {
  let parsed = null;
  try {
    parsed = new URL(url);
  } catch {
    // an absent or unparsable url is refused below
  }
  if (parsed === null || parsed.hostname === "")
    throw new Failure(`${call} did not print a usable url`);
  return parsed.hostname;
}

// `gh api` otherwise goes to the default host, whatever host the repo is on.
const ghApi = (args, host, cwd, input) =>
  gh(["api", ...args, "--hostname", host], cwd, input);

// The host of origin from https://[user@]host[:port]/..., ssh://[user@]host[:port]/... or [user@]host:path, or null when there is none or it holds more than letters, digits, . and -.
function originHost(cwd) {
  const r = start("git", ["remote", "get-url", "origin"], { cwd });
  if (r.error || r.status !== 0) return null;
  const url = r.stdout.trim().split("\n")[0];
  const match =
    /^(?:https?|ssh):\/\/(?:[^@/]*@)?([^:/]+)(?::\d*)?(?:\/|$)/i.exec(url) ||
    (!url.includes("://") &&
      !/^[A-Za-z]:[\\/]/.test(url) &&
      /^(?:[^@/:]*@)?([^:/]+):/.exec(url));
  return match && /^[A-Za-z0-9.-]+$/.test(match[1]) ? match[1] : null;
}

// Signed in on the host of origin, or any gh repo view that works, which covers an SSH host alias.
function ghReady(cwd) {
  const host = originHost(cwd);
  const auth = gh(
    host === null ? ["auth", "status"] : ["auth", "status", "--hostname", host],
    cwd,
  );
  if (auth.status === 0) return true;
  return gh(["repo", "view", "--json", "nameWithOwner"], cwd).status === 0;
}

const authLine = (what) =>
  `🔴 ${what} skipped: gh is missing or signed out; run gh auth login, then run this step again`;

module.exports = {
  Failure,
  oneLine,
  printed,
  isPlainObject,
  isFolder,
  lstatOrNull,
  foldText,
  readText,
  parseExactJson,
  resolveInside,
  writeFileAtomic,
  checkBranchName,
  readDriver,
  childEnv,
  start,
  gh,
  ghApi,
  hostFromUrl,
  ghReady,
  authLine,
};
