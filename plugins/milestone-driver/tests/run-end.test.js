"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { spansOf, readText, runLine } = require("../../../tests/helpers/skill-lines.js");

const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const DIR = path.join(PLUGIN, "skills", "solve-milestone");
const RUN_END = readText(path.join(DIR, "references", "run-end.md"));
const SKILL = readText(path.join(DIR, "SKILL.md"));
const contract = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "contracts", name), "utf8"));

const VIEW = `gh issue view "<n>" --json state,labels --jq '{state, labels: [.labels[].name]}'`;
const LIST = "gh label list --limit 1000 --json name";
const ADD = 'gh issue edit "<n>" --add-label "in progress"';
const at = (line) => spansOf(RUN_END).indexOf(line);

test("run-end.md sits in references/ beside close-out.md, and SKILL.md names it by that path in row 16 and in step 16", () => {
  assert.ok(fs.existsSync(path.join(DIR, "references", "close-out.md")));
  assert.ok(!fs.existsSync(path.join(DIR, "run-end.md")), "run-end.md is not beside SKILL.md");
  const row = SKILL.split("\n").find((l) => l.startsWith("| 16 |"));
  assert.ok(row.includes("`${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-end.md`"), row);
  const step = SKILL.slice(SKILL.indexOf("### Step 16\n"), SKILL.indexOf("### Step 17\n"));
  assert.ok(step.includes("${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-end.md"), step);
  assert.match(step, /Read tool/);
});

test("the create line carries the bytes of the in progress entry of labels.json, and a label is created only when missing and never edited", () => {
  const label = contract("labels.json").find((l) => l.name === "in progress");
  assert.ok(label);
  const create = `gh label create "in progress" --color "${label.color}" --description "${label.description}"`;
  assert.equal(create, 'gh label create "in progress" --color "1D76DB" --description "Branch open with partial or parked work; not yet done"');
  const spans = spansOf(RUN_END);
  assert.deepEqual(spans.filter((s) => s.startsWith("gh label ")), [LIST, create]);
  assert.match(RUN_END, /When no name equals `in progress` ignoring case, create it once, with a plain create and no edit, because a label is never edited:/);
  assert.match(RUN_END, /A repo that kept the 1\.x label gets no `gh label create` call, because its name matches ignoring case\./);
  assert.ok(!RUN_END.includes("gh label edit"));
});

test("the labels are read once, and only when an issue needs the label", () => {
  assert.equal(spansOf(RUN_END).filter((s) => s === LIST).length, 1);
  assert.match(RUN_END, /Only when an issue needs the label, read the labels once:/);
  assert.ok(at(VIEW) < at(LIST) && at(LIST) < at(ADD), "view, then list, then add");
  assert.ok(at(LIST) < spansOf(RUN_END).findIndex((s) => s.startsWith("gh label create")), "list, then create");
});

test("each issue of unmerged or of the step 7 task item is read once with the view line, and an issue that is OPEN and lacks the label gets the add line", () => {
  assert.equal(spansOf(RUN_END).filter((s) => s === VIEW).length, 1);
  assert.equal(spansOf(RUN_END).filter((s) => s === ADD).length, 1);
  assert.match(RUN_END, /`unmerged` of the `clean` line or in the `unmerged work:` text of the task item of step 7, each issue once/);
  assert.match(RUN_END, /An issue that the view line reports `OPEN` with no label equal to `in progress` ignoring case gets the add line below\./);
});

test("a failed clean prints no unmerged, so the task item alone names the issues", () => {
  assert.match(RUN_END, /A `clean` that failed printed no `unmerged`, so the task item alone names them\./);
});

