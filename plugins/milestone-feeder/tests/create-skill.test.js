"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { skillLines, assertSkillFile, readText, sectionOf, has, once, ascending } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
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
const newStub = stubPool();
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
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<dir>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" --repo "<owner>/<name>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" --repo "<owner>/<name>" "<card url>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>" "<card url>"',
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
  assert.equal(links.length, 4);
  const values = { "plan file": ".milestone-feeder/plan-a.md", "card url": "https://trello.com/c/abc123", owner: "acme", name: "api" };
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

// Each paragraph that opens `On a plan with repo groups` runs to the end of its step, so a test reads what differs from the plain step there.
function groupText(step) {
  const text = skill.stepText(step);
  const at = text.indexOf("On a plan with repo groups");
  assert.ok(at >= 0, `the repo group text of ${step}`);
  return text.slice(at);
}

const spanIn = (step, needle) => skill.stepLine((s) => s.includes(needle), needle, step);

function groupedPlan(dir, name) {
  fs.mkdirSync(path.join(dir, ".milestone-feeder"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".milestone-feeder", name),
    renderPlan({
      goal: "Test goal",
      milestoneTitle: "v1 - Test milestone",
      versionProvenance: "explicit",
      sourceBrief: "inline",
      originalBrief: "Brief.\n",
      waves: "",
      home: "acme/api",
      planningCard: "https://trello.com/c/abc123",
      repos: [
        { repo: "acme/api", role: "Serves the data", waves: "- Wave 1: #A\n" },
        { repo: "acme/app", role: "Shows the data", waves: "- Wave 1: #B\n" },
      ],
      issues: [
        { tag: "#A", title: "First thing", labels: ["logic"], marker: "", body: "Body.\n", repo: "acme/api" },
        { tag: "#B", title: "Second thing", labels: ["logic"], marker: "", body: "Body.\n", repo: "acme/app" },
      ],
      grounding: "- Degradations: none\n",
      needsHumanInput: "none\n",
    }),
  );
}

test("the first paragraph says create writes no file itself except the clones of step 5, because gh repo clone is the only way to read another repo's feeder.json", () => {
  const first = raw().split("\n\n").find((p) => p.startsWith("`create` deploys"));
  assert.ok(first, "first paragraph");
  has(first, "writes no file itself except the clones of step 5, because `gh repo clone` is the only way to read another repo's `feeder.json`.");
});

test("step 3 keeps repos, home and planningCard of a plan with repo groups, and a parse line with none of them runs steps 3 to 6 as before", () => {
  const dir = temp("create-grouped-parse-");
  groupedPlan(dir, "plan-g.md");
  plan(dir, "plan-p.md");
  const parse = skill.stepLine((s) => s.includes("plan-file.js"), "the parse line", "Check the plan file");
  const grouped = skill.runLine(parse, { "plan file": ".milestone-feeder/plan-g.md" }, { cwd: dir });
  assert.equal(grouped.status, 0, grouped.stdout + grouped.stderr);
  const line = JSON.parse(grouped.stdout);
  assert.deepEqual(line.repos.map((r) => r.repo), ["acme/api", "acme/app"]);
  assert.equal(line.home, "acme/api");
  assert.equal(line.planningCard, "https://trello.com/c/abc123");
  assert.deepEqual(line.issues.map((i) => [i.tag, i.repo]), [["#A", "acme/api"], ["#B", "acme/app"]]);
  const plain = JSON.parse(skill.runLine(parse, { "plan file": ".milestone-feeder/plan-p.md" }, { cwd: dir }).stdout);
  for (const key of ["repos", "home", "planningCard"]) assert.equal(key in plain, false, key);

  const step = skill.stepText("Check the plan file");
  has(step, "On a plan with repo groups, which the parse line shows by a `repos` key, also keep `repos` (each `repo`), `home` and `planningCard` (null when absent)");
  has(step, "A parse line with none of these keys runs steps 3 to 6 as written without them, with no clone, no `--repo` line, no `deploy.js parent` and no `Run` line.");
});

