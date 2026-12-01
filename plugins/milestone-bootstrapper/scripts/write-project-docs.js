#!/usr/bin/env node
"use strict";

// node write-project-docs.js <doc> [--map <file>] [--replace] [--repo <dir>]
// Exit codes: 0 written or already current, 1 bad input or usage, 2 write failure,
// 3 unmatched heading, 4 a filled block differs and --replace is absent.

const path = require("node:path");
const {
  isFolder,
  isPlainObject,
  oneLine,
  printed,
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
      oneLine(`cannot read ${STANDING_DOCS}: ${err.message}`),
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

// The fence that text opens, or null. A backtick fence's info string holds no backtick.
function fenceOpener(text) {
  const open = /^(`{3,}|~{3,})(.*)$/.exec(text);
  if (!open || (open[1][0] === "`" && open[2].includes("`"))) return null;
  return { char: open[1][0], len: open[1].length };
}

// Tabs are 4-column stops, as in the markdown a reader renders.
function skipSpace(line, idx, col) {
  while (line[idx] === " " || line[idx] === "\t") {
    col += line[idx] === "\t" ? 4 - (col % 4) : 1;
    idx++;
  }
  return { idx, col };
}

const indentOf = (line) => skipSpace(line, 0, 0).col;

const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;

// A line that is the answer itself opens a block with no lead-in line above it: a table, a quote, html, a [TBD] line, or a line that starts a list item or a fence or leaves a comment open, because the lead-in would otherwise split that construct. The line above a separator row is the header of a table.
function startsBlock(lines, i, marks) {
  return (
    marks[i].starts ||
    lines[i].includes("[TBD]") ||
    /^ {0,3}[|><]/.test(lines[i]) ||
    (i + 1 < lines.length && isDelimiterRow(lines[i + 1]))
  );
}

// The end of the run of n backticks that closes a span opened at `from`, or -1. A run of another length is skipped.
function spanEnd(line, from, n) {
  let i = from;
  while (i < line.length) {
    const tick = line.indexOf("`", i);
    if (tick < 0) return -1;
    let end = tick;
    while (line[end] === "`") end++;
    if (end - tick === n) return end;
    i = end;
  }
  return -1;
}

// Returns the later comment state after one line, so a comment may open and close several times on it. The closer is searched from the opener's second character, so `<!-->` is a whole comment. A comment marker between a run of n backticks and the next run of exactly n is text, an unmatched run is text, and a span does not open while a comment is open.
function commentAfter(line, inComment) {
  let pos = 0;
  let open = inComment;
  for (;;) {
    if (open) {
      const at = line.indexOf("-->", pos);
      if (at < 0) return true;
      pos = at + 3;
      open = false;
      continue;
    }
    const comment = line.indexOf("<!--", pos);
    const tick = line.indexOf("`", pos);
    if (tick < 0 || (comment >= 0 && comment < tick)) {
      if (comment < 0) return false;
      pos = comment + 2;
      open = true;
      continue;
    }
    let runEnd = tick;
    while (line[runEnd] === "`") runEnd++;
    const close = spanEnd(line, runEnd, runEnd - tick);
    pos = close < 0 ? runEnd : close;
  }
}

const closesFence = (text, indent, fence) => {
  const run = /^(`+|~+)[ \t]*$/.exec(text);
  return (
    run !== null &&
    run[1][0] === fence.char &&
    run[1].length >= fence.len &&
    indent - fence.offset <= 3
  );
};

// A line of three or more `*`, `-` or `_` with only spaces between them.
const THEMATIC_BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

// HTML block starts, as CommonMark types them. Types 1 to 5 end on the line that holds their end marker, so a start sets no state; a start of type 6, or a tag alone on its line (type 7, which starts a block only where no paragraph is open), lasts to the next blank line.
const HTML_RAW =
  /^ {0,3}(?:<(?:pre|script|style|textarea)(?:[\s>]|$)|<!--|<\?|<![A-Za-z]|<!\[CDATA\[)/i;
const HTML_BLOCK =
  /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s>]|\/>|$)/i;
// An open or closing tag whose attributes are valid: a name, and an optional value in quotes or with no quote, space, `=`, `<`, `>` or backtick. Any other `<...>` line is text.
const HTML_LONE_TAG =
  /^ {0,3}<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][\w.:-]*(?:[ \t]*=[ \t]*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>[ \t]*$/;
// The text of a container line after its quote and list marks.
function innerOf(line) {
  let text = line;
  for (;;) {
    const next = text.replace(
      /^[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]?/,
      "",
    );
    if (next === text) return text.trim();
    text = next;
  }
}

// Whether a quote or list line leaves a paragraph open for a lazy continuation: its text is plain, not a heading, an underline, a thematic break, a fence, a table row or an html start. A doubtful line leaves none, so the line below it counts as a paragraph line.
function opensParagraph(line) {
  const inner = innerOf(line);
  return (
    inner !== "" &&
    !inner.includes("|") &&
    !/^(?:=+|-+)$/.test(inner) &&
    !ATX_LINE.test(inner) &&
    !THEMATIC_BREAK.test(inner) &&
    fenceOpener(inner) === null &&
    !isDelimiterRow(inner) &&
    !HTML_RAW.test(inner) &&
    !HTML_BLOCK.test(inner) &&
    !HTML_LONE_TAG.test(inner)
  );
}

const H1_LINE = /^ {0,3}#(?:[ \t]|$)/;
const ATX_LINE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

// One scanner for the doc and for checking `content`: a heading is a line starting `## ` outside fenced code and an HTML comment. `items` holds the content column of each open list item, so a fence opened on an item's line, or indented inside one, is a fence and its closer may be indented as far. A thematic break is tested before the list markers and opens no item, and an empty item ends at a blank line, because a list item begins with at most one blank line. marks[i] says whether line i is hidden (fenced or commented), whether it starts a construct (a list item, a fence, a comment left open) and whether it is a top-level paragraph line, the only line an underline below it would turn into a heading. A line of a list item or a quote, a lazy continuation of either, a table row, an HTML block line, an indented code line after a blank line and a heading are none; a line that could be either counts as a paragraph line, because a false refusal costs a retry and a miss deletes a section.
function scan(lines) {
  const headings = [];
  const marks = lines.map(() => ({
    hidden: false,
    starts: false,
    para: false,
  }));
  const items = [];
  let fence = null;
  let comment = false;
  let empty = null;
  let prev = "none";
  let inTable = false;
  let html = false;
  lines.forEach((line, i) => {
    const mark = marks[i];
    if (comment) {
      mark.hidden = true;
      prev = "none";
      inTable = false;
      comment = commentAfter(line, true);
      return;
    }
    if (isBlank(line)) {
      if (
        empty !== null &&
        empty.line === i - 1 &&
        items.length === empty.depth
      )
        items.pop();
      mark.hidden = fence !== null;
      prev = "none";
      inTable = false;
      html = false;
      return;
    }
    const lead = skipSpace(line, 0, 0);
    const indent = lead.col;
    if (fence) {
      if (indent >= fence.offset) {
        mark.hidden = true;
        prev = "none";
        inTable = false;
        if (closesFence(line.slice(lead.idx), indent, fence)) fence = null;
        return;
      }
      fence = null;
    }
    while (items.length > 0 && items[items.length - 1] > indent) items.pop();
    let { idx, col } = lead;
    let rel = indent - (items[items.length - 1] ?? 0);
    // Inside an html block a list marker is text; the scan's own headings still end the block.
    if (line.startsWith("## ")) html = false;
    while (rel <= 3 && !html) {
      const rest = line.slice(idx);
      if (THEMATIC_BREAK.test(rest)) break;
      const marker = LIST_MARKER.exec(rest);
      if (marker === null) break;
      const width = marker[0].length;
      const after = skipSpace(line, idx + width, col + width);
      const gap = after.col - (col + width);
      const text = after.idx < line.length;
      const offset = col + width + (gap >= 1 && gap <= 4 && text ? gap : 1);
      items.push(offset);
      mark.starts = true;
      if (!text) {
        empty = { line: i, depth: items.length };
        idx = line.length;
        break;
      }
      idx = after.idx;
      col = offset;
      rel = gap > 4 ? 4 : 0;
    }
    if (rel <= 3) {
      const opener = fenceOpener(line.slice(idx));
      if (opener) {
        fence = { ...opener, offset: items[items.length - 1] ?? 0 };
        mark.hidden = true;
        mark.starts = true;
        prev = "none";
        inTable = false;
        return;
      }
    }
    if (line.startsWith("## "))
      headings.push({ idx: i, text: line.slice(3).trim() });
    comment = commentAfter(line, false);
    if (comment) mark.starts = true;

    // A table goes on only through a line that is a row, so every other line ends it.
    const rowOfTable = inTable;
    inTable = false;
    const equals = /^ {0,3}=+[ \t]*$/.test(line);
    let kind = "top";
    if (html) kind = "none";
    else if (/^ {0,3}>/.test(line) || items.length > 0) kind = "container";
    else if (ATX_LINE.test(line)) kind = "none";
    else if (UNDERLINE.test(line))
      kind = prev === "top" ? "none" : equals ? "top" : "none";
    else if (indent <= 3 && THEMATIC_BREAK.test(line.trim())) kind = "none";
    else if (HTML_RAW.test(line)) kind = "none";
    else if (
      HTML_BLOCK.test(line) ||
      (prev !== "top" && HTML_LONE_TAG.test(line))
    ) {
      kind = "none";
      html = true;
    } else if (rowOfTable || startsTable(lines, marks, i)) {
      kind = "none";
      inTable = true;
    } else if (indent >= 4 && prev === "none") kind = "none";
    else if (prev === "container") kind = "container";
    // `===` below an item or a quote is a lazy continuation of it.
    if (equals && prev === "container" && kind === "top") kind = "container";
    mark.para = kind === "top";
    prev = kind === "container" && !opensParagraph(line) ? "none" : kind;
  });
  headings.forEach((h, i) => {
    h.end = i + 1 < headings.length ? headings[i + 1].idx : lines.length;
  });
  return {
    headings,
    marks,
    unclosedFence: fence !== null,
    unclosedComment: comment,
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

// After its list and quote marks a placeholder text is exactly `[TBD]` or `[TBD path]` and a tail: nothing but punctuation, an example `, e.g. "..."` in straight quotes, or a balanced `(e.g. ...)` that may follow `, where proposals go`, each followed by punctuation only. Any other bracket text, an example with no quotes, a word, `*`, `/`, `-` or an emoji is an answer, because an answer can stand there.
const PLACEHOLDER_HEAD =
  /^\s*(?:>\s*|(?:[-*+]|\d{1,9}[.)])\s+)*\[TBD(?: path)?\]/;
const PLACEHOLDER_END = /^[ \t.,;:!?…]*$/;

// The text after the parenthesis that closes the one opened at `from`, or null when none closes it.
function afterParens(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(i + 1);
  }
  return null;
}

function isPlaceholderText(text) {
  const head = PLACEHOLDER_HEAD.exec(text);
  if (head === null) return false;
  const tail = text.slice(head[0].length);
  if (PLACEHOLDER_END.test(tail)) return true;
  const quoted = /^, e\.g\. +"/.exec(tail);
  if (quoted !== null) {
    const close = tail.indexOf('"', quoted[0].length);
    return close >= 0 && PLACEHOLDER_END.test(tail.slice(close + 1));
  }
  const WHERE = ", where proposals go ";
  const paren = /^[ \t]+\(e\.g\./.exec(tail)
    ? tail.indexOf("(")
    : tail.startsWith(`${WHERE}(e.g.`)
      ? WHERE.length
      : -1;
  if (paren < 0) return false;
  const rest = afterParens(tail, paren);
  return rest !== null && PLACEHOLDER_END.test(rest);
}

// A placeholder line equals a line of the template's block for that heading, or is placeholder text; inside a table or on a line that starts with a pipe it is a row whose every non-empty cell is placeholder text, and any other line with a pipe is prose.
function isPlaceholder(line, inTable, templateBlock) {
  if (templateBlock.has(line.trimEnd())) return true;
  if (inTable || /^ {0,3}\|/.test(line)) {
    const cells = splitCells(line)
      .map((c) => c.trim())
      .filter((c) => c !== "");
    return cells.length > 0 && cells.every(isPlaceholderText);
  }
  return isPlaceholderText(line);
}

// A table starts at a line with a pipe, neither hidden nor starting a construct and indented at most three columns, directly above a delimiter row with the same number of cells; inside it a delimiter row is an ordinary row and a blank line ends it.
function startsTable(block, marks, i) {
  return (
    i + 1 < block.length &&
    block[i].includes("|") &&
    !marks[i].hidden &&
    !marks[i].starts &&
    indentOf(block[i]) <= 3 &&
    isDelimiterRow(block[i + 1]) &&
    splitCells(block[i]).length === splitCells(block[i + 1]).length
  );
}

// The header of the old conventions template, the one header the current templates do not hold.
const OLD_HEADERS = [["For…", "Mirror", "Notes"]];
const cellsOf = (line) => splitCells(line).map((c) => c.trim());
const headerKey = (line) => JSON.stringify(cellsOf(line));

// A table's header row is a placeholder line only when its trimmed cells equal a header row of the template's block for that heading or of the old template, or when every non-empty cell is placeholder text; cells are compared because a formatter realigns the columns. The separator row below counts only then.
function isPlaceholderHeader(line, headers) {
  if (headers.has(headerKey(line))) return true;
  const filled = cellsOf(line).filter((c) => c !== "");
  return filled.length > 0 && filled.every(isPlaceholderText);
}

function isUnfilled(block, marks, template) {
  let inTable = false;
  for (let i = 0; i < block.length; i++) {
    if (isBlank(block[i])) {
      inTable = false;
    } else if (!inTable && startsTable(block, marks, i)) {
      if (!isPlaceholderHeader(block[i], template.headers)) return false;
      inTable = true;
      i++;
    } else if (!isPlaceholder(block[i], inTable, template.block)) {
      return false;
    }
  }
  return true;
}

// Returns the [start, end) lines of a block and whether it is unfilled. An empty block is a zero-width range after the lead-in.
// A heading's only line is its lead-in only when it equals the template's; any other single line is a filled block, so a one-line answer is never extended.
function locateBlock(lines, marks, from, to, templateLeadIn, template) {
  let first = from;
  while (first < to && isBlank(lines[first])) first++;
  if (first === to) return { start: from, end: from, unfilled: true };
  let last = to;
  while (last > first && isBlank(lines[last - 1])) last--;
  const noLeadIn =
    startsBlock(lines, first, marks) ||
    (last === first + 1 && lines[first].trimEnd() !== templateLeadIn);
  let start = noLeadIn ? first : first + 1;
  while (start < to && isBlank(lines[start])) start++;
  let end = to;
  while (end > start && isBlank(lines[end - 1])) end--;
  if (start === end) {
    const at = noLeadIn ? first : first + 1;
    return { start: at, end: at, unfilled: true };
  }
  return {
    start,
    end,
    unfilled: isUnfilled(
      lines.slice(start, end),
      marks.slice(start, end),
      template,
    ),
  };
}

// Maps each heading of the template to its lead-in line (undefined when the template has none), the set of lines of its block with trailing whitespace removed, and the header rows of its tables as cell lists.
function templateParts(templateLines) {
  const parts = new Map();
  const { headings, marks } = scan(templateLines);
  for (const h of headings) {
    const section = templateLines.slice(h.idx + 1, h.end);
    let first = 0;
    while (first < section.length && isBlank(section[first])) first++;
    const hasLeadIn =
      first < section.length &&
      !startsBlock(templateLines, h.idx + 1 + first, marks);
    const body = hasLeadIn ? section.slice(first + 1) : section;
    const headers = new Set(OLD_HEADERS.map((cells) => JSON.stringify(cells)));
    body.forEach((line, i) => {
      if (
        i + 1 < body.length &&
        line.includes("|") &&
        isDelimiterRow(body[i + 1]) &&
        splitCells(line).length === splitCells(body[i + 1]).length
      )
        headers.add(headerKey(line));
    });
    parts.set(h.text, {
      leadIn: hasLeadIn ? section[first].trimEnd() : undefined,
      block: new Set(
        body.filter((line) => !isBlank(line)).map((line) => line.trimEnd()),
      ),
      headers,
    });
  }
  return parts;
}

// The text of the first heading that differs between two heading lists, or null.
function changedHeading(before, after) {
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    if (before[i] !== after[i]) return before[i] ?? after[i];
  }
  return null;
}

// A lone CR ends a line for a reader, so a heading may follow one.
const COULD_START_SECTION = /(?:^|\r) {0,3}##(?:[ \t\r]|$)/;

// The first line of the cut that could start a section: one a reader might take for a `## ` heading, or, outside a fence and a comment, a `# ` heading or an underline below a top-level paragraph line in the cut or the lead-in. A thematic break below a blank line, a list item, a quote, a table, an HTML block, indented code or a heading is no underline.
function sectionStart(lines, marks, edit) {
  for (let i = edit.start; i < edit.end; i++) {
    const line = lines[i];
    if (COULD_START_SECTION.test(line)) return line;
    if (marks[i].hidden) continue;
    if (H1_LINE.test(line)) return line;
    if (UNDERLINE.test(line) && i > 0 && marks[i - 1].para) return line;
  }
  return undefined;
}

const sectionMessage = (name, line) =>
  `the block of "${name}" holds the line "${oneLine(line)}", which could start a section, so nothing was written`;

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
      if (
        value === undefined ||
        value === "" ||
        (arg === "--repo" && value.startsWith("--"))
      ) {
        throw new Exit(1, [`${arg} needs a value`, USAGE]);
      }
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
    throw new Exit(1, [oneLine(`cannot read map ${file}: ${err.message}`)]);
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
    const content = trimBlank(
      entry.content.replace(/\r\n?/g, "\n").split("\n"),
    );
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
    // The content is judged as the cut would be, with a paragraph line above it, so a later --replace of it is never refused.
    const lines = ["lead-in", ...content];
    const risky = sectionStart(lines, scan(lines).marks, {
      start: 1,
      end: lines.length,
    });
    if (risky !== undefined) throw new Exit(1, [sectionMessage(name, risky)]);
    return { name, state: entry.state, content };
  });
}