test("a closed issue is skipped, and an open issue that has the label gets no list, create or edit call", () => {
  assert.match(RUN_END, /A `CLOSED` issue is skipped, because a squash-merged issue's commits stay in the range and the close-out closed it\./);
  assert.match(RUN_END, /An `OPEN` issue that already has the label gets no list, create or edit call\./);
});

test("with unmerged equal to [] and no unmerged work text the file makes no gh call and prints nothing", () => {
  assert.match(RUN_END, /With `unmerged` equal to `\[\]` and no `unmerged work:` text, the labels make no `gh` call and print nothing, and the cost record below still runs\./);
});

test("a failed call prints the board line for the issue it was for and the run goes on with the rest of step 16 and step 17", () => {
  assert.ok(RUN_END.includes("`Label skipped: #<n> in progress: <error>`"));
  assert.match(RUN_END, /A failed view, list, create or edit call prints `Label skipped: #<n> in progress: <error>` for the issue the call was for, and the run goes on to the rest of step 16 and step 17, because a label gates nothing\./);
  assert.match(RUN_END, /`<error>` is the first line of the error of the call\./);
});

test("the labels part holds only gh lines, names no script path and uses only placeholders it defines, and the one script line is the cost line below it", () => {
  const spans = spansOf(RUN_END);
  const shell = spans.filter((s) => /^(node|git|gh) /.test(s));
  assert.deepEqual(shell.filter((s) => !s.startsWith("gh ")), [COST]);
  assert.ok(shell.filter((s) => s.startsWith("gh ")).length > 0);
  const labels = RUN_END.slice(0, RUN_END.indexOf("\n## Cost record\n"));
  assert.ok(labels.length > 0 && !labels.includes("CLAUDE_PLUGIN_ROOT"));
  assert.ok(!/scripts\/|\.js\b/.test(labels));
  for (const line of shell.filter((s) => s.startsWith("gh "))) for (const [, name] of line.matchAll(/<([^<>]+)>/g)) assert.equal(name, "n", line);
  assert.ok(!shell.some((s) => /--body|--input/.test(s)), "no text enters a command line");
});

const COST = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/cost.js" --repo "<root>" --run "<run branch>" --since "<since>"';
const COST_SECTION = RUN_END.slice(RUN_END.indexOf("\n## Cost record\n"));

test("the cost record runs cost.js once, after the clean line of step 16 and after the label calls, with <since> read from the step 1 task item", () => {
  assert.ok(RUN_END.includes("\n## Cost record\n"));
  assert.equal(spansOf(RUN_END).filter((s) => s === COST).length, 1);
  assert.ok(at(COST) > at(ADD) && at(COST) > at(LIST), "the cost line follows the label calls");
  assert.ok(RUN_END.indexOf(`\`${COST}\``) > RUN_END.indexOf(`\`${ADD}\``));
  for (const s of [
    "It runs after the `clean` line of step 16 and after the label calls above",
    "`<run branch>` is the `runBranch` that `state` printed",
    "`<since>` is the value after `since:` in the text of the step 1 task item",
  ]) assert.ok(COST_SECTION.includes(s), s);
});

test("with no run branch or no start time the cost record runs no cost.js line and prints its skip line, the run branch first", () => {
  const branch = "With no run branch from `state`, run no `cost.js` line and print `Cost record skipped: no run branch`.";
  const since = "With no `since` in the step 1 task item, which is the case for a run that began under an earlier driver version, run no `cost.js` line and print `Cost record skipped: no start time`.";
  assert.ok(COST_SECTION.includes(branch), branch);
  assert.ok(COST_SECTION.includes(since), since);
  assert.ok(COST_SECTION.indexOf(branch) < COST_SECTION.indexOf(since));
  assert.ok(COST_SECTION.indexOf(since) < COST_SECTION.indexOf(`\`${COST}\``));
});

test("a record prints one of the two Cost lines by unpriced, with two decimals and the price date of prices.json, then Unpriced only for a non-empty list, and any other exit prints the skip line and goes on", () => {
  const full = "Cost: $<totalUsd> at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>";
  const partial = "Cost: $<totalUsd> (partial) at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>";
  const unpriced = "Unpriced: <models>";
  assert.deepEqual(spansOf(COST_SECTION).filter((s) => /^(Cost|Unpriced)/.test(s)), [full, partial, unpriced]);
  for (const [condition, line] of [
    ["Print the line below only when `unpriced` is empty:", full],
    ["Print the line below only when `unpriced` is not empty, because its total leaves a message out and would otherwise read as complete:", partial],
    ["Print the line below only when `unpriced` is not empty, with `<models>` the names joined by `, `, after the partial cost line, because it names what is missing:", unpriced],
  ]) assert.ok(COST_SECTION.includes(`${condition}\n\n\`${line}\``), condition);
  for (const s of [
    "Print exactly one of the two `Cost:` lines below, with `<totalUsd>` and `<mainUsd>` at two decimals",
    "`<asOf>` is `asOf` of `${CLAUDE_PLUGIN_ROOT}/contracts/prices.json`",
    "`unpriced` alone chooses the line and `totalUsd` never does",
    "An exit other than 0 prints `Cost record skipped: <line>`, where `<line>` is its `stop`, `error` or stderr text folded to one line, and the run goes on to step 17, because the record gates nothing.",
  ]) assert.ok(COST_SECTION.includes(s), s);
  const prices = JSON.parse(fs.readFileSync(path.join(PLUGIN, "contracts", "prices.json"), "utf8"));
  assert.match(prices.asOf, /^\d{4}-\d{2}-\d{2}$/);
});

test("the cost line passes only flags cost.js knows and stands in the form its record mode reads", () => {
  const values = { root: ROOT, "run branch": "milestone-1-x", since: "2026-12-03T10:00:00Z" };
  const out = runLine(`${COST} --zzz`, values, { cwd: ROOT, env: process.env, pluginRoot: PLUGIN });
  assert.notEqual(out.status, 0);
  assert.match(out.stdout + out.stderr, /unknown (flag|argument) --zzz/);
  assert.ok(fs.readFileSync(path.join(PLUGIN, "scripts", "cost.js"), "utf8").includes('const FLAGS = ["repo", "run", "since", "shipped"];'));
});

test("the cost line appends --shipped only for a run that began with no folded issue and shipped a counted issue, in its own span", () => {
  const flag = '`--shipped "<shipped>"`';
  for (const s of [
    'Append `--shipped "<shipped>"` after `--since "<since>"` only when the text of the step 1 task item holds `folded: none` and `<shipped>` matches `^[1-9][0-9]*$`, because a run that began with no folded issue holds the whole cost of its issues, so the record shows the cost per issue.',
    "`<shipped>` is the count of the issues that step 1 of `close-out.md` lists as shipped, each once and without an issue it lists as outside this run, because `<n>` above is an issue number and not a count",
    "A run that shipped nothing, ended before the close-out, or whose close-out listed no shipped issue appends no `--shipped`, so its record has no `shipped` key. ",
    "so each appends no `--shipped`, because it holds only part of the cost.",
    "A run whose first `brief` of step 3 listed a folded issue wrote no `folded: none`, and neither did a run that entered at step 8, 10 or 15, which ran no step 3, or one that began under an earlier driver version",
  ]) assert.ok(COST_SECTION.includes(s), s);
  assert.ok(COST_SECTION.includes(flag), "--shipped stands in its own inline code span");
  assert.ok(COST_SECTION.indexOf(flag) > COST_SECTION.indexOf(`\`${COST}\``));
  assert.ok(!spansOf(RUN_END).some((s) => s.includes("--shipped")), "no script line carries --shipped, so the cost line is the one cost.js line");
  assert.equal(spansOf(RUN_END).filter((s) => s.includes("cost.js")).length, 1);
});

const jqFound = spawnSync("jq", ["--version"], { encoding: "utf8" }).status === 0;

test("the view line's jq prints the state and the label names", { skip: !jqFound && "jq is not installed" }, () => {
  const filter = /--jq '([^']+)'/.exec(VIEW)[1];
  const input = JSON.stringify({ state: "OPEN", labels: [{ name: "ui" }, { name: "In Progress" }], title: "x" });
  const out = spawnSync("jq", ["-c", filter], { input, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), '{"state":"OPEN","labels":["ui","In Progress"]}');
});

test("the label is not a park label: DECIDING is unchanged and step 5, triage and brief name no in progress text", () => {
  const state = readText(path.join(PLUGIN, "scripts", "engine", "state.js"));
  assert.ok(state.includes('const DECIDING = new Set(["needs decision", "needs design", "blocked"]);'));
  const stepFive = SKILL.slice(SKILL.indexOf("### Step 5\n"), SKILL.indexOf("### Step 6\n"));
  assert.ok(!stepFive.includes("in progress"));
  assert.ok(!readText(path.join(PLUGIN, "skills", "triage", "SKILL.md")).includes("in progress"));
  assert.match(RUN_END, /The label is no park label, so a labeled issue builds on the next run\./);
});

test("the README names the label, that step 16 adds it to an open issue with unmerged work and that the close-out removes it when the issue ships", () => {
  const readme = readText(path.join(PLUGIN, "README.md"));
  assert.match(readme, /Step 16 adds the label `in progress` to an open issue with unmerged work, and the close-out removes it when the issue ships\./);
});
