"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");

const PLUGIN = path.resolve(__dirname, "..");
const AGENT = path.join(PLUGIN, "agents", "architect.md");
const REFERENCE = path.join(PLUGIN, "references", "implied-surfaces.md");
const agentText = () => fs.readFileSync(AGENT, "utf8");
const referenceText = () => fs.readFileSync(REFERENCE, "utf8");

test("architect: frontmatter keys in order, opus, medium effort, Read Grep Glob Skill and nothing that writes", () => {
  const text = agentText();
  const { data, errors } = parseFrontmatter(text);
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(data), ["name", "description", "tools", "model", "effort"]);
  assert.equal(data.name, "architect");
  assert.equal(data.model, "opus");
  assert.equal(data.effort, "medium");
  const lines = text.split("\n");
  const head = lines.slice(1, lines.indexOf("---", 1));
  assert.deepEqual(head.filter((l) => l.startsWith("tools")), ["tools: Read, Grep, Glob, Skill"]);
  const tools = String(data.tools).split(",").map((t) => t.trim());
  for (const banned of ["Bash", "Edit", "Write"]) assert.ok(!tools.includes(banned), `${banned} is listed`);
  assert.ok(data.description.includes("breakdown workflow"));
});

test("architect: ends with the closing sentence alone, LF only, no BOM, no dash sentence breaks, no capital emphasis", () => {
  const text = agentText();
  assert.ok(text.endsWith("\nThink the problem through before you answer.\n"));
  assert.ok(!text.endsWith("\n\n"));
  assert.ok(!text.includes("\r"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.ok(!/[–—]/.test(text));
  assert.ok(!/\b(?:NEVER|ALWAYS|MUST|CRITICAL|IMPORTANT)\b/.test(text));
});

test("architect: keeps the nine carried rules, once each", () => {
  const text = agentText();
  for (const rule of [
    "**Fold.**",
    "**Grounding.**",
    "**Edges.**",
    "**Surface.**",
    "**Risk.**",
    "**Implied surfaces.**",
    "**Layer.**",
    "**Invariants.**",
    "**Edits.**",
  ]) {
    assert.equal(text.split(rule).length - 1, 1, `${rule} appears once`);
  }
});

test("architect: reads under readRoot and the one reference file, and cites the reference by name", () => {
  const text = agentText();
  for (const clause of [
    "read under `readRoot` and the one file at `impliedSurfacesPath`, and resolve every citation under `readRoot`",
    "`.milestone-config/implied-surfaces.md`",
    "never by a path, because it ships in the plugin and the consumer repo cannot resolve its path",
  ]) {
    assert.ok(text.includes(clause), `missing: ${clause}`);
  }
});

test("architect: nonNegotiables are quoted word for word and a departure is one per component", () => {
  const text = agentText();
  for (const clause of [
    "Quote a `nonNegotiables` entry word for word whenever it becomes an invariant",
    "only with the documentation its `domainSkills` carry, because your tool list has no web access",
    "one departure per component",
  ]) {
    assert.ok(text.includes(clause), `missing: ${clause}`);
  }
});

test("architect: carries none of the inputs and modes the rewrite drops", () => {
  const text = agentText();
  assert.ok(!/incremental|issueSize|SCOPE_SPANS|file map|grounding digest|issue template|PRODUCT_GAPS/i.test(text));
});

test("implied-surfaces reference: exactly the five section headings, in order", () => {
  const headings = referenceText()
    .split("\n")
    .filter((l) => l.startsWith("## "));
  assert.deepEqual(headings, [
    "## The vocabulary",
    "## New-entity baseline",
    "## Named capabilities",
    "## Cross-cutting",
    "## Project-local overlay",
  ]);
});

test("architect: a designSet is read at dir, grounds the ui candidates, parks a Gap resolutions row as a product gap and answers a departure", () => {
  const text = agentText();
  for (const clause of [
    "- `designSet`: present only when `plan` found an approved design set, as `{ step, path, inRepo, dir }`.",
    "Read the set's `spec.md` and `screens/` at `dir`, never under `readRoot`, because a dirty checkout reads an export that lacks a set `approve` wrote and did not commit.",
    "**Design set.** With a `designSet` in the prompt, the set's `Flows`, `Per-screen layout`, `Required states` and `Affordances` ground each `ui` candidate's sketch",
    "A `Gap resolutions` row reading `parked, needs input: <question>` is a product gap whose `what` is that question, whose `why` is the set's `path`, and whose `blocks` are the candidates that build a screen the row names",
    "A set whose `inRepo` is false is quoted and never cited, because no other clone holds it.",
    "A departure that the design set answers, by a `Control` cell reading `custom: <component>` with a `recorded:` or `asked:` reason, is not returned, because the set already holds that decision.",
  ]) {
    assert.ok(text.includes(clause), `missing: ${clause}`);
  }
});

test("implied-surfaces reference: LF only, no BOM, ends with one newline, no dash sentence breaks", () => {
  const text = referenceText();
  assert.ok(!text.includes("\r"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.ok(text.endsWith("\n") && !text.endsWith("\n\n"));
  assert.ok(!/[–—]/.test(text));
});
