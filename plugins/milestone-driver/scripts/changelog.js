"use strict";

// changelog.js --repo <dir> --run <branch> --title <milestone title> --entry-file <path>
// Adds the entry of a run to CHANGELOG.md and writes the file only, so the main session makes the commit.
// stdout is one JSON line. {"ok", "action"} is a result (exit 0), {"stop"} a refusal (exit 1), {"error"} a usage problem (exit 2), and a profile error prints on stderr alone (exit 3).

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../hooks/guard/profile.js");
const { readConfig } = require("./read-config.js");
const { RUN_BRANCH } = require("./engine/state.js");

const EXIT_STOP = 1;
const EXIT_USAGE = 2;
const EXIT_PROFILE = 3;
const FLAGS = ["repo", "run", "title", "entry-file"];
// The file is held as latin1, so every byte stays as it is; only the three bytes of a UTF-8 BOM are named.
const BOM = "ï»¿";
const FENCE = /^ {0,3}(`{3}|~{3})/;
// Explicit classes, not \s: in latin1 \s matches the byte A0, which ends the UTF-8 form of some letters.
const BLANK = /^[ \t\r]*$/;
// The same four variables as engine/fold.js: a hook's or a shell's repo variables would point git elsewhere.
const DROPPED = ["GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS", "GIT_DIR", "GIT_WORK_TREE"];

class UsageError extends Error {}
class StopError extends Error {}

const oneLine = (text) => String(text).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim().slice(0, 300);
const firstLine = (s) => String(s ?? "").split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
const latin1 = (s) => Buffer.from(s, "utf8").toString("latin1");
const trimmed = (line) => line.replace(/\r$/, "").replace(/^[ \t]+|[ \t]+$/g, "");

// ---- the text rules

// outside[i] is true when line i does not stand inside a fence. A fence opens and closes on a line that starts with three backticks or three tildes after at most three spaces, and only a fence of the same character closes it.
function scan(lines) {
  const outside = [];
  let fence = null;
  for (const line of lines) {
    outside.push(fence === null);
    const m = FENCE.exec(line);
    if (m === null) continue;
    if (fence === null) fence = m[1][0];
    else if (m[1][0] === fence) fence = null;
  }
  return { outside, open: fence !== null };
}

const isSection = (line) => line.startsWith("## ");

// Returns {action, text}. `text` is the file held as latin1, `entry` the entry lines without their line ends.
function place(text, title, entry) {
  const bom = text.startsWith(BOM) ? BOM : "";
  const body = text.slice(bom.length);
  const cr = /^[^\n]*\r\n/.test(body) ? "\r" : "";
  const lines = body.split("\n");
  const { outside } = scan(lines);
  const heading = `## ${title}`;
  const at = lines.findIndex((l, i) => outside[i] && trimmed(l) === heading);

  if (at !== -1) {
    let end = lines.length;
    for (let i = at + 1; i < lines.length; i++) {
      if (outside[i] && isSection(lines[i])) {
        end = i;
        break;
      }
    }
    let last = end - 1;
    while (last > at && BLANK.test(lines[last])) last--;
    const present = new Set(lines.slice(at + 1, end).map(trimmed));
    const fresh = entry.filter((l) => BLANK.test(l) || !present.has(trimmed(l)));
    while (fresh.length > 0 && BLANK.test(fresh[0])) fresh.shift();
    while (fresh.length > 0 && BLANK.test(fresh[fresh.length - 1])) fresh.pop();
    if (fresh.length === 0) return { action: "unchanged", text };
    const insert = last === at ? ["", ...fresh] : fresh;
    let tail;
    if (last === lines.length - 1) {
      // The last line of the file has no line end yet, and the lines after it get one except the final one.
      if (cr !== "" && !lines[last].endsWith("\r")) lines[last] += cr;
      tail = insert.map((l, i) => (i < insert.length - 1 ? l + cr : l));
    } else {
      tail = insert.map((l) => l + cr);
    }
    lines.splice(last + 1, 0, ...tail);
    return { action: "appended", text: bom + lines.join("\n") };
  }

  const first = lines.findIndex((l, i) => outside[i] && isSection(l));
  const block = [heading, "", ...entry];
  if (first !== -1) {
    const before = lines.slice(0, first);
    const gap = before.length > 0 && !BLANK.test(before[before.length - 1]) ? [""] : [];
    const out = [...before, ...[...gap, ...block, ""].map((l) => l + cr), ...lines.slice(first)];
    return { action: "added", text: bom + out.join("\n") };
  }
  const content = lines[lines.length - 1] === "" ? lines.slice(0, -1) : [...lines];
  if (content.length > 0 && cr !== "" && !content[content.length - 1].endsWith("\r")) content[content.length - 1] += cr;
  const gap = content.length > 0 && !BLANK.test(content[content.length - 1]) ? [""] : [];
  const out = [...content, ...[...gap, ...block].map((l) => l + cr)];
  return { action: "added", text: `${bom}${out.join("\n")}\n` };
}

// ---- arguments and files

