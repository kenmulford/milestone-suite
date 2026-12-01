#!/usr/bin/env node
"use strict";

// node write-project-docs.js <doc> [--map <file>] [--replace] [--repo <dir>]
// Exit codes: 0 written or already current, 1 bad input or usage, 2 write failure,
// 3 unmatched heading, 4 a filled block differs and --replace is absent.

const path = require("node:path");
const {
  isFolder,
  isPlainObject,
  readText,
  resolveInside,
  writeFileAtomic,
} = require("./consumer.js");

const STANDING_DOCS = path.join(
  __dirname,
  "..",
  "contracts",
  "standing-docs.json",
);
const TEMPLATES = path.join(__dirname, "..", "skills", "apply", "templates");
const STATES = new Set(["captured", "none", "tbd"]);

class Exit extends Error {
  constructor(code, lines) {
    super(lines[0]);
    this.code = code;
    this.lines = lines;
  }
}

// Loaded inside the run, so a missing or malformed contract copy is one stderr line and not a stack trace at require time.
function loadDocs() {
  let parsed;
  try {
    parsed = JSON.parse(readText(STANDING_DOCS));
  } catch (err) {
    throw new Exit(1, [
      `cannot read ${STANDING_DOCS}: ${String(err.message).replace(/\s*[\r\n]+\s*/g, " ")}`,
    ]);
  }
  if (!isPlainObject(parsed)) {
    throw new Exit(1, [`${STANDING_DOCS} must be a JSON object`]);
  }
  return Object.keys(parsed).map((file) => file.replace(/\.md$/, ""));
}

const usage = (docs) =>
  `usage: node write-project-docs.js <doc> [--map <file>] [--replace] [--repo <dir>], where doc is one of ${[...docs, "tokens"].join(", ")}`;

const isBlank = (line) => line.trim() === "";

// A table, a quote or a [TBD] line opens a block with no lead-in line above it.
const startsBlock = (line) => line.includes("[TBD]") || /^[|>]/.test(line);

// Returns the later comment state after one line, so a comment may open and close several times on it.
function commentAfter(line, inComment) {
  let pos = 0;
  let open = inComment;
  for (;;) {
    const at = line.indexOf(open ? "-->" : "<!--", pos);
    if (at < 0) return open;
    pos = at + (open ? 3 : 4);
    open = !open;
  }
}

// One scanner for the doc and for checking `content`: a heading is a line starting `## ` outside fenced code and an HTML comment.
function scan(lines) {
  const headings = [];
  let fence = null;
  let inComment = false;
  lines.forEach((line, idx) => {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
        fence = null;
      }
      return;
    }
    if (!inComment) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
        fence = { char: open[1][0], len: open[1].length };
        return;
      }
      if (line.startsWith("## "))
        headings.push({ idx, text: line.slice(3).trim() });
    }
    inComment = commentAfter(line, inComment);
  });
  headings.forEach((h, i) => {
    h.end = i + 1 < headings.length ? headings[i + 1].idx : lines.length;
  });
  return {
    headings,
    unclosedFence: fence !== null,
    unclosedComment: inComment,
  };
}

const splitCells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/);

function isDelimiterRow(line) {
  return (
    line.includes("|") &&
    splitCells(line).every((c) => /^\s*:?-+:?\s*$/.test(c))
  );
}

// A table's header row is the line directly above a delimiter row with the same number of cells.
function isUnfilled(block) {
  const table = new Set();
  block.forEach((line, i) => {
    if (
      i > 0 &&
      isDelimiterRow(line) &&
      block[i - 1].includes("|") &&
      splitCells(block[i - 1]).length === splitCells(line).length
    ) {
      table.add(i - 1).add(i);
    }
  });
  return block.every(
    (line, i) => isBlank(line) || table.has(i) || line.includes("[TBD]"),
  );
}

