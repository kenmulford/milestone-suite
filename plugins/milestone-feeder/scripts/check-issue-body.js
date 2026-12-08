"use strict";

// check-issue-body.js <body-file> <repo-root> [--invariants <file>] [--sections <file>] [--mode plan|bug] [--edges <file>] [--surface ui|logic]
// Positionals come first, each flag at most once. Exit 0 is a pass with no output, 1 is findings on stdout one per line in stage order, 2 is a usage or input error as one stderr line.
// Stages: sections, invariants, citations, sites searched, vocabulary, platform source, cause, controls, edges, edits.
// The checker reads files only under the repo root it is given and follows no link there.

const fs = require("node:fs");
const path = require("node:path");
const { fenceMask } = require("./lib/markdown.js");
const { stripBom, readText, readJson, contract: readContract } = require("./lib/text.js");

const USAGE =
  "usage: check-issue-body <body-file> <repo-root> [--invariants <file>] [--sections <file>] [--mode plan|bug] [--edges <file>] [--surface ui|logic]";
const DEFAULT_SECTIONS = path.join(__dirname, "issue-body-sections.txt");
const VALUE_FLAGS = new Set(["--invariants", "--sections", "--mode", "--edges", "--surface"]);
const WORDS = [
  "comprehensive",
  "robust",
  "seamless",
  "leverage",
  "ensure that",
  "in order to",
  "it is important to note",
  "should ideally",
  "as appropriate",
];
const AC_HEADING = "## Acceptance criteria";
const DESIGN_HEADING = "## Design (recorded, consistent)";
const DEPENDENCIES_HEADING = "## Dependencies";
const QUOTED_SPAN = /"[^"]*"|“[^”]*”/g;
const PATH_GUARD = /^[/~]|\.\.|\\|:/;
const DOC_HEAD = "/documentation/";

class InputError extends Error {}

// The labels live once, in the contract file this plugin carries. They are read on first use, so a missing or malformed file ends the run as an internal error and never at load.
function labels() {
  const contract = readContract("issue-body.json");
  for (const key of ["platformSource", "cause", "causeUnproven"]) {
    if (typeof contract[key] !== "string" || contract[key] === "") throw new Error(`contracts/issue-body.json holds no ${key}`);
  }
  return { platform: contract.platformSource, cause: contract.cause, unproven: contract.causeUnproven };
}

// ---- input

function parseArgs(argv) {
  const positionals = [];
  const flags = new Map();
  let sawFlag = false;
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (VALUE_FLAGS.has(arg)) {
      if (i + 1 >= argv.length || flags.has(arg)) throw new InputError(USAGE);
      flags.set(arg, argv[i + 1]);
      sawFlag = true;
      i += 2;
    } else if (arg.startsWith("--")) {
      throw new InputError(USAGE);
    } else {
      if (sawFlag || positionals.length === 2) throw new InputError(USAGE);
      positionals.push(arg);
      i += 1;
    }
  }
  if (positionals.length !== 2) throw new InputError(USAGE);
  return { bodyFile: positionals[0], repoRoot: positionals[1], flags };
}

// Lines split on LF, one trailing CR and a leading BOM removed, a final LF adding no empty line.
function splitLines(text) {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map((line, i) => {
    const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
    return i === 0 ? stripBom(bare) : bare;
  });
}

function readableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function fileLines(file) {
  try {
    return splitLines(readText(file));
  } catch {
    return null;
  }
}

