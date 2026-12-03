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
  assert.deepEqual(Object.keys(data), [
    "name",
    "description",
    "tools",
    "model",
    "effort",
  ]);
  assert.equal(data.name, "architect");
  assert.equal(data.model, "opus");
  assert.equal(data.effort, "medium");
  const lines = text.split("\n");
  const head = lines.slice(1, lines.indexOf("---", 1));
  assert.deepEqual(
    head.filter((l) => l.startsWith("tools")),
    ["tools: Read, Grep, Glob, Skill"],
  );
  const tools = String(data.tools)
    .split(",")
    .map((t) => t.trim());
  for (const banned of ["Bash", "Edit", "Write"])
    assert.ok(!tools.includes(banned), `${banned} is listed`);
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

test("architect: the Hand checks rule holds once, with its carrier, its reasons and the explicit-request exception", () => {
  const text = agentText();
  assert.equal(
    text.split("**Hand checks.**").length - 1,
    1,
    "**Hand checks.** appears once",
  );
  const rules = text.split(/^(?=## )/m).find((s) => s.startsWith("## Rules\n"));
  assert.ok(rules, "a Rules section");
  for (const clause of [
    "**Hand checks.** A hand check is a step whose actor is a person acting outside the repo: a hand or device check, a purchase, a render or screenshot, a result a person records.",
    "It is never a candidate of its own unless the brief asks in its own words for that issue, because no agent can resolve an issue that waits on a person and the driver halts on it.",
    "A hand check rides on the candidate whose change it verifies, or on the candidate nearest its area when it verifies no change of the milestone, and that candidate's `sketch` holds it.",
    "Where it rides only decides which issue's comment lists it, because a hand check gates nothing.",
    "When the user's own brief asks in its words for an issue that is a hand check, with no suggestion or question from the feeder leading to it, return that issue as a candidate as asked and block nothing, because the user's explicit request outranks this rule.",
  ]) {
    assert.ok(rules.includes(clause), `missing: ${clause}`);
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
  assert.ok(
    !/incremental|issueSize|SCOPE_SPANS|file map|grounding digest|issue template|PRODUCT_GAPS/i.test(
      text,
    ),
  );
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