// Returns the file to read and write: a link inside the repo is followed so the link survives the rename, and a path leading outside the repo is refused.
function resolveTarget(repo, rel) {
  try {
    return resolveInside(repo, rel);
  } catch (err) {
    throw new Exit(2, [oneLine(err.message)]);
  }
}

function readTemplate(name) {
  try {
    return readText(path.join(TEMPLATES, name));
  } catch (err) {
    throw new Exit(2, [
      oneLine(`cannot read template ${name}: ${err.message}`),
    ]);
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
      throw new Exit(2, [
        oneLine(`cannot read ${target.file}: ${err.message}`),
      ]);
    }
  }
  const templateText = readTemplate(fileName);
  const parts = templateParts(templateText.split("\n"));
  const lines = (current === null ? templateText : current).split("\n");
  const { headings, marks } = scan(lines);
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
    const part = parts.get(entry.name);
    const block = locateBlock(
      lines,
      marks,
      from,
      to,
      part?.leadIn,
      part ?? { block: new Set(), headers: new Set() },
    );
    if (lines.slice(block.start, block.end).join("\n") === want) continue;
    if (!block.unfilled && !opts.replace) differs.push(entry.name);
    else
      edits.push({
        name: entry.name,
        start: block.start,
        end: block.end,
        content: entry.content,
      });
  }
  const differsLines = differs.map((n) => `differs: ${n}`);
  if (differs.length > 0) throw new Exit(4, differsLines);

  // A reader that disagrees with the scan about a fence or a comment would see a section start inside the cut, and the cut would delete it. A `# ` heading or an underlined one outside a fence and a comment starts a section of its own, and the cut would delete that too.
  for (const e of edits) {
    const risky = sectionStart(lines, marks, e);
    if (risky !== undefined) throw new Exit(1, [sectionMessage(e.name, risky)]);
  }

  // Edits are disjoint, so applying them from the bottom keeps the earlier indexes valid.
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    lines.splice(e.start, e.end - e.start, ...e.content);
  }
  // A block that was cut in the wrong place would leave a fence or comment open and swallow or reveal a heading, so the result keeps exactly the headings it had.
  if (edits.length > 0) {
    const changed = changedHeading(
      headings.map((h) => h.text),
      scan(lines).headings.map((h) => h.text),
    );
    if (changed !== null) {
      throw new Exit(1, [
        `the edit would change the headings of the doc, first at "${changed}", so nothing was written`,
      ]);
    }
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
        stdout: printed([`unchanged ${label}`, ...result.left]),
        stderr: "",
      };
    }
    try {
      writeFileAtomic(result.target.file, result.text);
    } catch (err) {
      const line = oneLine(
        `cannot write ${result.target.file}: ${err.message}`,
      );
      throw new Exit(2, [line]);
    }
    return {
      code: 0,
      stdout: printed([`${result.status} ${label}`, ...result.left]),
      stderr: "",
    };
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    return { code: err.code, stdout: "", stderr: printed(err.lines) };
  }
}

module.exports = { scan, run };

if (require.main === module) {
  const { code, stdout, stderr } = run(process.argv.slice(2));
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = code;
}
