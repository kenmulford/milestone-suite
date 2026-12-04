"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, BASE, PROFILE, POSIX, T, issue, openPr, mergedPr } = require("./support.js");

const S = support();
const DRIVER = ".milestone-config/driver.json";
const LINE = ".claude/worktrees/";
const OPEN = { issues: [issue(5)] };

// The profile is committed and pushed, as begin requires: a parallel implementer folds from its own worktree, which has only what origin holds.
function world() {
  const w = S.world();
  w.git("add", DRIVER);
  w.git("commit", "-m", "the profile");
  w.git("push", "origin", "main");
  w.repo.git(["merge", "--ff-only", "main"], w.repo.worktree);
  return w;
}
const go = (w, o = {}, rest, opts) => S.begin(w, { ...OPEN, ...o }, rest, opts);
const ok = (w, o, rest, opts) => S.parsed(go(w, o, rest, opts).r);
const stop = (w, pattern, o, rest, opts) => S.stopped(go(w, o, rest, opts).r, pattern);
const exclude = (w) => path.join(w.root, ".git", "info", "exclude");
const onFeature = (w) => w.git("switch", "-c", "feature");
const stashes = (w) => w.git("stash", "list").split("\n").filter(Boolean);
// Every branch ref, HEAD and the stash list: what a stop before the moves must leave as it was.
const picture = (w) => [w.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/"), S.head(w), stashes(w)];

// begin ends on no branch, at the tip of the run branch, because triage reads the tree that build builds on.
function assertDetachedAtRun(w, message) {
  assert.throws(() => w.git("symbolic-ref", "-q", "HEAD"), message);
  assert.equal(S.sha(w, "HEAD"), S.sha(w, `refs/heads/${BASE}`), message);
}

test("a clean checkout: the run branch is cut at origin's tip, the checkout ends detached at it, one JSON line", T, () => {
  const w = world();
  const out = ok(w);
  assert.deepEqual(Object.keys(out), ["runBranch", "runFolder", "action"]);
  assert.deepEqual(out, { runBranch: BASE, runFolder: S.runFolder(w), action: "cut" });
  assertDetachedAtRun(w);
  assert.equal(S.sha(w, "HEAD"), S.sha(w, "refs/remotes/origin/main"));
  assert.equal(S.sha(w, `refs/heads/${BASE}`), S.sha(w, "refs/remotes/origin/main"));
  assert.ok(fs.statSync(out.runFolder).isDirectory());
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out.runFolder, "untracked.json"), "utf8")), []);
});

// The commit is made on a branch of its own, so it adds a file that origin's integration branch lacks.
function runBranchWithFile(w, name) {
  w.git("switch", "-c", BASE);
  fs.writeFileSync(w.file(name), "folded\n");
  w.git("add", name);
  w.git("commit", "-m", "folded work");
  w.git("switch", "main");
}

test("a run branch that holds a commit origin lacks puts that commit's file in the working tree", T, () => {
  const w = world();
  runBranchWithFile(w, "folded.txt");
  assert.ok(!fs.existsSync(w.file("folded.txt")));
  assert.equal(ok(w).action, "attached");
  assertDetachedAtRun(w);
  assert.equal(fs.readFileSync(w.file("folded.txt"), "utf8"), "folded\n");
  assert.equal(S.sha(w, "refs/heads/main"), S.sha(w, "refs/remotes/origin/main"));
});

test("a failed detach is a stop with git's first line, and the checkout stays on the integration branch", T, () => {
  const w = world();
  runBranchWithFile(w, "folded.txt");
  fs.writeFileSync(w.file("folded.txt"), "mine\n");
  const tip = S.sha(w, `refs/heads/${BASE}`);
  const line = stop(w, /^git switch: cannot detach at /);
  assert.ok(line.startsWith(`git switch: cannot detach at ${BASE} (`) && line.endsWith(")"), line);
  assert.ok(!/[\r\n]/.test(line), line);
  assert.match(line, /untracked working tree files would be overwritten/);
  assert.equal(S.head(w), "refs/heads/main");
  assert.equal(S.sha(w, `refs/heads/${BASE}`), tip);
  assert.equal(fs.readFileSync(w.file("folded.txt"), "utf8"), "mine\n");
});

