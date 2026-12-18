"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { conflictsOf } = require("../../scripts/engine/state.js");
const { POSIX, FINISH_JS, prBody, LIMIT, S, BR, INT, cp, subcommand, afterConfig, PINNED, recorder, commitOn, setup, pushed, folder, sha, treeOf, read, finishPath, bodyPath, writeFinish, writeGates, settled, go, finding, finishOf, gatesOf, gateAnswer, hookFile, hasMergeHead, clean } = require("./ready-support.js");

test("gate.js that moves HEAD while it runs is a stop", () => {
  const w = setup();
  writeFinish(w);
  const rec = recorder(gateAnswer(0, "", () => {
    commitOn(w, "late.txt", "x\n", "late");
    writeGates(w);
  }));
  const r = go(w, { rec });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /HEAD moved/);
});

test("a conflict is aborted, the tree is as it was and the call returns fix with ref and files", () => {
  const w = setup();
  commitOn(w, "f.txt", "local\ntwo\nthree\n", "mine");
  settled(w);
  pushed(w, "main", "origin/main", "f.txt", "remote\ntwo\nthree\n");
  const before = sha(w);
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r, { stop: `merge of ${INT} conflicts in f.txt`, action: "fix", ref: INT, files: ["f.txt"] });
  assert.equal(sha(w), before);
  assert.equal(w.git("symbolic-ref", "HEAD").trim(), `refs/heads/${BR}`);
  assert.ok(clean(w));
  assert.equal(hasMergeHead(w), false);
  assert.deepEqual(rec.git("merge")[0].args.slice(0, PINNED.length), PINNED);
  const order = rec.calls.map((c) => afterConfig(c.args).join(" "));
  const merge = order.findIndex((a) => a.startsWith("merge --no-ff"));
  const collect = order.findIndex((a, i) => i > merge && a.startsWith("diff --name-only -z --diff-filter=U"));
  const abort = order.indexOf("merge --abort");
  assert.ok(merge > 0 && collect > merge && abort > collect, order.join("\n"));
  // After the abort HEAD, the tree and the index are read again.
  assert.ok(order.slice(abort + 1).some((a) => a.startsWith("diff --name-only -z --diff-filter=U")));
});

test("a merge abort that fails, or leaves the tree changed, is a stop and never a fix", () => {
  const w = setup();
  commitOn(w, "f.txt", "local\ntwo\nthree\n", "mine");
  settled(w);
  pushed(w, "main", "origin/main", "f.txt", "remote\ntwo\nthree\n");
  const failing = recorder((command, args) => (command === "git" && args[0] === "merge" && args[1] === "--abort" ? { status: 1, stdout: "", stderr: "fatal: nope\n" } : null));
  const r = go(w, { rec: failing });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /abort/);
  assert.equal(hasMergeHead(w), true);
  assert.equal(r.files, undefined);
});

test("a merge that fails with no unmerged path stops with git's first line", () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "new.txt", "remote\n");
  fs.writeFileSync(w.file("new.txt"), "mine\n");
  const r = go(w);
  assert.equal(r.action, "stop");
  assert.match(r.stop, /untracked working tree files/);
  assert.equal(r.files, undefined);
  assert.equal(read(w.file("new.txt")), "mine\n");
  assert.equal(hasMergeHead(w), false);
});

test("a hook that dirties the tree after the merge, or moves HEAD, is a stop that names it", POSIX, () => {
  const dirty = setup();
  settled(dirty);
  pushed(dirty, "main", "origin/main", "i.txt", "i\n");
  hookFile(dirty, "post-merge", "echo changed >> f.txt");
  const r1 = go(dirty);
  assert.equal(r1.action, "stop");
  assert.match(r1.stop, /tracked changes/);

  const moved = setup();
  settled(moved);
  const old = sha(moved);
  pushed(moved, "main", "origin/main", "i.txt", "i\n");
  hookFile(moved, "post-merge", "git reset --hard HEAD^ > /dev/null");
  const r2 = go(moved);
  assert.equal(r2.action, "stop");
  assert.match(r2.stop, /two parents|parents/);
  assert.equal(sha(moved), old);
});

test("a pre-merge-commit hook that refuses leaves no merge in progress and the call stops", POSIX, () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  hookFile(w, "pre-merge-commit", "exit 1");
  const before = sha(w);
  const r = go(w);
  assert.equal(r.action, "stop");
  assert.equal(r.files, undefined);
  assert.equal(hasMergeHead(w), false);
  assert.ok(clean(w));
  assert.equal(sha(w), before);
});