// Returns the [start, end) lines of a block and whether it is unfilled. An empty block is a zero-width range after the lead-in.
// A heading's only line is its lead-in only when it equals the template's; any other single line is a filled block, so a one-line answer is never extended.
function locateBlock(lines, from, to, templateLeadIn) {
  let first = from;
  while (first < to && isBlank(lines[first])) first++;
  if (first === to) return { start: from, end: from, unfilled: true };
  let last = to;
  while (last > first && isBlank(lines[last - 1])) last--;
  const noLeadIn =
    startsBlock(lines[first]) ||
    (last === first + 1 && lines[first].trimEnd() !== templateLeadIn);
  let start = noLeadIn ? first : first + 1;
  while (start < to && isBlank(lines[start])) start++;
  let end = to;
  while (end > start && isBlank(lines[end - 1])) end--;
  if (start === end) {
    const at = noLeadIn ? first : first + 1;
    return { start: at, end: at, unfilled: true };
  }
  return { start, end, unfilled: isUnfilled(lines.slice(start, end)) };
}

// Maps each heading of the template to its lead-in line, trailing whitespace removed.
function templateLeadIns(templateLines) {
  const { headings } = scan(templateLines);
  const leadIns = new Map();
  for (const h of headings) {
    let first = h.idx + 1;
    while (first < h.end && isBlank(templateLines[first])) first++;
    const line = first < h.end ? templateLines[first] : "";
    if (line !== "" && !startsBlock(line)) {
      leadIns.set(h.text, line.trimEnd());
    }
  }
  return leadIns;
}

function trimBlank(lines) {
  let a = 0;
  let b = lines.length;
  while (a < b && isBlank(lines[a])) a++;
  while (b > a && isBlank(lines[b - 1])) b--;
  return lines.slice(a, b);
}

function parseArgs(argv, docs) {
  const USAGE = usage(docs);
  const opts = { doc: null, map: null, repo: ".", replace: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--replace" || arg === "--map" || arg === "--repo") {
      if (seen.has(arg)) throw new Exit(1, [`${arg} given twice`, USAGE]);
      seen.add(arg);
      if (arg === "--replace") {
        opts.replace = true;
        continue;
      }
      const value = argv[++i];
      if (value === undefined)
        throw new Exit(1, [`${arg} needs a value`, USAGE]);
      opts[arg.slice(2)] = value;
    } else if (arg.startsWith("--") || opts.doc !== null) {
      throw new Exit(1, [`unexpected argument: ${arg}`, USAGE]);
    } else {
      opts.doc = arg;
    }
  }
  if (opts.doc === null) throw new Exit(1, [USAGE]);
  if (opts.doc !== "tokens" && !docs.includes(opts.doc)) {
    throw new Exit(1, [`unknown doc: ${opts.doc}`, USAGE]);
  }
  if (opts.doc === "tokens" && opts.map !== null) {
    throw new Exit(1, [
      "--map does not apply to tokens, which has no headings to fill",
    ]);
  }
  return opts;
}

// Returns [{ name, state, content }] with content as trimmed lines for captured and none.
function readMap(file) {
  let parsed;
  try {
    parsed = JSON.parse(readText(file));
  } catch (err) {
    throw new Exit(1, [`cannot read map ${file}: ${err.message}`]);
  }
  if (!isPlainObject(parsed)) {
    throw new Exit(1, ["map must be a JSON object keyed by heading"]);
  }
  return Object.entries(parsed).map(([name, entry]) => {
    if (!isPlainObject(entry)) {
      throw new Exit(1, [`map entry for "${name}" must be an object`]);
    }
    if (!Object.hasOwn(entry, "state") || !STATES.has(entry.state)) {
      throw new Exit(1, [
        `map entry for "${name}" needs state captured, none or tbd`,
      ]);
    }
    if (entry.state === "tbd") return { name, state: "tbd", content: null };
    if (typeof entry.content !== "string" || isBlank(entry.content)) {
      throw new Exit(1, [
        `map entry for "${name}" needs non-empty string content`,
      ]);
    }
    const content = trimBlank(entry.content.replace(/\r\n/g, "\n").split("\n"));
    const found = scan(content);
    if (found.headings.length > 0) {
      throw new Exit(1, [
        `content for "${name}" holds a ## heading line, which would split the doc`,
      ]);
    }
    if (found.unclosedFence || found.unclosedComment) {
      throw new Exit(1, [
        `content for "${name}" holds an unclosed fence or comment, which would swallow the next heading`,
      ]);
    }
    return { name, state: entry.state, content };
  });
}

// Returns the file to read and write: a link inside the repo is followed so the link survives the rename, and a path leading outside the repo is refused.
function resolveTarget(repo, rel) {
  try {
    return resolveInside(repo, rel);
  } catch (err) {
    throw new Exit(2, [err.message]);
  }
}

