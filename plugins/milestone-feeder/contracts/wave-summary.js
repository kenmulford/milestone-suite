"use strict";

// The labels come from the `Wave <k>: <label>` lines of a milestone description's summary block and the tags from its `- Wave <k>: <tags>` lines, so the feeder's outline and the driver's board read both with these rules.
// The text after the colon is `[\s\S]*` and not `.`, because `.` stops at a line separator and a label that holds one would read as no label.
const LABEL_LINE = /^Wave ([1-9]\d*): ([\s\S]*)$/;
// The `(parallel)` that build-order.js writes after the number is not read.
const WAVE_LINE = /^- Wave ([1-9]\d*)(?: \(parallel\))?: ([\s\S]*)$/;
const DEPENDS_GROUP = /\(depends on [^)]*\)/g;
const TAG = /#[A-Za-z0-9]+/g;
// The fold of control and line-separator characters of plugins/milestone-feeder/scripts/lib/text.js, because a contract cannot require a plugin's lib.
const CONTROL = new RegExp(`[\\p{Cc}${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]+`, "gu");
// The red marker means a person must act, so no printed label starts with it.
const LEADING_RED = /^(?:\u{1F534}\uFE0F?\s*)+/u;
const MAX_LABEL = 80;
const MAX_LINES = 8;

const issueCount = (n) => `${n} ${n === 1 ? "issue" : "issues"}`;

// A label is data, so it is one line, without a leading red marker and at most 80 characters, whatever the description held.
function foldLabel(text) {
  const folded = String(text).replace(CONTROL, " ").trim().replace(LEADING_RED, "").trim();
  return [...folded].slice(0, MAX_LABEL).join("").trimEnd();
}

// The issues of a wave are the tags outside its `(depends on ...)` groups, in the order first named.
function tagsOf(text) {
  return [...new Set(text.replace(DEPENDS_GROUP, " ").match(TAG) ?? [])];
}

// The text is one scope: the whole description, or the part under one repo heading. A wave takes the label of the line with its number, and `null` when it has none.
function parseWaves(text) {
  const labels = new Map();
  const waves = [];
  for (const line of String(text).split(/\r\n|\n/)) {
    const wave = WAVE_LINE.exec(line);
    if (wave) {
      waves.push({ number: Number(wave[1]), tags: tagsOf(wave[2]) });
      continue;
    }
    const label = LABEL_LINE.exec(line);
    if (label && !labels.has(Number(label[1]))) labels.set(Number(label[1]), foldLabel(label[2]));
  }
  return waves.map(({ number, tags }) => ({ number, label: labels.get(number) || null, tags }));
}

function range(first, last, issues, finished) {
  return `${finished ? "\u2705 " : ""}Waves ${first}-${last} (${issueCount(issues)})`;
}

// Every run of two or more adjacent finished waves becomes one row.
function foldFinished(rows) {
  const out = [];
  let run = [];
  const close = () => {
    if (run.length < 2) out.push(...run);
    else {
      const [first, last] = [run[0].first, run[run.length - 1].last];
      const issues = run.reduce((sum, r) => sum + r.issues, 0);
      out.push({ first, last, issues, finished: true, line: range(first, last, issues, true) });
    }
    run = [];
  };
  for (const row of rows) {
    if (row.finished) run.push(row);
    else {
      close();
      out.push(row);
    }
  }
  close();
  return out;
}

// A wave is `{ number, issues, finished, line }` with the line the caller prints for it. Over 8 lines, the finished waves fold first and then the last lines fold into one, which leaves 8 lines.
function capWaves(waves) {
  let rows = waves.map((w) => ({ first: w.number, last: w.number, issues: w.issues, finished: w.finished === true, line: w.line }));
  if (rows.length > MAX_LINES) rows = foldFinished(rows);
  if (rows.length > MAX_LINES) {
    const tail = rows.splice(MAX_LINES - 1);
    const issues = tail.reduce((sum, r) => sum + r.issues, 0);
    rows.push({ line: range(tail[0].first, tail[tail.length - 1].last, issues, false) });
  }
  return rows.map((r) => r.line);
}

module.exports = { parseWaves, foldLabel, capWaves, issueCount };