function validate(args) {
  const { bodyFile, repoRoot, flags } = args;
  const mode = flags.has("--mode") ? flags.get("--mode") : "plan";
  const surface = flags.has("--surface") ? flags.get("--surface") : "logic";
  if (mode !== "plan" && mode !== "bug") {
    throw new InputError(`--mode must be plan or bug, got: ${mode}`);
  }
  if (surface !== "ui" && surface !== "logic") {
    throw new InputError(`--surface must be ui or logic, got: ${surface}`);
  }
  if (!readableFile(bodyFile)) throw new InputError(`body file not found: ${bodyFile}`);
  let isDir = false;
  try {
    isDir = fs.statSync(repoRoot).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new InputError(`repo root is not a directory: ${repoRoot}`);

  let invariants = [];
  if (flags.has("--invariants")) {
    const file = flags.get("--invariants");
    if (!readableFile(file)) throw new InputError(`invariants file not found: ${file}`);
    invariants = readInvariants(file);
  }

  const sectionsFile = flags.has("--sections") ? flags.get("--sections") : DEFAULT_SECTIONS;
  if (!readableFile(sectionsFile)) throw new InputError(`sections file not found: ${sectionsFile}`);
  const sections = (fileLines(sectionsFile) || []).filter((line) => line !== "");

  let edgeTags = null;
  if (flags.has("--edges")) {
    const file = flags.get("--edges");
    if (!readableFile(file)) throw new InputError(`edges file not found: ${file}`);
    edgeTags = [];
    for (const raw of fileLines(file) || []) {
      const line = raw.replace(/^[ \t\r]+|[ \t\r]+$/g, "");
      if (line === "") continue;
      const ref = /^([A-Za-z0-9._/-]*)#([A-Za-z0-9]+)$/.exec(line);
      const repo = ref === null || ref[1] === "" ? "" : repoOf(ref[1]);
      if (ref === null || repo === null) {
        throw new InputError(`edges file holds a line that is not a tag: ${line}`);
      }
      edgeTags.push(refKey({ repo, tag: ref[2] }));
    }
  }
  return { bodyFile, repoRoot, mode, surface, invariants, sections, edgeTags };
}

function readInvariants(file) {
  const bad = () =>
    new InputError(`invariants file is not a JSON array of entries carrying a string value: ${file}`);
  let data;
  try {
    data = readJson(file);
  } catch {
    throw bad();
  }
  const entry = (e) =>
    e !== null && typeof e === "object" && !Array.isArray(e) && typeof e.value === "string";
  if (!Array.isArray(data) || !data.every(entry)) throw bad();
  return data.map((e) => e.value);
}

// ---- the body

// inFence[i] is true for a fence line and every line inside a fence.
function makeDoc(lines) {
  return { lines, inFence: fenceMask(lines) };
}

// The label is the line minus leading whitespace and one "- " bullet, the form the issue body contract states and the triage reads.
function lineLabel(line) {
  const s = line.replace(/^[ \t]+/, "");
  return s.startsWith("- ") ? s.slice(2) : s;
}

// The label of each line a check reads, with the prefix its findings carry. A "* " bullet in front of one would make that check skip the line, so it is a finding.
// The Cause label counts only in bug mode, because plan mode reads no such line.
function bulletLabels(mode) {
  const { platform, cause } = labels();
  const found = {
    "Edits:": "Edits",
    "Sites searched:": "sites searched",
    [platform]: "platform source",
    "Controls:": "controls",
    "Depends on ": "edges",
  };
  if (mode === "bug") found[cause] = "cause";
  return found;
}

function checkBullets(ctx) {
  const { lines, inFence } = ctx.doc;
  const known = Object.entries(bulletLabels(ctx.mode));
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence[i]) continue;
    const s = lines[i].replace(/^[ \t]+/, "");
    if (!s.startsWith("* ")) continue;
    for (const [label, prefix] of known) {
      if (s.slice(2).startsWith(label)) ctx.add(`${prefix}: expected a "- " bullet, found "* " on line ${i + 1}`);
    }
  }
}

// The section is the lines after the first heading outside a fence up to the next "## " line outside a fence, empty when there is no heading.
function sectionLines(doc, heading) {
  const { lines, inFence } = doc;
  let start = -1;
  let end = lines.length;
  for (let j = 0; j < lines.length; j += 1) {
    if (inFence[j]) continue;
    if (start < 0) {
      if (lines[j] === heading) start = j;
    } else if (lines[j].startsWith("## ")) {
      end = j;
      break;
    }
  }
  return start < 0 ? { start: -1, end: 0 } : { start, end };
}

