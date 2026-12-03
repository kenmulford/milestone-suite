"use strict";

// version.js --repo <dir> --run <branch> --title <milestone title>
// Sets the version of the root .claude-plugin/plugin.json to the version the milestone title names and writes that file only, so the main session makes the commit.
// stdout is one JSON line. {"ok", "action"} is a result (exit 0), {"stop"} a refusal (exit 1), {"error"} a usage problem (exit 2), and a profile error prints on stderr alone (exit 3).

const childProcess = require("node:child_process");
const path = require("node:path");

const { readConfig } = require("./read-config.js");
const { rangeHoldsChange, writeAtomic } = require("./changelog.js");
const { RUN_BRANCH } = require("./engine/state.js");
const { oneLine, isObject, stripBom } = require("./shared/text.js");
const { lstatOrNull, plainFolder, readPlain } = require("./shared/files.js");
const { EXIT_PROFILE, UsageError, StopError, statusOf, resolveRepo, parseFlags } = require("./shared/cli.js");

const FLAGS = ["repo", "run", "title"];
const MANIFEST = ".claude-plugin/plugin.json";
// The file is held as latin1 beside its parsed form, so the bytes outside the version value stay as they are.
const BOM = "ï»¿";
const BLANK = /[ \t\r\n]/;

const skipped = (note) => (note === undefined ? { ok: true, action: "skipped" } : { ok: true, action: "skipped", note });

// ---- the title

const PART = "(?:0|[1-9][0-9]*)";
// A prerelease or build identifier is non-empty and ends in a letter or digit, so a dot or hyphen that ends the title stays out of the version.
const IDENT = "[0-9A-Za-z-]*[0-9A-Za-z]";
const CANDIDATE = new RegExp(`[vV]?${PART}(?:\\.${PART}){1,3}(?:-${IDENT}(?:\\.${IDENT})*)?(?:\\+${IDENT}(?:\\.${IDENT})*)?`, "g");
const TOUCHES = /[0-9A-Za-z.]/;

// The versions a title names, each once and in order. A candidate with a letter, digit or dot against either end is no candidate, which is how 1.02.3, 1.2.3abc and 1.2.3.4.5 name none.
function versionsOf(title) {
  const found = [];
  for (const m of title.matchAll(CANDIDATE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (start > 0 && TOUCHES.test(title[start - 1])) continue;
    if (end < title.length && TOUCHES.test(title[end])) continue;
    const marked = /^[vV]/.test(m[0]);
    const body = marked ? m[0].slice(1) : m[0];
    const core = /^[0-9.]+/.exec(body)[0];
    const parts = core.split(".").length;
    // A bare number is also a section number, a date or a count, so it counts only where a version stands: at either end, and a bare 2-part one only as the whole title.
    const edge = start === 0 || end === title.length;
    if (!marked && !(parts === 2 ? start === 0 && end === title.length : edge)) continue;
    const version = parts === 2 ? `${core}.0${body.slice(core.length)}` : body;
    if (!found.includes(version)) found.push(version);
  }
  return found;
}

// ---- the order of versions

const SPLIT = /^([0-9]+(?:\.[0-9]+)*)(?:-([^+]*))?(?:\+.*)?$/;

// Numeric parts left to right with a missing one as 0; at equal numbers a prerelease sorts below its release. Build metadata takes no part, and a string that is no version is never below another.
function isBelow(to, from) {
  const a = SPLIT.exec(to);
  const b = SPLIT.exec(from);
  if (a === null || b === null) return false;
  const x = a[1].split(".").map(BigInt);
  const y = b[1].split(".").map(BigInt);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? 0n;
    const q = y[i] ?? 0n;
    if (p !== q) return p < q;
  }
  return a[2] !== undefined && b[2] === undefined;
}

// ---- the manifest

const skipBlank = (s, i) => {
  while (i < s.length && BLANK.test(s[i])) i++;
  return i;
};

// s[i] is the opening quote; returns the index after the closing one.
function endOfString(s, i) {
  for (i++; s[i] !== '"'; i++) if (s[i] === "\\") i++;
  return i + 1;
}

