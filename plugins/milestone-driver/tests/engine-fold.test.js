"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const test = require("node:test");

const { POSIX, S, ENGINE, RUN, fold, g, lines, scene, profile, impl, idle, orphan, snapshot, guarded, runFold, refused, direct, recording, body, issueLines, parents, blob } = require("./engine-fold-support.js");

test("folds a detached commit onto the run branch as one child of the tip with one trailer", () => {
  const w = scene();
  const tip = w.tip();
  const dir = impl(w, { "a.txt": "one\n" }, "feat: add a\n\nCo-Authored-By: Pat <p@x.test>\nIssue: #99\n");
  const line = runFold(w, dir, 12, { moves: true });
  assert.deepEqual(Object.keys(line), ["command", "status", "branch", "issue", "commit"]);
  assert.deepEqual({ ...line, commit: null }, { command: "fold", status: "folded", branch: RUN, issue: 12, commit: null });
  assert.equal(w.tip(), line.commit);
  assert.deepEqual(parents(w, line.commit), [tip]);
  assert.equal(blob(w, line.commit, "a.txt"), "one\n");
  assert.equal(body(w, line.commit), "feat: add a\n\nCo-Authored-By: Pat <p@x.test>\nIssue: #12\n");
  assert.deepEqual(issueLines(body(w, line.commit)), ["Issue: #12"]);
});

test("a repeat prints noop with the existing commit whatever HEAD is, an unborn HEAD included", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "one\n" }, "add a\n");
  const first = runFold(w, dir, 12, { moves: true });
  const want = { command: "fold", status: "noop", branch: RUN, issue: 12, commit: first.commit };
  assert.deepEqual(runFold(w, dir, 12), want);
  assert.deepEqual(runFold(w, idle(w), 12), want);
  assert.deepEqual(runFold(w, w.repo.worktree, 12), want);
  assert.deepEqual(runFold(w, orphan(w), 12), want);
  assert.equal(w.tip(), first.commit);
});

test("#1 never matches #12 and a trailer that origin already holds is not a fold", () => {
  const w = scene({ seed: { "s.txt": "s\n" }, message: "squash\n\nIssue: #12\n" });
  const one = runFold(w, impl(w, { "one.txt": "1\n" }, "one\n\nIssue: #1\n"), 1, { moves: true });
  assert.equal(one.status, "folded");
  const twelve = runFold(w, impl(w, { "twelve.txt": "12\n" }, "twelve\n"), 12, { moves: true });
  assert.equal(twelve.status, "folded");
  const again = runFold(w, idle(w), 1);
  assert.deepEqual(again, { command: "fold", status: "noop", branch: RUN, issue: 1, commit: one.commit });
});

test("a HEAD commit with no change becomes one empty commit that holds its message", () => {
  const w = scene();
  const dir = impl(w, {}, "evidence: nothing to change\n\nChecked the three call sites.\n");
  const line = runFold(w, dir, 7, { moves: true });
  assert.equal(line.status, "folded");
  assert.equal(g(w, ["rev-parse", `${line.commit}^{tree}`]), g(w, ["rev-parse", `${parents(w, line.commit)[0]}^{tree}`]));
  assert.equal(body(w, line.commit), "evidence: nothing to change\n\nChecked the three call sites.\n\nIssue: #7\n");
});

const messages = [
  ["plain", "subject\n\nbody\n", "subject\n\nbody\n\nIssue: #N\n"],
  ["trailer paragraph", "subject\n\nbody\n\nCo-Authored-By: A <a@x.test>\nSigned-off-by: B <b@x.test>\n", "subject\n\nbody\n\nCo-Authored-By: A <a@x.test>\nSigned-off-by: B <b@x.test>\nIssue: #N\n"],
  ["lines elsewhere", "subject\n\nIssue: #3\n\nbody\nIssue: #4\n\n\n", "subject\n\nbody\n\nIssue: #N\n"],
  ["the same number", "subject\n\nIssue: #N\n", "subject\n\nIssue: #N\n"],
  ["a longer number", "subject\n\nIssue: #N0\n", "subject\n\nIssue: #N\n"],
  ["only trailers", "Issue: #5\nIssue: #6\n", "Fold of #N\n\nIssue: #N\n"],
  ["a subject that looks like a trailer", "fix: thing\n", "fix: thing\n\nIssue: #N\n"],
  ["argument-like text", "--amend -F /etc/passwd\n\n-m x\n", "--amend -F /etc/passwd\n\n-m x\n\nIssue: #N\n"],
  ["blank tail", "subject\n\n\n\n", "subject\n\nIssue: #N\n"],
  ["a mention is not a trailer line", "subject\n\nSee Issue: #8\n  Issue: #7\n", "subject\n\nSee Issue: #8\n  Issue: #7\n\nIssue: #N\n"],
];
test("the trailer replaces every Issue: # line and stands last", () => {
  const w = scene();
  messages.forEach(([name, message, want], i) => {
    const n = 200 + i;
    const dir = impl(w, { [`m${i}.txt`]: "x\n" }, message.replaceAll("N", String(n)));
    const line = S.parsed(S.exec(w, ["fold", "--repo", dir, "--run", RUN, "--issue", String(n)]));
    assert.equal(body(w, line.commit), want.replaceAll("N", String(n)), name);
  });
});