function lineSpans(line) {
  const spans = [];
  let rest = line;
  for (;;) {
    let i = rest.indexOf("`");
    if (i < 0) break;
    rest = rest.slice(i + 1);
    i = rest.indexOf("`");
    if (i < 0) break;
    spans.push(rest.slice(0, i));
    rest = rest.slice(i + 1);
  }
  return spans;
}

// A file under the root reached without passing a link; the last part may be a link and is reported as one.
function lstatUnder(root, rel) {
  const parts = rel.split("/").filter((p) => p !== "" && p !== ".");
  let cur = root;
  let st = null;
  try {
    if (parts.length === 0) return { abs: root, st: fs.statSync(root), parts };
    for (let k = 0; k < parts.length; k += 1) {
      cur = path.join(cur, parts[k]);
      st = fs.lstatSync(cur);
      if (k < parts.length - 1 && !st.isDirectory()) return null;
    }
  } catch {
    return null;
  }
  return { abs: cur, st, parts };
}

function readUnder(root, rel) {
  const hit = lstatUnder(root, rel);
  if (hit === null || !hit.st.isFile()) return null;
  return fileLines(hit.abs);
}

// ---- stages

function checkSections(ctx) {
  const { lines, inFence } = ctx.doc;
  for (const heading of ctx.sections) {
    const found = lines.some((line, i) => !inFence[i] && line === heading);
    if (!found) ctx.add(`section: expected heading "${heading}", found none`);
  }
}

function acceptanceText(ctx) {
  const { start, end } = sectionLines(ctx.doc, AC_HEADING);
  return start < 0 ? null : ctx.doc.lines.slice(start + 1, end).join("\n");
}

function checkInvariants(ctx) {
  if (ctx.invariants.length === 0) return;
  const ac = acceptanceText(ctx);
  const hay = ac === null ? ctx.bodyText : ac;
  const where = ac === null ? "" : ` under "${AC_HEADING}"`;
  for (const v of ctx.invariants) {
    if (!hay.includes(v)) ctx.add(`invariant: expected value "${v}"${where}, found none`);
  }
}

// A head starting with "/documentation/" is the path form of an external documentation page, which the repo root cannot resolve, so it is skipped like a URL head. A ".." in it still reaches the path guard.
function isExternalHead(head) {
  return head.includes("://") || (head.startsWith(DOC_HEAD) && !head.includes(".."));
}

// A heading span is `path#Heading`: a head with no whitespace holding "/" or ".", text after the first "#". It is read as that form only, never as `path (anchor)`, and not on a "Platform source:" line.
// An anchor span is `path (anchor)`: it ends with ")" and holds " (". A head with no "/" or ".", an empty anchor, "new" and a "§" head are skipped, and so is a URL head.
function classify(span, platformLine) {
  const hash = span.indexOf("#");
  const paren = span.indexOf(" (");
  if (hash >= 0 && (paren < 0 || hash < paren)) {
    if (platformLine) return null;
    const head = span.slice(0, hash);
    const heading = span.slice(hash + 1);
    if (heading === "" || /\s/.test(head) || !/[/.]/.test(head) || isExternalHead(head)) return null;
    return { kind: "heading", head, heading };
  }
  if (!span.endsWith(")") || paren < 0) return null;
  const head = span.slice(0, paren);
  const anchor = span.slice(paren + 2, -1);
  if (head === "" || head.includes("§") || !/[/.]/.test(head)) return null;
  if (anchor === "" || anchor === "new" || isExternalHead(head)) return null;
  return { kind: "anchor", head, anchor };
}

function hasHeading(doc, heading) {
  return doc.lines.some((line, i) => {
    if (doc.inFence[i]) return false;
    const m = /^#{1,6} (.*)$/.exec(line);
    return m !== null && m[1].replace(/[ \t]+$/, "") === heading;
  });
}

