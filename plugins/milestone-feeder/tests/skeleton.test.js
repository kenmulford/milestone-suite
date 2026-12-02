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
const SKILLS = ["plan", "file", "update", "remediate"];
const FRONTMATTER =
  "---\nmax_turns: 30\ntimeout_seconds: 600\nallowed_tools: [Skill, Read, Glob, Grep]\n---\n";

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
    "Node 22",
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

test("the relay seeded project holds ten files and the old folder is gone", () => {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(path.join(PLUGIN, "evals", "relay"));
  assert.equal(files.length, 10, `${REL}/evals/relay holds ${files.length} files`);
  assert.equal(
    fs.existsSync(path.join(ROOT, "benchmarks", "fixtures", "relay")),
    false,
    "benchmarks/fixtures/relay still exists",
  );
});

test("each trigger case has a prompt.md with the frontmatter and one grader", () => {
  const problems = [];
  for (const skill of SKILLS) {
    for (const suffix of ["triggers", "not-triggered"]) {
      const name = `${skill}-${suffix}`;
      const where = `${REL}/evals/${name}`;
      const promptFile = path.join(PLUGIN, "evals", name, "prompt.md");
      if (!fs.existsSync(promptFile)) {
        problems.push(`${where}/prompt.md: missing`);
        continue;
      }
      if (!read("evals", name, "prompt.md").startsWith(FRONTMATTER))
        problems.push(`${where}/prompt.md: frontmatter differs`);
      const gradersDir = path.join(PLUGIN, "evals", name, "graders");
      const graders = fs.existsSync(gradersDir)
        ? fs.readdirSync(gradersDir).filter((f) => f.endsWith(".md"))
        : [];
      if (graders.length !== 1) {
        problems.push(`${where}/graders: ${graders.length} .md files, need 1`);
        continue;
      }
      const grader = read("evals", name, "graders", graders[0]);
      const base = `type: tool_used\ntool: Skill\ninput_match: '"skill"\\s*:\\s*"milestone-feeder:${skill}"'\n`;
      const want =
        suffix === "triggers"
          ? `---\n${base}---\n`
          : `---\n${base}min: 0\nmax: 0\n---\n`;
      if (grader !== want) problems.push(`${where}/graders/${graders[0]}: differs`);
    }
  }
  assert.deepEqual(problems, []);
});

test("every skills/*/SKILL.md keeps the file shape, so a new skill gets the check", () => {
  const skills = folders("skills");
  assert.ok(skills.length >= SKILLS.length + 1, "the skills folder lists every skill");
  for (const name of skills) assertSkillFile(path.join(PLUGIN, "skills", name, "SKILL.md"));
});
