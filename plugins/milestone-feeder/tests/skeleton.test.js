"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readText, assertSkillFile } = require("../../../tests/helpers/skill-lines.js");

const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const REL = "plugins/milestone-feeder";

const DROPPED_FIXTURES = [
  "fail-sites-dialect",
  "pass-sites-dialect",
  "fail-sites-subset-brace",
  "fail-sites-subset-double-star",
  "fail-sites-subset-leading-plus",
  "fail-sites-subset-leading-star-group",
  "run.sh",
  "run.ps1",
];
const SKILLS = ["plan", "file", "update", "remediate", "adopt"];

const read = (...parts) => readText(path.join(PLUGIN, ...parts));

function folders(...parts) {
  return fs
    .readdirSync(path.join(PLUGIN, ...parts), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

test("README holds 40 words, the version needs and the install line", () => {
  const readme = read("README.md");
  const problems = [];
  const words = readme.split(/\s+/).filter(Boolean).length;
  if (words < 40) problems.push(`${REL}/README.md: ${words} words, need 40`);
  for (const text of [
    "Claude Code 2.1.299",
    "Node 26",
    "/plugin install milestone-feeder --marketplace kenmulford/milestone-suite",
  ]) {
    if (!readme.includes(text))
      problems.push(`${REL}/README.md: lacks ${text}`);
  }
  assert.deepEqual(problems, []);
});

test("plugin.json has no engines key, an author and the icon", () => {
  const manifest = JSON.parse(read(".claude-plugin", "plugin.json"));
  const file = `${REL}/.claude-plugin/plugin.json`;
  const problems = [];
  if (Object.hasOwn(manifest, "engines")) problems.push(`${file}: engines`);
  if (!manifest.author || typeof manifest.author.name !== "string")
    problems.push(`${file}: no author`);
  if (manifest.icon !== "./.claude-plugin/icon.png")
    problems.push(`${file}: icon is ${manifest.icon}`);
  assert.deepEqual(problems, []);
});

test("the icon is a byte copy of assets/milestone-suite-icon.png", () => {
  const copy = fs.readFileSync(path.join(PLUGIN, ".claude-plugin", "icon.png"));
  const source = fs.readFileSync(
    path.join(ROOT, "assets", "milestone-suite-icon.png"),
  );
  assert.ok(
    copy.equals(source),
    `${REL}/.claude-plugin/icon.png differs from assets/milestone-suite-icon.png`,
  );
});

test("the kept fixtures hold 49 and 7 folders and none of the dropped ones", () => {
  const problems = [];
  for (const [name, count] of [
    ["check-issue-body", 49],
    ["build-order", 7],
  ]) {
    const found = folders("tests", "fixtures", name).length;
    if (found !== count)
      problems.push(`${REL}/tests/fixtures/${name}: ${found} folders, need ${count}`);
  }
  const dir = path.join(PLUGIN, "tests", "fixtures", "check-issue-body");
  for (const name of DROPPED_FIXTURES) {
    if (fs.existsSync(path.join(dir, name)))
      problems.push(`${REL}/tests/fixtures/check-issue-body/${name}: present`);
  }
  assert.deepEqual(problems, []);
});

test("every skills/*/SKILL.md keeps the file shape, so a new skill gets the check", () => {
  const skills = folders("skills");
  assert.ok(skills.length >= SKILLS.length + 1, "the skills folder lists every skill");
  for (const name of skills) assertSkillFile(path.join(PLUGIN, "skills", name, "SKILL.md"));
});