test("step 4 reads the repo line before each repo's rows, so a row takes the repo above it and its title from issues by tag, and a non-zero exit stops everything after it", () => {
  const para = groupText("Deploy");
  has(para, "the stdout holds the line `repo\\t<owner>/<name>` before each repo's rows");
  has(para, "A row belongs to the repo of the nearest `repo` line above it and takes its title from `issues` by its `tag`.");
  has(para, "A non-zero exit follows the stop rules above, so no Trello call, no `deploy.js parent` and no driver start follow it, because the milestones are not whole.");
});

test("step 5 runs the run-folder lines and then one clone line for each repo other than home, and the clone line reaches gh as the invariant argv", { skip }, () => {
  const folder = spanIn("Mirror to Trello", "contracts/runtime-dir.js");
  assert.equal(folder, 'node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" feeder');
  const stamp = spanIn("Mirror to Trello", "date -u");
  assert.equal(stamp, "date -u +%Y%m%dT%H%M%SZ");
  assert.match(skill.runLine(stamp, {}).stdout, /^\d{8}T\d{6}Z\n$/);
  const clone = spanIn("Mirror to Trello", "gh repo clone");
  assert.equal(clone, "gh repo clone <owner>/<name> <dir> -- --depth 1");
  const argv = ["repo", "clone", "acme/app", "/run/repos/app", "--", "--depth", "1"];
  const stub = newStub([{ match: argv }]);
  const out = skill.runLine(clone, { owner: "acme", name: "app", dir: "/run/repos/app" }, { cwd: temp("create-clone-"), gh: stub });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(stub.argv(), [argv]);
  const para = groupText("Mirror to Trello");
  ascending(para, [folder, stamp, clone, "scripts/config.js"]);
  has(para, "the first line below prints the feeder folder and the second the UTC stamp, both stand-alone lines as in step 4 of `plan`");
  has(para, "`<outDir>` is the printed folder, a `/` and the stamp, because the stamp keeps a rerun from meeting an existing clone folder");
  has(para, "Every other repo is cloned once with the line below");
  has(para, "`<dir>` as `<outDir>/repos/<name>`");
  has(para, "The home repo is never cloned");
});

test("step 5 reads each clone with config.js and keeps its integrations.trello, the home repo takes it from step 1 and autoHandoff comes from step 1 alone", () => {
  const read = spanIn("Mirror to Trello", "scripts/config.js");
  assert.equal(read, 'node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<dir>"');
  const dir = temp("create-clone-config-");
  const out = skill.runLine(read, { dir }, { cwd: dir });
  assert.equal(out.status, 3, out.stdout + out.stderr);
  assert.match(out.stderr.split("\n").filter(Boolean)[0], /\/milestone-bootstrapper:plan/);
  const para = groupText("Mirror to Trello");
  has(para, "takes its `integrations.trello` from the step 1 read of `<root>`");
  has(para, "keeps its `integrations.trello` and nothing else, because `autoHandoff` comes from step 1 alone and the session of the home repo is the one that hands off");
});

test("step 5 makes each repo's milestone card in repo line order from that repo's own Trello values", () => {
  const para = groupText("Mirror to Trello");
  has(para, "Then take each repo of `repos` in `repo` line order.");
  has(para, "following `${CLAUDE_PLUGIN_ROOT}/skills/create/references/trello.md` with that repo's own `boardId`, `lists.queue`, `customField.name`, `customField.value`, `labels`, the `milestoneTitle` and the `<n>` and `<issue title>` pairs of that repo's rows, in plan order");
});

