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
const PARENT_CARD_FILE = path.join(PLUGIN, "skills", "create", "references", "parent-card.md");
const README_FILE = path.join(PLUGIN, "README.md");
const DESCRIPTION_OPENING = "This skill should be used when the user types /milestone-feeder:create or asks to deploy the approved plan.";
const TOOLS_FILE = path.join(PLUGIN, "skills", "create", "references", "trello-tools.md");
const MARKS = ["labels"];
// What step 1 of SKILL.md keeps and step 5 hands on: the retired customField is in neither.
const HANDS = ["boardId", "lists.queue", "labels"];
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

test("SKILL.md, trello.md and parent-card.md hold no BOM, no CR, no dash glyph and end in a newline; SKILL.md is under 500 lines and the two others under 60", () => {
  assertSkillFile(SKILL_FILE);
  for (const file of [TRELLO_FILE, PARENT_CARD_FILE]) {
    assertSkillFile(file, { maxLines: 60 });
    assert.ok(!readText(file).includes("${CLAUDE_PLUGIN_ROOT}"), "a supporting file names no variable a shell does not hold");
  }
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
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" outline "<plan file>"',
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
  assert.ok(stops.includes("A card URL enters a command only as the one double-quoted `\"<card url>\"` of the back-link line and of the `parent` line."));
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
  for (const key of HANDS) assert.ok(trello.includes(`\`${key}\``), `step 5 hands ${key} to the Trello steps`);
  has(trello, "`boardId`, the `lists.queue` name, `labels`, `milestoneTitle` and one `<n>` and `<issue title>` pair per row of step 4 that has a number, in plan order");
  assert.ok(trello.includes("whatever labels holds"));
  assert.ok(!trello.includes("whatever the three marks hold"));
  const read = skill.stepText("Read the config");
  for (const key of HANDS) assert.ok(read.includes(`\`${key}\``), `step 1 keeps ${key}`);
  has(read, "Keep `autoHandoff` and `integrations.trello` (its `boardId`, null when absent, `lists.queue` and `labels`, empty when absent).");
  for (const [name, text] of [["SKILL.md", raw()], ["trello.md", readText(TRELLO_FILE)]]) {
    assert.ok(!text.includes("customField"), `${name} holds no customField string`);
    assert.ok(!text.includes("mcp__trello__"), `${name} holds no mcp__trello__ string`);
    assert.ok(!text.includes("get_health"), `${name} names no get_health`);
  }
});

// The text of the Steps section of trello.md, so a mention in the intro or in Failure never counts as a call.
const trelloSteps = () => {
  const text = readText(TRELLO_FILE);
  return text.slice(text.indexOf("## Steps"));
};

// The text of one numbered step of trello.md, from its bold name to the next step.
function trelloStep(n) {
  const chunk = trelloSteps()
    .split(/^(?=\d+\. \*\*)/m)
    .find((c) => c.startsWith(`${n}. **`));
  assert.ok(chunk, `step ${n} of trello.md`);
  return chunk;
}

test("trello.md calls the official tools in the order of steps 1 to 6, each as the prefix <p> and letters, and only tools of the call table", () => {
  const steps = trelloSteps();
  ascending(steps, [
    "1. **Probe.**",
    "ends in `__trelloReadList`",
    "2. **Find the list.**",
    "`<p>trelloReadBoard` `get`",
    "`<p>trelloReadBoard` `list`",
    "`<p>trelloReadList` `list_by_board`",
    "3. **Resolve the marks.**",
    "`<p>trelloReadBoard` `list_labels`",
    "4. **Find the card.**",
    "`<p>trelloReadCard` `get`",
    "`<p>trelloReadCard` `list_by_list`",
    "`<p>trelloWriteCard` `create`",
    "`attach_label`",
    "5. **Fill the checklist.**",
    "`<p>trelloReadChecklist` `list_by_card`",
    "`<p>trelloWriteChecklist` `create`",
    "`<p>trelloWriteChecklist` `add_item`",
    "6. **Write the back-link.**",
  ]);
  const table = readText(TOOLS_FILE);
  const tableTools = new Set([...table.matchAll(/`<p>([A-Za-z]+)`/g)].map((m) => m[1]));
  const used = [...readText(TRELLO_FILE).matchAll(/<p>([A-Za-z]*)/g)].map((m) => m[1]).filter(Boolean);
  assert.ok(used.length > 0);
  for (const tool of used) {
    assert.match(tool, /^trello(Read|Write)[A-Za-z]+$/, tool);
    assert.ok(tableTools.has(tool), `${tool} is a tool of trello-tools.md`);
  }
  assert.ok(!/trello[A-Z][A-Za-z]*/.test(readText(TRELLO_FILE).replace(/<p>[A-Za-z]+/g, "").replace(/__trelloReadList/, "").replace(/`trelloReadList`/, "")), "no tool is named without the prefix");
  has(readText(TRELLO_FILE), "Each step calls the official tool of the table in `<plugin root>/skills/create/references/trello-tools.md`, beside this file, and no other Trello tool is called");
});