test("commit.gpgsign cannot change the merge: it is made unsigned", POSIX, () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("config", "commit.gpgsign", "true");
  w.git("config", "gpg.program", "false");
  const r = go(w);
  assert.deepEqual(r.merged, [INT]);
  assert.equal(w.git("log", "-1", "--format=%G?").trim(), "N");
});

// A commit made in the second checkout by `change(git, worktree)` on `parent` and pushed to origin as `remoteBranch`.
function pushedBy(w, remoteBranch, parent, change, message = "remote change") {
  const wt = w.repo.worktree;
  const git = (...args) => w.repo.git(args, wt);
  git("checkout", "-q", "-B", "work", parent);
  change(git, wt);
  git("add", "-A");
  git("commit", "-m", message);
  git("push", "--force", "origin", `work:refs/heads/${remoteBranch}`);
}

test("branch.<run>.mergeOptions cannot change the merge: -s ours would drop the remote's changes", () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("config", `branch.${BR}.mergeOptions`, "-s ours");
  const r = go(w);
  assert.deepEqual(r.merged, [INT]);
  assert.equal(w.git("show", "HEAD:i.txt"), "i\n");
});

test("rerere cannot change the merge: a conflict with a recorded resolution is still a fix", () => {
  const w = setup();
  commitOn(w, "f.txt", "local\ntwo\nthree\n", "mine");
  pushed(w, "main", "origin/main", "f.txt", "remote\ntwo\nthree\n");
  w.git("config", "rerere.enabled", "true");
  w.git("config", "rerere.autoUpdate", "true");
  w.git("fetch", "origin");
  const before = sha(w);
  assert.throws(() => w.git("merge", "--no-edit", "origin/main"));
  fs.writeFileSync(w.file("f.txt"), "both\ntwo\nthree\n");
  w.git("add", "f.txt");
  w.git("commit", "-m", "resolved");
  w.git("reset", "--hard", before);
  settled(w);
  assert.deepEqual(go(w), { stop: `merge of ${INT} conflicts in f.txt`, action: "fix", ref: INT, files: ["f.txt"] });
});

test("merge.renames cannot change the merge: a rename on one side still carries the other side's edit", () => {
  const w = setup();
  commitOn(w, "f.txt", "local\ntwo\nthree\n", "mine");
  settled(w);
  pushedBy(w, "main", "origin/main", (git) => git("mv", "f.txt", "g.txt"));
  w.git("config", "merge.renames", "false");
  const r = go(w);
  assert.deepEqual(r.merged, [INT]);
  assert.equal(w.git("show", "HEAD:g.txt"), "local\ntwo\nthree\n");
});

test("merge.directoryRenames cannot change the merge: a file added to a renamed directory is a conflict", () => {
  const w = setup();
  pushedBy(w, "main", "origin/main", (git, wt) => {
    fs.mkdirSync(path.join(wt, "d"));
    fs.writeFileSync(path.join(wt, "d", "a"), "aaaa\nbbbb\n");
    fs.writeFileSync(path.join(wt, "d", "b"), "cccc\ndddd\n");
  });
  w.git("fetch", "origin");
  w.git("merge", "--no-edit", "origin/main");
  commitOn(w, "d/n", "n\n", "add n");
  pushedBy(w, "main", "origin/main", (git) => git("mv", "d", "e"));
  settled(w);
  w.git("config", "merge.directoryRenames", "true");
  assert.deepEqual(go(w), { stop: `merge of ${INT} conflicts in e/n`, action: "fix", ref: INT, files: ["e/n"] });
});

test("merge.renormalize cannot change the merge: a side that changed every line ending still conflicts with an edit", () => {
  const w = setup();
  commitOn(w, "f.txt", "one\nTWO\nthree\n", "mine");
  settled(w);
  pushed(w, "main", "origin/main", "f.txt", "one\r\ntwo\r\nthree\r\n");
  w.git("config", "core.autocrlf", "input");
  w.git("config", "merge.renormalize", "true");
  assert.deepEqual(go(w), { stop: `merge of ${INT} conflicts in f.txt`, action: "fix", ref: INT, files: ["f.txt"] });
});