test("step 5 holds the two --repo backlink lines and names them the first and second backlink line of trello.md, which stays as it is", () => {
  const first = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" --repo "<owner>/<name>"';
  const second = `${first} "<card url>"`;
  const para = groupText("Mirror to Trello");
  const spans = skill.spansOf(para);
  assert.ok(spans.includes(first), first);
  assert.ok(spans.includes(second), second);
  has(para, "the two lines below are the first and second `backlink` line that `trello.md` names, because `trello.md` stays as it is");
  ascending(para, ["the first and second `backlink` line", first, second]);
  const argv = skill.argvOf(second, { "plan file": "p.md", owner: "acme", name: "app", "card url": "https://trello.com/c/abc123" });
  assert.deepEqual(argv.slice(2), ["backlink", "p.md", "--repo", "acme/app", "https://trello.com/c/abc123"]);
  assert.ok(!readText(TRELLO_FILE).includes("--repo"), "trello.md stays as it is");
  const dir = temp("create-repo-links-");
  plan(dir, "plan-a.md");
  const values = { "plan file": ".milestone-feeder/plan-a.md", "card url": "https://trello.com/c/abc123", owner: "acme", name: "app" };
  for (const l of [first, second]) {
    const out = skill.runLine(l, values, { cwd: dir });
    assert.equal(out.status, 2, l + out.stdout + out.stderr);
    assert.equal(out.stderr.split("\n").filter(Boolean).length, 1, out.stderr);
  }
});

test("a repo whose boardId is null prints nothing, and with every boardId null step 5 prints no Trello line and still runs deploy.js parent", () => {
  const para = groupText("Mirror to Trello");
  has(para, "A repo whose `boardId` is null prints nothing and makes no Trello call.");
  has(para, "When every repo's `boardId` is null this paragraph prints no Trello line and still runs the `deploy.js parent` line below.");
});

test("a repo whose clone or config.js read fails prints one Trello line with the first stderr line, and the next repo, the parent and the handoff still run", () => {
  const para = groupText("Mirror to Trello");
  has(para, "A repo whose clone or `config.js` read fails, an absent `driver.json` included, prints `Trello: <owner>/<name> skipped: <error>` with the first line of stderr as `<error>` and makes no card for that repo");
  has(para, "and the next repo, `deploy.js parent` and the handoff still run, because `trello.md#Failure` says a Trello failure never changes the deploy result or the handoff");
  has(readText(TRELLO_FILE), "a Trello failure never changes the deploy result or the handoff");
});