function checkCitations(ctx) {
  const { lines, inFence } = ctx.doc;
  const { platform } = labels();
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence[i]) continue;
    const platformLine = lineLabel(lines[i]).startsWith(platform);
    for (const span of lineSpans(lines[i])) {
      const cite = classify(span, platformLine);
      if (cite === null) continue;
      if (PATH_GUARD.test(cite.head)) {
        ctx.add(`citation: expected a path inside the repo root, found "${cite.head}"`);
        continue;
      }
      const cited = readUnder(ctx.repoRoot, cite.head);
      if (cite.kind === "anchor") {
        if (cited === null) {
          ctx.add(`citation: expected 1 line matching "${cite.anchor}" in ${cite.head}, found 0 (no readable file)`);
          continue;
        }
        const hits = cited.filter((line) => line.includes(cite.anchor)).length;
        if (hits !== 1) {
          ctx.add(`citation: expected 1 line matching "${cite.anchor}" in ${cite.head}, found ${hits}`);
        }
        continue;
      }
      if (cite.head.endsWith("spec.md") && !ctx.specs.includes(cite.head)) ctx.specs.push(cite.head);
      if (cited === null) {
        ctx.add(`citation: expected a heading "${cite.heading}" in ${cite.head}, found 0 (no readable file)`);
      } else if (!hasHeading(makeDoc(cited), cite.heading)) {
        ctx.add(`citation: expected a heading "${cite.heading}" outside a code fence in ${cite.head}, found none`);
      }
    }
  }
}

// A pattern is in the subset POSIX ERE and JavaScript read the same way: an escape of one of . [ ] ( ) * + ? { } | ^ $ \, a "{" only opening {m}, {m,} or {m,n}, no quantifier without an atom before it or right after another quantifier, no "(?", and no backslash or [: [= [. inside a bracket expression.
function inSubset(p) {
  const escapes = new Set([".", "[", "]", "(", ")", "*", "+", "?", "{", "}", "|", "^", "$", "\\"]);
  const digit = (c) => c !== undefined && c >= "0" && c <= "9";
  const n = p.length;
  let i = 0;
  let atom = false;
  while (i < n) {
    const c = p[i];
    if (c === "\\") {
      if (!escapes.has(p[i + 1])) return false;
      i += 2;
      atom = true;
    } else if (c === "(") {
      if (p[i + 1] === "?") return false;
      i += 1;
      atom = false;
    } else if (c === "|") {
      i += 1;
      atom = false;
    } else if (c === "*" || c === "+" || c === "?") {
      if (!atom) return false;
      i += 1;
      atom = false;
    } else if (c === "{") {
      if (!atom) return false;
      let j = i + 1;
      let d = 0;
      while (digit(p[j])) {
        j += 1;
        d += 1;
      }
      if (d === 0) return false;
      if (p[j] === ",") {
        j += 1;
        while (digit(p[j])) j += 1;
      }
      if (p[j] !== "}") return false;
      i = j + 1;
      atom = false;
    } else if (c === "[") {
      i += 1;
      if (p[i] === "^") i += 1;
      if (p[i] === "]") i += 1;
      while (i < n && p[i] !== "]") {
        if (p[i] === "\\") return false;
        if (p[i] === "[" && (p[i + 1] === ":" || p[i + 1] === "=" || p[i + 1] === ".")) return false;
        i += 1;
      }
      i += 1;
      atom = true;
    } else {
      i += 1;
      atom = true;
    }
  }
  return true;
}

// POSIX reads a "]" first in a bracket expression as a member; JavaScript reads it as the end of an empty class.
function toRegExp(pattern) {
  let source = "";
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === "\\") {
      source += pattern.slice(i, i + 2);
      i += 2;
    } else if (c === "[") {
      source += "[";
      i += 1;
      if (pattern[i] === "^") {
        source += "^";
        i += 1;
      }
      if (pattern[i] === "]") {
        source += "\\]";
        i += 1;
      }
    } else {
      source += c;
      i += 1;
    }
  }
  return new RegExp(source, "s");
}