test("a commit only the local integration branch holds is not on the run branch, and a fast-forward moves the checkout", T, () => {
  const ahead = world();
  fs.writeFileSync(ahead.file("local.txt"), "x\n");
  ahead.git("add", "local.txt");
  ahead.git("commit", "-m", "unpushed");
  ok(ahead);
  assert.equal(S.sha(ahead, `refs/heads/${BASE}`), S.sha(ahead, "refs/remotes/origin/main"));
  assert.notEqual(S.sha(ahead, "refs/heads/main"), S.sha(ahead, `refs/heads/${BASE}`));

  const behind = world();
  const tip = S.advanceOrigin(behind);
  ok(behind);
  assert.equal(S.sha(behind, "refs/heads/main"), tip);
  assert.equal(S.sha(behind, `refs/heads/${BASE}`), tip);
  assert.equal(fs.readFileSync(behind.file("ahead.txt"), "utf8"), "ahead\n");
});

test("a failed fast-forward is not a stop, and a missing local integration branch is created at origin's", T, () => {
  const w = world();
  fs.writeFileSync(w.file("local.txt"), "x\n");
  w.git("add", "local.txt");
  w.git("commit", "-m", "diverge");
  const local = S.sha(w, "HEAD");
  S.advanceOrigin(w);
  assert.equal(ok(w).action, "cut");
  assert.equal(S.sha(w, "refs/heads/main"), local);

  const gone = world();
  onFeature(gone);
  gone.git("branch", "-D", "main");
  ok(gone);
  assertDetachedAtRun(gone);
  assert.equal(S.sha(gone, "refs/heads/main"), S.sha(gone, "refs/remotes/origin/main"));
});

test("a switch is judged by the state it leaves: a post-checkout hook that fails after it is no stop", POSIX, () => {
  const w = world();
  onFeature(w);
  const hook = path.join(w.root, ".git", "hooks", "post-checkout");
  S.writeFile(hook, "#!/bin/sh\nexit 1\n");
  fs.chmodSync(hook, 0o755);
  assert.equal(ok(w).action, "cut");
  assertDetachedAtRun(w);
  assert.equal(S.sha(w, "refs/heads/main"), S.sha(w, "refs/remotes/origin/main"));

  // On the integration branch already, only the detach runs the hook.
  const onMain = world();
  const mainHook = path.join(onMain.root, ".git", "hooks", "post-checkout");
  S.writeFile(mainHook, "#!/bin/sh\nexit 1\n");
  fs.chmodSync(mainHook, 0o755);
  assert.equal(ok(onMain).action, "cut");
  assertDetachedAtRun(onMain);
});

test("a merged pull request of the name makes the next run -2, and -3 after that", T, () => {
  const w = world();
  assert.equal(ok(w, { merged: [mergedPr(BASE)] }).runBranch, `${BASE}-2`);
  const w3 = world();
  const merged = [mergedPr(BASE), mergedPr(`${BASE}-2`, { number: 2 })];
  assert.equal(ok(w3, { merged }).runBranch, `${BASE}-3`);
});

test("--issue names the branch issue/<n>-<slug>", T, () => {
  const w = world();
  const out = ok(w, { single: issue(5, { title: "Fix the thing" }) }, ["--issue", "5"]);
  assert.equal(out.runBranch, "issue/5-fix-the-thing");
  assert.equal(out.runFolder, S.runFolder(w, "issue/5-fix-the-thing"));
});

test("a second begin attaches the run branch with the same runBranch and runFolder, and a branch that holds a commit is never reset", T, () => {
  const w = world();
  const first = ok(w);
  assert.equal(first.action, "cut");
  assertDetachedAtRun(w);
  S.advanceOrigin(w);
  const work = S.plantLocal(w, BASE, ["work"], "refs/heads/main");
  const again = ok(w);
  assert.deepEqual({ ...again, action: "cut" }, first);
  assert.equal(again.action, "attached");
  assert.equal(S.sha(w, `refs/heads/${BASE}`), work);
  assertDetachedAtRun(w);
});

