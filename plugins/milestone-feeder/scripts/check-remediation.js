"use strict";

// check-remediation.js <live-file> <corrected-file> <findings-file> <repo-root> [--surface ui|logic] [--mode bug]
// Runs the five remediation checks over the live and corrected bodies, then check-issue-body.js on both. Exit 0 is no `fail` line, 1 is at least one, 2 is a usage or input error as one stderr line with no stdout.
// Output is one line per result: `fail <check-id>: <span or heading>`, `fail body-check: <finding>` or `pre-existing: <finding>`.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const USAGE =
  "usage: check-remediation <live-file> <corrected-file> <findings-file> <repo-root> [--surface ui|logic] [--mode bug]";
const BODY_CHECK = path.join(__dirname, "check-issue-body.js");
const STATUSES = new Set(["CORRECTED", "ALREADY_APPLIED", "NEEDS_HUMAN"]);
const CORRECTION_WORDS = /correction|addendum|update|erratum|clarification/i;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(\S.*?)[ \t]*$/;
const CONTROL = new RegExp(`[\\p{Cc}${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]+`, "gu");
const BOM = String.fromCharCode(0xfeff);

class InputError extends Error {}

const oneLine = (text) => String(text).replace(CONTROL, " ").trim();
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v !== "";

// ---- input

function parseArgs(argv) {
  const positionals = [];
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--surface" || arg === "--mode") {
      if (i + 1 >= argv.length || flags.has(arg)) throw new InputError(USAGE);
      flags.set(arg, argv[i + 1]);
      i += 1;
    } else if (arg.startsWith("--")) {
      throw new InputError(USAGE);
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length !== 4) throw new InputError(USAGE);
  const surface = flags.get("--surface");
  const mode = flags.get("--mode");
  if (surface !== undefined && surface !== "ui" && surface !== "logic")
    throw new InputError(`check-remediation: --surface must be ui or logic, got: ${oneLine(surface)}`);
  if (mode !== undefined && mode !== "bug")
    throw new InputError(`check-remediation: --mode must be bug, got: ${oneLine(mode)}`);
  const [live, corrected, findings, repoRoot] = positionals;
  const forward = [];
  if (surface !== undefined) forward.push("--surface", surface);
  if (mode !== undefined) forward.push("--mode", mode);
  return { live, corrected, findings, repoRoot, forward };
}

function readText(file, what) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    throw new InputError(`check-remediation: cannot read the ${what}: ${file}`);
  }
}

const validRow = (row) =>
  isObject(row) &&
  STATUSES.has(row.status) &&
  (row.status === "NEEDS_HUMAN" || (nonEmpty(row.superseded_span) && nonEmpty(row.replacement)));

function readFindings(file) {
  const text = readText(file, "findings file");
  let rows;
  try {
    rows = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
  } catch {
    rows = undefined;
  }
  if (!Array.isArray(rows)) throw new InputError(`check-remediation: findings file is not a JSON array: ${file}`);
  const bad = rows.findIndex((row) => !validRow(row));
  if (bad !== -1) throw new InputError(`check-remediation: findings row ${bad + 1} is not valid: ${file}`);
  return rows;
}

// ---- the five checks

// Headings of a body outside code fences, as `<hashes> <text>`.
function headings(text) {
  const found = [];
  let open = "";
  let openLen = 0;
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.replace(/^[ \t]+/, "");
    let ch = s.startsWith("```") ? "`" : s.startsWith("~~~") ? "~" : "";
    let run = 0;
    let rest = "";
    if (ch !== "") {
      while (s[run] === ch) run += 1;
      rest = s.slice(run);
      if (ch === "`" && rest.includes("`")) ch = "";
    }
    if (open !== "") {
      if (ch === open && run >= openLen && /^[ \t]*$/.test(rest)) open = "";
    } else if (ch !== "") {
      open = ch;
      openLen = run;
    } else {
      const m = HEADING.exec(raw);
      if (m !== null) found.push({ key: `${m[1]} ${m[2]}`, text: m[2] });
    }
  }
  return found;
}

