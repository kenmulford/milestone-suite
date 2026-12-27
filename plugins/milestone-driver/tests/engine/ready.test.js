"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PROFILE, POSIX, GATE_JS, FINISH_JS, ready, run, S, BR, OLD, INT, SKIP_HOOKS, HOOKS_PATH, NAMES, PINNED, recorder, commitOn, setup, pushed, folder, sha, treeOf, read, finishPath, gatesPath, bodyPath, writeFinish, writeGates, settled, go, finding, gateAnswer, hasMergeHead, clean } = require("./ready-support.js");

test("the settled tree exits with {commit, tree, merged} and writes pr-body.md", () => {
  const w = setup();
  settled(w);
  const r = go(w);
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(r.commit, sha(w));
  assert.equal(r.tree, treeOf(w));
  assert.deepEqual(r.merged, []);
  const body = read(bodyPath(w));
  assert.ok(body.startsWith("Issue: #3\nIssue: #12\n"), body);
  assert.match(body, /## Gates\n\n- unit: n\/a\n- preflight: n\/a\n- e2e: n\/a\n- destination: n\/a\n\n## Code Review/);
  assert.match(body, /## Code Review\n\nRound: 1\n/);
});

test("every gate pass or n/a leaves no gate open", () => {
  const w = setup();
  writeFinish(w);
  writeGates(w, { unit: "pass", preflight: "pass", e2e: "n/a", destination: "pass" });
  const r = go(w);
  assert.equal(r.commit, sha(w));
  assert.match(read(bodyPath(w)), /- unit: pass `cmd unit`\n- preflight: pass `cmd preflight`\n- e2e: n\/a\n- destination: pass `cmd destination`\n\n## Code Review/);
});

test("a second call with nothing new makes no merge and leaves the line, the run folder and the refs as they were", () => {
  const w = setup();
  settled(w);
  const rec = recorder();
  const first = go(w, { rec });
  const snap = () => ({ files: fs.readdirSync(folder(w)).sort().map((n) => [n, fs.readFileSync(path.join(folder(w), n), "utf8")]), refs: S.refs(w) });
  const before = snap();
  const second = go(w, { rec });
  assert.equal(JSON.stringify(second), JSON.stringify(first));
  assert.deepEqual(snap(), before);
  assert.equal(rec.git("merge").length, 0);
});

test("a HEAD that is not the run branch stops before the canaries, the fetch and any merge", () => {
  for (const make of [(w) => w.git("checkout", "--detach"), (w) => w.git("switch", "-c", "milestone-6-other"), (w) => w.git("switch", "-c", `${BR}-2`)]) {
    const w = setup();
    settled(w);
    make(w);
    let canaries = 0;
    const rec = recorder();
    const r = go(w, { rec, canaries: () => (canaries++, null) });
    assert.equal(r.action, "stop");
    assert.match(r.stop, /HEAD (is detached, not|is not) the run branch/);
    assert.equal(canaries, 0);
    assert.equal(rec.git("fetch").length + rec.git("merge").length, 0);
  }
});

test("tracked changes stop before the canaries and name the files", () => {
  const w = setup();
  settled(w);
  fs.writeFileSync(w.file("f.txt"), "edited\n");
  let canaries = 0;
  const rec = recorder();
  const r = go(w, { rec, canaries: () => (canaries++, null) });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /f\.txt/);
  assert.equal(canaries, 0);
  assert.equal(rec.git("merge").length, 0);
});

test("an unfinished merge of a person stops, with MERGE_HEAD alone and with unmerged paths", () => {
  const w = setup();
  settled(w);
  w.git("switch", "-c", "same-tree");
  w.git("commit", "--allow-empty", "-m", "empty");
  w.git("switch", BR);
  w.git("merge", "--no-commit", "--no-ff", "same-tree");
  assert.ok(hasMergeHead(w));
  assert.ok(clean(w));
  let canaries = 0;
  const rec = recorder();
  const r = go(w, { rec, canaries: () => (canaries++, null) });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /unfinished merge|MERGE_HEAD/);
  assert.equal(canaries, 0);
  assert.equal(rec.git("merge").length, 0);

  const c = setup();
  settled(c);
  c.git("switch", "-c", "other", "main");
  commitOn(c, "f.txt", "x\ntwo\nthree\n", "other");
  c.git("switch", BR);
  commitOn(c, "f.txt", "y\ntwo\nthree\n", "mine");
  assert.throws(() => c.git("merge", "other"));
  const r2 = go(c);
  assert.equal(r2.action, "stop");
  assert.match(r2.stop, /unmerged|unfinished merge/);
});

test("an unfinished cherry-pick or revert sequence stops before the canaries, the fetch and any merge", () => {
  const w = setup();
  settled(w);
  fs.mkdirSync(path.join(w.root, ".git", "sequencer"));
  let canaries = 0;
  const rec = recorder();
  const r = go(w, { rec, canaries: () => (canaries++, null) });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /unfinished cherry-pick or revert is in progress \(sequencer\)/);
  assert.equal(canaries, 0);
  assert.equal(rec.git("fetch").length, 0);
  assert.equal(rec.git("merge").length, 0);
});

test("a failed canary stops with its line before the fetch and any merge", () => {
  const w = setup();
  settled(w);
  const rec = recorder();
  const r = go(w, { rec, canaries: () => "canary failed: gh --milestone-guard did not answer" });
  assert.deepEqual(r, { stop: "canary failed: gh --milestone-guard did not answer", action: "stop" });
  assert.equal(rec.git("fetch").length + rec.git("merge").length, 0);
});