// The lines of a file as the search sees them, read once per run for every `Sites searched:` command; null for a binary or unreadable file.
const searched = new Map();

function searchLines(abs) {
  if (!searched.has(abs)) {
    let lines = null;
    try {
      const buf = fs.readFileSync(abs);
      if (!buf.includes(0)) lines = buf.toString("utf8").split("\n");
    } catch {
      lines = null;
    }
    searched.set(abs, lines);
  }
  return searched.get(abs);
}

function collectMatches(abs, parts, regex, found) {
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return;
  }
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    let names;
    try {
      names = fs.readdirSync(abs);
    } catch {
      return;
    }
    for (const name of names) collectMatches(path.join(abs, name), [...parts, name], regex, found);
    return;
  }
  if (!st.isFile()) return;
  const lines = searchLines(abs);
  if (lines !== null && lines.some((line) => regex.test(line))) found.add(parts.join("/"));
}

function sitesOne(ctx, cmd) {
  const prefix = "grep -rnE '";
  const form = `sites searched: expected grep -rnE '<pattern>' <path>..., found "${cmd}"`;
  if (!cmd.startsWith(prefix)) return ctx.add(form);
  const rest = cmd.slice(prefix.length);
  const quote = rest.indexOf("'");
  if (quote < 0) return ctx.add(form);
  const pattern = rest.slice(0, quote);
  const after = rest.slice(quote + 1);
  if (!after.startsWith(" ")) return ctx.add(form);
  const paths = after.slice(1).split(" ");
  if (paths.some((p) => p === "")) return ctx.add(form);
  for (const p of paths) {
    if (PATH_GUARD.test(p)) {
      return ctx.add(`sites searched: expected a path inside the repo root, found "${p}"`);
    }
  }
  const hits = [];
  for (const raw of paths) {
    const p = raw.replace(/\/+$/, "");
    const hit = lstatUnder(ctx.repoRoot, p);
    if (hit === null) {
      return ctx.add(`sites searched: expected an existing path, found "${p}"`);
    }
    hits.push(hit);
  }
  if (!inSubset(pattern)) {
    return ctx.add(`sites searched: expected a pattern in the shared ERE subset, found "${pattern}"`);
  }
  let regex;
  try {
    regex = toRegExp(pattern);
  } catch {
    return ctx.add(`sites searched: expected a valid pattern, found "${pattern}"`);
  }
  const found = new Set();
  for (const hit of hits) collectMatches(hit.abs, hit.parts, regex, found);
  for (const f of [...found].sort()) {
    if (!ctx.bodyText.includes(f)) ctx.add(`sites searched: expected "${f}" in the body, found none`);
  }
}

function checkSitesSearched(ctx) {
  const { lines, inFence } = ctx.doc;
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence[i] || !lineLabel(lines[i]).startsWith("Sites searched:")) continue;
    const spans = lineSpans(lines[i]);
    sitesOne(ctx, spans.length > 0 ? spans[0] : "");
  }
}

const foldAscii = (s) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

// Per line, each invariant value is removed byte for byte, then each double-quoted span, and what is left is scanned. A line starting with ">" and a "Platform source:" line are skipped whole.
function checkVocabulary(ctx) {
  const { lines, inFence } = ctx.doc;
  const { platform } = labels();
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence[i]) continue;
    if (/^[ \t]*>/.test(lines[i]) || lineLabel(lines[i]).startsWith(platform)) continue;
    let text = lines[i];
    for (const v of ctx.invariants) {
      if (v !== "") text = text.split(v).join("");
    }
    const folded = foldAscii(text.replace(QUOTED_SPAN, ""));
    for (const word of WORDS) {
      if (folded.includes(word)) ctx.add(`vocabulary: expected no "${word}", found it on line ${i + 1}`);
    }
  }
}

function labelValues(ctx, label) {
  const { lines, inFence } = ctx.doc;
  const values = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence[i]) continue;
    const text = lineLabel(lines[i]);
    if (text.startsWith(label)) values.push(text.slice(label.length).trim());
  }
  return values;
}

