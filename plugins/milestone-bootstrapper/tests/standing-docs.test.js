"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { scan } = require("../scripts/write-project-docs.js");

const PLUGIN = path.join(__dirname, "..");
const TEMPLATES = path.join(PLUGIN, "skills", "apply", "templates");
const CONTRACT = JSON.parse(
  fs.readFileSync(
    path.join(PLUGIN, "contracts", "standing-docs.json"),
    "utf8",
  ),
);

function read(file) {
  return fs
    .readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
}

function templateHeadings() {
  const out = {};
  for (const doc of Object.keys(CONTRACT)) {
    const lines = read(path.join(TEMPLATES, doc)).split("\n");
    out[doc] = scan(lines).headings.map((h) => h.text);
  }
  return out;
}

// Returns one line per way the templates differ from the contract; empty when they match.
function pinProblems(actual, expected) {
  const problems = [];
  for (const doc of Object.keys(expected)) {
    if (!Object.hasOwn(actual, doc)) {
      problems.push(`missing template ${doc}`);
    } else if (JSON.stringify(actual[doc]) !== JSON.stringify(expected[doc])) {
      problems.push(`${doc} headings differ`);
    }
  }
  for (const doc of Object.keys(actual)) {
    if (!Object.hasOwn(expected, doc)) problems.push(`extra template ${doc}`);
  }
  const total = Object.values(actual).reduce((n, h) => n + h.length, 0);
  if (total !== 36) problems.push(`${total} headings in total, want 36`);
  return problems;
}

test("the six templates hold the 36 pinned headings in order", () => {
  assert.equal(
    Object.values(CONTRACT).reduce((n, h) => n + h.length, 0),
    36,
  );
  assert.deepEqual(pinProblems(templateHeadings(), CONTRACT), []);
});

test("the templates folder holds the six docs and tokens.json only", () => {
  assert.deepEqual(
    fs.readdirSync(TEMPLATES).sort(),
    [...Object.keys(CONTRACT), "tokens.json"].sort(),
  );
});

test("the pin check fails on a rename, a reorder, an addition and a removal", () => {
  const real = templateHeadings();
  const clone = () => JSON.parse(JSON.stringify(real));

  const renamed = clone();
  renamed["conventions.md"][0] = "Names";
  assert.deepEqual(pinProblems(renamed, CONTRACT), [
    "conventions.md headings differ",
  ]);

  const reordered = clone();
  reordered["environment.md"].reverse();
  assert.deepEqual(pinProblems(reordered, CONTRACT), [
    "environment.md headings differ",
  ]);

  const added = clone();
  added["design-system.md"].push("Extra");
  const addedProblems = pinProblems(added, CONTRACT);
  assert.ok(addedProblems.includes("design-system.md headings differ"));
  assert.ok(addedProblems.includes("37 headings in total, want 36"));

  const removed = clone();
  removed["library-manifest.md"].pop();
  const removedProblems = pinProblems(removed, CONTRACT);
  assert.ok(removedProblems.includes("library-manifest.md headings differ"));
  assert.ok(removedProblems.includes("35 headings in total, want 36"));

  const dropped = clone();
  delete dropped["config-catalog.md"];
  assert.ok(pinProblems(dropped, CONTRACT).includes("missing template config-catalog.md"));
});

test("each template is a title, a short comment, then a lead-in and a [TBD] block per heading", () => {
  for (const doc of Object.keys(CONTRACT)) {
    const lines = read(path.join(TEMPLATES, doc)).split("\n");
    const { headings } = scan(lines);
    assert.match(lines[0], /^# \S/, `${doc} starts with a title`);
    assert.equal(lines[lines.length - 1], "", `${doc} ends with a newline`);
    const comment = lines.slice(1, headings[0].idx).join("\n");
    assert.match(comment, /^\s*(<!--[\s\S]*?-->)?\s*$/, `${doc} preface`);
    headings.forEach((h, i) => {
      const end = i + 1 < headings.length ? headings[i + 1].idx : lines.length;
      const body = lines.slice(h.idx + 1, end).filter((l) => l.trim() !== "");
      const [leadIn, ...block] = body;
      assert.ok(leadIn, `${doc} ${h.text} has a lead-in`);
      assert.ok(!leadIn.includes("[TBD]"), `${doc} ${h.text} lead-in`);
      assert.ok(!/^[|>]/.test(leadIn), `${doc} ${h.text} lead-in form`);
      assert.ok(block.length > 0, `${doc} ${h.text} has a block`);
      assert.ok(
        block.some((l) => l.includes("[TBD]")),
        `${doc} ${h.text} block is [TBD]`,
      );
    });
  }
});

test("a template names no slash command, no plugin path and no em dash", () => {
  for (const doc of [...Object.keys(CONTRACT), "tokens.json"]) {
    const text = read(path.join(TEMPLATES, doc));
    assert.ok(!text.includes(String.fromCharCode(0x2014)), `${doc} has an em dash`);
    assert.ok(!/(^|\s)\/[a-z-]+:[a-z-]+/.test(text), `${doc} slash command`);
    assert.ok(!/skills\/|scripts\/|plugins\//.test(text), `${doc} plugin path`);
  }
});

test("tokens.json parses and keeps the old keys", () => {
  const tokens = JSON.parse(read(path.join(TEMPLATES, "tokens.json")));
  assert.deepEqual(Object.keys(tokens), [
    "$comment",
    "color",
    "type",
    "space",
    "radius",
    "breakpoint",
  ]);
  assert.deepEqual(Object.keys(tokens.color), [
    "brand",
    "text",
    "bg",
    "state",
  ]);
  assert.deepEqual(Object.keys(tokens.type), ["family", "scale", "weight"]);
});
