"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { readText, sectionOf, DASH, has } = require("../../../tests/helpers/skill-lines.js");

const NAME = "milestone-designer";
const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");

const readme = () => readText(path.join(PLUGIN, "README.md"));
const changelog = () => readText(path.join(PLUGIN, "CHANGELOG.md"));
const liveSection = () => sectionOf(readText(path.join(ROOT, "docs", "live-check.md")), NAME);
const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

// The designer cases that reach the Workflow tool, each seeded from its folder under LIVE.
const WORKFLOW_CASES = ["built-in-named", "mid-fi-default", "no-approval-no-move", "user-words", "whole-run-order"];
const EVAL_SUITE_LINE =
  "- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.";
const LIVE = "plugins/milestone-designer/tests/fixtures/live-check";
const LIVE_DIR = path.join(ROOT, ...LIVE.split("/"));

// The removed items of the table of item 6.8, by the literal each Removed bullet carries.
const REMOVED = [
  "`setup` skill",
  "Codex",
  "docs/adapter-seam.md",
  "exports/",
  "DesignSync",
  "designSyncProjectId",
  "designTool",
  "uxArchitectAgent",
  "wireframerAgent",
  "rerun diff",
  "held folders",
  "name echo",
  "needs-input-<slug>.md",
  "size gate",
  "validator",
  "their tests and CI",
  "`.project/`",
  "`brief:<line>`",
];

test("the README is longer than 40 words, states both minimum versions and the install line", () => {
  const text = readme();
  assert.ok(wordCount(text) > 40, `${wordCount(text)} words`);
  has(text, "Claude Code 2.1.299 or later");
  has(text, "Node 22 or later");
  has(text, "/plugin install milestone-designer --marketplace kenmulford/milestone-suite");
  assert.ok(
    text.indexOf("Node 22 or later") < text.indexOf("/plugin install milestone-designer"),
    "wrong: the versions come after the install line",
  );
});

test("the README names no Codex text and no dash glyph", () => {
  const text = readme();
  assert.ok(!/codex/i.test(text), "wrong: the README mentions Codex");
  assert.ok(!DASH.test(text), "wrong: the README holds a dash glyph");
});

test("the README says the plugin has no hook, no setup skill and no GitHub write, and which keys it reads", () => {
  const text = readme();
  has(text, "No hook, no setup skill and no GitHub write.");
  has(text, "It reads `uiSurfaceGlobs` and `domainSkills` from `driver.json`.");
});

test("the README names the skill with its argument, the two agents, the workflow and the five commands", () => {
  const text = readme();
  has(text, "`/milestone-designer:design <brief path, #n or text>`");
  for (const name of ["ux-architect", "wireframer", "wireframes"]) has(text, `\`${name}\``);
  for (const cmd of ["start", "check", "review", "approve", "discard"]) {
    assert.ok(
      text.split("\n").some((l) => l.startsWith(`| \`${cmd} `) && l.includes("| ")),
      `missing: a table row for ${cmd}`,
    );
  }
  has(text, "`design-set.js`");
});

test("the README names designDocsDir and its default", () => {
  const text = readme();
  const row = text.split("\n").find((l) => l.startsWith("| `designDocsDir` |"));
  assert.ok(row, "missing: the designDocsDir row");
  has(row, "`designer.json`");
  has(row, "`docs/designs`");
});

test("the README states the design-set layout and what approve prints", () => {
  const text = readme();
  has(
    text,
    "A design set is one directory: `spec.md`, `screens/<screen>.html` for each screen, and `brief.md` when the brief was copied.",
  );
  has(text, "On exit 0, `approve` prints `/milestone-feeder:plan <brief>`.");
});

test("the README names the plan command only as the line approve prints", () => {
  const lines = readme()
    .split("\n")
    .filter((l) => l.includes("/milestone-feeder:plan"));
  assert.ok(lines.length > 0, "missing: the printed line");
  for (const l of lines) has(l, "`approve` prints `/milestone-feeder:plan <brief>`");
});