async function parallel(count) {
  const w = scene();
  const base = w.tip();
  const dirs = Array.from({ length: count }, (_, i) => impl(w, { [`f${i}.txt`]: `${i}\n` }, `change ${i}\n`));
  const before = snapshot(w, RUN);
  const results = await Promise.all(
    dirs.map(
      (dir, i) =>
        new Promise((resolve) => {
          const args = [ENGINE, "fold", "--repo", dir, "--run", RUN, "--issue", String(i + 1)];
          const child = childProcess.spawn(process.execPath, args, { env: { ...w.repo.env }, stdio: ["ignore", "pipe", "pipe"] });
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (d) => (stdout += d));
          child.stderr.on("data", (d) => (stderr += d));
          child.on("close", (code) => resolve({ code, stdout, stderr }));
        }),
    ),
  );
  for (const r of results) {
    assert.deepEqual([r.code, r.stderr], [0, ""], r.stdout);
    assert.equal(JSON.parse(r.stdout).status, "folded");
  }
  assert.deepEqual(snapshot(w, RUN), before);
  const chain = g(w, ["rev-list", "--parents", `${base}..refs/heads/${RUN}`]).trim().split("\n");
  assert.equal(chain.length, count);
  assert.ok(chain.every((row) => row.split(" ").length === 2));
  const found = chain.map((row) => issueLines(body(w, row.split(" ")[0])));
  assert.deepEqual(found.map((l) => l.length), Array(count).fill(1));
  assert.deepEqual(found.flat().sort(), Array.from({ length: count }, (_, i) => `Issue: #${i + 1}`).sort());
  for (let i = 0; i < count; i++) assert.equal(blob(w, `refs/heads/${RUN}`, `f${i}.txt`), `${i}\n`);
}
test("three folds started at once leave three commits", () => parallel(3));
test("eight folds started at once all fold", () => parallel(8));

test("two folds on different lines both land, a clash on one line is a conflict that changes nothing, and a rebased checkout then lands", () => {
  const w = scene({ seed: { "f.txt": lines() } });
  const a = impl(w, { "f.txt": lines({ 2: "A2" }) }, "edit line 2\n");
  const b = impl(w, { "f.txt": lines({ 8: "B8" }) }, "edit line 8\n");
  const c = impl(w, { "f.txt": lines({ 2: "C2" }), "c.txt": "c\n" }, "clash and add c\n");
  runFold(w, a, 1, { moves: true });
  const second = runFold(w, b, 2, { moves: true });
  assert.equal(blob(w, second.commit, "f.txt"), lines({ 2: "A2", 8: "B8" }));
  const tip = w.tip();
  const line = runFold(w, c, 3, { expect: 1 });
  assert.deepEqual(Object.keys(line), ["command", "status", "branch", "issue", "files", "stop"]);
  assert.deepEqual([line.status, line.files], ["conflict", ["f.txt"]]);
  assert.match(line.stop, /f\.txt/);
  assert.equal(w.tip(), tip);
  g(w, ["rebase", "-X", "ours", tip], { cwd: c });
  const landed = runFold(w, c, 3, { moves: true });
  assert.equal(landed.status, "folded");
  assert.equal(blob(w, landed.commit, "f.txt"), lines({ 2: "A2", 8: "B8" }));
  assert.equal(blob(w, landed.commit, "c.txt"), "c\n");
});