function endOfValue(s, i) {
  if (s[i] === '"') return endOfString(s, i);
  if (s[i] === "{" || s[i] === "[") {
    for (let depth = 0; ; i++) {
      if (s[i] === '"') i = endOfString(s, i) - 1;
      else if (s[i] === "{" || s[i] === "[") depth++;
      else if ((s[i] === "}" || s[i] === "]") && --depth === 0) return i + 1;
    }
  }
  while (i < s.length && !/[,}\]\t\r\n ]/.test(s[i])) i++;
  return i;
}

const utf8 = (latin1) => Buffer.from(latin1, "latin1").toString("utf8");

// The span of the value of the last top-level "version" key, which is the one JSON.parse keeps, so a nested "version" and text inside a string are never matched. The text has parsed as a JSON object already.
function versionSpan(s) {
  let i = skipBlank(s, s.startsWith(BOM) ? BOM.length : 0) + 1;
  let span = null;
  for (;;) {
    i = skipBlank(s, i);
    if (s[i] === "}") return span;
    if (s[i] === ",") {
      i++;
      continue;
    }
    const keyEnd = endOfString(s, i);
    const key = JSON.parse(utf8(s.slice(i, keyEnd)));
    i = skipBlank(s, skipBlank(s, keyEnd) + 1);
    const end = endOfValue(s, i);
    if (key === "version") span = { start: i, end };
    i = end;
  }
}

function checkObject(bytes) {
  let parsed;
  try {
    parsed = JSON.parse(stripBom(bytes.toString("utf8")));
  } catch {
    throw new StopError(`${MANIFEST} is not valid JSON`);
  }
  if (!isObject(parsed)) throw new StopError(`${MANIFEST} is not a JSON object`);
}

// ---- entry

function dispatch(argv, options) {
  const flags = parseFlags(argv, FLAGS);
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  if (typeof flags.title !== "string" || /^[ \t]*$/.test(flags.title)) throw new UsageError("--title <milestone title> is required");
  if (/[\r\n\u2028\u2029\0]/.test(flags.title)) throw new UsageError("--title must be one line");
  const repo = resolveRepo(flags.repo);
  const spawn = options.spawn ?? ((...args) => childProcess.spawnSync(...args));

  const config = readConfig(repo);
  if (config.versioning === false) return skipped();
  const file = path.join(repo, ".claude-plugin", "plugin.json");
  // readPlain guards the file and not its folder, and a write through a linked folder lands outside the repo. A missing folder is left to readPlain, which skips.
  const folder = path.dirname(file);
  if (lstatOrNull(folder) !== null && !plainFolder(repo, folder)) throw new StopError(".claude-plugin is not a folder or is a link");
  const read = readPlain(file, MANIFEST, StopError);
  if (read === null) return skipped(config.versioning === true ? `no ${MANIFEST}` : undefined);
  checkObject(read.bytes);
  if (!rangeHoldsChange(spawn, repo, config.integrationBranch, flags.run)) return skipped();

  const found = versionsOf(flags.title.replace(/^[ \t]+|[ \t]+$/g, ""));
  if (found.length === 0) return skipped(config.versioning === true ? "no version in the title" : undefined);
  if (found.length > 1) return skipped(`two versions in the title: ${found[0]}, ${found[1]}`);
  const to = found[0];

  const text = read.bytes.toString("latin1");
  const span = versionSpan(text);
  if (span === null || text[span.start] !== '"') return skipped(`${MANIFEST} has no version`);
  const from = JSON.parse(utf8(text.slice(span.start, span.end)));
  if (from === to) return { ok: true, action: "unchanged", version: to };
  if (isBelow(to, from)) return skipped(`${to} is below ${from}`);

  // `to` holds only digits, letters, `.`, `-` and `+`, so it needs no escape inside the quotes.
  writeAtomic(file, Buffer.from(`${text.slice(0, span.start)}"${to}"${text.slice(span.end)}`, "latin1"), read.mode, MANIFEST);
  return { ok: true, action: "set", from, to };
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
    else result = { stop: `version failed: ${oneLine(err && err.message)}` };
  }
  return { status: statusOf(result), stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
