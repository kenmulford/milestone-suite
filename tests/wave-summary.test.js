"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { table, copyContracts, findDrift } = require("../scripts/contracts.js");

const SOURCE = path.resolve(__dirname, "..", "contracts", "wave-summary.js");
const { parseWaves, foldLabel, capWaves, issueCount } = require("../contracts/wave-summary.js");

const RED = String.fromCodePoint(0x1f534);
const DONE = String.fromCodePoint(0x2705);

const BLOCK = [
  "Goal: Add a CSV export",
  "Added: export.js",
  "Changed: cli.js",
  "Removed: legacy.js",
  "Wave 1: helper classes",
  "Wave 2: statement view models",
  "Wave 3: connect views",
  "",
  "- Wave 1: #A, #B",
  "- Wave 2: #C (depends on #A, #B)",
  "- Wave 3 (parallel): #D (depends on #C), #E (depends on #C)",
  "",
].join("\n");

test("parseWaves returns each - Wave line in order with its label, and the tags outside the depends on groups", () => {
  assert.deepEqual(parseWaves(BLOCK), [
    { number: 1, label: "helper classes", tags: ["#A", "#B"] },
    { number: 2, label: "statement view models", tags: ["#C"] },
    { number: 3, label: "connect views", tags: ["#D", "#E"] },
  ]);
});

test("a wave with no Wave <k>: line has a null label, so a text with no summary block still reads", () => {
  assert.deepEqual(parseWaves("- Wave 1: #A\n- Wave 2: #B, #C (depends on #A)\n"), [
    { number: 1, label: null, tags: ["#A"] },
    { number: 2, label: null, tags: ["#B", "#C"] },
  ]);
  assert.deepEqual(parseWaves("Wave 1: only a label\n"), []);
  assert.deepEqual(parseWaves(""), []);
});

test("the label of a wave is the line of the same number, whatever the order of the lines", () => {
  const text = "Wave 2: second\nWave 1: first\n\n- Wave 1: #A\n- Wave 2: #B\n- Wave 3: #C\n";
  assert.deepEqual(
    parseWaves(text).map((w) => [w.number, w.label]),
    [[1, "first"], [2, "second"], [3, null]],
  );
});

test("a - Wave line is never a label line, and the Goal, Added, Changed and Removed lines are skipped", () => {
  const text = [
    "Goal: Wave 1: not a label",
    "Added: Wave 1: not a label",
    "Changed: Wave 1: not a label",
    "Removed: Wave 1: not a label",
    "- Wave 1: #A",
    "",
  ].join("\n");
  assert.deepEqual(parseWaves(text), [{ number: 1, label: null, tags: ["#A"] }]);
  // A - Wave line that holds label-like text keeps its tags and gives no label to another wave.
  assert.deepEqual(parseWaves("- Wave 1: #A\n- Wave 2: Wave 1: x #B\n").map((w) => w.label), [null, null]);
});

test("(parallel) after Wave <k> is not read, and a tag inside a depends on group is not a tag of the wave", () => {
  const [wave] = parseWaves("- Wave 4 (parallel): #A (depends on #X, #Y), #B (depends on #X)\n");
  assert.equal(wave.number, 4);
  assert.deepEqual(wave.tags, ["#A", "#B"]);
  assert.deepEqual(parseWaves("- Wave 2: #A (depends on #Z)\n")[0].tags, ["#A"]);
});

test("a tag named twice in one wave is counted once, in the order first named", () => {
  assert.deepEqual(parseWaves("- Wave 1: #B, #A, #B\n")[0].tags, ["#B", "#A"]);
});

test("a text with CRLF line ends reads as one with LF", () => {
  assert.deepEqual(parseWaves(BLOCK.replace(/\n/g, "\r\n")), parseWaves(BLOCK));
});

