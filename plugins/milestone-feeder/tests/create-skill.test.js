"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { skillLines, readText, sectionOf } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { renderPlan } = require("../scripts/plan-file.js");

const PLUGIN = path.join(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "create", "SKILL.md");
const TRELLO_FILE = path.join(PLUGIN, "skills", "create", "trello.md");
const RED = "🔴";
const FIRST = 150;

const temp = tempPool();
const raw = () => readText(SKILL_FILE);
const skill = skillLines(SKILL_FILE);
const head = () => raw().split("\n").slice(0, FIRST).join("\n");
const lineCount = (text) => text.split("\n").length - 1;

const LOOP = ["Read the config", "Choose the plan file", "Check the plan file", "Deploy", "Mirror to Trello", "Hand off"];

function plan(dir, name) {
  fs.mkdirSync(path.join(dir, ".milestone-feeder"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".milestone-feeder", name),
    renderPlan({
      goal: "Test goal",
      milestoneTitle: "v1 - Test milestone",
      versionProvenance: "explicit",
      sourceBrief: "inline",
      originalBrief: "Brief.\n",
      waves: "- Wave 1: #A\n",
      issues: [{ tag: "#A", title: "First thing", labels: ["logic"], marker: "", body: "Body.\n" }],
      grounding: "- Degradations: none\n",
      needsHumanInput: "none\n",
    }),
  );
}

test("SKILL.md and trello.md hold no BOM, no CR, no dash glyph and end in a newline; SKILL.md is under 500 lines and trello.md under 60", () => {
  for (const file of [SKILL_FILE, TRELLO_FILE]) {
    const bytes = fs.readFileSync(file);
    assert.notEqual(bytes[0], 0xef, `BOM in ${file}`);
    const text = bytes.toString("utf8");
    assert.ok(!text.includes("\r"), file);
    assert.ok(text.endsWith("\n"), file);
    assert.ok(!text.includes("—") && !text.includes("–"), `dash glyph in ${file}`);
  }
  assert.ok(lineCount(raw()) < 500, "SKILL.md line count");
  assert.ok(lineCount(readText(TRELLO_FILE)) < 60, "trello.md line count");
  assert.ok(!readText(TRELLO_FILE).includes("${CLAUDE_PLUGIN_ROOT}"), "a supporting file names no variable a shell does not hold");
});

test("the frontmatter holds name create, a quoted argument-hint and no disable-model-invocation", () => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(raw());
  assert.ok(m, "frontmatter");
  const lines = m[1].split("\n");
  assert.ok(lines.includes("name: create"));
  assert.ok(lines.includes('argument-hint: "[plan file]"'));
  assert.ok(!m[1].includes("disable-model-invocation"));
  assert.ok(lines.some((l) => l.startsWith("description: ")));
});

