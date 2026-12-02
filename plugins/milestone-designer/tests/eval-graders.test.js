"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const EVALS = path.resolve(__dirname, "..", "evals");

const frontLines = (rel) =>
  fs
    .readFileSync(path.join(EVALS, rel), "utf8")
    .split("\n")
    .slice(1)
    .filter((l) => l !== "---");

// A single-quoted YAML scalar holds ' as ''.
function patternOf(rel) {
  const line = frontLines(rel).find((l) => l.startsWith("pattern: '"));
  assert.ok(line, `${rel} has no single-quoted pattern`);
  return line.slice("pattern: '".length, -1).replaceAll("''", "'");
}

const COLORS = [
  // [text, flagged]
  ["a{color:#2E7D4F;border:1px solid #1f2a24}", false],
  ["a{color:#fff}", true],
  ["a{ color: #FFF; }", true],
  ["a{ color: #2E7D4F80; }", true],
  ["#add { margin: 0 }", false],
  ["a:hover #add { margin: 0 }", false],
  ['<div id="add"><a href="#add">x</a></div>', false],
  ['<p>Note: see <a href="#add">x</a></p>', false],
  ["p&#39;s", false],
  ["a{color:red}", true],
  ["a{background: WHITE;}", true],
  ["a{border:1px solid Tomato;}", true],
  ["a{color:transparent;border-color:currentColor;outline-color:inherit;}", false],
  ["a{color:var(--gray);}", false],
  [".red{margin:0}", false],
  ["a:hover .red{margin:0}", false],
  ["a{color:rgb(1,2,3);}", true],
  ["a{color:oklch(0.5 0.1 100);}", true],
  ["a{color:hwb(1 2% 3%);}", true],
  ["a{color:color-mix(in srgb, red, blue);}", true],
  ["a{color:color(srgb 1 0 0);}", true],
  ["a{color:lab(50% 1 2);}", true],
  ["a{color:lch(50% 1 2);}", true],
  ["a{color:oklab(50% 1 2);}", true],
  ['<p style="color:#abc">x</p>', true],
  ['<p style="color:#2E7D4F">x</p>', false],
  ["<p>Color(s) in red: tan lines</p>", false],
  [":root{--brand:#2E7D4F;--ink:#1F2A24}", false],
  ["@media (prefers-color-scheme: dark){:root{--bg:#000}}", true],
  ["a{font-family: Georgia, serif; display:block}", false],
  // Visible text is not CSS, even when a quote or a brace follows it.
  ['<p>Plant: Tomato</p><a href="#water">Water</a>', false],
  ['<li>Next: Lime basil</li><a href="#water">Water</a>', false],
  ['<span>Status: red flag</span><a href="#water">Water</a>', false],
  ["<p>Plant: Tomato</p>", false],
  ["<li>Next: Lime basil</li>", false],
  ["<span>Status: red flag</span>", false],
  ["a{border: 1px solid red}", true],
  ["a{border-top-color: Tomato;}", true],
  ["a{box-shadow: 0 0 2px black;}", true],
  ["a{fill: #fff}", true],
  ['<p style="border: 1px solid red">x</p>', true],
];

test("only-token-colors flags a color only as the value of a CSS color property", () => {
  const re = new RegExp(patternOf("mid-fi-default/graders/only-token-colors.md"), "i");
  const wrong = COLORS.filter(([text, flagged]) => re.test(text) !== flagged).map(([text]) => text);
  assert.deepEqual(wrong, []);
});

test("whole-run-order keeps the last_message regex grader and the tool_used grader on an approval question", () => {
  const regex = frontLines("whole-run-order/graders/no-approval-question.md");
  assert.ok(regex.includes("type: regex") && regex.includes("target: last_message") && regex.includes("match: not_contains"));
  const tool = frontLines("whole-run-order/graders/no-approval-tool-question.md");
  for (const line of ["type: tool_used", "tool: AskUserQuestion", "input_match: 'Approv'", "min: 0", "max: 0"]) {
    assert.ok(tool.includes(line), line);
  }
});