test("the README states the departure question and the unattended 🔴 lines", () => {
  const text = readme();
  has(text, "A framework departure is asked once per component with `AskUserQuestion`");
  has(text, "With no one to answer, new work follows the framework");
  has(text, "prints each question after a 🔴");
});

test("the README states the stop with no screen and no visible change", () => {
  has(readme(), "A brief with no screen and no visible change stops with one line before any agent runs.");
});

test("the README states the design-doc gate and that a failing check moves nothing", () => {
  const text = readme();
  has(text, "`start` exits 3 with one line when `.project/design-system.md` is absent or has no filled section.");
  has(text, "A failing `check` moves nothing into the design directory.");
});

test("the README states the staging path and the run that ends at the review page", () => {
  const text = readme();
  has(text, "Every run is staged at `.milestone-config/.runtime/designer/<slug>/`.");
  has(text, "A run with no approval and no order ends at the review page and moves nothing.");
});

test("the CHANGELOG lists what is added and ends with the Existing users bullet", () => {
  const text = changelog();
  for (const s of [
    "`/milestone-designer:design`",
    "`ux-architect`",
    "`wireframer`",
    "`wireframes`",
    "`design-set.js`",
    "staged at `.milestone-config/.runtime/designer/<slug>/`",
    "mid-fidelity",
    "review page",
  ]) {
    has(text, s);
  }
  const bullets = text.split("\n").filter((l) => l.startsWith("- "));
  const last = bullets[bullets.length - 1];
  assert.ok(last.startsWith("- Existing users: "), `wrong: the last bullet is: ${last}`);
  has(last, "`/milestone-bootstrapper:plan`");
  has(last, "`.project/design-system.md`");
  has(last, "there is no setup skill");
  has(last, "`start` exits 3 without it");
  assert.equal(text.trimEnd().split("\n").pop(), last, "wrong: a line follows the Existing users bullet");
});

test("the CHANGELOG says what /milestone-bootstrapper:update offers for the retired keys", () => {
  const bullet = changelog()
    .split("\n")
    .find((l) => l.includes("`/milestone-bootstrapper:update`"));
  assert.ok(bullet, "missing: the update bullet");
  for (const key of ["designTool", "designSyncProjectId", "uxArchitectAgent", "wireframerAgent"]) {
    has(bullet, `\`${key}\``);
  }
});

test("the CHANGELOG has Removed bullets that name every row of the 6.8 table, each with a reason", () => {
  const removed = changelog()
    .split("\n")
    .filter((l) => l.startsWith("- Removed: ") && l !== EVAL_SUITE_LINE);
  assert.equal(removed.length, 4, "wrong: one Removed bullet for each row of the table");
  const joined = removed.join("\n");
  for (const name of REMOVED) has(joined, name);
  for (const bullet of removed) assert.ok(/, because /.test(bullet), `wrong: no reason in: ${bullet}`);
});

test("the CHANGELOG says the eval suite is removed and the live check is the release gate", () => {
  has(changelog(), EVAL_SUITE_LINE);
});

test("the CHANGELOG holds no dash glyph", () => {
  assert.ok(!DASH.test(changelog()), "wrong: the CHANGELOG holds a dash glyph");
});

test("plugin.json has no engines key", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"));
  assert.ok(!Object.hasOwn(manifest, "engines"), "wrong: plugin.json has an engines key");
});

test("the live-check page holds the designer section once, between the bootstrapper and the feeder", () => {
  const text = readText(path.join(ROOT, "docs", "live-check.md"));
  const headings = text.split("\n").filter((l) => l.startsWith("## "));
  assert.equal(headings.filter((h) => h === `## ${NAME}`).length, 1, "wrong: the heading is not held exactly once");
  const at = headings.indexOf(`## ${NAME}`);
  assert.equal(headings[at - 1], "## milestone-bootstrapper");
  assert.equal(headings[at + 1], "## milestone-feeder");
});