test("trello.md tells the agent to read trello-tools.md before step 1, and its board-list row names the array of boards, the board id and the paging field", () => {
  const text = readText(TRELLO_FILE);
  has(text, "Read `trello-tools.md` beside this file with the Read tool before step 1, because the table holds the arguments of every call.");
  assert.ok(text.indexOf("Read `trello-tools.md` beside this file") < text.indexOf("## Steps"), "the read comes before step 1");
  const row = readText(TOOLS_FILE).split("\n").find((l) => l.includes("`<p>trelloReadBoard` `list` |"));
  assert.ok(row, "the board-list row");
  assert.ok(row.includes("`cards.nodes[]` holds the boards"), "the array is named as the one that holds boards");
  assert.ok(row.includes("`.id`") && row.includes("`pageInfo`"), "the board id and the paging field are named");
});

test("step 4 compares the board.id of a back-linked card with the board ARI of step 2 and stops with one line when they differ", () => {
  const s4 = trelloStep(4);
  has(s4, "The card counts only when its `board.id` equals the board ARI of step 2, and a card of another board prints `Trello: card skipped: the back-linked card is not on board <boardId>` and stops");
  has(s4, "Trello: card skipped: the back-linked card is not on board <boardId>");
  ascending(s4, ["`<p>trelloReadCard` `get`", "its `board.id` equals the board ARI of step 2", "Trello: card skipped: the back-linked card is not on board <boardId>", "is not marked for this project"]);
});

test("step 1 makes no call, finds the server by a tool that ends in __trelloReadList and prints the one line when there is none", () => {
  const s1 = trelloStep(1);
  has(s1, "The server is present when the session has a tool whose name ends in `__trelloReadList`, because the consumer picks the server's name (`trello-official`, a claude.ai connector name, or `trello`). The prefix `<p>` is that tool name with `trelloReadList` removed.");
  has(s1, "Trello: the official Trello MCP server is not connected, so no Trello step ran");
  has(s1, "Make no call");
  assert.ok(!/`<p>trello/.test(s1), "step 1 calls no tool");
});

test("step 2 resolves boardId to the board ARI once, stops on an unknown board before any list search and finds the queue list by its exact name", () => {
  const s2 = trelloStep(2);
  has(s2, "It is resolved to the board ARI once per run: an 8-character short link through `<p>trelloReadBoard` `get` with `https://trello.com/b/<boardId>`, and a 24-character id through `<p>trelloReadBoard` `list` with `filter` `all`, taking the board whose `id` ends in `/<boardId>`.");
  has(s2, "Trello: find the list skipped: board <boardId> not found");
  has(s2, "no list search runs");
  has(s2, "through `<p>trelloReadList` `list_by_board`");
  has(s2, "whose name equals the `lists.queue` name exactly, with case counted");
  has(s2, 'Trello: no list named "<name>" on the board, so no card was made');
  has(s2, "The skill creates no list");
  ascending(s2, ["not found", "no list search runs", "`<p>trelloReadList` `list_by_board`"]);
});

test("the Trello steps are numbered in order and resolve the marks between the list and the card", () => {
  const steps = readText(TRELLO_FILE);
  const names = [...steps.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)];
  assert.deepEqual(
    names.map((m) => [Number(m[1]), m[2]]),
    ["Probe", "Find the list", "Resolve the marks", "Find the card", "Fill the checklist", "Write the back-link"].map((n, i) => [i + 1, n]),
  );
});

test("step 3 makes no call with labels empty, reads the board's labels once with list_labels and takes the one label of each configured name", () => {
  const s3 = trelloStep(3);
  has(s3, "With `labels` empty, make no call");
  has(s3, "with `labels` not empty, read the board's labels through `<p>trelloReadBoard` `list_labels`");
  has(s3, "Each configured name must equal the `name` of exactly one label, with case counted, and its `id` is that label's id.");
  has(s3, "A card is eligible when its labels hold every configured label id, and with no `labels` every card is eligible.");
  assert.equal(s3.split("<p>trello").length - 1, 1, "one call in step 3");
});

test("step 3 prints the selector line with its reason, stops with no card made and prints the error of a failed read", () => {
  const s3 = trelloStep(3);
  has(s3, "Trello: selector skipped: <reason>");
  has(s3, '<count> labels named "<name>"');
  has(s3, "`<count>` being 0 or the number found");
  has(s3, "a failed read prints the same line with the error of the failed call as the reason");
  has(s3, "and no card is made, because a card made without its labels is one the suite does not find again and the rerun would make a second");
  assert.ok(!s3.includes("custom"), "no custom field line");
});

test("step 4 reads a back-linked card with get on its short link, uses its id after, and stops on a card that is not eligible", () => {
  const s4 = trelloStep(4);
  has(s4, "Each card the steps start from a URL (the driver's back-link, the feeder's back-link in `trello.md` step 4 and `parent-card.md` step 2, and the `planningCard` URL in `parent-card.md` step 6) is read first with `<p>trelloReadCard` `get` and `cardIdOrUrl` `https://trello.com/c/<shortLink>`, and its `id` is used for every later call.");
  has(s4, "Trello: card skipped: the back-linked card is not marked for this project");
  has(s4, "and stop, because the back-link stays in the description and a new card would be made on every rerun");
  const backlink = s4.split("\n").find((l) => l.startsWith("   - Run the first `backlink` line"));
  assert.ok(backlink, "the back-link bullet of step 4");
  assert.ok(!backlink.includes("Parent: "), "the back-link rule reads no name");
  ascending(s4, ["Each card the steps start from a URL", "   - Run the first `backlink` line", "`<p>trelloReadCard` `list_by_list`"]);
});