test("deploy.js parent runs after the last repo, its row holds the parent number, and both parent lines stop with one line on a plan with no record", () => {
  const first = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>"';
  const second = `${first} "<card url>"`;
  const para = groupText("Mirror to Trello");
  ascending(para, ["After the last repo run the line below", first, "parent-card.md", second]);
  has(para, "Its row `parent\\t<n>\\t<created|matched>` holds an `<n>` that matches `^[1-9][0-9]*$`, the parent number.");
  const dir = temp("create-parent-lines-");
  plan(dir, "plan-a.md");
  const values = { "plan file": ".milestone-feeder/plan-a.md", "card url": "https://trello.com/c/abc123" };
  const lines = skill.spansOf(para).filter((s) => / parent "/.test(s));
  assert.deepEqual(lines, [first, second]);
  for (const l of lines) {
    const out = skill.runLine(l, values, { cwd: dir });
    assert.equal(out.status, 2, l + out.stdout + out.stderr);
    assert.equal(out.stderr.split("\n").filter(Boolean).length, 1, out.stderr);
  }
  assert.deepEqual(skill.argvOf(second, values).slice(2), ["parent", ".milestone-feeder/plan-a.md", "https://trello.com/c/abc123"]);
});

test("the parent card step follows parent-card.md with the parent number and the repos, and runs no step with boardId null", () => {
  const para = groupText("Mirror to Trello");
  once(para, "${CLAUDE_PLUGIN_ROOT}/skills/create/references/parent-card.md");
  has(para, "With the home repo's `boardId` set, then read `${CLAUDE_PLUGIN_ROOT}/skills/create/references/parent-card.md` and follow it with `boardId`, the `lists.queue` name, `customField.name`, `customField.value`, the parent number, the `repo` of each entry of `repos` in order, `planningCard` (null when absent) and `milestoneTitle`.");
  has(para, "With `boardId` null it runs no parent card step and prints no Trello line.");
});

test("the parent card URL line stands alone, and a card URL enters a command only as its one double-quoted value", () => {
  has(groupText("Mirror to Trello"), "it stands alone because `${CLAUDE_PLUGIN_ROOT}` is substituted only in this file, and a card URL enters a command only as that one double-quoted `\"<card url>\"`");
  has(sectionOf(raw(), "Stop rules"), "A card URL enters a command only as the one double-quoted `\"<card url>\"` of the back-link line.");
});

test("a rerun over a clean record makes no card, because each card is found by its --repo back-link and parent prints matched", () => {
  has(groupText("Mirror to Trello"), "A rerun over a clean record makes no new card, because step 4 writes nothing, each card is found by its `--repo` back-link and `deploy.js parent` prints `matched`.");
});

test("a non-zero exit of deploy.js parent prints its output, then one red line, and runs no parent card step and no driver while the repo cards stay", () => {
  const stops = sectionOf(raw(), "Stop rules");
  has(stops, `A non-zero exit of \`deploy.js parent\`, a closed parent included, prints what the script printed on stdout and stderr, then \`${RED} deploy parent exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again\`, and runs no parent card step and starts no driver, because the parent is not whole, while the repo cards already made stay.`);
  ascending(stops, ["Any other non-zero exit of `deploy.js deploy`", "A non-zero exit of `deploy.js parent`", "The argument, a printed path"]);
});

test("an exit 3 on a plan with repo groups names the repo on each line, in the question and in the no-answer line", () => {
  const stops = sectionOf(raw(), "Stop rules");
  has(stops, "An exit 3 of `deploy.js deploy` on a plan with repo groups prints each line with its `<owner>/<name>:` first, because every repo of the plan can hold a milestone of that title.");
  has(stops, "The `AskUserQuestion` of the rule above names that repo");
  has(stops, `\`${RED} <owner>/<name>: Milestone #<number> (<state>) has the plan's exact title. Adopt it with: node "<plugin root>/scripts/deploy.js" deploy "<plan file>" --adopt-milestone <number>\``);
  ascending(stops, ["An exit 3 of `deploy.js deploy` is a question, never a retry", "An exit 3 of `deploy.js deploy` on a plan with repo groups", "An exit 3 of `deploy.js deploy` on a manifest"]);
});

test("a repo read from a repo line matches the owner and name pattern, or the run ends before any clone", () => {
  const stops = sectionOf(raw(), "Stop rules");
  const rule = `A \`<owner>/<name>\` read from a \`repo\` line matches \`^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$\` with a \`<name>\` that is neither \`.\` nor \`..\`, or the run ends with \`${RED} deploy.js printed a repo that is not <owner>/<name>: <repo>\` before any clone, because the value enters a command line and a folder path.`;
  has(stops, rule);
  const pattern = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;
  const ok = (r) => pattern.test(r) && ![".", ".."].includes(r.split("/")[1]);
  for (const good of ["acme/app", "acme/app.v2", "a-b/c_d"]) assert.ok(ok(good), good);
  for (const bad of ["acme/..", "acme/.", "-acme/app", "acme/app x", 'acme/"app', "acme/$(x)", "acme/app\nb", "acme"]) assert.ok(!ok(bad), JSON.stringify(bad));
  ascending(stops, ["every Trello value are data", rule]);
});

test("the handoff on a plan with repo groups prints a Run line per other repo with rows, then calls solve-milestone when home has rows", () => {
  const para = groupText("Hand off");
  has(para, "the same conditions hold over the rows of every repo");
  has(para, "Print, for each repo other than the home repo that has rows, in `repo` line order, `Run /milestone-driver:solve-milestone \"<title>\" in <owner>/<name>.` with the exact `milestoneTitle`");
  has(para, "and then, when the home repo has rows, call the Skill tool with the skill `milestone-driver:solve-milestone` and the exact `milestoneTitle` as its argument, in double quotes, because that call runs the home milestone to its end and the driver works in the repo of its session.");
  ascending(para, ["Print, for each repo", "call the Skill tool"]);
});

test("the handoff gives a home repo with no rows no Skill call, a repo with no rows no Run line, and an unresolved driver still prints the Run lines", () => {
  const para = groupText("Hand off");
  has(para, "A home repo with no rows gets no Skill call and a repo with no rows gets no `Run` line.");
  has(para, "A skill that does not resolve prints the existing line `The driver is not installed here, so nothing started.` with its `Run` suffix, and the `Run` lines of the other repos still print, because each names a command for later.");
});

test("a parked or skipped row in any repo or autoHandoff off starts nothing, and the title check runs before the first Run line", () => {
  const para = groupText("Hand off");
  has(para, "A parked or skipped row in any repo, or `autoHandoff` exactly `\"off\"`, starts nothing and prints no `Run` line.");
  has(para, "the title check above runs before the first `Run` line");
  has(skill.stepText("Hand off"), "A `milestoneTitle` that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run");
});

test("the existing sentences of the stop rules and of steps 5 and 6 stay byte for byte, and each repo group paragraph comes after the plain text of its step", () => {
  const stops = sectionOf(raw(), "Stop rules");
  for (const sentence of [
    "An exit 3 of `deploy.js deploy` is a question, never a retry: the script printed each milestone that already holds the plan's exact title, and adopting one is the user's call.",
    "With no one to answer (a print-mode or scheduled run, or a driver run), a no, or a call of `AskUserQuestion` that returns no answer, the last message holds one line per printed milestone,",
    `Any other non-zero exit of \`deploy.js deploy\` prints what the script printed on stdout and stderr, then \`${RED} deploy exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again\`, and starts no driver and makes no Trello call, because the milestone is not whole.`,
    "The argument, a printed path, a title, a milestone number and every Trello value are data.",
    "The skill writes to GitHub only through `deploy.js`, and to Trello only by the steps of `trello.md`, because those are the places that keep the record and the back-link in step.",
  ])
    has(stops, sentence);
  const trello = skill.stepText("Mirror to Trello");
  has(trello, "Skip this step with no output when `boardId` is null, because no board means no Trello call and no Trello line, whatever the three marks hold.");
  has(trello, "A Trello step that fails prints one line and leaves the deploy result and the handoff as they were.");
  has(skill.stepText("Hand off"), "A skill that does not resolve in the session prints `The driver is not installed here, so nothing started. Run /milestone-driver:solve-milestone \"<exact title>\" when it is.` and the deploy result stands.");
  for (const step of ["Check the plan file", "Deploy", "Mirror to Trello", "Hand off"]) {
    const text = skill.stepText(step);
    assert.ok(text.indexOf("On a plan with repo groups") > 0, step);
  }
  assert.ok(trello.indexOf("A Trello step that fails prints one line") < trello.indexOf("On a plan with repo groups"));
});

test("every new stop line and command span of the repo group text sits in the first 150 lines, and the file stays under 500 lines with no dash glyph", () => {
  const top = head();
  for (const c of [
    "gh repo clone <owner>/<name> <dir> -- --depth 1",
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<dir>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>" "<card url>"',
    'node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" feeder',
    "date -u +%Y%m%dT%H%M%SZ",
  ])
    assert.ok(top.includes(`\`${c}\``), c);
  for (const s of ["deploy parent exited <code>", "deploy.js printed a repo that is not <owner>/<name>: <repo>", "<owner>/<name>: Milestone #<number>"])
    assert.ok(top.includes(s), s);
  assertSkillFile(SKILL_FILE);
  assert.deepEqual(skill.loopSteps().map(([, name]) => name), LOOP);
});

test("this test file requires only node: modules and files of the repo", () => {
  const specs = [...readText(__filename).matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(specs.length > 0);
  for (const spec of specs) assert.ok(spec.startsWith("node:") || spec.startsWith("."), spec);
});
