"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { skillLines, assertSkillFile, readText, sectionOf, has } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { renderPlan } = require("../scripts/plan-file.js");

const PLUGIN = path.join(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "create", "SKILL.md");
const OLD_TRELLO_FILE = path.join(PLUGIN, "skills", "create", "trello.md");
const TRELLO_FILE = path.join(PLUGIN, "skills", "create", "references", "trello.md");
const README_FILE = path.join(PLUGIN, "README.md");
const DESCRIPTION_OPENING = "This skill should be used when the user types /milestone-feeder:create or asks to deploy the approved plan.";
const MARKS = ["customField.name", "customField.value", "labels"];
const RED = "🔴";
const FIRST = 150;

const temp = tempPool();
const raw = () => readText(SKILL_FILE);
const skill = skillLines(SKILL_FILE);
const head = () => raw().split("\n").slice(0, FIRST).join("\n");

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
  assertSkillFile(SKILL_FILE);
  assertSkillFile(TRELLO_FILE, { maxLines: 60 });
  assert.ok(!readText(TRELLO_FILE).includes("${CLAUDE_PLUGIN_ROOT}"), "a supporting file names no variable a shell does not hold");
  assert.ok(!fs.existsSync(OLD_TRELLO_FILE), "the Trello steps live under references/ only");
});

test("the frontmatter holds name create, a quoted argument-hint and no disable-model-invocation", () => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(raw());
  assert.ok(m, "frontmatter");
  const lines = m[1].split("\n");
  assert.ok(lines.includes("name: create"));
  assert.ok(lines.includes('argument-hint: "[plan file]"'));
  assert.ok(!m[1].includes("disable-model-invocation"));
  const description = lines.find((l) => l.startsWith("description: "));
  assert.ok(description, "description");
  assert.ok(description.startsWith(`description: ${DESCRIPTION_OPENING} `), "the description opens in the third person with the trigger phrases, then says what the skill does");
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
  assert.ok(trello.includes("`${CLAUDE_PLUGIN_ROOT}/skills/create/references/trello.md`"));
  assert.ok(!trello.includes("skills/create/trello.md"));
  for (const key of MARKS) assert.ok(trello.includes(`\`${key}\``), `step 5 hands ${key} to the Trello steps`);
  assert.ok(trello.includes("whatever the three marks hold"));
  const read = skill.stepText("Read the config");
  for (const key of MARKS) assert.ok(read.includes(`\`${key}\``), `step 1 keeps ${key}`);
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

test("the Trello steps are numbered in order and resolve the marks between the list and the card", () => {
  const steps = readText(TRELLO_FILE);
  const names = [...steps.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)];
  assert.deepEqual(
    names.map((m) => [Number(m[1]), m[2]]),
    ["Probe", "Find the list", "Resolve the marks", "Find the card", "Fill the checklist", "Write the back-link"].map((n, i) => [i + 1, n]),
  );
});

test("the Trello steps read the marks by labels first, the custom field second and the card last, each tool where the criteria place it", () => {
  const steps = readText(TRELLO_FILE);
  const first = (s) => {
    const i = steps.indexOf(s);
    assert.ok(i >= 0, `missing: ${s}`);
    return i;
  };
  const tool = (name) => `mcp__trello__${name}`;
  assert.ok(first(tool("get_board_labels")) > first(tool("get_lists")));
  assert.ok(first(tool("get_board_labels")) < first(tool("add_card_to_list")));
  assert.ok(first(tool("get_board_custom_fields")) > first(tool("get_lists")));
  assert.ok(first(tool("get_board_custom_fields")) < first(tool("add_card_to_list")));
  assert.ok(first(tool("update_card_custom_field")) > first(tool("add_card_to_list")));
  assert.ok(first(tool("update_card_custom_field")) < first(tool("get_checklist_items")));
  assert.ok(/mcp__trello__get_card\b/.test(steps), "get_card is called");
  for (const call of ["get_board_labels", "get_board_custom_fields"])
    assert.ok(new RegExp(`${tool(call)}\` with \`boardId\``).test(steps), `${call} passes boardId`);

  has(steps, "With `labels` not empty, call `mcp__trello__get_board_labels`");
  has(steps, "Each configured name must equal the `name` of exactly one label, with case counted. Its `id` is that label's id.");
  has(steps, "With the custom field set, call `mcp__trello__get_board_custom_fields`");
  has(steps, "`customField.name` must equal the `name` of exactly one field, with case counted, that field's `type` must be `list`, and `customField.value` must equal the `value.text` of exactly one of its `options`. The field's `id` and that option's `id` are kept.");
  has(steps, "A card is eligible when its `idLabels` holds every label id and its `customFieldItems` holds an item whose `idCustomField` is the field's id and whose `idValue` is the option's id.");
});