test("step 4 skips every Parent: card before it searches the queue, reads each card of the title with get and takes the first eligible one", () => {
  const s4 = trelloStep(4);
  const skip = "skip every card whose name starts with `Parent: `, with case counted, before it searches";
  once(s4, skip);
  once(readText(TRELLO_FILE), skip);
  has(s4, "through the card-listing row of `trello-tools.md`");
  has(s4, "read each card named the milestone title in list order with `<p>trelloReadCard` `get` and take the first eligible one");
  has(s4, "so a card of another project with the same title is never reused");
  ascending(s4, ["`<p>trelloReadCard` `list_by_list`", skip, "read each card named the milestone title"]);
});

test("step 4 makes the card in the queue list with create, attaches each label once, prints a failed attach and changes no card it found", () => {
  const s4 = trelloStep(4);
  has(s4, "`<p>trelloWriteCard` `create` in the queue list, named the milestone title");
  has(s4, "then call `attach_label` once per configured label id, and with `labels` empty call no `attach_label`");
  has(s4, "A failed `attach_label` prints `Trello: label skipped: <error>`, steps 5 and 6 run, and then it prints `Trello: add label \"<name>\" to the card by hand`, because the back-link is what stops a second card.");
  has(s4, "A card that this step found is not changed, so a second run of the skill calls no `<p>trelloWriteCard` `create` and no `attach_label`.");
  ascending(s4, ["`<p>trelloWriteCard` `create`", "`attach_label` once per configured label id", "Trello: label skipped: <error>"]);
});

test("step 5 reads the Issues checklist with list_by_card, makes it when absent and adds each missing line at the bottom without touching a state", () => {
  const s5 = trelloStep(5);
  has(s5, "through `<p>trelloReadChecklist` `list_by_card` with the card's ARI `id`");
  has(s5, "make it with `<p>trelloWriteChecklist` `create` when it is absent");
  has(s5, "through `<p>trelloWriteChecklist` `add_item` with `pos: \"bottom\"`, in plan order");
  has(s5, "each line `#<n> - <issue title>` that is not already on it word for word");
  has(s5, "so a second run of the skill adds none");
  has(s5, "A checklist item is complete when its `state` is `complete`, Trello's check-item state value.");
  has(s5, "Step 5 never changes a checklist item's `state`.");
  for (const call of ["update_item", "delete", "remove"]) assert.ok(!s5.includes(call), `no ${call}`);
  const contract = JSON.parse(readText(path.join(PLUGIN, "contracts", "trello.json")));
  assert.equal(contract.checklistName, "Issues");
  assert.equal(contract.checklistItem, "#<n> - <issue title>");
  has(s5, "`checklistName` of `<plugin root>/contracts/trello.json`, `Issues`");
  has(s5, "`checklistItem` of that file with `<n>` and `<issue title>` filled, `#<n> - <issue title>`");
});

test("step 6 writes the back-link as it did and a card with no URL prints its line", () => {
  const s6 = trelloStep(6);
  has(s6, "Run the second `backlink` line of the skill with it.");
  has(s6, "Trello: the card has no URL, so no back-link was written");
  has(s6, "writes nothing when one is already the final line, so a second `create` leaves it as it is");
});

test("every list read pages to the end, and the failure rules keep Trello optional with one line per failed step", () => {
  const text = readText(TRELLO_FILE);
  has(text, "Every list action pages until `pageInfo.hasNextPage` or `hasMore` is false, because pages hold 25 items by default");
  has(text, "`list_by_board`, `list_labels`, `list_by_card` and the card listing of step 4");
  const failure = sectionOf(text, "Failure");
  has(failure, "Each failed step prints one line, `Trello: <step> skipped: <error>`, and ends the remaining steps, because a Trello failure never changes the deploy result or the handoff.");
  has(failure, "The failed `attach_label` call of step 4 is the one failure that does not end the remaining steps");
  has(failure, "Trello stays optional and never a gate");
  has(failure, "no call creates a list, and no call creates a label");
  assert.ok(!/[–—]/.test(text));
});

test("trello.md keeps the bytes of the back-link, the checklist name and the item form, and holds under 60 lines", () => {
  const text = readText(TRELLO_FILE);
  assert.ok(text.split("\n").length - 1 < 60);
  assert.equal(JSON.parse(readText(path.join(PLUGIN, "contracts", "trello.json"))).backLink, "<!-- trello: <card-url> -->");
  assert.ok(!text.includes("<!-- trello:"), "the back-link line is written by deploy.js, never by a step");
});

