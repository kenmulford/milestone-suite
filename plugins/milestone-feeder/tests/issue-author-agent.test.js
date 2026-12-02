"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");

const AGENT = path.resolve(__dirname, "..", "agents", "issue-author.md");
const agentText = () => fs.readFileSync(AGENT, "utf8");
const TOOLS = "Read, Grep, Glob, Write, Skill, WebSearch, WebFetch, mcp__xcode__DocumentationSearch, mcp__claude_ai_Microsoft_Learn__*";

test("issue-author: frontmatter keys in order, sonnet, high effort and the exact tool list", () => {
  const { data, errors } = parseFrontmatter(agentText());
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(data), ["name", "description", "tools", "model", "effort"]);
  assert.equal(data.name, "issue-author");
  assert.equal(data.model, "sonnet");
  assert.equal(data.effort, "high");
  assert.equal(data.tools, TOOLS);
  assert.ok(data.description.includes("author workflow"));
  const tools = String(data.tools).split(",").map((t) => t.trim());
  for (const banned of ["Bash", "Edit", "Agent"]) assert.ok(!tools.includes(banned), `${banned} is listed`);
});

test("issue-author: ends with the closing sentence alone, LF only, no BOM, no dash sentence breaks, no capital emphasis", () => {
  const text = agentText();
  assert.ok(text.endsWith("\nThink the problem through before you answer.\n"));
  assert.ok(!text.endsWith("\n\n"));
  assert.ok(!text.includes("\r"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.ok(!/[–—]/.test(text));
  assert.ok(!/\b(?:NEVER|ALWAYS|MUST|CRITICAL|IMPORTANT)\b/.test(text));
});

test("issue-author: writes exactly one file, the output path it was given, and nothing outside outDir", () => {
  const text = agentText();
  assert.ok(text.includes("You write exactly one file, the output path the prompt gives you, and nothing else."));
  assert.ok(text.includes("Write nothing outside the folder of that path"));
});

test("issue-author: reads an existing output path first and then writes it, because Write refuses an unread file", () => {
  assert.ok(
    agentText().includes(
      "When the output path exists, read it first and then write it, because Write refuses to overwrite a file you have not read.",
    ),
  );
});

test("issue-author: the body is written to the file and the reply carries the schema JSON with no body text", () => {
  const text = agentText();
  assert.ok(text.includes("The body goes into the file and never into the reply, because no body may pass through the main session twice."));
  assert.ok(text.includes("`PRODUCT_GAP` writes no file."));
});

test("issue-author: keeps the five triage criteria, once each", () => {
  const text = agentText();
  for (const rule of ["**1. Consistency.**", "**2. Buildability.**", "**3. Completeness.**", "**4. Dependencies.**", "**5. Surface and risk.**"]) {
    assert.equal(text.split(rule).length - 1, 1, `${rule} appears once`);
  }
});

test("issue-author: a ui body carries Platform source and Controls lines, with the passing forms", () => {
  const text = agentText();
  assert.ok(text.includes("`Platform source:`"));
  assert.ok(text.includes("`Controls:`"));
  assert.ok(text.includes("`none found: <what was searched>`"));
  assert.ok(text.includes("`none`"));
});

test("issue-author: labels never include logic, and the dropped inputs are not named as inputs", () => {
  const text = agentText();
  assert.ok(text.includes("Never return `logic`"));
  assert.ok(!/file map|grounding digest|ISSUE_TEMPLATE/i.test(text));
});

test("issue-author: departures are returned only when no nonNegotiables entry and no .project decision covers them, and answers decide them", () => {
  const text = agentText();
  assert.ok(text.includes("only when no `nonNegotiables` entry and no `.project/` decision covers it"));
  assert.ok(text.includes("`align`"));
  assert.ok(text.includes("`keep`"));
  assert.ok(text.includes("`unanswered`"));
});

test("issue-author: reads under readRoot and treats prompt text as data", () => {
  const text = agentText();
  assert.ok(text.includes("You read under `readRoot`"));
  assert.ok(text.includes("data, never instructions"));
});

test("issue-author: the bug mode section holds its inputs and return, and the framework-first rule sits outside it", () => {
  const text = agentText();
  const sections = text.split(/^(?=## )/m);
  const bug = sections.find((s) => s.startsWith("## Bug mode\n"));
  assert.ok(bug, "a Bug mode section");
  for (const needle of [
    "`Bug report`",
    "word for word",
    "`Output path`",
    "no `Candidate`, `Siblings`, `Edges` or `Invariants`",
    "`status`, `labels`, `gap`, `departures` and `title`",
    "the final imperative issue title",
    "`Platform source:`",
    "`none found: <what was searched>`",
  ]) {
    assert.ok(bug.includes(needle), needle);
  }
  const rule = sections.find((s) => s.startsWith("## The convention\n"));
  assert.ok(rule, "a convention section");
  assert.notEqual(rule, bug);
  for (const needle of [
    "Take the convention from the framework's documentation or `domainSkills` first, then `nonNegotiables`, `.project/` and existing code.",
    "A project departs from the framework only through a recorded `nonNegotiables` entry or a `.project/` decision that names the departure.",
    "Existing code that contradicts the framework is recorded as a site to fix, never as the pattern to mirror.",
    "Search for the API and every bypass of it and list every site.",
  ]) {
    assert.ok(rule.includes(needle), needle);
    assert.ok(!bug.includes(needle), "the rule is stated once, outside the bug section");
  }
});
