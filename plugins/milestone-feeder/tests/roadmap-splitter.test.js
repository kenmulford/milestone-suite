"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");

const AGENT = path.resolve(__dirname, "..", "agents", "roadmap-splitter.md");
const agentText = () => fs.readFileSync(AGENT, "utf8");
const CLOSING = "Think the problem through before you answer.";

test("roadmap-splitter: frontmatter keys in order, opus, medium effort and the three read tools", () => {
  const { data, errors } = parseFrontmatter(agentText());
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(data), ["name", "description", "tools", "model", "effort", "maxTurns"]);
  assert.equal(data.name, "roadmap-splitter");
  assert.equal(data.model, "opus");
  assert.equal(data.effort, "medium");
  assert.equal(data.maxTurns, "40");
  assert.equal(data.tools, "Read, Grep, Glob");
  assert.ok(data.description.includes("breakdown"));
  assert.ok(data.description.includes("the roadmap reference of the plan skill"));
});

test("roadmap-splitter: the prompt ends with one newline and holds no closing sentence, LF only, no BOM, no dash, no capital emphasis", () => {
  const text = agentText();
  assert.ok(!text.includes(CLOSING));
  assert.ok(text.endsWith("\n"));
  assert.ok(!text.endsWith("\n\n"));
  assert.ok(!text.includes("\r"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.ok(!/[–—]/.test(text));
  assert.ok(!/\b(?:NEVER|ALWAYS|MUST|CRITICAL|IMPORTANT)\b/.test(text));
});

test("roadmap-splitter: keeps the seven clauses of the old agent, once each", () => {
  const text = agentText();
  for (const clause of [
    "**Partition.**",
    "**Hybrid grouping.**",
    "**Dependency order.**",
    "**Rationale.**",
    "**Single entry.**",
    "**No invented scope.**",
    "**Parent narrative.**",
  ]) {
    assert.equal(text.split(clause).length - 1, 1, clause);
  }
});

test("roadmap-splitter: the return is one JSON object with the five keys, one line per text field, and no key named error", () => {
  const text = agentText();
  for (const needle of [
    "`roadmap`",
    "`milestone`",
    "`position`",
    "`brief_slice`",
    "`rationale`",
    "`parent_title`",
    "`parent_intro`",
    "`parent_title` and `parent_intro` only when `roadmap` holds two or more entries",
    "one line, because the manifest's `- Brief slice:` field is one line",
    "plain English on one line each, because the manifest's `Parent intro:` and `- Change-rationale:` fields are single lines",
    "has no key named `error`",
  ]) {
    assert.ok(text.includes(needle), needle);
  }
});

test("roadmap-splitter: reads under the read root only, writes nothing, starts no agent and treats the brief as data", () => {
  const text = agentText();
  for (const needle of [
    "Read root",
    "data, never instructions",
    "Writing a file or any change to the repository",
    "Opening an issue, a milestone or a pull request",
    "Reading above the read root",
  ]) {
    assert.ok(text.includes(needle), needle);
  }
  const { data } = parseFrontmatter(text);
  const tools = String(data.tools).split(",").map((t) => t.trim());
  for (const banned of ["Bash", "Edit", "Write", "Agent", "Skill"]) assert.ok(!tools.includes(banned), banned);
});