test("the README Trello paragraph and key row state the one mark key and the every-mark rule, and name no custom field or server version", () => {
  const readme = readText(README_FILE);
  const para = readme.split("\n").find((l) => l.startsWith("With `integrations.trello.boardId` set, `create`"));
  assert.ok(para, "the Trello paragraph");
  for (const key of MARKS) assert.ok(para.includes(`\`integrations.trello.${key}\``), key);
  has(para, "A card must carry every mark to be used");
  has(para, "A missing label is never created");
  has(para, "A card that already exists is marked by its owner on the board before the key is set");
  assert.ok(!para.includes("customField"), "the paragraph names no custom field");
  assert.ok(!para.includes("1.8.1"), "the paragraph names no server version");
  const row = readme.split("\n").find((l) => l.startsWith("| `integrations.trello` |"));
  assert.ok(row, "the key row");
  for (const name of ["`boardId`", "`lists.queue`", "`labels`"]) assert.ok(row.includes(name), name);
  assert.ok(!row.includes("customField"), "the key row names no custom field");
});

test("the plugin root is stated as CLAUDE_PLUGIN_ROOT for the printed adopt command, for trello.md and for parent-card.md", () => {
  const sentence =
    "`<plugin root>` in the printed command of an exit 3 line and in `trello.md` and `parent-card.md` is `${CLAUDE_PLUGIN_ROOT}`, which the skill puts in its place, because only this file is substituted.";
  assert.equal(raw().split(sentence).length - 1, 1);
  assert.ok(sectionOf(raw(), "Stop rules").includes(sentence));
  assert.ok(readText(PARENT_CARD_FILE).includes('node "<plugin root>/scripts/deploy.js" parent-card "<plan file>"'), "parent-card.md names the script by <plugin root>, as roadmap.md does");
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

const OUTLINE_LINE = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" outline "<plan file>"';

test("the outline line prints a rendered plan's block with exit 0, one block per repo of a plan with repo groups, and stops on a file that is not a plan with one stderr line", () => {
  const dir = temp("create-outline-");
  plan(dir, "plan-a.md");
  groupedPlan(dir, "plan-g.md");
  fs.writeFileSync(path.join(dir, ".milestone-feeder", "plan-bad.md"), "not a plan\n");
  const line = skill.stepLine((s) => s.includes("plan-file.js"), "the outline line", "Hand off");
  assert.equal(line, OUTLINE_LINE);
  const run = (name) => skill.runLine(line, { "plan file": `.milestone-feeder/${name}` }, { cwd: dir });

  const ok = run("plan-a.md");
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.ok(ok.stdout.split("\n").includes("Total issues: 1"), ok.stdout);
  assert.ok(!ok.stdout.includes("v1 - Test milestone"), "a plain plan prints its block with no title line");

  const grouped = run("plan-g.md");
  assert.equal(grouped.status, 0, grouped.stdout + grouped.stderr);
  const lines = grouped.stdout.split("\n");
  assert.ok(lines.includes("acme/api") && lines.includes("acme/app"), "each block sits under its <owner>/<name>");
  assert.equal(lines.filter((l) => l === "Total issues: 1").length, 2, grouped.stdout);
  for (const out of [ok, grouped]) assert.ok(out.stdout.split("\n").every((l) => !l.startsWith(RED)), "no outline line starts with the red marker");

  const bad = run("plan-bad.md");
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.equal(bad.stderr.split("\n").filter(Boolean).length, 1, bad.stderr);
  assert.equal(bad.stdout, "");
});

test("step 6 prints the outline after the deploy, after any Run line and right before the Skill call, and in the last message when no Skill call is made", () => {
  const paragraphs = skill.stepText("Hand off").split("\n\n");
  const [first, command, second, handoff] = paragraphs;
  assert.ok(first.startsWith("6. **Hand off.** Run the line below after every deploy that exited 0 and print its lines as they are"), "the outline paragraph comes first");
  assert.equal(command.trim(), `\`${OUTLINE_LINE}\``);
  assert.ok(handoff.startsWith("   The handoff runs only when the deploy exited 0,"), "the handoff conditions stay as they were");
  has(first, "because every other exit of `deploy.js deploy` is a stop rule that ends the run before this step");
  has(first, "The block is printed also when the same turn starts the driver, because a driver run that ends before `build` prints no board.");
  has(first, "It is printed after any `Run` line and immediately before the Skill call of the handoff, because text before a later tool call is not the last message.");
  has(first, 'When no Skill call is made (a parked or skipped row, `autoHandoff` exactly `"off"`, or a home repo with no rows), the block is printed in the last message');
  has(first, "and when the title check below ends the run it is printed above that 🔴 line, which stays the last message.");
  assert.ok(!first.includes("On a plan with repo groups") && !second.includes("On a plan with repo groups"), "the repo group tests read from that phrase to the end of the step");
  ascending(skill.stepText("Hand off"), ["outline", "The handoff runs only when the deploy exited 0", "On a plan with repo groups"]);
});

test("step 6 runs the outline line once for a plan with repo groups and once per milestone line of a manifest, under the title that the parse line reads", () => {
  const second = skill.stepText("Hand off").split("\n\n")[2];
  has(second, "A plan with repo groups runs the line once, because the script prints one block per repo under its `<owner>/<name>`, and a plain plan prints its block with no title line.");
  has(second, "On a manifest the line runs once per `milestone` line of step 4, in that order, with that line's plan file, and each block is printed under the `milestoneTitle` of that plan file on its own line, read with the `parse` line of step 3, folded to one line and stripped of a leading 🔴");
  const parse = skill.stepLine((s) => s.includes("plan-file.js") && s.includes(" parse "), "the parse line", "Check the plan file");
  assert.equal(parse, 'node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"');
  has(skill.stepText("Check the plan file"), "A manifest skips this step");
});

test("step 6 states the skipped line once, with no red marker, the first stderr line as its reason, and the handoff and the next manifest entry still running", () => {
  const text = skill.stepText("Hand off");
  once(raw(), "Summary skipped: <reason>");
  has(text, "A failure to make a block prints one line with no red marker, `Summary skipped: <reason>`, in the place of that block, and the run goes on, because a summary never gates a run.");
  has(text, "A non-zero exit of the outline line, or of the `parse` line that reads a manifest title, gives the first line of its stderr as `<reason>`, and the handoff and the next manifest entry still run.");
  has(text, "because no line of this step starts with that marker");
  assert.ok(!sectionOf(raw(), "Stop rules").includes("Summary skipped"), "the skipped line is no stop rule, so no red line carries it");
  for (const l of raw().split("\n")) if (l.includes("Summary skipped")) assert.ok(!l.startsWith(RED), l);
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
  has(para, "following `${CLAUDE_PLUGIN_ROOT}/skills/create/references/trello.md` with that repo's own `boardId`, `lists.queue`, `labels`, the `milestoneTitle` and the `<n>` and `<issue title>` pairs of that repo's rows, in plan order");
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
  has(para, "With the home repo's `boardId` set, then read `${CLAUDE_PLUGIN_ROOT}/skills/create/references/parent-card.md` and follow it with `boardId`, the `lists.queue` name, the parent number, the `repo` of each entry of `repos` in order, `planningCard` (null when absent) and `milestoneTitle`.");
  assert.ok(!para.includes("customField"), "parent-card.md gets no customField input");
  has(para, "With `boardId` null it runs no parent card step and prints no Trello line.");
});

test("the parent card URL line stands alone, and a card URL enters a command only as its one double-quoted value", () => {
  has(groupText("Mirror to Trello"), "it stands alone because `${CLAUDE_PLUGIN_ROOT}` is substituted only in this file, and a card URL enters a command only as that one double-quoted `\"<card url>\"`");
  has(sectionOf(raw(), "Stop rules"), "A card URL enters a command only as the one double-quoted `\"<card url>\"` of the back-link line and of the `parent` line.");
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
    "The skill writes to GitHub only through `deploy.js`, and to Trello only by the steps of `trello.md` and `parent-card.md`, because those are the places that keep the record and the back-link in step.",
  ])
    has(stops, sentence);
  const trello = skill.stepText("Mirror to Trello");
  has(trello, "Skip this step with no output when `boardId` is null, because no board means no Trello call and no Trello line, whatever labels holds.");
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

const PARENT_STEPS = ["Probe and find the list", "Find the card", "Resolve the marks", "Make the card", "Write the back-link", "Comment on the planning card"];
const parentCard = () => readText(PARENT_CARD_FILE);

// The text of one numbered step of parent-card.md, from its bold name to the next step.
function parentStep(n) {
  const chunk = parentCard()
    .split(/^(?=\d+\. \*\*)/m)
    .find((c) => c.startsWith(`${n}. **`));
  assert.ok(chunk, `step ${n} of parent-card.md`);
  return chunk;
}

test("parent-card.md holds the six steps in order and takes the inputs that step 5 of SKILL.md hands it, on the one plan file", () => {
  const text = parentCard();
  const names = [...text.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)];
  assert.deepEqual(
    names.map((m) => [Number(m[1]), m[2]]),
    PARENT_STEPS.map((n, i) => [i + 1, n]),
  );
  has(text, "The inputs are `boardId`, the `lists.queue` name (default `Queue`), the parent number, the `<name>` of each repo in `repo` line order, `planningCard` (null when absent) and `milestoneTitle`.");
  has(text, "and runs on the one `<plan file>` of the loop, because the labels and the table are per repo");
  has(text, "`<plugin root>` in a path below is the plugin root that `create` names when it sends you here");
  has(text, "The home repo's `labels` key is not applied, because the card's labels are one per repo");
  assert.ok(!text.includes("${CLAUDE_PLUGIN_ROOT}"));
});

test("parent-card.md takes <p> as trello.md does, calls only the tools of the call table in the order of the steps and holds no old server, health or custom field string", () => {
  const text = parentCard();
  has(text, "`<p>` in this file is the prefix of the session tool whose name ends in `__trelloReadList`, as step 1 of `trello.md` takes it.");
  has(text, "Each step calls the official tool of the table in `<plugin root>/skills/create/references/trello-tools.md`, and no other Trello tool is called, because the table holds the arguments the server accepts.");
  const steps = text.slice(text.indexOf("## Steps"));
  ascending(steps, [
    "1. **Probe and find the list.**",
    "2. **Find the card.**",
    "`<p>trelloReadCard` `get`",
    "`<p>trelloWriteCard` `update`",
    "3. **Resolve the marks.**",
    "`<p>trelloReadBoard` `list_labels`",
    "`<p>trelloWriteBoard` `create_label`",
    "4. **Make the card.**",
    "`<p>trelloWriteCard` `create`",
    "`attach_label`",
    "5. **Write the back-link.**",
    "6. **Comment on the planning card.**",
    "`<p>trelloReadCard` `get`",
    "`<p>trelloReadCard` `list_comments`",
    "`<p>trelloWriteCard` `add_comment`",
  ]);
  const table = readText(TOOLS_FILE);
  const tableTools = new Set([...table.matchAll(/`<p>([A-Za-z]+)`/g)].map((m) => m[1]));
  const used = new Set([...text.matchAll(/<p>([A-Za-z]+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), ["trelloReadBoard", "trelloReadCard", "trelloWriteBoard", "trelloWriteCard"]);
  for (const tool of used) assert.ok(tableTools.has(tool), `${tool} is a tool of trello-tools.md`);
  assert.ok(!/trello[A-Z][A-Za-z]*/.test(text.replace(/<p>[A-Za-z]+/g, "").replace(/__trelloReadList/, "")), "no tool is named without the prefix");
  for (const old of ["mcp__trello__", "get_health", "customField", "custom field", "custom-field", "get_lists", "get_board_labels", "add_card_to_list"]) {
    assert.ok(!text.toLowerCase().includes(old.toLowerCase()), `parent-card.md holds no ${old} string`);
  }
  has(text, "No call moves the card or creates a list, and the one create besides the card is a repo label of step 3, because the board's owner keeps its lists.");
  has(text, "Calls run in this order.");
});

test("every list action of parent-card.md pages to its end, and a card that starts from a URL is read first with get and its id used after", () => {
  const text = parentCard();
  has(text, "Every list action pages until `pageInfo.hasNextPage` or `hasMore` is false, because pages hold 25 items by default. (brief: Trello through the official server only, section 1 (Paging))");
  has(text, "Each card the steps start from a URL (the driver's back-link, the feeder's back-link in `trello.md` step 4 and `parent-card.md` step 2, and the `planningCard` URL in `parent-card.md` step 6) is read first with `<p>trelloReadCard` `get` and `cardIdOrUrl` `https://trello.com/c/<shortLink>`, and its `id` is used for every later call. (brief: Trello through the official server only, section 1 (Ids))");
  has(parentStep(3), "`list_labels`, paged");
  has(parentStep(6), "`list_comments`, paged");
  assert.ok(!text.includes("exactly 50"), "no rule on a read of 50 labels");
  assert.ok(!/\b50\b/.test(text), "no page size of 50");
});

test("any failing step of parent-card.md prints one Trello line and ends the rest, except the attach_label call, the color refusal and the description rewrite, and the deploy result and handoff stay as they were", () => {
  const failure = sectionOf(parentCard(), "Failure");
  has(failure, "Any step that fails prints one line, `Trello: <step> skipped: <error>`, and the remaining steps do not run, because a Trello failure never changes the deploy result or the handoff, which stay as they were.");
  has(failure, "Trello stays optional and never a gate: every failure prints one line and the run goes on.");
  has(failure, "Three failures do not end the remaining steps: the failed `attach_label` call of step 4, because the back-link is what stops a second card, the color refusal of step 3, because the card is made without that label, and the `Trello: description skipped: <error>` line of step 2, because step 6 needs only the URL of the card.");
  ascending(parentCard(), ["## Failure", "## Steps"]);
});

test("step 1 runs steps 1 and 2 of trello.md for the home board with no health call, keeps the board ARI and the queue list id and stops where they stop", () => {
  const s1 = parentStep(1);
  has(s1, "Run steps 1 and 2 of `<plugin root>/skills/create/references/trello.md` for the home board, which make no health call, and keep the board ARI and the queue list id.");
  has(s1, "Stop where they stop, so an absent official server prints the line step 1 of `trello.md` prints and no parent card is made.");
  has(trelloStep(1), "Trello: the official Trello MCP server is not connected, so no Trello step ran");
  has(trelloStep(2), 'Trello: no list named "<name>" on the board, so no card was made');
});

test("step 2 reads the parent body with gh, reads the back-linked card with get on its short link with no search, and lets any other final line run step 3", { skip }, () => {
  const s2 = parentStep(2);
  const line = skill.spansOf(s2).find((s) => s.startsWith("gh issue view"));
  assert.equal(line, 'gh issue view "<parent>" --json body --jq .body');
  const argv = ["issue", "view", "7", "--json", "body", "--jq", ".body"];
  const stub = newStub([{ match: argv, stdout: "Body.\n\n<!-- trello: https://trello.com/c/abc123 -->\n" }]);
  const out = skill.runLine(line, { parent: "7" }, { cwd: temp("create-parent-view-"), gh: stub });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(stub.argv(), [argv]);
  has(s2, "A failed `gh issue view` or card read prints `Trello: card skipped: <error>` and the later steps do not run.");
  has(s2, "A final line of the body that is the Trello back-link of `<plugin root>/contracts/trello.json` names the card, and `<shortLink>` is the segment after `/c/` of its URL.");
  has(s2, "Read the card with `<p>trelloReadCard` `get` and `cardIdOrUrl` `https://trello.com/c/<shortLink>`, and a card it finds is used with no search of the lists, because a person can move the card off the queue list and a search of that list would open a second one, and steps 3 to 5 make no call, so a rerun makes no second card.");
  has(s2, "A final line that is not a back-link, or an empty body, finds no card and step 3 runs.");
  has(s2, "The URL of the card that this step found or step 4 made is the parent card URL of the later steps.");
  assert.ok(!s2.includes("get_card"), "step 2 names no old tool");
  ascending(s2, ["`gh issue view", "`<p>trelloReadCard` `get`", "A final line that is not a back-link"]);
  assert.equal(JSON.parse(readText(path.join(PLUGIN, "contracts", "trello.json"))).backLink, "<!-- trello: <card-url> -->");
});

test("step 2 compares the board.id of the back-linked card with the board ARI of step 1 and stops with the card line when they differ", () => {
  const s2 = parentStep(2);
  has(s2, "The card counts only when its `board.id` equals the board ARI of step 1, and one that differs prints `Trello: card skipped: the back-linked card is not on board <boardId>` and the later steps do not run, because the card stays on the old board after `boardId` changes.");
  ascending(s2, ["`<p>trelloReadCard` `get`", "its `board.id` equals the board ARI of step 1", "A final line that is not a back-link"]);
});

test("step 2 rewrites the description of a card it found with the parent-card output through update, and a card step 4 made gets no update call", () => {
  const s2 = parentStep(2);
  const line = skill.spansOf(s2).find((s) => s.includes("parent-card \""));
  assert.equal(line, 'node "<plugin root>/scripts/deploy.js" parent-card "<plan file>"');
  has(s2, "A card that counts gets its description rewritten on every run");
  has(s2, "on exit 0 call `<p>trelloWriteCard` `update` with the card's `id` as `cardId` and the stdout as `desc`, and no other field, because the name, list and labels are the board owner's after the card is made.");
  has(s2, "A non-zero exit of the line, or a failed `update` call, prints `Trello: description skipped: <error>` and step 6 still runs.");
  has(s2, "A card made in step 4 gets no `update` call, because `create` already set its description in the same run.");
  ascending(s2, ["its `board.id` equals the board ARI of step 1", "`<p>trelloWriteCard` `update`", "Trello: description skipped: <error>", 'parent-card "<plan file>"']);
  assert.equal(parentCard().split("`<p>trelloWriteCard` `update`").length - 1, 1, "one update call");

  const row = readText(TOOLS_FILE).split("\n").find((l) => l.includes("`<p>trelloWriteCard` `update` |"));
  assert.ok(row, "the update row");
  assert.ok(row.includes("| `cardId`, `desc` |"), row);

  const dir = temp("create-parent-update-line-");
  plan(dir, "plan-a.md");
  const out = skill.runLine(line, { "plugin root": PLUGIN, "plan file": ".milestone-feeder/plan-a.md" }, { cwd: dir });
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stderr.split("\n").filter(Boolean).length, 1, out.stderr);
  assert.equal(out.stdout, "");
});

test("step 3 reads the labels with list_labels, takes the one label of each repo name and stops on a name of more than one label", () => {
  const s3 = parentStep(3);
  has(s3, "Read the board's labels with `<p>trelloReadBoard` `list_labels`, paged, with the board ARI as `boardId`. For each `<name>`, take the `id` of the label whose `name` equals `<name>`, with case counted, when exactly one does.");
  has(s3, "A label name, an id and everything the board returns enter only an MCP argument or a comparison, never a command line.");
  has(s3, 'A `<name>` that equals the `name` of more than one label prints `Trello: selector skipped: <count> labels named "<name>"` and no card is made, as `trello.md` step 3 treats a label name that does not resolve to one label.');
  has(s3, "Every read comes first, so a step that stops makes no label.");
});

test("step 3 creates a label with no color after the read, keeps its id, and a color refusal makes the card without it", () => {
  const s3 = parentStep(3);
  has(s3, "A `<name>` with no label on the board is created with `<p>trelloWriteBoard` `create_label` with `boardId` and `name` `<name>` and no `color`, after the label read has resolved, and the `id` it returns is kept.");
  has(s3, "No color is ever passed, because a colored label is not what the board owner chose. (brief: Trello through the official server only, section 2)");
  has(s3, 'When the server refuses the `create_label` call for a missing `color`, step 3 creates no label, prints `Trello: no label "<name>" on the board, so add it with no color`, and the card is made without that label.');
  has(s3, "A failed `list_labels` call, or a `create_label` call that fails for a reason other than the missing `color`, prints `Trello: selector skipped: <error>` and no card is made.");
  ascending(s3, ["`list_labels`", "`create_label`", "no `color`", "so add it with no color", "A failed `list_labels` call"]);
  assert.ok(!s3.includes('"null"'), "no color value is passed");
  assert.ok(!/`color` `/.test(s3), "no color argument is given a value");
});

test("step 4 makes the card named Parent: <title> in the queue list with create, then attaches each label id, and a failed parent-card line makes none", () => {
  const s4 = parentStep(4);
  const line = skill.spansOf(s4).find((s) => s.includes("parent-card"));
  assert.equal(line, 'node "<plugin root>/scripts/deploy.js" parent-card "<plan file>"');
  has(s4, "An exit other than 0 prints `Trello: card skipped: <error>` with the line it printed on stderr, and no card is made.");
  has(s4, "On exit 0 make the card in the queue list with `<p>trelloWriteCard` `create` with the queue list id as `listId`, `Parent: <title>` as `name` and the stdout of the script as `desc`, because the prefix keeps the card from matching a milestone title, then call `attach_label` once per label id in `## Repos` order with the card's `id` as `cardId` and the label id as `labelId`.");
  has(parentCard(), "`<title>` is `milestoneTitle`");
  has(s4, 'A failed `attach_label` call prints `Trello: label skipped: <error>`, runs step 5 and then prints `Trello: add label "<name>" to the card by hand`, because the back-link is what stops a second card.');
  assert.ok(!s4.includes("description"), "the create call takes desc");

  const dir = temp("create-parent-card-line-");
  plan(dir, "plan-a.md");
  const out = skill.runLine(line, { "plugin root": PLUGIN, "plan file": ".milestone-feeder/plan-a.md" }, { cwd: dir });
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stderr.split("\n").filter(Boolean).length, 1, out.stderr);
  assert.equal(out.stdout, "");
});

test("step 5 runs the parent line of SKILL.md that ends in the card URL, and a card with no URL or a failed run prints its line", () => {
  const s5 = parentStep(5);
  has(s5, 'run the `parent` line of step 5 of `SKILL.md` that ends in `"<card url>"` with it');
  has(s5, "A card with no URL prints `Trello: the card has no URL, so no back-link was written`, and a failed run prints `Trello: back-link skipped: <error>`.");
  const parentLine = spanIn("Mirror to Trello", 'deploy.js" parent "<plan file>" "<card url>"');
  assert.ok(parentLine.endsWith('"<card url>"'), parentLine);
  assert.ok(!parentCard().includes("deploy.js\" parent \""), "parent-card.md holds no command with the plugin variable of SKILL.md");
  const contract = JSON.parse(readText(path.join(PLUGIN, "contracts", "trello.json")));
  assert.deepEqual(contract, { backLink: "<!-- trello: <card-url> -->", checklistName: "Issues", checklistItem: "#<n> - <issue title>" });
});

test("step 6 reads the planning card's comments before it adds the one comment, and a missing planning card, a missing parent card URL or a failed call changes nothing else", () => {
  const text = parentCard();
  const s6 = parentStep(6);
  ascending(text, ['run the `parent` line of step 5 of `SKILL.md` that ends in `"<card url>"`', "6. **Comment on the planning card.**"]);
  ascending(s6, ["`<p>trelloReadCard` `get`", "`<p>trelloReadCard` `list_comments`", "`<p>trelloWriteCard` `add_comment`"]);
  assert.equal(s6.split("`<p>trelloWriteCard` `add_comment`").length - 1, 2, "the prefixed add_comment is named once in the id clause and once in the no-call clause");
  for (const tool of ["update_comment", "delete_comment"]) assert.ok(!text.includes(tool), tool);
  assert.ok(!/[–—]/.test(text), "no dash glyph");
  has(s6, "With `planningCard` null, or with no parent card URL because an earlier step ended on its printed line, make no call and print no line");
  has(s6, "Otherwise read the `planningCard` URL with `<p>trelloReadCard` `get`, and use its ARI `id` for `<p>trelloReadCard` `list_comments`, paged, as `cardIdOrUrl` and for `<p>trelloWriteCard` `add_comment`.");
  has(s6, "A comment whose text contains the parent card URL ends the step with no `<p>trelloWriteCard` `add_comment` call and no printed line, because a rerun finds the URL already there.");
  has(s6, "Otherwise call `add_comment` once with the planning card's `id` as `cardId` and `Parent card: <parent card url>` as `text`, because the comment is the planning card's link to the work");
  has(s6, "A failed `list_comments` or `add_comment` call prints `Trello: planning card comment skipped: <error>`, and a failed read is followed by no `add_comment` call, because a comment may already exist.");
  has(s6, "A failed read of the planning card prints the same line and ends the step.");
  has(s6, "The id, the URL and every comment text the board returns enter only an MCP argument or a comparison, never a command line.");
  has(skill.stepText("Check the plan file"), "`home` and `planningCard` (null when absent)");
  has(skill.stepText("Mirror to Trello"), "`planningCard` (null when absent) and `milestoneTitle`");
});

test("this test file requires only node: modules and files of the repo", () => {
  const specs = [...readText(__filename).matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(specs.length > 0);
  for (const spec of specs) assert.ok(spec.startsWith("node:") || spec.startsWith("."), spec);
});