test("the Trello steps print the three lines and the five reasons word for word", () => {
  const steps = readText(TRELLO_FILE);
  for (const line of [
    "Trello: selector skipped: <reason>",
    "Trello: selector skipped: customField needs both name and value",
    "Trello: card skipped: the back-linked card is not marked for this project",
    "Trello: custom field skipped: <error>",
    '<count> labels named "<name>"',
    '<count> custom fields named "<name>"',
    'custom field "<name>" is not a dropdown',
    '<count> options "<value>" in custom field "<name>"',
    "the error of the failed call",
    "`<count>` as 0 or the number found",
  ])
    has(steps, line);
});

test("the Trello steps pick the card by its marks, make a new one with them and write no mark on a card that exists", () => {
  const steps = readText(TRELLO_FILE);
  const find = steps.slice(steps.indexOf("4. **Find the card.**"), steps.indexOf("5. **Fill the checklist.**"));
  assert.ok(find.length > 0, "step 4");
  has(find, "read it with `mcp__trello__get_card` and use it only when it is eligible");
  has(find, "and stop, because the back-link stays in the description and a new card would be made on every rerun");
  has(find, "read each card named the milestone title in list order with `mcp__trello__get_card` and take the first eligible one");
  has(find, "the label ids as `labels`");
  has(find, "call `mcp__trello__update_card_custom_field` with the card's id, the field's id, `type` `list` and the option's id as `value`");
  has(find, "prints `Trello: custom field skipped: <error>` and steps 5 and 6 run");
  has(find, 'prints `Trello: set "<customField.name>" to "<customField.value>" on the card by hand`');
  has(find, "With no mark configured, take the first card whose name equals the milestone title exactly. With a mark configured and no eligible card, this rule finds none and the next rule runs");
  has(steps, "A mark that is not configured is not checked: with no `labels` every card meets the `idLabels` clause, and with no custom field every card meets the `customFieldItems` clause.");
  const resolve = steps.slice(steps.indexOf("3. **Resolve the marks.**"), steps.indexOf("4. **Find the card.**"));
  has(resolve, "With no mark configured, skip this step");
  has(resolve, "and no card is made, because a card made without its marks is one the suite does not find again and the rerun would make a second");

  for (const tool of ["update_card_details", "create_label", "update_label", "delete_label"])
    assert.ok(!steps.includes(tool), `no ${tool}`);

  const failure = sectionOf(steps, "Failure");
  has(failure, "no call creates a list, and no call creates a label, a custom field or an option");
  has(failure, "`Trello: custom field skipped: <error>`");
  has(failure, "the one failure that does not end the remaining steps");
  has(failure, "because the back-link is what stops a second card");
  has(steps, "With no mark configured every card is eligible and none of `get_board_labels`, `get_board_custom_fields`, `get_card` and `update_card_custom_field` is called");
  has(steps, "`customField.name`, `customField.value`, `labels`");
  assert.ok(!/[–—]/.test(steps));
});

test("the README Trello paragraph and key row state the three keys, the every-mark rule and the server version", () => {
  const readme = readText(README_FILE);
  const para = readme.split("\n").find((l) => l.startsWith("With `integrations.trello.boardId` set, `create`"));
  assert.ok(para, "the Trello paragraph");
  for (const key of MARKS) assert.ok(para.includes(`\`integrations.trello.${key}\``), key);
  has(para, "A card must carry every mark to be used");
  has(para, "A missing field, option or label is never created");
  has(para, "A card that already exists is marked by its owner on the board before the keys are set");
  has(para, "the custom field needs server 1.8.1 or later");
  const row = readme.split("\n").find((l) => l.startsWith("| `integrations.trello` |"));
  assert.ok(row, "the key row");
  for (const name of ["`boardId`", "`lists.queue`", "`customField`", "`labels`"]) assert.ok(row.includes(name), name);
});

test("the plugin root is stated as CLAUDE_PLUGIN_ROOT for the printed adopt command and for trello.md", () => {
  const sentence =
    "`<plugin root>` in the printed command of an exit 3 line and in `trello.md` is `${CLAUDE_PLUGIN_ROOT}`, which the skill puts in its place, because only this file is substituted.";
  assert.equal(raw().split(sentence).length - 1, 1);
  assert.ok(sectionOf(raw(), "Stop rules").includes(sentence));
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
