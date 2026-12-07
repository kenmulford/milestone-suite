"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PROFILE, POSIX, GATE_JS, ready, run, S, BR, OLD, INT, SKIP_HOOKS, HOOKS_PATH, NAMES, PINNED, recorder, commitOn, setup, pushed, folder, sha, treeOf, read, finishPath, gatesPath, bodyPath, writeFinish, writeGates, settled, go, finding, gateAnswer, hasMergeHead, clean } = require("./ready-support.js");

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

