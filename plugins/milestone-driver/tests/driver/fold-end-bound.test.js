"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { S, RUN, spawnSync, RED, scene, tip, plant, count, parentsOf, cli, fix, direct, unchanged, spy } = require("./fold-end-bound-support.js");

// ---- fix

test("fix: adds an empty Milestone-End-Fix commit on the tip's own tree, counts 1, 2 and 3, and prints one line of exactly those keys", () => {
  const w = scene();
  for (const k of [1, 2, 3]) {
    const before = tip(w);
    const line = fix(w);
    assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "commit", "count"]);
    assert.deepEqual({ ...line, commit: null }, { command: "fold", mode: "fix", status: "folded", branch: RUN, commit: null, count: k });
    assert.equal(tip(w), line.commit);
    assert.deepEqual(parentsOf(w, line.commit), [before]);
    assert.equal(w.git("rev-parse", `${line.commit}^{tree}`), w.git("rev-parse", `${before}^{tree}`));
    assert.equal(w.git("log", "-1", "--format=%B", line.commit), `Milestone-End-Fix: ${k}\n\n`);
  }
  assert.equal(w.git("status", "--porcelain", "--untracked-files=no"), "");
});

test("fix: the fourth is refused with refused bound, adds no commit and runs no save", () => {
  const w = scene();
  for (let i = 0; i < 3; i++) fix(w);
  const spied = spy();
  const direct4 = unchanged(w, () => direct(w, "fix", { save: spied.save }));
  assert.deepEqual(Object.keys(direct4), ["command", "mode", "status", "branch", "refused", "stop"]);
  assert.equal(direct4.refused, "bound");
  assert.equal(spied.calls.length, 0);
  const line = unchanged(w, () => fix(w, 1));
  assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "refused", "stop"]);
  assert.deepEqual({ ...line, stop: null }, { command: "fold", mode: "fix", status: "refused", branch: RUN, refused: "bound", stop: null });
  assert.equal(count(w, "Milestone-End-Fix: 4"), 0);
});

test("redesign: one commit, count 1, then refused, and refused with 3 fix commits in the window", () => {
  const w = scene();
  fix(w);
  const first = cli(w, ["--redesign"]);
  assert.deepEqual(Object.keys(first), ["command", "mode", "status", "branch", "commit", "count"]);
  assert.deepEqual({ ...first, commit: null }, { command: "fold", mode: "redesign", status: "folded", branch: RUN, commit: null, count: 1 });
  assert.equal(w.git("log", "-1", "--format=%s", first.commit).trim(), "Milestone-End-Redesign: 1");
  const second = unchanged(w, () => cli(w, ["--redesign"], 1));
  assert.equal(second.refused, "bound");
  assert.equal(second.mode, "redesign");

  const v = scene();
  for (let i = 0; i < 3; i++) fix(v);
  const three = unchanged(v, () => cli(v, ["--redesign"], 1));
  assert.equal(three.refused, "bound");
  assert.match(three.stop, /implementer dispatch/);
  const two = scene();
  fix(two);
  fix(two);
  assert.equal(cli(two, ["--redesign"]).status, "folded");
});

test("redesign: a redesign commit is no implementer dispatch, so three fixes still fit after it", () => {
  const w = scene();
  cli(w, ["--redesign"]);
  for (const k of [1, 2, 3]) assert.equal(fix(w).count, k);
  assert.equal(fix(w, 1).refused, "bound");
});

test("halt: adds Milestone-End-Halt: 1 with count 1 and the red line, from any count, and pushes nothing", () => {
  const w = scene();
  for (let i = 0; i < 3; i++) fix(w);
  const heads = w.git("ls-remote", "--heads", "origin");
  const line = cli(w, ["--halt", "--items", "gate-unit, review-2"]);
  assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "commit", "count", "line"]);
  assert.deepEqual({ ...line, commit: null }, {
    command: "fold", mode: "halt", status: "folded", branch: RUN, commit: null, count: 1,
    line: `${RED} Milestone 4 halted before the PR (cap spent): gate-unit, review-2`,
  });
  assert.equal(tip(w), line.commit);
  assert.equal(w.git("log", "-1", "--format=%s", line.commit).trim(), "Milestone-End-Halt: 1");
  assert.equal(w.git("ls-remote", "--heads", "origin"), heads);
});

test("halt: a second run adds no commit and prints the same line with the same commit", () => {
  const w = scene();
  const first = cli(w, ["--halt", "--items", "a,b"]);
  const refs = S.refs(w);
  assert.deepEqual(cli(w, ["--halt", "--items", "a,b"]), first);
  assert.equal(S.refs(w), refs);
});