function parseFlags(rest) {
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") ? arg.slice(2, eq === -1 ? undefined : eq) : "";
    if (!FLAGS.includes(name)) throw new UsageError(`unknown argument ${oneLine(arg)}`);
    if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} given twice`);
    if (eq !== -1) flags[name] = arg.slice(eq + 1);
    else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) flags[name] = rest[++i];
    else throw new UsageError(`--${name} needs a value`);
  }
  return flags;
}

function resolveRepo(value) {
  if (typeof value !== "string" || value === "") throw new UsageError("--repo <dir> is required");
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(value));
  } catch {
    throw new UsageError(`--repo ${oneLine(value)} does not exist`);
  }
  const top = runGit(real, ["rev-parse", "--show-toplevel"]);
  const topReal = top.error || top.status !== 0 ? null : fs.realpathSync.native(top.stdout.replace(/\r?\n$/, ""));
  if (topReal !== real) throw new UsageError(`--repo ${oneLine(value)} is not the top folder of a git work tree`);
  return real;
}

// The file is never followed when it is a link.
function readPlain(file, Fail, what) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
  if (!st.isFile()) throw new Fail(`${what} is not a regular file`);
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      return { bytes: fs.readFileSync(fd), mode: st.mode & 0o777 };
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
}

function entryLines(file) {
  const read = readPlain(path.resolve(file), UsageError, "--entry-file");
  if (read === null) throw new UsageError("--entry-file does not exist");
  let text = read.bytes.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && BLANK.test(lines[0])) lines.shift();
  while (lines.length > 0 && BLANK.test(lines[lines.length - 1])) lines.pop();
  if (lines.length === 0) throw new UsageError("--entry-file holds no line of text");
  const { outside, open } = scan(lines);
  // A section line or an open fence in the entry would change where the next run finds the sections.
  if (open) throw new UsageError("--entry-file has a fence that never closes");
  if (lines.some((l, i) => outside[i] && /^#{1,2}[ \t]/.test(l))) throw new UsageError("--entry-file has a line that starts with # or ##");
  return lines.map(latin1);
}

function writeAtomic(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, "wx", mode);
    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // never created, or already renamed
    }
    throw new StopError(`CHANGELOG.md could not be written: ${err.code ?? oneLine(err.message)}`);
  }
}

// ---- git

function gitEnv() {
  const key = (k) => (process.platform === "win32" ? k.toUpperCase() : k);
  const dropped = new Set(DROPPED.map(key));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!dropped.has(key(k))) env[k] = v;
  env.GIT_OPTIONAL_LOCKS = "0";
  return env;
}

function start(spawn, repo, args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = spawn("git", args, { cwd: repo, env: gitEnv(), encoding: "utf8", maxBuffer: Infinity, windowsHide: true });
  if (r.error) throw new StopError(`git ${args[0]} failed: ${oneLine(r.error.message)}`);
  return r;
}

function mustResolve(spawn, repo, ref) {
  const r = start(spawn, repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (r.status === 0) return;
  throw new StopError(r.status === 1 ? `${ref} cannot be read` : `git rev-parse ${ref} failed: ${oneLine(firstLine(r.stderr) || `exit ${r.status}`)}`);
}

// Exit 0 of git diff --quiet is no change and 1 a change; any other exit is a refusal.
function rangeHoldsChange(spawn, repo, integration, run) {
  const from = `refs/remotes/origin/${integration}`;
  const to = `refs/heads/${run}`;
  mustResolve(spawn, repo, from);
  mustResolve(spawn, repo, to);
  const r = start(spawn, repo, ["diff", "--quiet", "--no-ext-diff", "--ignore-submodules=none", `${from}...${to}`, "--"]);
  if (r.status === 0) return false;
  if (r.status === 1) return true;
  throw new StopError(`git diff ${from}...${to} failed: ${oneLine(firstLine(r.stderr) || `exit ${r.status}`)}`);
}

// ---- entry

function dispatch(argv, options) {
  const flags = parseFlags(argv);
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  if (typeof flags.title !== "string" || /^[ \t]*$/.test(flags.title)) throw new UsageError("--title <milestone title> is required");
  if (/[\r\n\u2028\u2029\0]/.test(flags.title)) throw new UsageError("--title must be one line");
  if (typeof flags["entry-file"] !== "string" || flags["entry-file"] === "") throw new UsageError("--entry-file <path> is required");
  const entry = entryLines(flags["entry-file"]);
  const repo = resolveRepo(flags.repo);
  const spawn = options.spawn ?? ((...args) => childProcess.spawnSync(...args));

  const file = path.join(repo, "CHANGELOG.md");
  const read = readPlain(file, StopError, "CHANGELOG.md");
  if (read === null) return { ok: true, action: "skipped", note: "no CHANGELOG.md" };
  const config = readConfig(repo);
  if (!rangeHoldsChange(spawn, repo, config.integrationBranch, flags.run)) return { ok: true, action: "skipped" };

  const placed = place(read.bytes.toString("latin1"), latin1(flags.title.replace(/^[ \t]+|[ \t]+$/g, "")), entry);
  if (placed.action !== "unchanged") writeAtomic(file, Buffer.from(placed.text, "latin1"), read.mode);
  return { ok: true, action: placed.action };
}

// Exit 0 is a result, 1 a stop, 2 a usage error and 3 a profile error, which prints its message on stderr and nothing on stdout.
function execute(argv, options = {}) {
  let result;
  try {
    result = dispatch(argv, options);
  } catch (err) {
    if (err instanceof UsageError) result = { error: err.message };
    else if (err instanceof StopError) result = { stop: err.message };
    else if (err && err.exitCode === EXIT_PROFILE) return { status: EXIT_PROFILE, stdout: "", stderr: `${err.message}\n` };
    else result = { stop: `changelog failed: ${oneLine(err && err.message)}` };
  }
  let status = 0;
  if (Object.hasOwn(result, "error")) status = EXIT_USAGE;
  else if (Object.hasOwn(result, "stop")) status = EXIT_STOP;
  return { status, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute, place };

if (require.main === module) main(process.argv.slice(2));