test("the stop rules and the loop are the first two sections, and the loop has the six steps in order", () => {
  const heads = [...raw().matchAll(/^## (.+)$/gm)].map((h) => h[1]);
  assert.deepEqual(heads, ["Stop rules", "Loop"]);
  assert.deepEqual(skill.loopSteps().map(([, name]) => name), LOOP);
  assert.deepEqual(skill.loopSteps().map(([n]) => n), LOOP.map((_, i) => i + 1));
});

test("every stop rule and its 🔴 line sit in the first 150 lines, word for word", () => {
  const top = head();
  assert.ok(top.includes(`A line that needs a human starts with ${RED} and no other line does`));
  for (const rule of [
    `\`${RED} No undeployed plan file in .milestone-feeder/. Run /milestone-feeder:plan first.\``,
    `\`${RED} Several undeployed plan files, name one: <path>, <path>\``,
    `An absent \`driver.json\` ends the run with \`${RED} \` followed by the stderr line of \`config.js\`, which names \`/milestone-bootstrapper:plan\`, and the skill runs no \`deploy.js\` command`,
    `A plan file that \`plan-file.js parse\` rejects ends the run with \`${RED} \` followed by its stderr line, before any write and with no driver start`,
    "An exit 3 of `deploy.js deploy` is a question, never a retry",
    "`AskUserQuestion`",
    `\`${RED} Milestone #<number> (<state>) has the plan's exact title. Adopt it with: node "<plugin root>/scripts/deploy.js" deploy "<plan file>" --adopt-milestone <number>\``,
    "Any other non-zero exit of `deploy.js deploy` prints what the script printed on stdout and stderr",
    "and starts no driver and makes no Trello call",
    "An absent `feeder.json` uses the defaults.",
  ])
    assert.ok(top.includes(rule), rule);
  // The rules come before the loop, so compaction keeps them.
  assert.ok(raw().indexOf("## Stop rules") < raw().indexOf("## Loop"));
  assert.ok(raw().indexOf("## Loop") < head().length);
});

test("each script command is a stand-alone line inside the first 150 lines and names a script of the plugin", () => {
  const commands = skill.spansOf(raw()).filter((s) => s.includes("${CLAUDE_PLUGIN_ROOT}/scripts/"));
  assert.deepEqual(commands, [
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<root>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" pending',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>" --adopt-milestone "<number>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" "<card url>"',
  ]);
  const top = head();
  for (const c of [...commands, "git rev-parse --show-prefix"]) assert.ok(top.includes(`\`${c}\``), c);
  for (const c of commands) {
    const script = /scripts\/([a-z-]+\.js)/.exec(c)[1];
    assert.ok(fs.existsSync(path.join(PLUGIN, "scripts", script)), script);
  }
});

test("the argument, a printed path, a number and a card URL are data with the places they may enter", () => {
  const stops = sectionOf(raw(), "Stop rules");
  assert.ok(stops.includes("enters a command only as the one double-quoted `\"<plan file>\"`"));
  assert.ok(stops.includes("`<number>` matches `^[1-9][0-9]*$`"));
  assert.ok(stops.includes("A card URL enters a command only as the one double-quoted `\"<card url>\"` of the back-link line."));
});

test("the config line stops with the one line that names the bootstrapper when driver.json is absent", () => {
  const dir = temp("create-config-");
  const line = skill.stepLine((s) => s.includes("scripts/config.js"), "the config line", "Read the config");
  const out = skill.runLine(line, { root: dir }, { cwd: dir });
  assert.equal(out.status, 3, out.stdout + out.stderr);
  const lines = out.stderr.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, out.stderr);
  assert.match(lines[0], /\/milestone-bootstrapper:plan/);
});

test("the pending line prints each undeployed plan path, the parse line rejects a bad file with one line and the backlink lines stop with no record", () => {
  const dir = temp("create-lines-");
  plan(dir, "plan-b.md");
  plan(dir, "plan-a.md");
  const pending = skill.stepLine((s) => s.endsWith("deploy.js\" pending"), "the pending line", "Choose the plan file");
  const listed = skill.runLine(pending, {}, { cwd: dir });
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  assert.deepEqual(
    listed.stdout.split("\n").filter(Boolean).map((l) => l.replaceAll("\\", "/")),
    [".milestone-feeder/plan-a.md", ".milestone-feeder/plan-b.md"],
  );

  const parse = skill.stepLine((s) => s.includes("plan-file.js"), "the parse line", "Check the plan file");
  const ok = skill.runLine(parse, { "plan file": ".milestone-feeder/plan-a.md" }, { cwd: dir });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(JSON.parse(ok.stdout).milestoneTitle, "v1 - Test milestone");
  fs.writeFileSync(path.join(dir, ".milestone-feeder", "plan-bad.md"), "not a plan\n");
  const bad = skill.runLine(parse, { "plan file": ".milestone-feeder/plan-bad.md" }, { cwd: dir });
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.equal(bad.stderr.split("\n").filter(Boolean).length, 1, bad.stderr);

  const links = skill.spansOf(skill.stepText("Mirror to Trello")).filter((s) => s.includes(" backlink "));
  assert.equal(links.length, 2);
  const values = { "plan file": ".milestone-feeder/plan-a.md", "card url": "https://trello.com/c/abc123" };
  for (const l of links) assert.equal(skill.runLine(l, values, { cwd: dir }).status, 2, l);
});

test("the adopt line fills to the deploy.js argv with the milestone number as its own argument", () => {
  const line = skill.stepLine((s) => s.includes("--adopt-milestone"), "the adopt line", "Deploy");
  const argv = skill.argvOf(line, { "plan file": ".milestone-feeder/plan-a.md", number: "7" });
  assert.deepEqual(argv.slice(2), ["deploy", ".milestone-feeder/plan-a.md", "--adopt-milestone", "7"]);
});

test("the handoff, the Trello step and the autoHandoff rule are written as the criteria read", () => {
  const handoff = skill.stepText("Hand off");
  assert.ok(handoff.includes("printed `clean`, printed no row with status `parked` or `skipped`, and `autoHandoff` is not exactly `\"off\"`"));
  assert.ok(handoff.includes("With `\"off\"` the skill prints nothing about it."));
  assert.ok(handoff.includes("skill `milestone-driver:solve-milestone`"));
  const trello = skill.stepText("Mirror to Trello");
  assert.ok(trello.includes("Skip this step with no output when `boardId` is null"));
  assert.ok(trello.includes("(${CLAUDE_PLUGIN_ROOT}/skills/create/trello.md)") || trello.includes("`${CLAUDE_PLUGIN_ROOT}/skills/create/trello.md`"));
  const steps = readText(TRELLO_FILE);
  const order = ["mcp__trello__get_health", "mcp__trello__get_lists", "mcp__trello__get_cards_by_list_id", "mcp__trello__add_card_to_list", "mcp__trello__get_checklist_items", "mcp__trello__add_checklist_item"];
  let at = -1;
  for (const tool of order) {
    const i = steps.indexOf(tool);
    assert.ok(i > at, tool);
    at = i;
  }
  assert.ok(steps.includes("no call creates a list"));
  assert.ok(steps.includes("Trello: <step> skipped: <error>"));
});

test("on a manifest the handoff starts solve-issue with the number of the parent row, Trello runs once per milestone line and an exit 3 names the plan file to adopt first", () => {
  const handoff = skill.stepText("Hand off");
  assert.ok(handoff.includes("On a manifest the same conditions hold over every milestone's rows, and the skill calls the Skill tool with the skill `milestone-driver:solve-issue` and the number of the `parent` row as its argument, in double quotes, instead of `solve-milestone`"));
  assert.ok(handoff.includes('Run /milestone-driver:solve-issue "<parent>" when it is.'));
  assert.ok(skill.stepText("Mirror to Trello").includes("On a manifest it runs once per `milestone` line of step 4, in that order: that line's plan file"));
  const stops = sectionOf(raw(), "Stop rules");
  assert.ok(stops.includes("An exit 3 of `deploy.js deploy` on a manifest prints `deploy: build-order position <p>: milestone #<number> (<state>) has the plan's exact title. Run first: deploy.js deploy <plan file> --adopt-milestone <number>`"));
  assert.ok(stops.includes("a yes runs the adopt line with the plan file that printed line names and then the deploy line of step 4 on the manifest again"));
  assert.ok(stops.includes(`With no answer the last message is the same \`${RED} Milestone #<number> (<state>) has the plan's exact title.`));
  assert.ok(stops.includes("A manifest `.milestone-feeder/roadmap-<slug>.md` takes the place of the plan file in that same position."));
  assert.ok(stops.includes("`^\\.milestone-feeder/(plan|roadmap)-[a-z0-9]+(-[a-z0-9]+)*\\.md$`"));
});
