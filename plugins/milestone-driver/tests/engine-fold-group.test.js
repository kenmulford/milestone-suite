"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { S, RUN, fold, g, scene, impl, idle, guarded, direct, body, parents, blob, otherWriter, racer } = require("./engine-fold-support.js");

const run = (w, dir, { expect = 0, moves = false } = {}) => guarded(w, () => S.parsed(S.exec(w, ["fold", "--repo", dir, "--run", RUN, "--group"]), expect), { moves });
const sha = (w, rev, cwd) => g(w, ["rev-parse", rev], { cwd }).trim();

test("--group lands the commit of a checkout on the tip as it is, with its message unchanged and no trailer", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "one\n" }, "fix: repair a\n\nConflict: review-1 (#3 \"x\")\n");
  const head = sha(w, "HEAD", dir);
  const line = run(w, dir, { moves: true });
  assert.deepEqual(line, { command: "fold", mode: "group", status: "folded", branch: RUN, commit: head });
  assert.equal(w.tip(), head);
  assert.equal(body(w, head), "fix: repair a\n\nConflict: review-1 (#3 \"x\")\n");
});

test("--group on an older tip lands one new commit on the new tip that holds both changes, with the message and author of HEAD", () => {
  const w = scene();
  const base = w.tip();
  const first = impl(w, { "a.txt": "one\n" }, "fix: a\n", { base });
  const second = impl(w, { "b.txt": "two\n" }, "fix: b\n\nbody\n", { base, env: { GIT_AUTHOR_NAME: "Pat", GIT_AUTHOR_EMAIL: "p@x.test" } });
  const one = run(w, first, { moves: true });
  const two = run(w, second, { moves: true });
  assert.equal(two.status, "folded");
  assert.deepEqual(parents(w, two.commit), [one.commit]);
  assert.equal(blob(w, two.commit, "a.txt"), "one\n");
  assert.equal(blob(w, two.commit, "b.txt"), "two\n");
  assert.equal(body(w, two.commit), "fix: b\n\nbody\n");
  assert.equal(g(w, ["log", "-1", "--format=%an <%ae>", two.commit]).trim(), "Pat <p@x.test>");
});

test("--group reports a conflict with its files and leaves the run branch where it was", () => {
  const w = scene();
  const base = w.tip();
  const first = impl(w, { "a.txt": "one\n" }, "fix: one\n", { base });
  const second = impl(w, { "a.txt": "two\n" }, "fix: two\n", { base });
  run(w, first, { moves: true });
  const line = run(w, second, { expect: 1 });
  assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "files", "stop"]);
  assert.equal(line.status, "conflict");
  assert.deepEqual(line.files, ["a.txt"]);
});

// A merge of a side branch in a detached checkout at the run tip, as the implementer of a merge entry leaves it.
function merged(w) {
  const side = impl(w, { "side.txt": "s\n" }, "side\n");
  const dir = impl(w, { "a.txt": "one\n" }, "fix: before the merge\n");
  g(w, ["merge", "--no-ff", "-m", "fix: merge the side", sha(w, "HEAD", side)], { cwd: dir });
  return dir;
}

test("--group keeps a merge commit as the merge when the tip is its ancestor", () => {
  const w = scene();
  const dir = merged(w);
  const head = sha(w, "HEAD", dir);
  assert.equal(run(w, dir, { moves: true }).commit, head);
  assert.equal(parents(w, w.tip()).length, 2);
});

test("--group refuses a merge commit when the tip moved, because a rebuilt commit would drop the second parent", () => {
  const w = scene();
  const dir = merged(w);
  otherWriter(w, "another group");
  const line = run(w, dir, { expect: 1 });
  assert.equal(line.status, "refused");
  assert.match(line.stop, /merge commit/);
});

test("--group refuses a HEAD with no commit beyond the tip and a run branch that a worktree has checked out", () => {
  const w = scene();
  assert.match(run(w, idle(w), { expect: 1 }).stop, /no commit beyond the tip/);
  const dir = impl(w, { "a.txt": "one\n" }, "fix: a\n");
  g(w, ["switch", RUN], { cwd: w.root });
  assert.match(run(w, dir, { expect: 1 }).stop, /checked out in a worktree/);
});

test("--group that loses the swap builds again on the tip the other writer left", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "one\n" }, "fix: a\n");
  let other = null;
  const race = racer(w, 1, () => (other = otherWriter(w, "another group")));
  const line = direct(w, () => fold({ repo: dir, branch: RUN, group: true, git: race.git }));
  assert.equal(line.status, "folded");
  assert.equal(race.swaps(), 2);
  assert.deepEqual(parents(w, line.commit), [other]);
  assert.equal(blob(w, line.commit, "a.txt"), "one\n");
});

test("--group usage: it takes no value and no --issue, --items or second mode", () => {
  const w = scene();
  const bad = [
    [["--group", "--issue", "3"], /--issue/],
    [["--group", "--items", "a"], /--items is for --halt/],
    [["--group", "--fix"], /one of/],
    [["--group=1"], /takes no value/],
  ];
  for (const [flags, pattern] of bad) {
    const before = S.refs(w);
    S.usage(S.exec(w, ["fold", "--repo", w.root, "--run", RUN, ...flags]), pattern);
    assert.equal(S.refs(w), before, flags.join(" "));
  }
});
