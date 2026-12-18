"use strict";

// changelog.js --repo <dir> --run <branch> --title <milestone title> --entry-file <path>
// Adds the entry of a run to CHANGELOG.md and writes the file only, so the main session makes the commit.
// The heading is `## <title>` with the title of <run folder>/version.json when that file holds one, else --title, so the heading names the version the run sets.
// stdout is one JSON line. {"ok", "action"} is a result (exit 0), {"stop"} a refusal (exit 1), {"error"} a usage problem (exit 2), and a profile error prints on stderr alone (exit 3).

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("./read-config.js");
const { RUN_BRANCH, runFolderOf, readRunFile } = require("./engine/state.js");
const { oneLine, firstLine, stripBom, isObject } = require("./shared/text.js");
const { readPlain } = require("./shared/files.js");
const { engineEnv } = require("./shared/git.js");
const { EXIT_PROFILE, UsageError, StopError, statusOf, resolveRepo, parseFlags } = require("./shared/cli.js");

const FLAGS = ["repo", "run", "title", "entry-file"];
// The file is held as latin1, so every byte stays as it is; only the three bytes of a UTF-8 BOM are named.
const BOM = "ï»¿";
const FENCE = /^ {0,3}(`{3}|~{3})/;
// Explicit classes, not \s: in latin1 \s matches the byte A0, which ends the UTF-8 form of some letters.
const BLANK = /^[ \t\r]*$/;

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

// The text with the first `## <from>` line outside a fence written as `## <to>`, and whether it was there. Its line end stays.
function retitleHeading(text, from, to) {
  const bom = text.startsWith(BOM) ? BOM : "";
  const lines = text.slice(bom.length).split("\n");
  const { outside } = scan(lines);
  const at = lines.findIndex((l, i) => outside[i] && trimmed(l) === `## ${from}`);
  if (at === -1) return { changed: false, text };
  lines[at] = `## ${to}${lines[at].endsWith("\r") ? "\r" : ""}`;
  return { changed: true, text: bom + lines.join("\n") };
}

// ---- arguments and files

// The title a run's version.json names, which is the milestone's title as the version set will leave it, so the heading of the entry is the one the milestone is renamed to. Without a record that holds one the heading is the title given.
const titled = (v) => isObject(v) && typeof v.title === "string" && !/^[ \t]*$/.test(v.title) && !/[\r\n\u2028\u2029\0]/.test(v.title);
const headingTitle = (repo, run, given) => readRunFile(repo, runFolderOf(repo, run), "version.json", titled)?.title.replace(/^[ \t]+|[ \t]+$/g, "") ?? given;

function entryLines(file) {
  const read = readPlain(path.resolve(file), "--entry-file", UsageError);
  if (read === null) throw new UsageError("--entry-file does not exist");
  const text = stripBom(read.bytes.toString("utf8"));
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

function writeAtomic(file, data, mode, label = "CHANGELOG.md") {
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
    throw new StopError(`${label} could not be written: ${err.code ?? oneLine(err.message)}`);
  }
}

// Writes CHANGELOG.md with `## <to>` in place of the line `## <from>` and returns true. A missing file and a file without that line are left as they are and return false.
function renameHeading(repo, from, to) {
  const file = path.join(repo, "CHANGELOG.md");
  const read = readPlain(file, "CHANGELOG.md", StopError);
  if (read === null) return false;
  const done = retitleHeading(read.bytes.toString("latin1"), latin1(from), latin1(to));
  if (done.changed) writeAtomic(file, Buffer.from(done.text, "latin1"), read.mode);
  return done.changed;
}

// Whether `after` is `before` with exactly what renameHeading writes for the heading it renamed to `## <to>`: one line differs, and the rename of that line's `## <from>` heading gives `after` byte for byte.
function headingRenamed(before, after, to) {
  const b = before.toString("latin1");
  const a = after.toString("latin1");
  const old = (b.startsWith(BOM) ? b.slice(BOM.length) : b).split("\n");
  const now = (a.startsWith(BOM) ? a.slice(BOM.length) : a).split("\n");
  if (old.length !== now.length) return false;
  const differing = old.flatMap((l, i) => (l === now[i] ? [] : [i]));
  if (differing.length !== 1) return false;
  const line = trimmed(old[differing[0]]);
  if (!line.startsWith("## ")) return false;
  const done = retitleHeading(b, line.slice(3), latin1(to));
  return done.changed && done.text === a;
}

// ---- git

function start(spawn, repo, args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const r = spawn("git", args, { cwd: repo, env: engineEnv(), encoding: "utf8", maxBuffer: Infinity, windowsHide: true });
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
  const flags = parseFlags(argv, FLAGS);
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  if (typeof flags.title !== "string" || /^[ \t]*$/.test(flags.title)) throw new UsageError("--title <milestone title> is required");
  if (/[\r\n\u2028\u2029\0]/.test(flags.title)) throw new UsageError("--title must be one line");
  if (typeof flags["entry-file"] !== "string" || flags["entry-file"] === "") throw new UsageError("--entry-file <path> is required");
  const entry = entryLines(flags["entry-file"]);
  const repo = resolveRepo(flags.repo);
  const spawn = options.spawn ?? ((...args) => childProcess.spawnSync(...args));

  const file = path.join(repo, "CHANGELOG.md");
  const read = readPlain(file, "CHANGELOG.md", StopError);
  if (read === null) return { ok: true, action: "skipped", note: "no CHANGELOG.md" };
  const config = readConfig(repo);
  if (!rangeHoldsChange(spawn, repo, config.integrationBranch, flags.run)) return { ok: true, action: "skipped" };

  const heading = headingTitle(repo, flags.run, flags.title.replace(/^[ \t]+|[ \t]+$/g, ""));
  const placed = place(read.bytes.toString("latin1"), latin1(heading), entry);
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
  return { status: statusOf(result), stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute, place, retitleHeading, renameHeading, headingRenamed, rangeHoldsChange, writeAtomic };

if (require.main === module) main(process.argv.slice(2));