test("a run branch with no commit, no pull request and no worktree is recut; each of those three keeps it", T, () => {
  const stale = (w) => {
    const old = S.sha(w, "refs/heads/main");
    w.git("branch", BASE, old);
    S.advanceOrigin(w);
    return old;
  };
  const w = world();
  const old = stale(w);
  assert.equal(ok(w).action, "recut");
  assert.equal(S.sha(w, `refs/heads/${BASE}`), S.sha(w, "refs/remotes/origin/main"));
  assert.notEqual(old, S.sha(w, `refs/heads/${BASE}`));

  const pr = world();
  const prOld = stale(pr);
  assert.equal(ok(pr, { open: [openPr(BASE)] }).action, "attached");
  assert.equal(S.sha(pr, `refs/heads/${BASE}`), prOld);

  const wt = world();
  const wtOld = stale(wt);
  wt.git("worktree", "add", path.join(S.temp("begin-wt-"), "w"), BASE);
  assert.equal(ok(wt).action, "attached");
  assert.equal(S.sha(wt, `refs/heads/${BASE}`), wtOld);

  const remote = world();
  const remoteOld = stale(remote);
  S.plantRemote(remote, BASE, ["only on origin"], "refs/heads/main");
  assert.equal(ok(remote).action, "attached");
  assert.equal(S.sha(remote, `refs/heads/${BASE}`), remoteOld);

  const local = world();
  stale(local);
  const mine = S.plantLocal(local, BASE, ["mine"], "refs/heads/main");
  assert.equal(ok(local).action, "attached");
  assert.equal(S.sha(local, `refs/heads/${BASE}`), mine);
});

test("a run branch that exists only on origin is attached as a local branch at origin's commit, and neither ref is reset", T, () => {
  const w = world();
  const tip = S.plantRemote(w, BASE, ["remote work"]);
  assert.equal(ok(w).action, "attached");
  assert.equal(S.sha(w, `refs/heads/${BASE}`), tip);
  assert.equal(S.sha(w, `refs/remotes/origin/${BASE}`), tip);
  assertDetachedAtRun(w);
});

test("no other branch and no worktree is adopted: a head named like the run branch's sibling is left alone", T, () => {
  const w = world();
  const sibling = S.plantLocal(w, "issue/9-else", ["else"]);
  ok(w);
  assert.equal(S.sha(w, "refs/heads/issue/9-else"), sibling);
});