test("foldLabel folds control and line-separator characters to one line, strips a leading red marker and cuts to 80 characters", () => {
  assert.equal(foldLabel("a\nb\r\nc\td"), "a b c d");
  assert.equal(foldLabel(`a${String.fromCharCode(0x2028)}b${String.fromCharCode(0x2029)}c`), "a b c");
  assert.equal(foldLabel("  padded  "), "padded");
  assert.equal(foldLabel(`${RED} must act`), "must act");
  assert.equal(foldLabel(`${RED}${RED} ${RED}tight`), "tight");
  assert.equal(foldLabel(`${RED}`), "");
  assert.equal(foldLabel("keeps a 🔴 inside"), "keeps a 🔴 inside");
  assert.equal(foldLabel("x".repeat(80)), "x".repeat(80));
  assert.equal(foldLabel("x".repeat(81)), "x".repeat(80));
  assert.equal(foldLabel("😀".repeat(81)), "😀".repeat(80));
  assert.equal(foldLabel(`${"x".repeat(79)} tail`), "x".repeat(79));
});

test("foldLabel strips the red marker after a line break folded to a space, so no label starts with it", () => {
  assert.equal(foldLabel(`\n${RED} late`), "late");
  assert.equal(foldLabel(`${RED}\n${RED}\nlate`), "late");
});

test("a label that opens with the red marker is read without it, and one that holds only the marker reads as no label", () => {
  const text = `Wave 1: ${RED} act now\nWave 2: ${RED}\n\n- Wave 1: #A\n- Wave 2: #B\n`;
  assert.deepEqual(
    parseWaves(text).map((w) => w.label),
    ["act now", null],
  );
});

test("a label is folded and cut when parsed, wherever the Wave line sits", () => {
  const label = parseWaves(`Wave 1: ${"y".repeat(120)}\n- Wave 1: #A\n`)[0].label;
  assert.equal(label, "y".repeat(80));
  assert.equal(parseWaves("Wave 1: a\tb\n- Wave 1: #A\n")[0].label, "a b");
  // A line separator ends a line for `.`, so a label that holds one would read as no label.
  const sep = String.fromCharCode(0x2028);
  assert.equal(parseWaves(`Wave 1: a${sep}b\n- Wave 1: #A\n`)[0].label, "a b");
  assert.deepEqual(parseWaves(`- Wave 1: #A${sep}, #B\n`)[0].tags, ["#A", "#B"]);
});

test("issueCount writes 1 issue and n issues", () => {
  assert.equal(issueCount(1), "1 issue");
  assert.equal(issueCount(2), "2 issues");
  assert.equal(issueCount(0), "0 issues");
});

// A wave entry as a caller holds it: its number, its issue count, whether it is finished and the line to print for it.
const wave = (number, issues = 1, finished = false) => ({
  number,
  issues,
  finished,
  line: `${finished ? `${DONE} ` : ""}Wave ${number} (${issueCount(issues)}): w${number}`,
});
const waves = (count, make = (n) => wave(n)) => Array.from({ length: count }, (_, i) => make(i + 1));

test("capWaves returns the lines of 8 waves or fewer as they are", () => {
  for (const count of [0, 1, 7, 8]) {
    const list = waves(count, (n) => wave(n, 1, n <= 4));
    assert.deepEqual(capWaves(list), list.map((w) => w.line));
  }
});

test("capWaves folds every run of two or more adjacent finished waves into one line, and a lone finished wave stays", () => {
  const finished = new Set([1, 2, 3, 4, 5, 7, 9, 10]);
  const list = waves(11, (n) => wave(n, n, finished.has(n)));
  // 11 lines exceed 8: the runs 1-5 and 9-10 fold and the lone 7 stays, which leaves 6 lines.
  assert.deepEqual(capWaves(list), [
    `${DONE} Waves 1-5 (15 issues)`,
    "Wave 6 (6 issues): w6",
    `${DONE} Wave 7 (7 issues): w7`,
    "Wave 8 (8 issues): w8",
    `${DONE} Waves 9-10 (19 issues)`,
    "Wave 11 (11 issues): w11",
  ]);
});

