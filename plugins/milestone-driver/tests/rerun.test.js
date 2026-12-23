"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PROFILE, GATE_JS, S, BR, recorder, setup, folder, sha, treeOf, read, gatesPath, writeFinish, go, gateAnswer } = require("./engine/ready-support.js");
const { execute } = require("../scripts/gate.js");

const PROBE = `const fs = require("node:fs");
const [name, ...rest] = process.argv.slice(2);
fs.appendFileSync("calls.jsonl", JSON.stringify([name, ...rest]) + "\\n");
process.exitCode = fs.existsSync("red-" + name) ? 1 : 0;
`;
const TESTS = ["tests/a.test.js", "tests/b.test.js"];
const FAILED = [TESTS[0]];

const run = (name) => `"${process.execPath}" probe.js ${name}`;

function put(w, rels) {
  for (const rel of rels) {
    S.writeFile(w.file(rel), `${Math.random()}\n`);
    w.git("add", "--", rel);
  }
  w.git("commit", "-m", `change ${rels.join(" ")}`);
}

function profile(w, extra = {}) {
  const config = { ...PROFILE, unitTestCmd: run("unit"), preflightCmd: run("preflight"), unitTestRerunCmd: `${run("rerun")} {files}`, ...extra };
  S.writeFile(path.join(w.root, ".milestone-config", "driver.json"), JSON.stringify(config));
}

const red = (w, name, on = true) => (on ? fs.writeFileSync(w.file(`red-${name}`), "") : fs.rmSync(w.file(`red-${name}`), { force: true }));

function calls(w) {
  const lines = read(w.file("calls.jsonl")).split("\n").filter((l) => l !== "");
  fs.writeFileSync(w.file("calls.jsonl"), "");
  return lines.map((l) => JSON.parse(l));
}

function answersFile(w, answers) {
  const file = path.join(folder(w), "answers-1.json");
  S.writeFile(file, JSON.stringify(answers));
  return file;
}
const named = (failedTests) => [{ id: "review-1", state: "fixed" }, { id: "gate-unit", state: "open", failedTests }];

async function gate(w, answers) {
  const extra = answers === undefined ? [] : ["--answers", answersFile(w, answers)];
  const r = await execute(["--run", BR, "--repo", w.root, ...extra]);
  assert.equal(r.stderr, "");
  const out = JSON.parse(r.stdout);
  const [unit, preflight] = out.gates;
  return { status: r.status, tree: out.tree, unit, preflight };
}

// A repo whose full gate run is red on the unit gate alone.
async function redRun(extra, { rels = TESTS } = {}) {
  const w = setup();
  fs.writeFileSync(w.file("probe.js"), PROBE);
  put(w, rels);
  profile(w, extra);
  red(w, "unit");
  const first = await gate(w);
  assert.equal(first.status, 1);
  assert.deepEqual(calls(w), [["unit"], ["preflight"]]);
  red(w, "unit", false);
  return { w, first };
}

const FULL = [["unit"], ["preflight"]];

async function assertFull(w, answers) {
  const next = await gate(w, answers);
  assert.deepEqual(calls(w), FULL);
  assert.equal(Object.hasOwn(next.unit, "rerunOf"), false);
}

test("after a red unit gate, a fix of documents alone reruns only the failed test files and keeps the passed gates", async () => {
  const { w, first } = await redRun();
  put(w, ["README.md", "CHANGELOG.md", "docs/guide.md", "tools/pkg/README.md", "tools/pkg/docs/a/b.txt"]);
  const next = await gate(w, named(FAILED));
  assert.equal(next.status, 0);
  assert.deepEqual(calls(w), [["rerun", ...FAILED]]);
  assert.equal(next.unit.status, "pass");
  assert.equal(next.unit.rerunOf, first.tree);
  assert.equal(next.unit.command, `${run("rerun")} ${FAILED[0]}`);
  assert.deepEqual(next.preflight, first.preflight);
  assert.equal(next.tree, treeOf(w));
});