function checkPlatformSource(ctx) {
  if (ctx.mode !== "bug" && ctx.surface !== "ui") return;
  const { platform } = labels();
  const values = labelValues(ctx, platform);
  if (values.length === 0) {
    ctx.add(`platform source: expected a "${platform}" line, found none`);
  } else if (values.some((v) => v === "" || v === "none found:")) {
    ctx.add(`platform source: expected text after "${platform}", found none`);
  }
}

function checkCause(ctx) {
  if (ctx.mode !== "bug") return;
  const { cause, unproven } = labels();
  const values = labelValues(ctx, cause);
  if (values.length === 0) {
    ctx.add(`cause: expected a "${cause}" line, found none`);
  } else if (values.some((v) => v === "" || v === unproven)) {
    ctx.add(`cause: expected text after "${cause}", found none`);
  }
}

// A cell is one backticked name, or "custom: <component>" then a reason starting with "none found:", "recorded:" or "asked:", each holding non-empty text after its colon; an asked reason is a non-empty double-quoted string.
function parseCell(cell) {
  let m = /^`([^`]+)`$/.exec(cell);
  if (m !== null) return { name: m[1], custom: false };
  m = /^custom: (.*)$/.exec(cell);
  if (m === null) return null;
  const rest = m[1];
  const reason = /none found:|recorded:|asked:/.exec(rest);
  if (reason === null) return null;
  const component = rest.slice(0, reason.index).replace(/^\s+/, "").replace(/[ ,;-]+$/, "");
  if (component === "") return null;
  const value = rest.slice(reason.index + reason[0].length).trim();
  if (value === "" || (reason[0] === "asked:" && !/^".+"$/.test(value))) return null;
  return { name: component, custom: true };
}

function splitCells(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s
    .replace(/\\\|/g, "\u0000")
    .split("|")
    .map((cell) => cell.replace(/\u0000/g, "|").trim());
}

// The cells of the Control column of the first table under the first "Affordances" heading outside a fence, or null when there is no heading, no table or no Control column.
function controlCells(doc) {
  const { lines, inFence } = doc;
  let level = 0;
  let at = -1;
  for (let i = 0; i < lines.length && at < 0; i += 1) {
    const m = inFence[i] ? null : /^(#{1,6}) Affordances[ \t]*$/.exec(lines[i]);
    if (m !== null) {
      level = m[1].length;
      at = i;
    }
  }
  if (at < 0) return null;
  for (let j = at + 1; j < lines.length; j += 1) {
    if (inFence[j]) continue;
    const h = /^(#{1,6}) /.exec(lines[j]);
    if (h !== null && h[1].length <= level) return null;
    if (!/^[ \t]*\|/.test(lines[j])) continue;
    const sep = lines[j + 1];
    if (sep === undefined || inFence[j + 1] || !/^[ \t]*\|?[ \t:|-]*-[ \t:|-]*$/.test(sep)) return null;
    const col = splitCells(lines[j]).indexOf("Control");
    if (col < 0) return null;
    const cells = [];
    for (let k = j + 2; k < lines.length && !inFence[k] && /^[ \t]*\|/.test(lines[k]); k += 1) {
      cells.push(splitCells(lines[k])[col] || "");
    }
    return cells;
  }
  return null;
}

function inControlColumn(cells, control) {
  return cells.some((cell) => {
    if (!control.custom) return cell === `\`${control.name}\``;
    const head = `custom: ${control.name}`;
    return cell.startsWith(head) && (cell.length === head.length || /^[ ,;-]/.test(cell.slice(head.length)));
  });
}