test("capWaves folds the last waves into one line without a done mark until 8 lines remain, when the finished folds are not enough", () => {
  const list = waves(14, (n) => wave(n, 1, n <= 5));
  const lines = capWaves(list);
  assert.equal(lines.length, 8);
  assert.deepEqual(lines, [
    `${DONE} Waves 1-5 (5 issues)`,
    "Wave 6 (1 issue): w6",
    "Wave 7 (1 issue): w7",
    "Wave 8 (1 issue): w8",
    "Wave 9 (1 issue): w9",
    "Wave 10 (1 issue): w10",
    "Wave 11 (1 issue): w11",
    "Waves 12-14 (3 issues)",
  ]);
});

test("capWaves folds only the last waves when none is finished, and 9 waves leave 7 wave lines and one folded line", () => {
  const nine = capWaves(waves(9, (n) => wave(n, 2)));
  assert.equal(nine.length, 8);
  assert.deepEqual(nine.slice(0, 7), waves(7, (n) => wave(n, 2)).map((w) => w.line));
  assert.equal(nine[7], "Waves 8-9 (4 issues)");
  const many = capWaves(waves(20));
  assert.equal(many.length, 8);
  assert.equal(many[7], "Waves 8-20 (13 issues)");
});

test("capWaves keeps the numbers of the waves it was given, so a gap in them shows in the range", () => {
  const list = [1, 2, 4, 5, 6, 8, 9, 11, 12].map((n) => wave(n));
  const lines = capWaves(list);
  assert.equal(lines.length, 8);
  assert.equal(lines[7], "Waves 11-12 (2 issues)");
});

test("capWaves counts the issues of a finished fold inside the last waves it folds, and the line carries no done mark", () => {
  const list = waves(10, (n) => wave(n, 1, n >= 9));
  // The finished fold of 9-10 leaves 9 lines, so wave 8 and that fold become the one last line.
  assert.deepEqual(capWaves(list), [...waves(7).map((w) => w.line), "Waves 8-10 (3 issues)"]);
});

test("no line capWaves returns starts with the red marker when the caller's lines do not", () => {
  for (const count of [3, 9, 30]) {
    assert.equal(capWaves(waves(count)).some((l) => l.startsWith(RED)), false);
  }
});

test("the source requires node: modules only", () => {
  const src = fs.readFileSync(SOURCE, "utf8");
  const required = [...src.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  for (const name of required) assert.match(name, /^node:/, name);
});

test("the copier table holds the wave-summary.js row and both plugins carry an equal copy", () => {
  assert.deepEqual(table["wave-summary.js"], ["milestone-driver", "milestone-feeder"]);
  const root = path.resolve(__dirname, "..");
  const source = fs.readFileSync(SOURCE);
  for (const plugin of table["wave-summary.js"]) {
    const copy = path.join(root, "plugins", plugin, "contracts", "wave-summary.js");
    assert.ok(fs.readFileSync(copy).equals(source), `${plugin} copy differs`);
  }
  assert.deepEqual(findDrift(root).filter((d) => /wave-summary\.js$/.test(d.path)), []);
});

test("node scripts/contracts.js writes the copies of wave-summary.js under both plugins and findDrift reports none", () => {
  const root = makeTemp("wave-summary-test-");
  try {
    fs.mkdirSync(path.join(root, "contracts"));
    for (const file of Object.keys(table)) {
      fs.copyFileSync(path.join(__dirname, "..", "contracts", file), path.join(root, "contracts", file));
    }
    for (const plugin of new Set(Object.values(table).flat())) {
      fs.mkdirSync(path.join(root, "plugins", plugin, ".claude-plugin"), { recursive: true });
      fs.writeFileSync(path.join(root, "plugins", plugin, ".claude-plugin", "plugin.json"), "{}\n");
    }
    copyContracts(root);
    for (const plugin of ["milestone-driver", "milestone-feeder"]) {
      const copy = path.join(root, "plugins", plugin, "contracts", "wave-summary.js");
      assert.ok(fs.readFileSync(copy).equals(fs.readFileSync(SOURCE)), plugin);
    }
    assert.deepEqual(findDrift(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
