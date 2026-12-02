"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const AGENTS = path.resolve(__dirname, "..", "agents");
const textOf = (name) => fs.readFileSync(path.join(AGENTS, `${name}.md`), "utf8");
const has = (text, sentence) => assert.ok(text.includes(sentence), `missing: ${sentence}`);
const once = (text, sentence) => assert.equal(text.split(sentence).length - 1, 1, `not exactly once: ${sentence}`);

for (const name of ["wireframer", "ux-architect"]) {
  test(`${name}: names neither frontend-design nor a grayscale or lo-fi rule, frontmatter included`, () => {
    const text = textOf(name);
    for (const word of ["frontend-design", "grayscale", "lo-fi"]) {
      assert.ok(!text.toLowerCase().includes(word), `${word} is present`);
    }
  });
}

test("wireframer: holds tokens.json, design-system.md and draft", () => {
  const text = textOf("wireframer");
  for (const word of ["tokens.json", "design-system.md", "draft"]) has(text, word);
});

test("ux-architect: holds UX_GAPS and a line with SCREENS and []", () => {
  const text = textOf("ux-architect");
  has(text, "UX_GAPS");
  assert.ok(text.split("\n").some((line) => line.includes("SCREENS") && line.includes("[]")));
});

test("wireframer: reads both design docs at fixed paths and falls back to design-system.md alone", () => {
  const text = textOf("wireframer");
  has(text, "Then read `.project/design-system.md` and `.project/tokens.json` in the repo checkout, because the prompt carries no doc path.");
  has(text, "When `tokens.json` is absent, `design-system.md` is the only source of values.");
});

test("wireframer: draws with the token values only, in the modes and at the widths the docs define", () => {
  const text = textOf("wireframer");
  has(text, "Draw the screen with the colors, type, spacing and radii of `tokens.json` and `design-system.md`, and use no color value that is absent from both");
  has(text, "Draw light and dark when the docs define both");
  has(text, "A doc that defines one mode is drawn in that mode only.");
  has(text, "Draw at the widths the docs name, as `@media` width rules, and add no width rule when the docs name none.");
});

test("wireframer: gray is for annotations, and an annotation sets no color value of its own", () => {
  const text = textOf("wireframer");
  has(text, "Gray appears only on an annotation");
  has(text, "An annotation sets no color value of its own: it uses `currentColor` with a dashed border");
});

test("wireframer: every label is the user's word, a quote with its repo path in title, or text followed by [draft]", () => {
  const text = textOf("wireframer");
  has(text, "a label that the entry's `labels` lists, word for word");
  has(text, "a quote from the app, found by grep in the repo, with `title=\"<repo path of the quote>\"` on its element");
  has(text, "any other text followed by ` [draft]`");
  has(text, "because the prompt carries no brief, so `labels` is the only place the user's words reach you");
});

test("wireframer: a fidelity key wins for its screen and changes nothing else", () => {
  const text = textOf("wireframer");
  has(text, "the one `entry` key you act on as an instruction, and only on fidelity");
  has(text, "in place of the look and words rules above");
  has(text, "the file, the reply and the rule on scripts and external references stay as written");
});

test("ux-architect: copies each label the brief names word for word into the entry of the screen that shows it", () => {
  const text = textOf("ux-architect");
  has(text, "`labels` lists each label the brief names for the screen, word for word and in the brief's own characters");
  has(text, "because the `wireframes` args carry no brief and the wireframer can find the user's words nowhere else");
  has(text, "Name no label the brief does not name, and leave the key out when it names none.");
});

test("ux-architect: a hand-built component outside the inventory is one product gap listing its screens", () => {
  const text = textOf("ux-architect");
  has(text, "A hand-built component outside the inventory is one `UX_GAPS` entry with `tag: product` and a `screens` list naming each screen that needs it");
  has(text, "because the `design` skill leaves those screens out of the `wireframes` call");
});

test("ux-architect: a control the framework or UI library names is never a product gap, even with a hand-built version in the repo", () => {
  const text = textOf("ux-architect");
  has(text, "A control that the framework or the UI library names is never a `product` gap, including when the repo holds a hand-built version of it");
});