function checkControls(ctx) {
  if (ctx.surface !== "ui") return;
  const entries = labelValues(ctx, "Controls:");
  if (entries.length === 0) return ctx.add('controls: expected a "Controls:" line, found none');
  if (entries.includes("none")) {
    if (entries.length > 1) {
      ctx.add(`controls: expected "Controls: none" to be the only "Controls:" line, found ${entries.length}`);
    }
    return;
  }
  const controls = [];
  for (const entry of entries) {
    const m = /^([^:`]*[^:`\s]):[ \t]*(.*)$/.exec(entry);
    if (m === null || m[1] === "custom") {
      ctx.add(`controls: expected "<platform>: <control>", found "${entry}"`);
      continue;
    }
    const control = parseCell(m[2].trim());
    if (control === null) {
      ctx.add(`controls: expected a backticked control or "custom: <component>" with one reason, found "${m[2].trim()}"`);
    } else if (!controls.some((c) => c.name === control.name && c.custom === control.custom)) {
      controls.push(control);
    }
  }
  const ac = acceptanceText(ctx) || "";
  for (const control of controls) {
    if (!ac.includes(control.name)) {
      ctx.add(`controls: expected "${control.name}" in an acceptance criterion, found none`);
    }
  }
  const sets = [];
  for (const spec of ctx.specs) {
    const lines = readUnder(ctx.repoRoot, spec);
    const cells = lines === null ? null : controlCells(makeDoc(lines));
    if (cells !== null) sets.push({ spec, cells });
  }
  if (sets.length === 0) return;
  for (const control of controls) {
    if (!sets.some((set) => inControlColumn(set.cells, control))) {
      ctx.add(`controls: expected "${control.name}" in a Control cell of the Affordances table in ${sets[0].spec}, found none`);
    }
  }
}

// A reference is "#<tag>" or "<owner>/<name>#<tag>", the repo form read only when the run of name characters before the "#" holds exactly one "/" and both parts are valid repo names. Any other run is not a repo, so the reference stays a bare "#<tag>", which keeps a body with no repo reference at the findings it had. References compare byte for byte.
const REPO_OWNER = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const REPO_NAME = /^[A-Za-z0-9._-]+$/;

function repoOf(run) {
  const parts = run.split("/");
  return parts.length === 2 && REPO_OWNER.test(parts[0]) && REPO_NAME.test(parts[1]) ? run : null;
}

const refKey = ({ repo, tag }) => `${repo}#${tag}`;

// The first "#<tag>" of the text with the repo that directly precedes it, "" for a bare one.
function firstRef(text) {
  let from = 0;
  for (;;) {
    const i = text.indexOf("#", from);
    if (i < 0) return null;
    const m = /^[A-Za-z0-9]+/.exec(text.slice(i + 1));
    if (m !== null) {
      const run = /[A-Za-z0-9._/-]*$/.exec(text.slice(0, i))[0];
      return { repo: run === "" ? "" : repoOf(run) || "", tag: m[0] };
    }
    from = i + 1;
  }
}

// A dependency line is "Depends on #<tag>" or "Depends on <owner>/<name>#<tag>"; any other reference under the section is a stray one.
function dependsRef(label) {
  const head = "Depends on ";
  if (!label.startsWith(head)) return null;
  const m = /^([A-Za-z0-9._/-]*)#([A-Za-z0-9]+)/.exec(label.slice(head.length));
  if (m === null) return null;
  const repo = m[1] === "" ? "" : repoOf(m[1]);
  return repo === null ? null : { repo, tag: m[2] };
}

function checkEdges(ctx) {
  if (ctx.edgeTags === null) return;
  const { lines, inFence } = ctx.doc;
  const { start, end } = sectionLines(ctx.doc, DEPENDENCIES_HEADING);
  const found = [];
  for (let i = start + 1; i < end; i += 1) {
    if (inFence[i]) continue;
    const label = lineLabel(lines[i]);
    const dep = dependsRef(label);
    const ref = dep !== null ? dep : firstRef(label);
    if (ref !== null) found.push({ kind: dep !== null ? "D" : "S", key: refKey(ref), line: i + 1 });
  }
  const listed = [...new Set(ctx.edgeTags)];
  for (const key of listed) {
    if (!found.some((e) => e.kind === "D" && e.key === key)) {
      ctx.add(`edges: expected a "Depends on ${key}" line under "${DEPENDENCIES_HEADING}", found none`);
    }
  }
  for (const e of found) {
    if (e.kind === "D") {
      if (!listed.includes(e.key)) {
        ctx.add(`edges: expected no "Depends on ${e.key}" line under "${DEPENDENCIES_HEADING}", found one`);
      }
    } else {
      ctx.add(`edges: expected no "${e.key}" under "${DEPENDENCIES_HEADING}" outside a "Depends on" line, found it on line ${e.line}`);
    }
  }
}