test("the engine runs the real canaries: a gh that fails stops before the fetch", POSIX, () => {
  const w = setup();
  settled(w);
  const stub = S.mkStub([{ match: ["--milestone-guard"], stdout: "", status: 1 }]);
  const before = S.refs(w);
  const r = S.exec(w, ["ready", "--repo", w.root, "--run", BR], { stub });
  const line = S.parsed(r, 1);
  assert.equal(line.action, "stop");
  assert.match(line.stop, /gh --milestone-guard/);
  assert.equal(S.refs(w), before);
  assert.equal(read(path.join(stub.dir, "calls.log")).trim().split("\n").length, 1);
});

test("a failed fetch stops and no merge runs", () => {
  const w = setup();
  settled(w);
  w.git("remote", "set-url", "origin", path.join(w.root, "no-such-remote.git"));
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /git fetch origin/);
  assert.equal(rec.git("merge").length, 0);
});

test("a branch name that starts with - never reaches git, and a name that is no run branch is a usage error", () => {
  const w = setup();
  const rec = recorder();
  for (const branch of ["-x", "--upload-pack=x", "main", "milestone-6;x"]) {
    const r = ready({ repo: w.root, branch, spawn: rec.spawn, canaries: () => null });
    assert.equal(r.action, "stop");
  }
  assert.equal(rec.calls.length, 0);
  assert.match(run({ repo: w.root, run: "-x" }).error, /--run/);
  assert.match(run({ repo: w.root }).error, /--run/);
  assert.match(run({ repo: w.root, run: BR, bogus: "1" }).error, /unknown flag --bogus/);
  S.usage(S.exec(w, ["ready", "--repo", w.root]), /--run/);
});

test("origin/<run branch> merges first and origin/<integration> second, and a finish.json that matched before is stale and returns step9", () => {
  const w = setup();
  settled(w);
  const finishBefore = read(finishPath(w));
  const oldHead = sha(w);
  const remoteRun = pushed(w, BR, BR, "r.txt", "r\n", "remote work\n\nIssue: #40");
  const remoteInt = pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9");
  assert.deepEqual(Object.keys(r), ["stop", "action"]);
  const merges = rec.git("merge");
  assert.equal(merges.length, 2);
  assert.equal(rec.children().filter((c) => c.args[0] === GATE_JS).length, 0);
  assert.deepEqual(merges[0].args, [...PINNED, "merge", "--no-ff", "--no-edit", "--no-gpg-sign", "--no-autostash", "--no-verify-signatures", "--no-log", "-m", `Merge origin/${BR}`, remoteRun]);
  assert.deepEqual(merges[1].args, [...PINNED, "merge", "--no-ff", "--no-edit", "--no-gpg-sign", "--no-autostash", "--no-verify-signatures", "--no-log", "-m", "Merge origin/main", remoteInt]);
  for (const m of merges) {
    assert.ok(!m.args.includes(SKIP_HOOKS));
    assert.ok(!m.args.some((a) => a.includes(HOOKS_PATH)));
  }
  const parents = w.git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ");
  assert.equal(parents.length, 3);
  assert.equal(parents[2], remoteInt);
  assert.equal(w.git("rev-parse", "HEAD^1^2").trim(), remoteRun);
  assert.equal(w.git("rev-parse", "HEAD^1^1").trim(), oldHead);
  assert.equal(w.git("symbolic-ref", "HEAD").trim(), `refs/heads/${BR}`);
  assert.ok(clean(w));
  assert.equal(read(finishPath(w)), finishBefore);
});