function readTemplate(name) {
  try {
    return readText(path.join(TEMPLATES, name));
  } catch (err) {
    throw new Exit(2, [`cannot read template ${name}: ${err.message}`]);
  }
}

function plan(argv, cwd) {
  const opts = parseArgs(argv, loadDocs());
  const entries = opts.map === null ? [] : readMap(path.resolve(cwd, opts.map));
  const repo = path.resolve(cwd, opts.repo);
  if (!isFolder(repo)) throw new Exit(1, [`--repo is not a folder: ${repo}`]);

  const fileName = opts.doc === "tokens" ? "tokens.json" : `${opts.doc}.md`;
  const target = resolveTarget(repo, path.join(".project", fileName));
  if (opts.doc === "tokens") {
    return {
      target,
      text: target.exists ? null : readTemplate(fileName),
      left: [],
      status: "seeded",
      label: `.project/${fileName}`,
    };
  }

  let current = null;
  if (target.exists) {
    try {
      current = readText(target.file);
    } catch (err) {
      throw new Exit(2, [`cannot read ${target.file}: ${err.message}`]);
    }
  }
  const templateText = readTemplate(fileName);
  const leadIns = templateLeadIns(templateText.split("\n"));
  const lines = (current === null ? templateText : current).split("\n");
  const { headings } = scan(lines);
  const sectionOf = new Map();
  const dup = new Set();
  for (const h of headings) {
    if (sectionOf.has(h.text)) dup.add(h.text);
    else sectionOf.set(h.text, { from: h.idx + 1, to: h.end });
  }

  const unmatched = entries.filter(
    (e) => !sectionOf.has(e.name) || dup.has(e.name),
  );
  const unmatchedLines = unmatched.map((e) => `unmatched heading: ${e.name}`);
  if (unmatched.length > 0) throw new Exit(3, unmatchedLines);

  const edits = [];
  const differs = [];
  for (const entry of entries) {
    if (entry.state === "tbd") continue;
    const { from, to } = sectionOf.get(entry.name);
    // A heading whose whole text equals the content is current, so a doc with no lead-in is never extended.
    const want = entry.content.join("\n");
    const whole = trimBlank(lines.slice(from, to)).join("\n");
    if (whole === want) continue;
    const block = locateBlock(lines, from, to, leadIns.get(entry.name));
    if (lines.slice(block.start, block.end).join("\n") === want) continue;
    if (!block.unfilled && !opts.replace) differs.push(entry.name);
    else
      edits.push({
        start: block.start,
        end: block.end,
        content: entry.content,
      });
  }
  const differsLines = differs.map((n) => `differs: ${n}`);
  if (differs.length > 0) throw new Exit(4, differsLines);

  // Edits are disjoint, so applying them from the bottom keeps the earlier indexes valid.
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    lines.splice(e.start, e.end - e.start, ...e.content);
  }
  const text = lines.join("\n");
  const write = current === null || edits.length > 0;
  return {
    target,
    text: write ? (text.endsWith("\n") ? text : `${text}\n`) : null,
    left: entries
      .filter((e) => e.state === "tbd")
      .map((e) => `left [TBD]: ${e.name}`),
    status: current === null ? "seeded" : "updated",
    label: `.project/${fileName}`,
  };
}

function run(argv, cwd = process.cwd()) {
  try {
    const result = plan(argv, cwd);
    const { label } = result;
    if (result.text === null) {
      return {
        code: 0,
        stdout: [`unchanged ${label}`, ...result.left],
        stderr: [],
      };
    }
    try {
      writeFileAtomic(result.target.file, result.text);
    } catch (err) {
      throw new Exit(2, [`cannot write ${result.target.file}: ${err.message}`]);
    }
    return {
      code: 0,
      stdout: [`${result.status} ${label}`, ...result.left],
      stderr: [],
    };
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    return { code: err.code, stdout: [], stderr: err.lines };
  }
}

module.exports = { scan, run };

if (require.main === module) {
  const { code, stdout, stderr } = run(process.argv.slice(2));
  for (const line of stdout) process.stdout.write(`${line}\n`);
  for (const line of stderr) process.stderr.write(`${line}\n`);
  process.exitCode = code;
}