const trimPunct = (tok) => tok.replace(/^[`,;[\]()]+/, "").replace(/[`,;[\]()]+$/, "");
const PLACEHOLDERS = new Set(["n", "a", "o", "na", "none", "tbd", "w", "and", "or"]);
const placeholderWord = (s) => PLACEHOLDERS.has(foldAscii(s));

// A dotted token that is a version (v1.2, 1.2.3) or e.g or i.e names no file.
function notFileShape(tok) {
  return /^[Ee]\.[Gg]$/.test(tok) || /^[Ii]\.[Ee]$/.test(tok) || /^[vV]?\d+(\.\d+)+$/.test(tok);
}

// Tokens split on space and tab only, so a "*" token is never glob-expanded.
function editsNamesPath(text) {
  const toks = text.split(/[ \t]+/).filter((t) => t !== "");
  for (const raw of toks) {
    let tok = trimPunct(raw);
    if (tok.endsWith(".")) tok = tok.slice(0, -1);
    tok = trimPunct(tok);
    if (tok.includes("/")) {
      for (const part of tok.split("/")) {
        if (part === "") continue;
        if (!placeholderWord(part.replace(/["':*_]/g, ""))) return true;
      }
      continue;
    }
    const dot = tok.lastIndexOf(".");
    if (dot < 0) continue;
    const tail = tok.slice(dot + 1);
    const head = tok.slice(0, dot);
    if (tail === "" || /[^A-Za-z0-9]/.test(tail) || /[^A-Za-z0-9_.-]/.test(head)) continue;
    if (!notFileShape(tok)) return true;
  }
  return false;
}

function checkEdits(ctx) {
  const { lines, inFence } = ctx.doc;
  const { start, end } = sectionLines(ctx.doc, DESIGN_HEADING);
  for (let i = start + 1; i < end; i += 1) {
    if (inFence[i]) continue;
    const label = lineLabel(lines[i]);
    if (label.startsWith("Edits:") && !editsNamesPath(label.slice("Edits:".length))) {
      ctx.add(`Edits: expected a path on the "Edits:" line (omit the line when the candidate edits no existing file), found none on line ${i + 1}`);
    }
  }
}

// ---- run

function check(argv) {
  searched.clear();
  try {
    const opts = validate(parseArgs(argv));
    const lines = fileLines(opts.bodyFile) || [];
    const findings = [];
    const ctx = {
      ...opts,
      doc: makeDoc(lines),
      bodyText: lines.join("\n"),
      specs: [],
      add: (finding) => {
        findings.push(finding);
      },
    };
    for (const stage of [
      checkSections,
      checkInvariants,
      checkCitations,
      checkSitesSearched,
      checkVocabulary,
      checkPlatformSource,
      checkCause,
      checkControls,
      checkEdges,
      checkEdits,
      checkBullets,
    ]) {
      stage(ctx);
    }
    return {
      status: findings.length === 0 ? 0 : 1,
      stdout: findings.map((f) => `${f}\n`).join(""),
      stderr: "",
    };
  } catch (err) {
    const message = err instanceof InputError ? err.message : `internal error: ${err && err.message}`;
    return { status: 2, stdout: "", stderr: `check-issue-body: ${message}\n` };
  }
}

function main(argv) {
  const { status, stdout, stderr } = check(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, check, parseArgs, classify, inSubset, editsNamesPath, parseCell };

if (require.main === module) main(process.argv.slice(2));