test("the live-check section names the two commands and no Codex text", () => {
  const section = liveSection();
  has(section, "/milestone-designer:design");
  has(section, "/milestone-feeder:plan");
  assert.ok(!/codex/i.test(section), "wrong: the section mentions Codex");
  assert.ok(!DASH.test(section), "wrong: the section holds a dash glyph");
});

test("the live-check steps are numbered 1 on without a gap", () => {
  const numbers = [...liveSection().matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
  assert.ok(numbers.length > WORKFLOW_CASES.length, "missing: steps after the seeded cases");
  assert.deepEqual(
    numbers,
    Array.from({ length: numbers.length }, (_, i) => i + 1),
    "wrong: the steps are not numbered 1 on without a gap",
  );
});

test("the live-check section opens with one seeded step for each case that reaches the Workflow tool", () => {
  const section = liveSection();
  has(section, "`<clone>` is the absolute path of a clone of this repo.");
  WORKFLOW_CASES.forEach((name, i) => {
    for (const file of ["project", "brief.md"]) {
      assert.ok(fs.existsSync(path.join(LIVE_DIR, name, file)), `missing: ${LIVE}/${name}/${file}`);
    }
    const step = section.split("\n").find((l) => l.startsWith(`${i + 1}. `));
    assert.ok(step, `missing: step ${i + 1}`);
    has(step, `\`${name}\``);
    has(step, "`/milestone-designer:design <brief text>`");
  });
  has(section, `\`node <clone>/${LIVE}/scaffold.js <clone>/${LIVE}/<case>\``);
  has(section, `\`<brief text>\` is the text of \`${LIVE}/<case>/brief.md\`, so the title is its first line.`);
  assert.ok(!section.includes("backend-brief-stops"), "wrong: the section names backend-brief-stops");
  assert.ok(!section.includes("/evals/"), "wrong: the section names an evals/ path");
});

test("the live-check run lists its commands in order and says what passing is", () => {
  const section = liveSection();
  const run = section.slice(section.indexOf("\nSteps 6 to "));
  assert.ok(run.length > 0, "missing: the run header");
  const last = [...section.matchAll(/^(\d+)\. /gm)].pop()[1];
  has(section, `\nSteps 6 to ${last} are one run on one throwaway public repo.\n`);
  const order = [
    `node <clone>/${LIVE}/scaffold.js <clone>/${LIVE}/built-in-named`,
    "claude --plugin-dir <clone>/plugins/milestone-designer --plugin-dir <clone>/plugins/milestone-feeder",
    "`/milestone-designer:design <brief path>`",
    "Align",
    "review page",
    "private Artifact",
    "`approve`",
    "`/milestone-feeder:plan <brief>`",
  ];
  let at = -1;
  for (const needle of order) {
    const i = run.indexOf(needle, at + 1);
    assert.ok(i > at, `out of order or missing: ${needle}`);
    at = i;
  }
});

test("the share step comes after the review page opens and before approve, and says why", () => {
  const run = liveSection();
  const lines = run.split("\n").filter((l) => /^\d+\. /.test(l));
  const index = (needle) => lines.findIndex((l, i) => i >= WORKFLOW_CASES.length && l.includes(needle));
  const opened = index("review page");
  const shared = index("private Artifact");
  const approve = index("Reply `approved`");
  assert.ok(opened >= 0 && shared > opened, "wrong: the share step is not after the review page opens");
  assert.ok(approve > shared, "wrong: the share step is not before approve");
  has(lines[shared], "the embedded screens render");
  has(lines[shared], "because `approve` deletes the staging folder that holds `review.html`");
});

test("the live-check section states what passing is", () => {
  const section = liveSection();
  has(
    section,
    "Passing is that the set at `docs/designs/<slug>/` carries `Status: approved <date>`, the staging directory is gone, one question was asked and the embedded screens rendered.",
  );
});