test("a fix that changes anything but a document runs the full suite", async () => {
  const sources = [
    ["src/a.js"],
    ["README.md", "scripts/a.js"],
    ["skills/s/SKILL.md"],
    ["docs/SKILL.md"],
    ["agents/a.md"],
    ["docs/agents/a.md"],
    ["skills/s/references/r.md"],
    ["docs/references/r.md"],
    ["notes.md"],
  ];
  for (const rels of sources) {
    const { w } = await redRun();
    put(w, rels);
    await assertFull(w, named(FAILED));
  }
});

test("a source file moved into docs/ is not a fix of documents alone", async () => {
  const { w } = await redRun(undefined, { rels: [...TESTS, "src/a.js"] });
  fs.mkdirSync(w.file("docs"));
  w.git("mv", "src/a.js", "docs/a.js");
  w.git("commit", "-m", "move");
  await assertFull(w, named(FAILED));
});

test("with no rerun key, or one that holds no {files}, the full suite runs", async () => {
  for (const unitTestRerunCmd of [undefined, "", run("rerun")]) {
    const { w } = await redRun({ unitTestRerunCmd });
    put(w, ["README.md"]);
    await assertFull(w, named(FAILED));
  }
});

test("an answer that names no failed test, a path that is not tracked or one a shell would read runs the full suite", async () => {
  const spaced = "tests/a b.test.js";
  const dashed = "-x.test.js";
  const answers = [
    undefined,
    [{ id: "review-1", state: "fixed", failedTests: FAILED }],
    [{ id: "gate-unit", state: "fixed" }],
    named([]),
    named([...FAILED, "tests/none.test.js"]),
    named([`./${FAILED[0]}`]),
    named([spaced]),
    named([dashed]),
    named([...FAILED, 3]),
    "not an array",
  ];
  for (const given of answers) {
    const { w } = await redRun(undefined, { rels: [...TESTS, spaced, dashed] });
    put(w, ["README.md"]);
    await assertFull(w, given);
  }
});

test("a fix round that committed no change runs the full suite", async () => {
  const { w } = await redRun();
  w.git("commit", "--allow-empty", "-m", "fold");
  const next = await gate(w, named(FAILED));
  // The tree is the same one, so the preflight pass on it stands as it always has.
  assert.deepEqual(calls(w), [["unit"]]);
  assert.equal(Object.hasOwn(next.unit, "rerunOf"), false);
});

test("a failed rerun is a red gate, and the next one rests on the same full run and reruns a failed preflight gate", async () => {
  const { w, first } = await redRun();
  put(w, ["README.md"]);
  red(w, "rerun");
  const second = await gate(w, named(TESTS));
  assert.equal(second.status, 1);
  assert.equal(second.unit.status, "fail");
  assert.equal(second.unit.rerunOf, first.tree);
  assert.deepEqual(calls(w), [["rerun", ...TESTS]]);
  put(w, ["docs/guide.md"]);
  red(w, "rerun", false);
  const third = await gate(w, named(FAILED));
  assert.equal(third.status, 0);
  assert.equal(third.unit.rerunOf, first.tree);
  assert.deepEqual(calls(w), [["rerun", ...TESTS]]);

  const both = setup();
  fs.writeFileSync(both.file("probe.js"), PROBE);
  put(both, TESTS);
  profile(both);
  red(both, "unit");
  red(both, "preflight");
  await gate(both);
  calls(both);
  red(both, "preflight", false);
  put(both, ["README.md"]);
  await gate(both, named(FAILED));
  assert.deepEqual(calls(both), [["rerun", ...FAILED], ["preflight"]]);
});

test("a second call on the tree of a passed rerun runs nothing", async () => {
  const { w } = await redRun();
  put(w, ["README.md"]);
  const rerun = await gate(w, named(FAILED));
  calls(w);
  const again = await gate(w);
  assert.equal(read(w.file("calls.jsonl")), "");
  assert.deepEqual(again.unit, rerun.unit);
});