// Counts overlapping occurrences, so a replacement that overlaps itself counts each start.
function occurrences(text, needle) {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) count += 1;
  return count;
}

// GitHub returns what the web editor wrote, so a leading BOM and CRLF are not a difference; `deploy.js` folds the same way when it compares bodies.
const fold = (text) => (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n/g, "\n");

function fiveChecks(liveText, correctedText, allRows) {
  const live = fold(liveText);
  const corrected = fold(correctedText);
  const rows = allRows.map((r) =>
    r.status === "NEEDS_HUMAN" ? r : { ...r, superseded_span: fold(r.superseded_span), replacement: fold(r.replacement) },
  );
  const fails = [];
  const fail = (id, what) => fails.push(`fail ${id}: ${oneLine(what)}`);
  const corrections = rows.filter((r) => r.status === "CORRECTED");
  const applied = rows.filter((r) => r.status === "ALREADY_APPLIED");
  for (const r of corrections)
    if (!live.includes(r.superseded_span) || corrected.includes(r.superseded_span)) fail("span-real-and-gone", r.superseded_span);
  for (const r of corrections)
    if (occurrences(corrected, r.replacement) !== 1) fail("replacement-once", r.superseded_span);
  const liveHeads = headings(live);
  const correctedHeads = headings(corrected);
  const liveKeys = new Set(liveHeads.map((h) => h.key));
  const correctedKeys = new Set(correctedHeads.map((h) => h.key));
  for (const h of correctedHeads)
    if (!liveKeys.has(h.key) && CORRECTION_WORDS.test(h.text)) fail("no-correction-section", h.key);
  for (const h of liveHeads) if (!correctedKeys.has(h.key)) fail("no-section-dropped", h.key);
  for (const r of applied)
    if (live.includes(r.superseded_span) || !live.includes(r.replacement)) fail("already-applied", r.superseded_span);
  return fails;
}

// ---- body check

function bodyFindings(file, repoRoot, forward) {
  const r = spawnSync(process.execPath, [BODY_CHECK, file, repoRoot, ...forward], {
    encoding: "utf8",
    input: "",
    maxBuffer: Infinity,
    windowsHide: true,
  });
  const lines = (r.stdout || "").split(/\r?\n/).filter((l) => l !== "");
  const named = path.basename(BODY_CHECK);
  if (r.error) throw new InputError(`check-remediation: ${named} did not start: ${oneLine(r.error.message)}`);
  if (r.status === 0 && lines.length === 0) return [];
  if (r.status === 1 && lines.length > 0) return lines;
  const said = (r.stderr || "").split(/\r?\n/).find((l) => l.trim() !== "");
  throw new InputError(
    `check-remediation: ${named} exited ${r.status === null ? `on signal ${r.signal}` : r.status}${said ? `: ${oneLine(said)}` : ""}`,
  );
}

// An edit shifts line numbers, so a finding is compared with any trailing ` on line <N>` removed.
const unlined = (finding) => finding.replace(/ on line \d+$/, "");

function bodyCheck(args) {
  const onLive = bodyFindings(args.live, args.repoRoot, args.forward);
  const onCorrected = bodyFindings(args.corrected, args.repoRoot, args.forward);
  const known = new Set(onLive.map(unlined));
  return onCorrected.map((f) => (known.has(unlined(f)) ? `pre-existing: ${f}` : `fail body-check: ${f}`));
}

// ---- run

function check(argv) {
  try {
    const args = parseArgs(argv);
    const live = readText(args.live, "live body");
    const corrected = readText(args.corrected, "corrected body");
    const rows = readFindings(args.findings);
    let lines = fiveChecks(live, corrected, rows);
    if (lines.length === 0) lines = bodyCheck(args);
    return {
      status: lines.some((l) => l.startsWith("fail ")) ? 1 : 0,
      stdout: lines.map((l) => `${l}\n`).join(""),
      stderr: "",
    };
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    return { status: 2, stdout: "", stderr: `${err.message}\n` };
  }
}

function main(argv) {
  const { status, stdout, stderr } = check(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, check, headings };

if (require.main === module) main(process.argv.slice(2));
