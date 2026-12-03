"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { spansOf, readText } = require("../../../tests/helpers/skill-lines.js");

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
  assert.match(RUN_END, /With `unmerged` equal to `\[\]` and no `unmerged work:` text, this file makes no `gh` call and prints nothing\./);
});

test("a failed call prints the board line for the issue it was for and the run goes on with the rest of step 16 and step 17", () => {
  assert.ok(RUN_END.includes("`Label skipped: #<n> in progress: <error>`"));
  assert.match(RUN_END, /A failed view, list, create or edit call prints `Label skipped: #<n> in progress: <error>` for the issue the call was for, and the run goes on to the rest of step 16 and step 17, because a label gates nothing\./);
  assert.match(RUN_END, /`<error>` is the first line of the error of the call\./);
});

test("the file holds only gh lines, names no script path and uses only placeholders it defines", () => {
  const spans = spansOf(RUN_END);
  assert.ok(spans.length > 0 && spans.every((s) => s.startsWith("gh ")), spans.join("\n"));
  assert.ok(!RUN_END.includes("CLAUDE_PLUGIN_ROOT"));
  assert.ok(!/scripts\/|\.js\b/.test(RUN_END));
  for (const line of spans) for (const [, name] of line.matchAll(/<([^<>]+)>/g)) assert.equal(name, "n", line);
  assert.ok(!spans.some((s) => /--body|--input/.test(s)), "no text enters a command line");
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