test("conflict names are literal whatever the user's merge, diff and quoting settings are", POSIX, () => {
  const odd = "uni é/we\nird.txt";
  const w = scene({
    seed: { [odd]: lines(), "z.txt": lines() },
    config: { "core.quotePath": "true", "diff.renames": "false", "merge.renames": "false", "merge.conflictStyle": "diff3" },
  });
  const a = impl(w, { [odd]: lines({ 2: "A2" }), "z.txt": lines({ 2: "A2" }) }, "a\n");
  const b = impl(w, { [odd]: lines({ 2: "B2" }), "z.txt": lines({ 2: "B2" }) }, "b\n");
  runFold(w, a, 1, { moves: true });
  const line = runFold(w, b, 2, { expect: 1 });
  assert.deepEqual(line.files, [odd, "z.txt"]);
});

test("only milestone-* and issue/* run branches are accepted", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  for (const name of ["main", "develop", "feature/x", "release/1"]) {
    if (name !== "main") g(w, ["branch", name]);
    const line = refused(w, dir, 12, /./, { branch: name });
    assert.equal(line.branch, name);
  }
  g(w, ["branch", "issue/12-fix-thing"]);
  assert.equal(runFold(w, dir, 12, { branch: "issue/12-fix-thing", moves: true }).status, "folded");
  assert.equal(runFold(w, dir, 12, { moves: true }).status, "folded");
});

test("a name that is not a safe ref name is refused before any git call that takes it", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const names = ["milestone-4\nx", "milestone-4 x", "milestone-4..x", "-milestone-4", "milestone-4@{0}", "milestone-4~1", "milestone-4:x", "milestone-4\\x", "issue/", "milestone-", "milestone-4\tx"];
  for (const name of names) {
    const rec = recording();
    const result = guarded(w, () => direct(w, () => fold({ repo: dir, branch: name, issue: 12, git: rec.git })), { branch: "none" });
    assert.equal(result.status, "refused", JSON.stringify(name));
    assert.ok(!/[\r\n]/.test(result.stop));
    assert.ok(!rec.calls.some((c) => c.args.some((a) => a.includes(name))), JSON.stringify(name));
  }
  const ok = recording();
  assert.equal(direct(w, () => fold({ repo: dir, branch: RUN, issue: 12, git: ok.git })).status, "folded");
});

test("a name git rejects as a ref is refused, and a tag or remote of the same name is never read", () => {
  const w = scene({ seed: { "s.txt": "s\n" } });
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  refused(w, dir, 12, /./, { branch: "milestone-4.lock" });
  refused(w, dir, 12, /./, { branch: "milestone-4/" });
  g(w, ["tag", "milestone-9-tag", "main"]);
  g(w, ["update-ref", "refs/remotes/origin/milestone-9-remote", "main"]);
  refused(w, dir, 12, /does not exist/, { branch: "milestone-9-tag" });
  refused(w, dir, 12, /does not exist/, { branch: "milestone-9-remote" });
  const tip = w.tip();
  g(w, ["tag", RUN, "main~1"]);
  const line = runFold(w, dir, 12, { moves: true });
  assert.deepEqual(parents(w, line.commit), [tip]);
  const rec = recording();
  const other = impl(w, { "b.txt": "2\n" }, "add b\n");
  direct(w, () => fold({ repo: other, branch: RUN, issue: 13, git: rec.git }));
  assert.ok(rec.calls.some((c) => c.args.includes(`refs/heads/${RUN}`)));
  assert.ok(!rec.calls.some((c) => c.args.includes(RUN) || c.args.includes(`origin/main`)));
});

test("a branch that any worktree has checked out is refused, and folds once none has", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  g(w, ["switch", RUN]);
  refused(w, dir, 12, /checked out/);
  g(w, ["switch", "main"]);
  g(w, ["switch", RUN], { cwd: w.repo.worktree });
  refused(w, dir, 12, /checked out/);
  g(w, ["switch", "--detach"], { cwd: w.repo.worktree });
  const own = S.temp("fold-own-");
  g(w, ["worktree", "add", own, RUN]);
  profile(own);
  w.dirs.push(own);
  refused(w, own, 12, /checked out/);
  g(w, ["worktree", "remove", "--force", own]);
  const gone = S.temp("fold-gone-");
  g(w, ["worktree", "add", gone, RUN]);
  fs.rmSync(gone, { recursive: true, force: true });
  assert.match(g(w, ["worktree", "list", "--porcelain"]), /^prunable /m);
  refused(w, dir, 12, /checked out/);
  g(w, ["worktree", "prune"]);
  assert.equal(runFold(w, dir, 12, { moves: true }).status, "folded");
});