test("i18n.commitEncoding cannot change the merge commit: it has no encoding header", () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("config", "i18n.commitEncoding", "latin1");
  const r = go(w);
  assert.deepEqual(r.merged, [INT]);
  assert.ok(!/^encoding /m.test(w.git("cat-file", "commit", "HEAD").split("\n\n")[0]));
});

const WRITE_UP = `# Coherence: milestone-6\n\nReviewed: ${"0".repeat(40)}\nTree: ${"0".repeat(40)}\n\n## Findings\n\nNone.\n\n## Proposals\n\nNone.\n`;
const writeUpOf = (w) => w.file(".milestone-config/.runtime/coherence/milestone-6.md");

test("a merge of origin/<run branch> stamps nothing, because its commits were reviewed by no one, and returns step9", () => {
  for (const both of [false, true]) {
    const w = setup();
    settled(w);
    writeFinish(w, { coherence: { findings: [], proposals: [] } });
    S.writeFile(writeUpOf(w), WRITE_UP);
    pushed(w, BR, BR, "r.txt", "r\n", "unreviewed\n\nIssue: #40");
    if (both) pushed(w, "main", "origin/main", "i.txt", "i\n");
    const rec = recorder();
    const r = go(w, { rec });
    assert.equal(r.action, "step9", String(both));
    assert.equal(rec.children().filter((c) => c.args[0] === FINISH_JS).length, 0, String(both));
    assert.equal(read(writeUpOf(w)), WRITE_UP, String(both));
  }
});

test("a finish.json that is not JSON makes the merge of origin/<integration> return step9, runs no finish.js stamp, and leaves the write-up as it was", () => {
  const w = setup();
  settled(w);
  S.writeFile(finishPath(w), "{ nope\n");
  S.writeFile(writeUpOf(w), WRITE_UP);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9", JSON.stringify(r));
  assert.equal(rec.children().filter((c) => c.args[0] === FINISH_JS).length, 0);
  assert.equal(read(writeUpOf(w)), WRITE_UP);
});

test("a finish.json that ready accepts and finish.js rejects (an extra key) stops after the integration merge, naming the file, and finish.json and the write-up stay", () => {
  const w = setup();
  settled(w);
  writeFinish(w, { coherence: { findings: [], proposals: [] }, extra: true });
  S.writeFile(writeUpOf(w), WRITE_UP);
  const finishBefore = read(finishPath(w));
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const r = go(w);
  assert.equal(r.action, "stop", JSON.stringify(r));
  assert.match(r.stop, /^finish\.js stamp failed: finish\.json is not the known shape/);
  assert.equal(read(finishPath(w)), finishBefore);
  assert.equal(read(writeUpOf(w)), WRITE_UP);
});

test("a finish.json that cannot be rewritten stops before the stamp, so the write-up keeps its Reviewed: and Tree: lines", () => {
  const w = setup();
  settled(w);
  writeFinish(w, { coherence: { findings: [], proposals: [] } });
  S.writeFile(writeUpOf(w), WRITE_UP);
  const finishBefore = read(finishPath(w));
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  // writeAtomic opens <file>.<pid>.tmp with the flag wx, so a file already there fails the rewrite.
  S.writeFile(`${finishPath(w)}.${process.pid}.tmp`, "in the way\n");
  const r = go(w);
  assert.equal(r.action, "stop", JSON.stringify(r));
  assert.match(r.stop, /finish\.json: could not be written/);
  assert.equal(read(finishPath(w)), finishBefore);
  assert.equal(read(writeUpOf(w)), WRITE_UP);
});

test("after the merge of origin/<integration> that finish.json follows, finish.js stamp runs, and a nonzero exit stops with its line", () => {
  const w = setup();
  settled(w);
  writeFinish(w, { coherence: { findings: [], proposals: [] } });
  const writeUp = writeUpOf(w);
  S.writeFile(writeUp, WRITE_UP);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  go(w, { rec });
  const stamps = rec.children().filter((c) => c.args[0] === FINISH_JS);
  assert.equal(stamps.length, 1);
  assert.deepEqual(stamps[0].args, [FINISH_JS, "stamp", "--run", BR, "--repo", w.root]);
  const text = read(writeUp);
  assert.ok(text.includes(`Reviewed: ${sha(w)}\nTree: ${treeOf(w)}\n`), text);

  const f = setup();
  settled(f);
  const finishBefore = read(finishPath(f));
  pushed(f, "main", "origin/main", "i.txt", "i\n");
  const failing = recorder((command, args) => (args[0] === FINISH_JS ? { status: 1, stdout: '{"stop":"the write-up lacks its Reviewed: line"}\n', stderr: "" } : null));
  const r = go(f, { rec: failing });
  assert.deepEqual(r, { stop: "finish.js stamp failed: the write-up lacks its Reviewed: line", action: "stop" });
  assert.equal(read(finishPath(f)), finishBefore);
});