test("another builder: a branch that holds a commit or a trailer of an issue in the list stops the call, and nothing moves", T, () => {
  const cases = {
    "issue branch with a commit": (w) => S.plantLocal(w, "issue/5-x", ["work"]),
    "issue branch on origin only": (w) => S.plantRemote(w, "issue/5", ["work"]),
    "milestone branch with the trailer": (w) => S.plantLocal(w, "milestone-4-old", ["work\n\nIssue: #5"]),
    "remote milestone branch with the trailer": (w) => S.plantRemote(w, "milestone-4", ["work\n\nIssue: #5"]),
    "other issue branch with the trailer": (w) => S.plantLocal(w, "issue/9-else", ["work\n\nIssue: #5\n"]),
  };
  for (const [name, make] of Object.entries(cases)) {
    const w = world();
    onFeature(w);
    make(w);
    const before = picture(w);
    stop(w, /#5/);
    assert.deepEqual(picture(w), before, name);
    assert.ok(!S.exists(w, `refs/heads/${BASE}`), name);
    assert.ok(!fs.existsSync(S.runFolder(w)), name);
  }
});

test("another builder: heads that do not count", T, () => {
  const cases = {
    "merged pull request of the head": [(w) => S.plantLocal(w, "issue/5-x", ["work"]), { merged: [mergedPr("issue/5-x")] }],
    "issue branch with no commit": [(w) => w.git("branch", "issue/5-x", "origin/main"), {}],
    "another issue's number is a longer one": [(w) => S.plantLocal(w, "issue/55-x", ["work"]), {}],
    "trailer of #55 for issue 5": [(w) => S.plantLocal(w, "milestone-4-old", ["work\n\nIssue: #55"]), {}],
    "trailer words inside a line": [(w) => S.plantLocal(w, "milestone-4-old", ["see Issue: #5 here"]), {}],
    "issue not in the list": [(w) => S.plantLocal(w, "issue/9-else", ["work"]), {}],
    "the run branch itself": [(w) => S.plantLocal(w, BASE, ["work\n\nIssue: #5"]), {}],
    "a branch of another form": [(w) => S.plantLocal(w, "feature/x", ["work\n\nIssue: #5"]), {}],
  };
  for (const [name, [make, o]] of Object.entries(cases)) {
    const w = world();
    make(w);
    assert.ok(["cut", "attached"].includes(ok(w, o).action), name);
  }
});

test("another builder: an open pull request stops by its head or a whole trailer line, never a fork's or the run branch's own", T, () => {
  const stops = {
    "issue head": openPr("issue/5-y"),
    "trailer in the body of a run branch": openPr("milestone-4-z", { body: "text\r\nIssue: #5\r\n" }),
    "trailer in a commit": openPr("milestone-4-z", { commitMessages: ["c\n\nIssue: #5"] }),
  };
  for (const [name, pr] of Object.entries(stops)) {
    const w = world();
    onFeature(w);
    const before = picture(w);
    stop(w, /#5|pull request/, { open: [pr] });
    assert.deepEqual(picture(w), before, name);
  }
  const passes = {
    "fork": openPr("issue/5-y", { isCrossRepository: true }),
    "run branch itself": openPr(BASE, { body: "Issue: #5" }),
    "head of another form": openPr("feature/x", { body: "Issue: #5" }),
    "other issue number": openPr("milestone-4-z", { body: "Issue: #55", commitMessages: ["Issue: #50"] }),
    "issue head of an issue not in the list": openPr("issue/9-y"),
  };
  for (const [name, pr] of Object.entries(passes)) {
    const w = world();
    assert.ok(["cut", "attached"].includes(ok(w, { open: [pr] }).action), name);
  }
});

test("tracked changes after save stop with the file names, move nothing and keep what save made", T, () => {
  const w = world();
  onFeature(w);
  fs.writeFileSync(w.file("README.md"), "edited\n");
  fs.writeFileSync(w.file("tracked2.txt"), "t\n");
  w.git("add", "tracked2.txt");
  const before = picture(w);
  const line = stop(w, /README\.md/);
  assert.match(line, /tracked2\.txt/);
  assert.deepEqual(picture(w), before);
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");

  const detached = world();
  detached.git("switch", "--detach", S.plant(detached, ["loose"]));
  const loose = S.sha(detached, "HEAD");
  fs.writeFileSync(detached.file("README.md"), "edited\n");
  stop(detached, /README\.md/);
  assert.equal(S.sha(detached, `refs/milestone-saved/${loose}`), loose);
});

test("a long list of tracked changes is cut at the end of a whole name, with the count and how many are left out", T, () => {
  const w = world();
  onFeature(w);
  const files = Array.from({ length: 40 }, (_, i) => `a-rather-long-file-name-${String(i).padStart(4, "0")}.txt`);
  for (const f of files) fs.writeFileSync(w.file(f), "1\n");
  w.git("add", ...files);
  w.git("commit", "-m", "many");
  for (const f of files) fs.writeFileSync(w.file(f), "2\n");
  const line = stop(w, /tracked changes remain/);
  assert.ok(line.length <= 300, String(line.length));
  const m = /\((\d+) files\): (.*) and (\d+) more$/.exec(line);
  assert.ok(m, line);
  assert.equal(m[1], "40");
  const shown = m[2].split(", ");
  assert.ok(shown.every((f) => files.includes(f)));
  assert.equal(shown.length + Number(m[3]), 40);
});

test("--repo as a linked worktree stops with one line before save, and nothing moves", T, () => {
  const w = world();
  const wt = w.repo.worktree;
  const loose = S.plant(w, ["loose"]);
  w.repo.git(["switch", "--detach", loose], wt);
  const before = picture(w);
  const r = S.exec(w, ["begin", "--repo", wt, "--milestone", "6"], { stub: S.mkStub(S.table(OPEN)) });
  S.stopped(r, /worktree/);
  assert.deepEqual(picture(w), before);
  assert.equal(w.git("for-each-ref", "refs/milestone-saved/").trim(), "");
  assert.ok(!S.exists(w, `refs/heads/${BASE}`));
});

test("an unfinished merge stops with one line", T, () => {
  const w = world();
  onFeature(w);
  fs.writeFileSync(w.file("README.md"), "feature\n");
  w.git("commit", "-am", "feature");
  w.git("switch", "main");
  fs.writeFileSync(w.file("README.md"), "main\n");
  w.git("commit", "-am", "main");
  w.git("switch", "feature");
  assert.throws(() => w.git("merge", "main"));
  const before = picture(w);
  stop(w, /merge/);
  assert.deepEqual(picture(w), before);
});

test("a failed fetch stops with one line and moves no branch and switches no checkout", T, () => {
  const w = world();
  onFeature(w);
  w.git("remote", "set-url", "origin", path.join(w.home, "no-such-remote"));
  const before = picture(w);
  stop(w, /fetch/);
  assert.deepEqual(picture(w), before);
  assert.ok(!fs.existsSync(S.runFolder(w)));
});

test("fetch does not prune, so the only ref of a commit stays", T, () => {
  const w = world();
  w.git("config", "fetch.prune", "true");
  const tip = S.plantRemote(w, "gone-upstream", ["only here"]);
  ok(w);
  assert.equal(S.sha(w, "refs/remotes/origin/gone-upstream"), tip);
});

test("a commit made on the run branch while begin lists the branches that hold commits is not lost by the recut", POSIX, () => {
  const w = world();
  w.git("branch", BASE, "HEAD");
  S.advanceOrigin(w);
  // The listing runs first and prints what it saw; the commit lands after it and before the run branch's sha is read.
  const make = [
    'case "$*" in *--no-merged=refs/remotes/origin/main*)',
    '  OUT=$(mktemp)',
    '  "$REAL" "$@" > "$OUT"',
    `  T=$("$REAL" rev-parse refs/heads/${BASE}^{tree})`,
    `  C=$("$REAL" commit-tree "$T" -p refs/heads/${BASE} -m late)`,
    `  "$REAL" update-ref refs/heads/${BASE} "$C"`,
    '  cat "$OUT"',
    "  exit 0;;",
    "esac",
  ].join("\n");
  const shim = S.shimGit("late-commit", "for-each-ref", { before: make });
  assert.equal(ok(w, {}, undefined, { shim }).action, "attached");
  assert.equal(w.git("log", "-1", "--format=%s", `refs/heads/${BASE}`).trim(), "late");
});

test("a run branch that holds a commit is kept when the file system reads its name in another letter case", T, (t) => {
  const w = world();
  const variant = `${BASE[0].toUpperCase()}${BASE.slice(1)}`;
  const tip = S.plantLocal(w, variant, ["work"], "refs/heads/main");
  if (!S.exists(w, `refs/heads/${BASE}`)) return t.skip("the file system does not fold case");
  assert.equal(ok(w).action, "attached");
  assert.equal(S.sha(w, `refs/heads/${BASE}`), tip);
});

test("the run branch is made with the expected old value, so a branch that appeared meanwhile stops the call", POSIX, () => {
  const w = world();
  fs.writeFileSync(w.file("local.txt"), "x\n");
  w.git("add", "local.txt");
  w.git("commit", "-m", "unpushed");
  const shim = S.shimGit("race", "update-ref", { before: `"$REAL" update-ref refs/heads/${BASE} HEAD` });
  stop(w, /changed while|moved|appeared/, {}, undefined, { shim });
  assert.equal(S.sha(w, `refs/heads/${BASE}`), S.sha(w, "HEAD"));
});

test("a recut uses the old value too", POSIX, () => {
  const w = world();
  w.git("branch", BASE, "HEAD");
  S.advanceOrigin(w);
  const moved = S.plantLocal(w, "other", ["x"], "refs/heads/main");
  const shim = S.shimGit("race", "update-ref", { before: `"$REAL" update-ref refs/heads/${BASE} ${moved}` });
  stop(w, /changed while|moved|appeared/, {}, undefined, { shim });
  assert.equal(S.sha(w, `refs/heads/${BASE}`), moved);
});

test("info/exclude gets the line once and keeps its bytes, also with no final newline or CRLF", T, () => {
  const cases = [
    ["# keep\nfoo", `# keep\nfoo\n${LINE}\n`],
    ["a\r\nb\r\n", `a\r\nb\r\n${LINE}\r\n`],
    [`x\n${LINE}\ny\n`, `x\n${LINE}\ny\n`],
    [`x\r\n${LINE}`, `x\r\n${LINE}`],
    ["", `${LINE}\n`],
  ];
  for (const [before, after] of cases) {
    const w = world();
    fs.writeFileSync(exclude(w), before);
    ok(w);
    ok(w);
    assert.equal(fs.readFileSync(exclude(w), "utf8"), after, JSON.stringify(before));
  }
  const fresh = world();
  ok(fresh);
  ok(fresh);
  assert.equal(fs.readFileSync(exclude(fresh), "utf8").split("\n").filter((l) => l === LINE).length, 1);
});

test("info/exclude is not followed when it is a link: stop, and nothing moves", POSIX, () => {
  const w = world();
  const real = path.join(w.home, "real-exclude");
  fs.writeFileSync(real, "x\n");
  fs.rmSync(exclude(w), { force: true });
  fs.mkdirSync(path.dirname(exclude(w)), { recursive: true });
  fs.symlinkSync(real, exclude(w));
  const before = picture(w);
  stop(w, /exclude/);
  assert.equal(fs.readFileSync(real, "utf8"), "x\n");
  assert.deepEqual(picture(w), before);
});

test("the untracked files present at begin are recorded, an ignored file is not, and a later save stashes only the others", T, () => {
  const w = world();
  fs.writeFileSync(w.file(".gitignore"), "ign.log\n");
  w.git("add", ".gitignore");
  w.git("commit", "-m", "ignore");
  w.git("push", "origin", "main");
  fs.writeFileSync(w.file("x y.txt"), "mine\n");
  S.writeFile(w.file("dir/n.txt"), "mine\n");
  fs.writeFileSync(w.file("ign.log"), "log\n");
  const out = ok(w);
  const list = JSON.parse(fs.readFileSync(path.join(out.runFolder, "untracked.json"), "utf8")).sort();
  assert.deepEqual(list, ["dir/n.txt", "x y.txt"]);
  w.git("switch", BASE);
  fs.writeFileSync(w.file("new.txt"), "new\n");
  assert.equal(S.parsed(S.save(w)).kept.length, 1);
  assert.ok(!fs.existsSync(w.file("new.txt")));
  assert.ok(fs.existsSync(w.file("x y.txt")) && fs.existsSync(w.file("dir/n.txt")) && fs.existsSync(w.file(DRIVER)));
});

test("begin runs save first for a try killed on the run branch", T, () => {
  const w = world();
  ok(w);
  w.git("switch", BASE);
  fs.writeFileSync(w.file("README.md"), "edited\n");
  fs.writeFileSync(w.file("new.txt"), "new\n");
  const out = ok(w);
  assert.equal(out.action, "attached");
  assertDetachedAtRun(w);
  assert.equal(stashes(w).length, 2);
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "scratch\n");
});

test("the run branch is named before save runs: a failed gh call stops with the checkout untouched", T, () => {
  const w = world();
  const loose = S.plant(w, ["loose"]);
  w.git("switch", "--detach", loose);
  const override = [{ match: ["api"], stdout: "", stderr: "boom", status: 1 }];
  stop(w, /gh api/, { override });
  assert.ok(!S.exists(w, `refs/milestone-saved/${loose}`));
});

test("usage comes before the profile, and a missing profile is exit 3 with nothing on stdout", T, () => {
  const w = S.world({ profile: null });
  S.usage(S.exec(w, ["begin", "--repo", w.root]), /--milestone|--issue/);
  const r = S.exec(w, ["begin", "--repo", w.root, "--milestone", "6"]);
  assert.equal(r.status, 3);
  assert.equal(r.stdout, "");
});

test("no target, two targets and a bad issue number are usage errors", T, () => {
  const w = world();
  for (const rest of [[], ["--milestone", "6", "--issue", "5"], ["--issue", "x"], ["--issue", "0"], ["--milestone"], ["--milestone", "6", "extra"]]) {
    S.usage(S.exec(w, ["begin", "--repo", w.root, ...rest]), /./);
  }
});

test("stop and result lines come out of a spawned process with their exit codes", POSIX, () => {
  const w = world();
  const good = go(w, {}, undefined, { spawn: true }).r;
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).action, "cut");
  const bad = world();
  bad.git("remote", "set-url", "origin", path.join(bad.home, "none"));
  const r = go(bad, {}, undefined, { spawn: true }).r;
  assert.equal(r.status, 1);
  assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["stop"]);
});

test("an untracked file inside a submodule does not stop begin", T, () => {
  const w = world();
  const sub = S.addSubmodule(w);
  fs.writeFileSync(path.join(sub, "artifact.txt"), "built\n");
  assert.equal(ok(w).action, "cut");
});

test("a failed ls-tree of the profile is a failed probe with git's first line, not 'not on origin'", POSIX, () => {
  const w = world();
  const shim = S.shimGit("bad-store", "ls-tree", { before: "echo 'fatal: broken store' >&2; echo 'second line' >&2; exit 128" });
  const line = stop(w, /^git ls-tree: fatal: broken store$/, {}, undefined, { shim });
  assert.ok(!line.includes("not on origin"), line);
  assert.ok(!S.exists(w, `refs/heads/${BASE}`));
});

test("begin stops when origin's integration branch does not hold the profile", T, () => {
  const w = S.world();
  const line = stop(w, /is not on origin\/main: commit and push it first/);
  assert.ok(line.startsWith(`${DRIVER} is not on origin/main`), line);
  assert.ok(!S.exists(w, `refs/heads/${BASE}`));
});