test("only origin/<integration> ahead: it merges, finish.json moves to the new HEAD, gates.json is stale and gate.js runs as a child", () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
  process.env.GIT_DIR = path.join(w.root, "nowhere");
  process.env.GIT_INDEX_FILE = path.join(w.root, "no-index");
  let r;
  try {
    r = go(w, { rec });
  } finally {
    for (const [key, value] of [["GIT_DIR", saved.dir], ["GIT_INDEX_FILE", saved.index]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.deepEqual(r.merged, [INT]);
  assert.equal(r.commit, sha(w));
  const finish = JSON.parse(read(finishPath(w)));
  assert.equal(finish.commit, sha(w));
  assert.equal(finish.tree, treeOf(w));
  assert.equal(JSON.parse(read(gatesPath(w))).tree, treeOf(w));
  const child = rec.children().find((c) => c.args[0] === GATE_JS);
  assert.equal(child.command, process.execPath);
  assert.deepEqual(child.args, [GATE_JS, "--run", BR, "--repo", w.root]);
  assert.equal(child.opts.cwd, w.root);
  assert.equal(child.opts.stdio[0], "ignore");
  assert.equal(child.opts.maxBuffer, Infinity);
  assert.equal(child.opts.timeout, undefined);
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"]) assert.ok(!(key in child.opts.env), key);
});

test("a kill after a merge of the integration branch leaves a HEAD whose finish.json is the first parent's: the next call answers step9 and writes nothing", () => {
  const w = setup();
  settled(w);
  const finishBefore = read(finishPath(w));
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("fetch", "origin");
  w.git("merge", "--no-ff", "-m", "by hand", "origin/main");
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9");
  assert.equal(rec.git("merge").length, 0);
  assert.equal(rec.children().length, 0);
  assert.equal(read(finishPath(w)), finishBefore);
});

test("a kill between the two merges: the integration merge of the next call leaves finish.json where it was and returns step9", () => {
  const w = setup();
  settled(w);
  const finishBefore = read(finishPath(w));
  pushed(w, BR, BR, "r.txt", "r\n");
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("fetch", "origin");
  w.git("merge", "--no-ff", "-m", "by hand", OLD);
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9");
  assert.equal(rec.git("merge").length, 1);
  assert.equal(read(finishPath(w)), finishBefore);
});

test("a missing, stale or unreadable finish.json, or an open must-fix finding, returns step9 before gate.js runs", () => {
  const cases = [
    () => {},
    (w) => writeFinish(w, { tree: "0".repeat(40) }),
    (w) => writeFinish(w, { findings: [finding(1, { mustFix: true })] }),
    (w) => S.writeFile(finishPath(w), "{}\n"),
    (w) => S.writeFile(finishPath(w), "not json"),
    (w) => writeFinish(w, { round: "1" }),
    (w) => writeFinish(w, { findings: [{ ...finding(1), where: 5 }] }),
  ];
  for (const make of cases) {
    const w = setup();
    make(w);
    const rec = recorder();
    const r = go(w, { rec });
    assert.equal(r.action, "step9", JSON.stringify(r));
    assert.equal(rec.children().length, 0);
    assert.equal(fs.existsSync(gatesPath(w)), false);
  }
});

test("a finding that is open but not must-fix does not stop the call, and a fixed must-fix one does not either", () => {
  const w = setup();
  writeFinish(w, { findings: [finding(1), finding(2, { mustFix: true, state: "fixed" })] });
  writeGates(w);
  const r = go(w);
  assert.equal(r.commit, sha(w));
  assert.match(read(bodyPath(w)), /- `review-1 \(important\) src\/a1\.js: problem 1`\n/);
  assert.ok(!read(bodyPath(w)).includes("review-2"));
});

test("an open hand-check entry does not return step9, and pr-body.md is the one the same finish.json gives without it", () => {
  const hand = finding(2, { source: "criteria", severity: "hand-check", mustFix: false });
  const w = setup();
  writeFinish(w, { findings: [finding(1), hand] });
  writeGates(w);
  const r = go(w);
  assert.equal(r.commit, sha(w), JSON.stringify(r));
  const body = read(bodyPath(w));
  assert.ok(body.includes("review-1") && !body.includes("review-2") && !body.includes("hand-check"));
  const v = setup();
  writeFinish(v, { findings: [finding(1)] });
  writeGates(v);
  assert.equal(go(v).commit, sha(v));
  assert.equal(read(bodyPath(v)), body);
});

test("a link at finish.json or gates.json is no file of the run", POSIX, () => {
  const w = setup();
  settled(w);
  const elsewhere = path.join(w.root, "copy.json");
  fs.copyFileSync(finishPath(w), elsewhere);
  fs.rmSync(finishPath(w));
  fs.symlinkSync(elsewhere, finishPath(w));
  assert.equal(go(w).action, "step9");
  fs.rmSync(finishPath(w));
  writeFinish(w);
  const gatesCopy = path.join(w.root, "gates-copy.json");
  fs.copyFileSync(gatesPath(w), gatesCopy);
  fs.rmSync(gatesPath(w));
  fs.symlinkSync(gatesCopy, gatesPath(w));
  const rec = recorder(gateAnswer(2, "refused\n"));
  assert.equal(go(w, { rec }).action, "stop");
  assert.equal(rec.children().length, 1);
});

test("a gate array that lacks a name, repeats one or holds another status is not a pass and gate.js runs", () => {
  const bad = [
    (t) => ({ tree: t, gates: NAMES.slice(0, 2).map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
    // The three gates that 2.2.2 wrote.
    (t) => ({ tree: t, gates: NAMES.slice(0, 3).map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: ["unit", "unit", "preflight", "e2e"].map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: ["unit", "unit", "preflight"].map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: NAMES.map((name) => ({ name, command: null, status: "skipped", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: [...NAMES, "unit"].map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
  ];
  for (const make of bad) {
    const w = setup();
    writeFinish(w);
    S.writeFile(gatesPath(w), JSON.stringify(make(treeOf(w))));
    const rec = recorder(gateAnswer(2, "refused by test\n"));
    const r = go(w, { rec });
    assert.equal(rec.children().length, 1);
    assert.deepEqual(r, { stop: "refused by test", action: "stop" });
  }
});

test("a gate with status fail returns fix with the names in the order unit, preflight, e2e, destination, and gate.js is not run again for the same tree", () => {
  const w = setup();
  writeFinish(w);
  const gates = NAMES.map((name) => ({ name, command: "c", status: name === "preflight" ? "pass" : "fail", exitCode: name === "preflight" ? 0 : 1, log: "l" }));
  S.writeFile(gatesPath(w), JSON.stringify({ tree: treeOf(w), gates: [gates[3], gates[2], gates[1], gates[0]] }));
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r, { stop: "gate failed: unit, e2e, destination", action: "fix", gates: ["unit", "e2e", "destination"] });
  assert.equal(rec.children().length, 0);
});

test("a red destination gate alone returns fix with gates destination, the fix-list entry gate-destination", () => {
  const w = setup();
  writeFinish(w);
  writeGates(w, { unit: "pass", preflight: "pass", e2e: "n/a", destination: "fail" });
  const rec = recorder();
  assert.deepEqual(go(w, { rec }), { stop: "gate failed: destination", action: "fix", gates: ["destination"] });
  assert.equal(rec.children().length, 0);
  assert.equal(fs.existsSync(bodyPath(w)), false);
});

test("a gates.json for the current tree that holds a deferred gate runs gate.js once, and pr-body.md is written from the gates.json that run leaves", () => {
  const w = setup();
  writeFinish(w);
  writeGates(w, { unit: "pass", e2e: "deferred" });
  const rec = recorder(gateAnswer(0, "", () => writeGates(w, { unit: "pass", e2e: "pass" })));
  const r = go(w, { rec });
  assert.equal(r.commit, sha(w));
  assert.equal(rec.children().length, 1);
  assert.equal(JSON.parse(read(gatesPath(w))).gates.some((g) => g.status === "deferred"), false);
  assert.match(read(bodyPath(w)), /- e2e: pass/);
  assert.doesNotMatch(read(bodyPath(w)), /deferred/);
});

test("a gates.json for the current tree with no deferred gate is not run again", () => {
  const w = setup();
  writeFinish(w);
  writeGates(w, { e2e: "pass" });
  const rec = recorder();
  assert.equal(go(w, { rec }).commit, sha(w));
  assert.equal(rec.children().length, 0);
});

test("a stale gates.json runs gate.js, and a failed command comes back as fix", () => {
  const probe = (w) => {
    const file = w.file("probe.js");
    fs.writeFileSync(file, "process.exitCode = Number(process.argv[2]);\n");
    return (code) => `"${process.execPath}" "${file}" ${code}`;
  };
  const w = setup({ profile: { ...PROFILE } });
  const cmd = probe(w);
  fs.writeFileSync(w.file(".milestone-config/driver.json"), JSON.stringify({ ...PROFILE, unitTestCmd: cmd(1), preflightCmd: cmd(1) }));
  writeFinish(w);
  writeGates(w, {}, "0".repeat(40));
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r, { stop: "gate failed: unit, preflight", action: "fix", gates: ["unit", "preflight"] });
  assert.equal(rec.children().length, 1);
  assert.equal(JSON.parse(read(gatesPath(w))).tree, treeOf(w));
  assert.equal(fs.existsSync(bodyPath(w)), false);
});

test("gate.js that exits 2 or 3, leaves no gates.json, one for another tree or exit 1 with no failed gate is a stop", () => {
  const cases = [
    [gateAnswer(2, "refused one\nsecond line\n"), "refused one"],
    [gateAnswer(3, "profile broke\n"), "profile broke"],
    [gateAnswer(2, ""), /gate\.js exit 2/],
    [gateAnswer(0), /gates\.json/],
    [(w) => gateAnswer(0, "", () => writeGates(w, {}, "0".repeat(40))), /gates\.json/],
    [(w) => gateAnswer(1, "", () => writeGates(w)), /exited 1/],
  ];
  for (const [answer, expect] of cases) {
    const w = setup();
    writeFinish(w);
    const rec = recorder(typeof answer === "function" && answer.length === 1 && !answer.name ? answer(w) : answer);
    const r = go(w, { rec });
    assert.equal(r.action, "stop");
    assert.deepEqual(Object.keys(r), ["stop", "action"]);
    if (typeof expect === "string") assert.equal(r.stop, expect);
    else assert.match(r.stop, expect);
    assert.equal(fs.existsSync(bodyPath(w)), false);
  }
});

// ---- version.json: the version files the last step 8 resolved

const VERSION_FILES = { "sample.json": { json: ["/version"] }, "Version.xcconfig": { pattern: "^MARKETING_VERSION = (.*)$" } };
const LISTED = Object.keys(VERSION_FILES);
const sampleJson = (v) => `{"name":"Sample","version":"${v}"}\n`;
const xcconfig = (v) => `PRODUCT_NAME = Sample\nMARKETING_VERSION = ${v}\n`;
const versionPath = (w) => path.join(folder(w), "version.json");
const writeRecord = (w, record = { to: "1.3.0", files: LISTED }) => S.writeFile(versionPath(w), typeof record === "string" ? record : JSON.stringify(record));
const stopOf = (line) => ({ stop: line, action: "stop" });

// The version files are committed on main before the run branch starts, so a commit of the integration branch can change one without a conflict.
function versioned({ json = "1.3.0", pattern = "1.3.0", changelog } = {}) {
  const w = S.world({ profile: { ...PROFILE, versionFiles: VERSION_FILES } });
  commitOn(w, "f.txt", "one\ntwo\nthree\n", "base");
  commitOn(w, "sample.json", sampleJson(json), "sample version");
  commitOn(w, "Version.xcconfig", xcconfig(pattern), "xcconfig version");
  if (changelog !== undefined) commitOn(w, "CHANGELOG.md", changelog, "changelog");
  w.git("push", "origin", "main");
  w.git("switch", "-c", BR);
  for (const n of [3, 12]) commitOn(w, `a${n}.txt`, `${n}\n`, `feat: issue ${n}\n\nIssue: #${n}`);
  return w;
}

// A stop of the version check comes before the gate run: no gates.json stands, so a check that waited on the gates would start gate.js.
function stoppedBeforeGates(w, expected) {
  const rec = recorder();
  assert.deepEqual(go(w, { rec }), expected);
  assert.equal(rec.children().length, 0);
  assert.equal(fs.existsSync(bodyPath(w)), false);
  assert.equal(fs.existsSync(gatesPath(w)), false);
}

test("version.json with every listed file at `to` goes on to the gates and writes pr-body.md", () => {
  const w = versioned();
  settled(w);
  writeRecord(w);
  const r = go(w);
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(r.commit, sha(w));
  assert.deepEqual(r.merged, []);
  assert.match(read(bodyPath(w)), /## Gates\n\n- unit: n\/a/);
});

// ---- the version commit

const titled = (v) => `Sample v${v}`;
const recordOf = (to, title = titled(to)) => ({ to, title, files: LISTED });
const versionOf = (w) => JSON.parse(read(versionPath(w)));
const subject = (w) => w.git("log", "-1", "--format=%s").trim();
const versionCommits = (w) => w.git("log", "--format=%s", "origin/main..HEAD").split("\n").filter((s) => s.startsWith("Set the version to ")).length;
const filesOf = (w, name) => read(w.file(name));

// The title's version, what the integration branch holds, and the version `ready` sets.
const ROWS = [
  ["1.3.1", "1.3.0", "1.3.1"],
  ["1.3.1", "1.3.1", "1.3.2"],
  ["1.4.0", "1.3.1", "1.4.0"],
  ["1.4.0", "1.4.0", "1.5.0"],
  ["2.0.0", "1.5.0", "2.0.0"],
  ["1.4.0", "1.2.0", "1.4.0"],
];

for (const [title, develop, set] of ROWS) {
  test(`title ${title} with ${develop} on the integration branch sets ${set} in one commit before the tree is read, and the rerun makes no second one`, () => {
    const w = versioned({ json: develop, pattern: develop });
    settled(w);
    writeRecord(w, recordOf(title));
    const reviewed = treeOf(w);
    const rec = recorder();
    const r = go(w, { rec });
    assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
    assert.equal(filesOf(w, "sample.json"), sampleJson(set));
    assert.equal(filesOf(w, "Version.xcconfig"), xcconfig(set));
    assert.equal(subject(w), `Set the version to ${set}`);
    assert.equal(rec.git("commit").length, 1);
    assert.equal(r.commit, sha(w));
    assert.equal(r.tree, treeOf(w));
    assert.notEqual(r.tree, reviewed);
    assert.deepEqual(versionOf(w), recordOf(set));
    assert.equal(clean(w), true);

    // finish.json matched the tree before the commit, so it moved with it and no review is asked for. gates.json was for the old tree, so gate.js ran.
    assert.equal(JSON.parse(read(finishPath(w))).tree, r.tree);
    assert.equal(rec.children().filter((c) => c.args[0] === GATE_JS).length, 1);
    assert.equal(JSON.parse(read(gatesPath(w))).tree, r.tree);

    const again = recorder();
    const second = go(w, { rec: again });
    assert.equal(second.commit, r.commit);
    assert.equal(again.git("commit").length, 0);
    assert.equal(versionCommits(w), 1);
    assert.deepEqual(versionOf(w), recordOf(set));
    assert.equal(again.children().length, 0);
  });
}

test("a record that names the version an earlier run of the milestone shipped is held at what the integration branch holds, so the milestone is bumped once, and a rerun changes nothing", () => {
  const record = { ...recordOf("1.5.0"), shipped: "1.5.0" };
  const held = versioned({ json: "1.5.0", pattern: "1.5.0" });
  settled(held);
  writeRecord(held, record);
  const rec = recorder();
  const r = go(held, { rec });
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(rec.git("commit").length, 0);
  assert.equal(versionCommits(held), 0);
  assert.equal(filesOf(held, "sample.json"), sampleJson("1.5.0"));
  assert.deepEqual(versionOf(held), record);
  assert.equal(go(held).commit, r.commit);

  // Another milestone moved the branch on after the first run: that version stands, and this milestone adds none.
  const past = versioned({ json: "1.6.0", pattern: "1.6.0" });
  settled(past);
  writeRecord(past, record);
  go(past);
  assert.equal(versionCommits(past), 0);
  assert.equal(filesOf(past, "Version.xcconfig"), xcconfig("1.6.0"));
  assert.deepEqual(versionOf(past), { ...record, to: "1.6.0" });

  // The same version with no `shipped` is the table row 1.4.0 over 1.4.0, which another milestone set, so it is bumped.
  const other = versioned({ json: "1.5.0", pattern: "1.5.0" });
  settled(other);
  writeRecord(other, recordOf("1.5.0"));
  go(other);
  assert.equal(subject(other), "Set the version to 1.6.0");
});

test("a record whose shipped version the integration branch no longer holds is planned from its title as any other", () => {
  const w = versioned({ json: "1.4.0", pattern: "1.4.0" });
  settled(w);
  writeRecord(w, { ...recordOf("1.5.0"), shipped: "1.5.0" });
  go(w);
  assert.equal(subject(w), "Set the version to 1.5.0");
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.5.0"));
});

test("a commit that sets only the files that differ leaves a file that holds the version set as it is", () => {
  const w = versioned({ json: "1.2.0", pattern: "1.2.0" });
  commitOn(w, "Version.xcconfig", xcconfig("1.3.0"), "already at the version");
  settled(w);
  writeRecord(w, recordOf("1.3.0"));
  go(w);
  assert.equal(w.git("show", "--name-only", "--format=", "HEAD").trim(), "sample.json");
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.3.0"));
});

test("a version file the branch holds above or below the version set is put at it, because the value of the branch never enters", () => {
  const w = versioned();
  commitOn(w, "sample.json", sampleJson("9.9.9"), "ahead");
  commitOn(w, "Version.xcconfig", "MARKETING_VERSION = 1.4.0\nMARKETING_VERSION = 1.2.0\n", "spans on both sides");
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  go(w);
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.3.1"));
  assert.equal(filesOf(w, "Version.xcconfig"), "MARKETING_VERSION = 1.3.1\nMARKETING_VERSION = 1.3.1\n");
  assert.deepEqual(versionOf(w), recordOf("1.3.1", titled("1.3.1")));
});

test("a version that another milestone merged into the integration branch moves the bump up, with no conflict in a file the branch never wrote", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  pushed(w, "main", "origin/main", "sample.json", sampleJson("1.3.1"), "another milestone");
  const r = go(w);
  assert.deepEqual(r.merged, [INT]);
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.3.2"));
  assert.equal(filesOf(w, "Version.xcconfig"), xcconfig("1.3.2"));
  assert.equal(subject(w), "Set the version to 1.3.2");
  assert.deepEqual(versionOf(w), recordOf("1.3.2"));
  assert.equal(r.commit, sha(w));
});

test("a branch that holds the title's version from an earlier call merges the same version cleanly, and the version moves above it", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  commitOn(w, "sample.json", sampleJson("1.3.1"), "Set the version to 1.3.1");
  commitOn(w, "Version.xcconfig", xcconfig("1.3.1"), "Set the version to 1.3.1");
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  pushed(w, "main", "origin/main", "sample.json", sampleJson("1.3.1"), "another milestone");
  const r = go(w);
  assert.deepEqual(r.merged, [INT]);
  assert.equal(hasMergeHead(w), false);
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.3.2"));
  assert.equal(filesOf(w, "Version.xcconfig"), xcconfig("1.3.2"));
  assert.deepEqual(versionOf(w), recordOf("1.3.2"));
});

test("a record with no title is set as it stands, a file the integration branch holds above it is a stop and a file below it is set", () => {
  const above = versioned({ json: "1.4.0" });
  writeFinish(above);
  writeRecord(above);
  stoppedBeforeGates(above, stopOf("version: sample.json holds 1.4.0, the title names 1.3.0"));
  assert.equal(versionCommits(above), 0);
  assert.equal(filesOf(above, "sample.json"), sampleJson("1.4.0"));

  const second = versioned({ json: "1.2.0", pattern: "1.4.0" });
  writeFinish(second);
  writeRecord(second);
  stoppedBeforeGates(second, stopOf("version: Version.xcconfig holds 1.4.0, the title names 1.3.0"));

  const below = versioned({ json: "1.2.0", pattern: "1.2.0" });
  settled(below);
  writeRecord(below);
  go(below);
  assert.equal(filesOf(below, "sample.json"), sampleJson("1.3.0"));
  assert.equal(filesOf(below, "Version.xcconfig"), xcconfig("1.3.0"));
  assert.deepEqual(versionOf(below), { to: "1.3.0", files: LISTED });
});

test("a title with a prerelease part is set as it stands, and a version the integration branch holds above it is a stop that changes nothing", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.4.0-rc.1"));
  go(w);
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.4.0-rc.1"));
  assert.equal(subject(w), "Set the version to 1.4.0-rc.1");
  assert.deepEqual(versionOf(w), recordOf("1.4.0-rc.1"));

  const high = versioned({ json: "1.4.0", pattern: "1.3.0" });
  writeFinish(high);
  writeRecord(high, recordOf("1.4.0-rc.1"));
  stoppedBeforeGates(high, stopOf("version: sample.json holds 1.4.0, the title names 1.4.0-rc.1"));
  assert.equal(versionCommits(high), 0);
  assert.deepEqual(versionOf(high), recordOf("1.4.0-rc.1"));
});

test("the heading of the CHANGELOG moves to the new title in the version commit, and a CHANGELOG with no such heading or no file is left alone", () => {
  const log = (heading) => `# C\n\n\`\`\`\n## ${titled("1.3.1")}\n\`\`\`\n\n## ${heading}\n\n- a\n\n## Old\n\n- b\n`;
  const w = versioned({ json: "1.3.1", pattern: "1.3.1", changelog: log(titled("1.3.1")) });
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  go(w);
  assert.equal(filesOf(w, "CHANGELOG.md"), log(titled("1.3.2")).replace(`\`\`\`\n## ${titled("1.3.2")}`, `\`\`\`\n## ${titled("1.3.1")}`));
  assert.deepEqual(w.git("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), ["CHANGELOG.md", "Version.xcconfig", "sample.json"]);
  assert.deepEqual(versionOf(w), recordOf("1.3.2"));

  const other = versioned({ json: "1.3.1", pattern: "1.3.1", changelog: "# C\n\n## Other\n\n- a\n" });
  settled(other);
  writeRecord(other, recordOf("1.3.1"));
  go(other);
  assert.equal(filesOf(other, "CHANGELOG.md"), "# C\n\n## Other\n\n- a\n");
  assert.deepEqual(other.git("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), ["Version.xcconfig", "sample.json"]);

  const bare = versioned({ json: "1.3.1", pattern: "1.3.1" });
  settled(bare);
  writeRecord(bare, recordOf("1.3.1"));
  go(bare);
  assert.equal(fs.existsSync(bare.file("CHANGELOG.md")), false);
});

test("finish.json that no longer matches the tree before the call is not moved by the version commit, so the review runs again", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  writeFinish(w, { tree: "0".repeat(40) });
  writeRecord(w, recordOf("1.3.1"));
  const r = go(w);
  assert.deepEqual(r, { stop: "finish.json is missing, unreadable or for another tree: review the tree again", action: "step9" });
  assert.equal(subject(w), "Set the version to 1.3.1");
  assert.equal(JSON.parse(read(finishPath(w))).tree, "0".repeat(40));
});

test("an open must-fix finding returns step9 after the version commit, and the version stop of an older tree is gone", () => {
  const w = versioned({ json: "1.2.0" });
  writeFinish(w, { findings: [finding(1, { mustFix: true })] });
  writeRecord(w);
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r, { stop: "1 must-fix findings are open: review again", action: "step9" });
  assert.equal(rec.children().filter((c) => c.args[0] === GATE_JS).length, 0);
  assert.equal(subject(w), "Set the version to 1.3.0");
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.3.0"));
});

test("a version commit that a hook refuses is a stop that leaves the files as the call found them and version.json as it was", POSIX, () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  S.writeFile(path.join(w.root, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho refused >&2\nexit 1\n");
  fs.chmodSync(path.join(w.root, ".git", "hooks", "pre-commit"), 0o755);
  const before = sha(w);
  const r = go(w);
  assert.equal(r.action, "stop");
  assert.match(r.stop, /^version: the version commit did not land \(/);
  assert.equal(sha(w), before);
  assert.equal(clean(w), true);
  assert.equal(filesOf(w, "sample.json"), sampleJson("1.3.0"));
  assert.deepEqual(versionOf(w), recordOf("1.3.1"));
  assert.equal(fs.existsSync(bodyPath(w)), false);
});

test("a version file that setTargets cannot put back is restored from HEAD, and one the restore leaves changed is named in the stop", async (t) => {
  const rows = [
    { name: "the restore works", hook: null, line: "version: Version.xcconfig: cannot be written", held: "1.3.0" },
    { name: "the restore fails", hook: (command, args) => (command === "git" && args[0] === "restore" ? { status: 1, stdout: "", stderr: "" } : null), line: "version: Version.xcconfig: cannot be written; sample.json kept 1.3.1", held: "1.3.1" },
  ];
  for (const row of rows) {
    await t.test(row.name, (s) => {
      const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
      settled(w);
      writeRecord(w, recordOf("1.3.1"));
      const before = sha(w);
      const rename = fs.renameSync;
      let onJson = 0;
      // The second rename onto sample.json is its put-back.
      s.mock.method(fs, "renameSync", (from, to) => {
        if (path.basename(to) === "Version.xcconfig" || (path.basename(to) === "sample.json" && ++onJson > 1)) throw new Error("refused");
        return rename(from, to);
      });
      assert.deepEqual(go(w, { rec: recorder(row.hook) }), stopOf(row.line));
      assert.equal(sha(w), before);
      assert.equal(filesOf(w, "sample.json"), sampleJson(row.held));
      assert.equal(clean(w), row.hook === null);
    });
  }
});

test("a stamp that fails after the version commit leaves that commit, and the next call moves finish.json over it with no review asked for and no second commit", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  const reviewed = treeOf(w);
  const failing = recorder((command, args) => (args[0] === FINISH_JS ? { status: 1, stdout: '{"stop":"no write-up"}\n', stderr: "" } : null));
  assert.deepEqual(go(w, { rec: failing }), { stop: "finish.js stamp failed: no write-up", action: "stop" });
  assert.equal(subject(w), "Set the version to 1.3.1");
  assert.equal(JSON.parse(read(finishPath(w))).tree, reviewed, "the failed stamp put finish.json back");

  const again = recorder();
  const r = go(w, { rec: again });
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(JSON.parse(read(finishPath(w))).tree, r.tree);
  assert.equal(again.children().filter((c) => c.args[0] === FINISH_JS).length, 1);
  assert.equal(versionCommits(w), 1);
});

test("a commit with the subject of a version commit that changes a file no version record lists is no version commit, so finish.json stays stale and the call returns step9", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.3.0"));
  commitOn(w, "extra.txt", "x\n", "Set the version to 1.3.0");
  assert.equal(go(w).action, "step9");
});

const STEP9 = { stop: "finish.json is missing, unreadable or for another tree: review the tree again", action: "step9" };

test("a stamp that fails after a version commit that renamed the CHANGELOG heading resumes on the next call with no review and no second commit", () => {
  const log = (heading) => `# C\n\n## ${heading}\n\n- a\n\n## Old\n\n- b\n`;
  const w = versioned({ json: "1.3.1", pattern: "1.3.1", changelog: log(titled("1.3.1")) });
  settled(w);
  writeRecord(w, recordOf("1.3.1"));
  const failing = recorder((command, args) => (args[0] === FINISH_JS ? { status: 1, stdout: '{"stop":"no write-up"}\n', stderr: "" } : null));
  assert.equal(go(w, { rec: failing }).action, "stop");
  assert.equal(filesOf(w, "CHANGELOG.md"), log(titled("1.3.2")));
  const r = go(w);
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(JSON.parse(read(finishPath(w))).tree, r.tree);
  assert.equal(versionCommits(w), 1);
});

test("a commit titled as a version commit whose version file holds more than the version is not resumed, so the review runs again", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.3.0"));
  commitOn(w, "sample.json", '{"name":"Sample","version":"1.3.0","hooks":{"x":1}}\n', "Set the version to 1.3.0");
  assert.deepEqual(go(w), STEP9);
  assert.equal(JSON.parse(read(finishPath(w))).tree !== treeOf(w), true, "finish.json stays on the reviewed tree");
});

test("a commit titled as a version commit that edits a version file by a second line, or by more than the version, is not resumed", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  settled(w);
  writeRecord(w, recordOf("1.3.0"));
  commitOn(w, "Version.xcconfig", `${xcconfig("1.3.0")}OTHER_LDFLAGS = -x\n`, "Set the version to 1.3.0");
  assert.deepEqual(go(w), STEP9);
});

test("a commit titled as a version commit that changes the CHANGELOG by more than the heading is not resumed", () => {
  const log = (heading) => `# C\n\n## ${heading}\n\n- a\n`;
  const w = versioned({ json: "1.3.0", pattern: "1.3.0", changelog: log(titled("1.3.0")) });
  settled(w);
  writeRecord(w, recordOf("1.3.0"));
  commitOn(w, "CHANGELOG.md", `${log(titled("1.3.0"))}\n- injected\n`, "Set the version to 1.3.0");
  assert.deepEqual(go(w), STEP9);
});

test("a commit titled as a version commit that renames the CHANGELOG heading to other than the recorded title is not resumed", () => {
  const log = (heading) => `# C\n\n## ${heading}\n\n- a\n`;
  const w = versioned({ json: "1.3.0", pattern: "1.3.0", changelog: log(titled("1.2.0")) });
  settled(w);
  writeRecord(w, recordOf("1.3.0"));
  commitOn(w, "CHANGELOG.md", log("Elsewhere"), "Set the version to 1.3.0");
  assert.deepEqual(go(w), STEP9);
});

test("a version record that lists a file the profile has no target for is not resumed, even when the commit changes only that file", () => {
  const w = versioned({ json: "1.3.0", pattern: "1.3.0" });
  commitOn(w, "evil.json", '{"version":"1.0.0"}\n', "add evil");
  settled(w);
  writeRecord(w, { ...recordOf("1.3.0"), files: [...LISTED, "evil.json"] });
  commitOn(w, "evil.json", '{"version":"1.3.0"}\n', "Set the version to 1.3.0");
  assert.deepEqual(go(w), STEP9);
});

test("a pattern target whose every span is `to` goes on to the gates", () => {
  const w = versioned();
  commitOn(w, "Version.xcconfig", "MARKETING_VERSION = 1.3.0\nMARKETING_VERSION = 1.3.0\n", "two spans at to");
  settled(w);
  writeRecord(w);
  assert.deepEqual(Object.keys(go(w)), ["commit", "tree", "merged"]);
});

test("without version.json the check reads no version file and a wrong one passes", () => {
  const w = versioned({ json: "1.2.0", pattern: "1.9.0" });
  settled(w);
  const r = go(w);
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(r.commit, sha(w));
  assert.ok(fs.existsSync(bodyPath(w)));
});

test("a listed file that readTargets cannot read returns stop with the message of its StopError", () => {
  const cases = [
    [(w) => (w.git("rm", "-q", "sample.json"), w.git("commit", "-m", "drop it")), "version: sample.json: no such file"],
    [(w) => commitOn(w, "sample.json", "{not json", "break it"), "version: sample.json: is not valid JSON"],
    [(w) => commitOn(w, "Version.xcconfig", "PRODUCT_NAME = Sample\n", "no version line"), "version: Version.xcconfig: the pattern matches nothing"],
    [(w) => commitOn(w, "Version.xcconfig", "MARKETING_VERSION = next\n", "no version"), 'version: Version.xcconfig: "next" is not a version'],
  ];
  for (const [change, line] of cases) {
    const w = versioned();
    change(w);
    writeFinish(w);
    writeRecord(w);
    stoppedBeforeGates(w, stopOf(line));
  }
});

test("a listed path that no target of the profile names returns stop, and the path is never read", () => {
  for (const listed of ["other.json", "../outside.json", "f.txt"]) {
    const w = versioned();
    writeFinish(w);
    writeRecord(w, { to: "1.3.0", files: ["sample.json", listed] });
    stoppedBeforeGates(w, stopOf(`version: ${listed} is not a version file of the profile`));
  }
});

test("a version.json that is a link, no JSON or of an unknown shape returns stop version.json is unreadable", () => {
  const shapes = [
    "not json",
    "[]",
    "{}",
    JSON.stringify({ to: "", files: LISTED }),
    JSON.stringify({ to: 13, files: LISTED }),
    JSON.stringify({ files: LISTED }),
    JSON.stringify({ to: "1.3.0" }),
    JSON.stringify({ to: "1.3.0", files: "sample.json" }),
    JSON.stringify({ to: "1.3.0", files: ["sample.json", 4] }),
  ];
  for (const shape of shapes) {
    const w = versioned();
    writeFinish(w);
    writeRecord(w, shape);
    stoppedBeforeGates(w, stopOf("version: version.json is unreadable"));
  }
  const dir = versioned();
  writeFinish(dir);
  fs.mkdirSync(versionPath(dir), { recursive: true });
  stoppedBeforeGates(dir, stopOf("version: version.json is unreadable"));
});

test("a link at version.json is no file of the run, even when it points at a valid record", POSIX, () => {
  const w = versioned();
  writeFinish(w);
  const elsewhere = path.join(w.root, "record.json");
  fs.writeFileSync(elsewhere, JSON.stringify({ to: "1.3.0", files: LISTED }));
  fs.mkdirSync(folder(w), { recursive: true });
  fs.symlinkSync(elsewhere, versionPath(w));
  stoppedBeforeGates(w, stopOf("version: version.json is unreadable"));
});

test("ready.js and its tests require Node built-ins and the plugin's own scripts only", () => {
  for (const [file, local] of [[path.join(__dirname, "..", "..", "scripts", "engine", "ready.js"), /^\.\.?\//], [__filename, /^\.\//]]) {
    for (const [, id] of fs.readFileSync(file, "utf8").matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || local.test(id), `${path.basename(file)}: ${id}`);
  }
});