test("with no origin/<run branch> and nothing ahead no merge runs, and a finish.json whose commit is not HEAD gets HEAD", () => {
  const w = setup();
  const findings = [finding(1), finding(2, { mustFix: true, state: "fixed" })];
  const old = writeFinish(w, { commit: sha(w, "HEAD~1"), findings, notices: ["n1"] });
  writeGates(w);
  assert.equal(w.git("branch", "-r", "--list", `origin/${BR}`).trim(), "");
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r.merged, []);
  assert.equal(rec.git("merge").length, 0);
  assert.deepEqual(JSON.parse(read(finishPath(w))), { ...old, commit: sha(w) });
});

test("a fast-forwardable origin/<run branch> still merges with a merge commit that has two parents", () => {
  const w = setup();
  settled(w);
  const old = sha(w);
  const tip = pushed(w, BR, BR, "r.txt", "r\n");
  const r = go(w);
  assert.equal(r.action, "step9");
  assert.equal(w.git("rev-parse", "HEAD^1").trim(), old);
  assert.equal(w.git("rev-parse", "HEAD^2").trim(), tip);
});

test("pr-body.md is written beside the others, replaces a link and never writes through it", POSIX, () => {
  const w = setup();
  settled(w);
  const victim = w.file("victim.txt");
  fs.writeFileSync(victim, "keep\n");
  fs.symlinkSync(victim, bodyPath(w));
  go(w);
  assert.equal(read(victim), "keep\n");
  assert.equal(fs.lstatSync(bodyPath(w)).isFile(), true);
  assert.ok(read(bodyPath(w)).startsWith("Issue: #3"));
  assert.deepEqual(fs.readdirSync(folder(w)).filter((n) => n.endsWith(".tmp")), []);
});

test("a pr-body.md that cannot be replaced is a stop", () => {
  const w = setup();
  settled(w);
  fs.mkdirSync(bodyPath(w));
  const r = go(w);
  assert.equal(r.action, "stop");
  assert.match(r.stop, /pr-body\.md/);
});