test("a later rerun also runs every file that failed since the full run", async () => {
  const { w } = await redRun();
  put(w, ["README.md"]);
  red(w, "rerun");
  await gate(w, named([TESTS[0]]));
  put(w, ["docs/guide.md"]);
  await gate(w, named([TESTS[1]]));
  assert.deepEqual(calls(w), [["rerun", TESTS[0]], ["rerun", ...TESTS]]);
  put(w, ["docs/more.md"]);
  red(w, "rerun", false);
  const third = await gate(w, named([TESTS[1]]));
  assert.equal(third.status, 0);
  assert.deepEqual(calls(w), [["rerun", ...TESTS]]);
});

test("a changed test command reuses no rerun pass and plans no rerun", async () => {
  const unitTestCmd = `${run("unit")} again`;
  const changes = [
    [{ unitTestCmd }, ["unit", "again"]],
    [{ unitTestRerunCmd: `${run("rerun")} other {files}` }, ["unit"]],
  ];
  for (const [change, ran] of changes) {
    const { w } = await redRun();
    put(w, ["README.md"]);
    await gate(w, named(FAILED));
    calls(w);
    profile(w, change);
    const next = await gate(w);
    assert.deepEqual(calls(w), [ran]);
    assert.equal(Object.hasOwn(next.unit, "rerunOf"), false);
  }

  const afterFull = await redRun();
  profile(afterFull.w, { unitTestCmd });
  put(afterFull.w, ["README.md"]);
  await gate(afterFull.w, named(FAILED));
  assert.deepEqual(calls(afterFull.w), [["unit", "again"], ["preflight"]]);

  const afterRerun = await redRun();
  put(afterRerun.w, ["README.md"]);
  red(afterRerun.w, "rerun");
  await gate(afterRerun.w, named(FAILED));
  calls(afterRerun.w);
  profile(afterRerun.w, { unitTestCmd });
  put(afterRerun.w, ["docs/guide.md"]);
  await gate(afterRerun.w, named(FAILED));
  assert.deepEqual(calls(afterRerun.w), [["unit", "again"], ["preflight"]]);
});

// Writes a gates.json that passes on HEAD and marks its unit gate as a rerun of `rerunOf`.
function marked(w, rerunOf) {
  const gates = ["unit", "preflight", "e2e", "destination"].map((name) => {
    if (name !== "unit" && name !== "preflight") return { name, command: null, status: "n/a", exitCode: null, log: null };
    return { name, command: run(name), status: "pass", exitCode: 0, log: `${name}.log`, ...(name === "unit" ? { rerunOf } : {}) };
  });
  S.writeFile(gatesPath(w), `${JSON.stringify({ tree: treeOf(w), gates })}\n`);
}

test("gate.js reuses no pass of a gates.json whose rerun mark stands over a source change", async () => {
  for (const mark of ["tree", "0".repeat(40), "--output=x", true]) {
    const w = setup();
    fs.writeFileSync(w.file("probe.js"), PROBE);
    put(w, TESTS);
    profile(w);
    const full = treeOf(w);
    put(w, ["src/a.js"]);
    fs.mkdirSync(folder(w), { recursive: true });
    fs.writeFileSync(w.file("calls.jsonl"), "");
    marked(w, mark === "tree" ? full : mark);
    await assertFull(w);
  }
});

test("ready takes a rerun mark over a change of documents alone without running gate.js", () => {
  const w = setup();
  const full = treeOf(w);
  put(w, ["README.md"]);
  writeFinish(w);
  marked(w, full);
  const rec = recorder();
  assert.equal(go(w, { rec }).commit, sha(w));
  assert.equal(rec.children().filter((c) => c.args[0] === GATE_JS).length, 0);
});

test("ready runs gate.js over a rerun mark that stands over a source change, and stops when the mark stays", () => {
  const w = setup();
  const full = treeOf(w);
  put(w, ["src/a.js"]);
  writeFinish(w);
  marked(w, full);
  const rec = recorder(gateAnswer(0));
  const r = go(w, { rec });
  assert.equal(rec.children().filter((c) => c.args[0] === GATE_JS).length, 1);
  assert.equal(r.action, "stop");
  assert.match(r.stop, /gates\.json/);
});