test("halt: the number is the one after milestone- or issue/, and --fix works on an issue branch", () => {
  const w = scene("issue/12-fix-loop");
  assert.equal(fix(w).count, 1);
  assert.equal(cli(w, ["--halt", "--items", "x"]).line, `${RED} Milestone 12 halted before the PR (cap spent): x`);
});

test("halt: --items is split on commas, trimmed, emptied of control characters and line separators, and never cut at 300", () => {
  const w = scene();
  const line = cli(w, ["--halt", "--items", [" a , ,b", String.fromCharCode(0x2028), "c,", String.fromCharCode(7), "d\r\ne ,", String.fromCharCode(0x85), "f"].join("")]);
  assert.equal(line.line, `${RED} Milestone 4 halted before the PR (cap spent): a, b c, d e, f`);
  const x = scene();
  const long = Array.from({ length: 60 }, (_, i) => `finding-${i}`).join(",");
  const out = cli(x, ["--halt", "--items", long]);
  assert.ok(out.line.length > 600);
  assert.ok(out.line.endsWith("finding-58, finding-59"));
  assert.ok(!new RegExp("[\\p{Cc}" + String.fromCharCode(0x2028, 0x2029) + "]", "u").test(out.line));
});

test("the window restarts at a Halt commit: the next fix is 1 and a redesign is allowed again", () => {
  const w = scene();
  for (let i = 0; i < 3; i++) fix(w);
  assert.equal(cli(w, ["--redesign"], 1).refused, "bound");
  cli(w, ["--halt", "--items", "x"]);
  assert.equal(fix(w).count, 1);
  assert.equal(cli(w, ["--redesign"]).count, 1);
  assert.equal(fix(w).count, 2);
  assert.equal(fix(w).count, 3);
  assert.equal(fix(w, 1).refused, "bound");
  // A second halt after more commits restarts it again.
  cli(w, ["--halt", "--items", "y"]);
  assert.equal(fix(w).count, 1);
});

test("a redesign spent before a halt does not count after it", () => {
  const w = scene();
  cli(w, ["--redesign"]);
  cli(w, ["--redesign"], 1);
  cli(w, ["--halt", "--items", "x"]);
  assert.equal(cli(w, ["--redesign"]).status, "folded");
});

test("a Halt subject and Fix subjects below the merge base count for nothing", () => {
  const w = S.world();
  S.plantRemote(w, "main", ["Milestone-End-Halt: 1", "Milestone-End-Fix: 1", "Milestone-End-Fix: 2", "Milestone-End-Fix: 3", "Milestone-End-Redesign: 1"]);
  w.branch = RUN;
  w.git("switch", "-c", RUN, "origin/main");
  assert.equal(fix(w).count, 1);
  assert.equal(cli(w, ["--redesign"]).count, 1);
  assert.equal(fix(w).count, 2);
});

test("only a subject that matches exactly counts: a body line, a longer subject, a bad integer and other letter case do not", () => {
  const w = scene();
  plant(
    w,
    "Milestone-End-Fix: 1\n\nbody",
    "feat: x\n\nMilestone-End-Fix: 7",
    "Milestone-End-Fix: 1 extra",
    "Milestone-End-Fix: 1\nsecond line of the subject",
    "Milestone-End-Fix: x",
    "Milestone-End-Fix: 01",
    "Milestone-End-Fix: 0",
    "Milestone-End-Fix: -1",
    "Milestone-End-Fix: 1.5",
    "Milestone-End-Fix:",
    "milestone-end-fix: 3",
    "Milestone-End-Redesign: 2",
    "milestone-end-redesign: 1",
    "Milestone-End-Halt: 2",
    "Milestone-End-Halt: 1 now",
    "Milestone-End-Fix: 2\n\nmore",
  );
  assert.equal(cli(w, ["--redesign"]).count, 1);
  assert.equal(fix(w).count, 3);
  assert.equal(fix(w, 1).refused, "bound");
});

test("a Halt commit with a body still restarts the window, and the log is read in the fixed format", () => {
  const w = scene();
  plant(w, "Milestone-End-Fix: 1", "Milestone-End-Fix: 2", "Milestone-End-Halt: 1\n\nbody", "Milestone-End-Fix: 1");
  const calls = [];
  const rec = (command, args, opts) => (calls.push(args), spawnSync(command, args, opts));
  const line = direct(w, "fix", { git: rec });
  assert.equal(line.count, 2);
  const logs = calls.filter((a) => a.includes("log"));
  assert.ok(logs.length >= 2);
  for (const a of logs) {
    for (const part of ["log.showSignature=false", "-z", "--encoding=UTF-8", "--format=%H%x00%s"]) assert.ok(a.includes(part), `${part} in ${a.join(" ")}`);
    assert.ok(a.includes("--"));
  }
});