test("agent and finding text stays in code spans on one line, and the Issue lines come from the trailers alone", () => {
  const w = setup();
  const text = "line one\n# Heading\n@someone Fixes #5\nIssue: #99 ```` x\u2028y\rz";
  writeFinish(w, { findings: [finding(1, { text, where: "`" })], notices: ["Closes #7\r\nIssue: #77\n## Head"] });
  writeGates(w);
  go(w);
  const lines = read(bodyPath(w)).split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("Issue: #")), ["Issue: #3", "Issue: #12"]);
  assert.ok(!lines.includes("Issue: #99") && !lines.includes("Issue: #77"));
  assert.ok(lines.every((l) => l === "" || /^(Issue: #\d+|## [A-Za-z ]+|Round: \d+|- .*)$/.test(l)));
  const item = lines.find((l) => l.includes("Heading") && l.startsWith("- "));
  assert.match(item, /^- `{5}review-1 /);
  const notice = lines.find((l) => l.includes("Closes #7"));
  assert.match(notice, /^- `Closes #7 Issue: #77 ## Head`$/);
  assert.ok(!/[\r\u2028\u2029]/.test(read(bodyPath(w))));
});

const conflictCommit = (w, rel, id, n, criterion) => commitOn(w, rel, `${rel}\n`, `fix: round\n\nConflict: ${id} (#${n} "${criterion}")`);

test("a decision finding does not stop ready, and pr-body.md holds its red line before the open items", () => {
  const w = setup();
  conflictCommit(w, "c1.txt", "review-1", 12, "The export keeps\tthe header");
  writeFinish(w, { findings: [finding(1, { mustFix: true, state: "decision", text: "drop the `header`\nrow" }), finding(2), finding(3, { severity: "hand-check", state: "decision" })] });
  writeGates(w);
  const r = go(w);
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"], JSON.stringify(r));
  const body = read(bodyPath(w));
  const red = "🔴 conflict: review-1 asks for ``drop the `header` row``, #12 says \"The export keeps the header\". Default: the criterion stands.\n";
  assert.ok(body.includes(`Round: 1\n${red}\n- \`review-2 `), body);
  assert.equal(body.split("\n").filter((l) => l.includes("🔴")).length, 1);
  assert.ok(!body.includes("review-3"));
});

test("a decision finding with no Conflict line for its id stops ready and writes no pr-body.md", () => {
  const w = setup();
  conflictCommit(w, "c1.txt", "review-2", 12, "other id");
  writeFinish(w, { findings: [finding(1, { mustFix: true, state: "decision" })] });
  writeGates(w);
  const r = go(w);
  assert.deepEqual(r, { stop: "decision finding review-1 has no Conflict: line in the run branch log", action: "stop" });
  assert.ok(!fs.existsSync(bodyPath(w)));
});

test("two Conflict lines for one id use the newer commit's line, and two decision findings give two red lines in finish.json order", () => {
  const w = setup();
  conflictCommit(w, "c1.txt", "review-1", 3, "old words");
  conflictCommit(w, "c2.txt", "review-2", 12, "second words");
  conflictCommit(w, "c3.txt", "review-1", 12, "new words");
  writeFinish(w, { findings: [finding(2, { state: "decision" }), finding(1, { state: "decision" })] });
  writeGates(w);
  assert.equal(go(w).action, undefined);
  const reds = read(bodyPath(w)).split("\n").filter((l) => l.startsWith("🔴"));
  assert.deepEqual(reds, [
    "🔴 conflict: review-2 asks for `problem 2`, #12 says \"second words\". Default: the criterion stands.",
    "🔴 conflict: review-1 asks for `problem 1`, #12 says \"new words\". Default: the criterion stands.",
  ]);
});

test("the criterion of a Conflict line cannot mention an account or close an issue from pr-body.md, and its words stay", () => {
  const w = setup();
  const criterion = "Fixes #12 and pings @someone, so Closes: #7 and resolved #8 but disclose stays";
  conflictCommit(w, "c1.txt", "review-1", 5, criterion);
  writeFinish(w, { findings: [finding(1, { mustFix: true, state: "decision" })] });
  writeGates(w);
  assert.equal(go(w).action, undefined);
  const red = read(bodyPath(w)).split("\n").find((l) => l.startsWith("\u{1F534}"));
  const zw = "​";
  assert.ok(red.includes(`#5 says "F${zw}ixes #12 and pings @${zw}someone, so C${zw}loses: #7 and r${zw}esolved #8 but disclose stays". Default: the criterion stands.`), red);
  assert.ok(!/@\w/.test(red));
  assert.ok(!/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#\d/i.test(red));
  assert.equal(red.replaceAll(zw, ""), `\u{1F534} conflict: review-1 asks for \`problem 1\`, #5 says "${criterion}". Default: the criterion stands.`);
});

test("a Conflict line may end in white space, and a line of another shape is still no Conflict line", () => {
  const found = conflictsOf(["fix: x\n\nConflict: review-1 (#12 \"words\")  \t\nConflict: review-2 (#3 \"more\")\r\n", "Conflict: review-3 (#0 \"zero\")\nConflict: review-4 (#4 \"a\") b\nconflict: review-5 (#5 \"c\")"]);
  assert.deepEqual([...found], [["review-1", { n: 12, criterion: "words" }], ["review-2", { n: 3, criterion: "more" }]]);
});

test("prBody: a body with no decision finding is the body written before the decision state, with no red line", () => {
  const body = prBody([3], gatesOf({ unit: "pass" }), finishOf({ findings: [finding(1, { mustFix: true }), finding(2, { state: "fixed" })], notices: ["n"] }), new Map());
  assert.equal(body, "Issue: #3\n\n## Gates\n\n- unit: pass `cmd unit`\n- preflight: n/a\n- e2e: n/a\n- destination: n/a\n\n## Code Review\n\nRound: 2\n\n- must-fix `review-1 (important) src/a1.js: problem 1`\n\n## Notices\n\n- `n`\n");
  assert.equal(prBody([3], gatesOf({ unit: "pass" }), finishOf({ findings: [finding(1, { mustFix: true }), finding(2, { state: "fixed" })], notices: ["n"] })), body);
  assert.ok(!body.includes("🔴"));
});

test("prBody: the red lines are never cut by the limit, and the open items are cut as before", () => {
  const open = Array.from({ length: 300 }, (_, i) => finding(i + 1, { text: `t${i + 1} ${"x".repeat(180)}` }));
  const decided = [finding(301, { state: "decision" }), finding(302, { state: "decision" })];
  const conflicts = new Map([["review-301", { n: 4, criterion: "first" }], ["review-302", { n: 5, criterion: "second" }]]);
  const body = prBody([1], gatesOf(), finishOf({ findings: [decided[0], ...open, decided[1]] }), conflicts);
  assert.ok(cp(body) <= LIMIT, String(cp(body)));
  assert.equal(body.split("\n").filter((l) => l.startsWith("🔴")).length, 2);
  const plain = prBody([1], gatesOf(), finishOf({ findings: open }));
  const listed = (b) => b.split("\n").filter((l) => l.startsWith("- `review-")).length;
  assert.ok(listed(body) > 0 && listed(body) <= listed(plain));
  assert.ok(body.includes(`\n${300 - listed(body)} more open items are in finish.json.\n`));
});

test("prBody: the red lines stay below Round and above the open items when there are no open items and when there are notices", () => {
  const conflicts = new Map([["review-1", { n: 4, criterion: "first" }]]);
  const body = prBody([1], gatesOf(), finishOf({ findings: [finding(1, { state: "decision" })], notices: ["n"] }), conflicts);
  assert.ok(body.includes("Round: 2\n🔴 conflict: review-1 asks for `problem 1`, #4 says \"first\". Default: the criterion stands.\n\n## Notices\n"), body);
});

test("prBody: the Issue lines are the trailer numbers, ascending, and a notice-free body has no Notices heading", () => {
  const body = prBody([12, 3, 3], gatesOf(), finishOf());
  assert.ok(body.startsWith("Issue: #3\nIssue: #12\n\n## Gates"));
  assert.ok(!body.includes("## Notices"));
  assert.ok(body.endsWith("\n"));
});

test("prBody: a `Closes #<n>` line follows the Issue line of each issue the caller lists as closing, and no other, so a trailer outside the milestone list closes nothing", () => {
  const body = prBody([12, 3, 7], gatesOf(), finishOf(), new Map(), [12, 3]);
  assert.ok(body.startsWith("Issue: #3\nCloses #3\nIssue: #7\nIssue: #12\nCloses #12\n\n## Gates"), body);
  assert.equal(prBody([3], gatesOf(), finishOf(), new Map(), [99]), prBody([3], gatesOf(), finishOf()), "a number that is no trailer gets no line");
  assert.equal(prBody([3], gatesOf(), finishOf(), new Map(), []), prBody([3], gatesOf(), finishOf()));
});

test("pr-body.md closes by keyword only the trailers that issues.json lists, because brief rewrites that list on each call and an old issue-<n>.md stays behind when an issue leaves the milestone", () => {
  const w = setup();
  settled(w);
  fs.writeFileSync(path.join(folder(w), "issues.json"), "[3, 99]\n");
  fs.writeFileSync(path.join(folder(w), "issue-3.md"), "# #3 title\n");
  fs.writeFileSync(path.join(folder(w), "issue-12.md"), "# #12 title\n");
  go(w);
  const body = read(bodyPath(w));
  assert.ok(body.startsWith("Issue: #3\nCloses #3\nIssue: #12\n\n## Gates"), body);
  assert.ok(!body.includes("Closes #99"), "a listed number with no trailer on the run branch is no shipped issue");
});

test("pr-body.md closes nothing when the run folder has no issues.json or one of an unknown shape, whatever issue files it holds", () => {
  const w = setup();
  settled(w);
  fs.writeFileSync(path.join(folder(w), "issue-3.md"), "# #3 title\n");
  go(w);
  assert.ok(!read(bodyPath(w)).includes("Closes"));
  fs.writeFileSync(path.join(folder(w), "issues.json"), '{"3":true}\n');
  go(w);
  assert.ok(!read(bodyPath(w)).includes("Closes"));
});

test("prBody: a hand-check entry is left out, and the body is the one the same finish.json gives without it", () => {
  const hand = finding(2, { source: "criteria", severity: "hand-check", mustFix: false });
  const kept = [finding(1), finding(3)];
  const without = prBody([1], gatesOf(), finishOf({ findings: kept }));
  const withHand = prBody([1], gatesOf(), finishOf({ findings: [kept[0], hand, kept[1]] }));
  assert.equal(withHand, without);
  assert.ok(!withHand.includes("hand-check") && !withHand.includes("review-2"));
  assert.equal(prBody([1], gatesOf(), finishOf({ findings: [hand] })), prBody([1], gatesOf(), finishOf()));
});

test("prBody: 25 issues and many open findings stay under 20,000 characters, listed in finish.json order, then the count of the rest", () => {
  const trailers = Array.from({ length: 25 }, (_, i) => i + 1);
  const findings = Array.from({ length: 300 }, (_, i) => finding(i + 1, { text: `t${i + 1} ${"x".repeat(180)}` }));
  const body = prBody(trailers, gatesOf({ unit: "pass" }), finishOf({ findings, notices: ["notice one", "notice two"] }));
  assert.ok(cp(body) <= LIMIT, String(cp(body)));
  assert.equal(body.split("\n").filter((l) => l.startsWith("Issue: #")).length, 25);
  const listed = body.split("\n").filter((l) => l.startsWith("- `review-")).map((l) => /review-(\d+)/.exec(l)[1]);
  assert.deepEqual(listed, findings.slice(0, listed.length).map((_, i) => String(i + 1)));
  const k = 300 - listed.length;
  assert.ok(k > 0);
  assert.ok(body.includes(`\n${k} more open items are in finish.json.\n`));
  assert.ok(body.includes("- `notice one`\n- `notice two`\n"));
  const more = prBody(trailers, gatesOf({ unit: "pass" }), finishOf({ findings: findings.slice(0, listed.length + 1), notices: ["notice one", "notice two"] }));
  assert.ok(cp(more) <= LIMIT || !more.includes(" more open items"), "one more fits when the cut leaves room");
});

test("prBody: the limit counts characters of the final text, and the cut falls on the exact boundary", () => {
  const make = (pad, mark = "x") => prBody([1], gatesOf(), finishOf({ findings: [finding(1), finding(2, { text: `end${mark.repeat(pad)}` })] }));
  const base = cp(make(0));
  const fit = make(LIMIT - base);
  assert.equal(cp(fit), LIMIT);
  assert.ok(fit.includes("review-2") && !fit.includes("more open items"));
  const over = make(LIMIT - base + 1);
  assert.ok(!over.includes("review-2"));
  assert.ok(over.includes("\n1 more open items are in finish.json.\n"));
  assert.ok(cp(over) <= LIMIT);
  const astral = make(LIMIT - base, "\u{1F600}");
  assert.equal(cp(astral), LIMIT);
  assert.ok(astral.length > LIMIT);
  assert.ok(astral.includes("review-2"));
});

test("prBody: a fixed part over the limit is written whole and lists no finding", () => {
  const notices = Array.from({ length: 30 }, (_, i) => `n${i} ${"y".repeat(1000)}`);
  const body = prBody([1, 2], gatesOf(), finishOf({ findings: [finding(1), finding(2)], notices }));
  assert.ok(cp(body) > LIMIT);
  for (const n of notices) assert.ok(body.includes(n));
  assert.ok(body.startsWith("Issue: #1\nIssue: #2\n"));
  assert.ok(!body.includes("review-1"));
  assert.ok(body.includes("\n2 more open items are in finish.json.\n"));
});

test("a call that merges and passes runs only the git subcommands the ready step needs and never a tag, push, release or pull request call", () => {
  const w = setup();
  settled(w);
  pushed(w, BR, BR, "r.txt", "r\n");
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  go(w, { rec });
  settled(w);
  go(w, { rec });
  const subs = new Set(rec.calls.filter((c) => c.command === "git").map((c) => subcommand(c.args)));
  const allowed = new Set(["symbolic-ref", "rev-parse", "rev-list", "check-ref-format", "fetch", "merge", "diff", "log", "ls-files", "status"]);
  for (const sub of subs) assert.ok(allowed.has(sub), sub);
  assert.ok(!rec.calls.some((c) => c.command === "gh"));
  assert.ok(!rec.calls.some((c) => c.args.some((a) => a === "tag" || a === "push" || a === "release")));
  for (const c of rec.calls) assert.ok(c.command === "git" || c.command === process.execPath);
});
