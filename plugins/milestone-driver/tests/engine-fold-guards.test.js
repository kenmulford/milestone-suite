"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { POSIX, S, FOLD, RUN, spawnSync, fold, gitRun, g, lines, scene, profile, impl, idle, orphan, snapshot, guarded, runFold, refused, direct, recording, body, parents, otherWriter, racer } = require("./engine-fold-support.js");

test("a worktree in a rebase of the branch counts as checked out", () => {
  const w = scene({ seed: { "f.txt": lines() } });
  g(w, ["switch", "-c", "other"]);
  S.writeFile(w.file("f.txt"), lines({ 2: "O2" }));
  g(w, ["commit", "-am", "other"]);
  g(w, ["switch", "main"]);
  const rb = S.temp("fold-rb-");
  g(w, ["worktree", "add", rb, RUN]);
  S.writeFile(path.join(rb, "f.txt"), lines({ 2: "R2" }));
  g(w, ["commit", "-am", "run edit"], { cwd: rb });
  assert.notEqual(gitRun(w, ["rebase", "other"], { cwd: rb }).status, 0);
  // Windows git prints the worktree path with forward slashes, so both sides are folded to `/`.
  const slash = (s) => s.replaceAll("\\", "/");
  const block = g(w, ["worktree", "list", "--porcelain"]).split("\n\n").find((b) => slash(b).includes(slash(rb)));
  assert.ok(block && !/^branch /m.test(block), block);
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  refused(w, dir, 12, /checked out/);
  g(w, ["rebase", "--abort"], { cwd: rb });
  g(w, ["switch", "--detach"], { cwd: rb });
  assert.equal(runFold(w, dir, 12, { moves: true }).status, "folded");
});

test("a missing branch, a HEAD with no commit beyond the tip, an unborn HEAD and unrelated histories are refused", () => {
  const w = scene();
  refused(w, impl(w, { "a.txt": "1\n" }, "add a\n"), 12, /does not exist/, { branch: "milestone-9-none" });
  refused(w, idle(w), 12, /commit/);
  const old = w.tip();
  runFold(w, impl(w, { "x.txt": "x\n" }, "x\n"), 1, { moves: true });
  refused(w, idle(w, old), 12, /commit/);
  refused(w, orphan(w), 12, /HEAD/);
  refused(w, orphan(w, { "r.txt": "r\n" }, "orph2"), 12, /unrelated|merge-tree/i);
  const start = S.temp("fold-start-");
  g(w, ["worktree", "add", "-b", "start", start, w.tip()]);
  profile(start);
  S.writeFile(path.join(start, "s.txt"), "s\n");
  g(w, ["add", "s.txt"], { cwd: start });
  g(w, ["commit", "-m", "on a start branch"], { cwd: start });
  w.dirs.push(start);
  assert.equal(runFold(w, start, 12, { moves: true }).status, "folded");
});

test("a git merge-tree exit other than 0 or 1, and an exit of 1 without a file name, are refused with the first stderr line", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const tree = g(w, ["rev-parse", `${w.tip()}^{tree}`]).trim();
  const fake = (result) => (command, args, opts) => (args.includes("merge-tree") ? result : spawnSync(command, args, opts));
  const cases = [
    [{ status: 2, stdout: "", stderr: "boom: first\nsecond line\n" }, /boom: first/],
    [{ status: 1, stdout: `${tree}\0`, stderr: "cannot merge\nsecond line\n" }, /cannot merge/],
    [{ status: 1, stdout: `${tree}\0`, stderr: "" }, /merge-tree/],
    [{ status: null, stdout: "", stderr: "", error: new Error("spawn failed") }, /spawn failed/],
  ];
  for (const [result, pattern] of cases) {
    const line = guarded(w, () => direct(w, () => fold({ repo: dir, branch: RUN, issue: 3, git: fake(result) })));
    assert.equal(line.status, "refused");
    assert.match(line.stop, pattern);
    assert.ok(!/second line/.test(line.stop));
  }
});

test("usage errors print one error line, exit 2 and change nothing", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const cases = [
    [["--issue", "12"], /--run/],
    [["--run", RUN], /--issue/],
    [["--run", "--issue", "12"], /--run/],
    [["--run", RUN, "--issue", "12", "--force"], /--force/],
    [["--run", RUN, "--issue", "12", "extra"], /extra/],
    ...["abc", "0", "012", "-1", "1.5", "1e3", "12 ", ""].map((v) => [["--run", RUN, "--issue", v], /--issue/]),
  ];
  for (const [rest, pattern] of cases) {
    guarded(w, () => S.usage(S.exec(w, ["fold", "--repo", dir, ...rest]), pattern));
  }
});

test("a lost swap is retried from the new tip: nine lost swaps fold, ten are refused", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const nine = racer(w, 9, (n) => otherWriter(w, `other ${n}`));
  const folded = guarded(w, () => direct(w, () => fold({ repo: dir, branch: RUN, issue: 12, git: nine.git })), { moves: true });
  assert.equal(folded.status, "folded");
  assert.equal(nine.swaps(), 10);
  assert.equal(w.tip(), folded.commit);
  assert.equal(body(w, parents(w, folded.commit)[0]), "other 9\n");

  const w2 = scene();
  const dir2 = impl(w2, { "a.txt": "1\n" }, "add a\n");
  let last;
  const ten = racer(w2, 10, (n) => (last = otherWriter(w2, `other ${n}`)));
  const lost = guarded(w2, () => direct(w2, () => fold({ repo: dir2, branch: RUN, issue: 12, git: ten.git })), { moves: true });
  assert.equal(lost.status, "refused");
  assert.match(lost.stop, /moved|swap/);
  assert.equal(ten.swaps(), 10);
  assert.equal(w2.tip(), last);
});

test("after a lost swap the no-op search, the checked-out test and the merge run again", () => {
  const w = scene({ seed: { "f.txt": lines() } });
  const dir = impl(w, { "f.txt": lines({ 2: "A2" }) }, "edit line 2\n");

  const same = racer(w, 1, () => otherWriter(w, "someone folded it\n\nIssue: #12\n"));
  const noop = direct(w, () => fold({ repo: dir, branch: RUN, issue: 12, git: same.git }));
  assert.deepEqual([noop.status, noop.commit, same.swaps()], ["noop", w.tip(), 1]);

  const w2 = scene();
  const dir2 = impl(w2, { "a.txt": "1\n" }, "add a\n");
  const out = racer(w2, 1, () => {
    otherWriter(w2, "other");
    g(w2, ["switch", RUN], { cwd: w2.repo.worktree });
  });
  const checked = direct(w2, () => fold({ repo: dir2, branch: RUN, issue: 12, git: out.git }));
  assert.equal(checked.status, "refused");
  assert.match(checked.stop, /checked out/);
  assert.equal(out.swaps(), 1);

  const w3 = scene({ seed: { "f.txt": lines() } });
  const dir3 = impl(w3, { "f.txt": lines({ 2: "A2" }) }, "edit line 2\n");
  const clash = impl(w3, { "f.txt": lines({ 2: "X2" }) }, "clash\n");
  const clashSha = g(w3, ["rev-parse", "HEAD"], { cwd: clash }).trim();
  const merge = racer(w3, 1, () => g(w3, ["update-ref", `refs/heads/${RUN}`, clashSha, w3.tip()]));
  const conflict = direct(w3, () => fold({ repo: dir3, branch: RUN, issue: 12, git: merge.git }));
  assert.deepEqual([conflict.status, conflict.files], ["conflict", ["f.txt"]]);
  assert.equal(w3.tip(), clashSha);
});

// A failed swap is one lost attempt even when the tip did not move: git gives up on a ref's lock after 100 ms, so the loser of a lock race reads the old tip.
function lockFile(w) {
  const common = g(w, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
  return path.join(common, "refs", "heads", `${RUN}.lock`);
}

test("a lock that stays is a refusal with git's line after ten swaps, and a lock that goes away after the third attempt still folds", POSIX, () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const lock = lockFile(w);
  fs.writeFileSync(lock, "");
  try {
    const stays = racer(w, 0, () => {});
    const line = guarded(w, () => direct(w, () => fold({ repo: dir, branch: RUN, issue: 12, git: stays.git })));
    assert.equal(line.status, "refused");
    assert.match(line.stop, /lock/i);
    assert.doesNotMatch(line.stop, /moved/);
    assert.equal(stays.swaps(), 10);

    const goes = racer(w, 4, (n) => {
      if (n === 4) fs.rmSync(lock, { force: true });
    });
    const folded = guarded(w, () => direct(w, () => fold({ repo: dir, branch: RUN, issue: 12, git: goes.git })), { moves: true });
    assert.equal(folded.status, "folded");
    assert.equal(goes.swaps(), 4);
  } finally {
    fs.rmSync(lock, { force: true });
  }
});

test("a symbolic ref is refused and the branch it points at does not move", POSIX, () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  g(w, ["branch", "develop"]);
  g(w, ["symbolic-ref", "refs/heads/milestone-9-x", "refs/heads/develop"]);
  const develop = w.tip("develop");
  refused(w, dir, 12, /symbolic/, { branch: "milestone-9-x" });
  assert.equal(w.tip("develop"), develop);
  const line = runFold(w, dir, 12, { moves: true });
  assert.equal(line.status, "folded");
  assert.equal(w.tip("develop"), develop);
});

test("a spelling of the branch that differs in letter case is refused, and the exact spelling folds", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  refused(w, dir, 12, /does not exist/, { branch: "milestone-4-Driver" });
  g(w, ["switch", RUN], { cwd: w.repo.worktree });
  refused(w, dir, 12, /./, { branch: "milestone-4-Driver" });
  g(w, ["switch", "--detach"], { cwd: w.repo.worktree });
  assert.equal(runFold(w, dir, 12, { moves: true }).status, "folded");
});

test("the author's name, email and date are kept to the second and the offset, and the committer comes from config", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n", {
    env: { GIT_AUTHOR_NAME: 'Zoë "Ö" %n\tX; $(id)', GIT_AUTHOR_EMAIL: "zoe+tag@ex.test", GIT_AUTHOR_DATE: "1700000000 +0530" },
  });
  const line = runFold(w, dir, 12, { moves: true });
  const [name, email, date, committer] = g(w, ["log", "-1", "--format=%an%x00%ae%x00%ad%x00%cn", "--date=raw", line.commit]).trimEnd().split("\0");
  assert.deepEqual([name, email, date, committer], ['Zoë "Ö" %n\tX; $(id)', "zoe+tag@ex.test", "1700000000 +0530", "Test Committer"]);
});

test("a committer git cannot name is a refusal and leaves no half state", () => {
  const w = scene({ config: { "user.useConfigOnly": "true" } });
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const line = refused(w, dir, 12, /name|email|ident/i, { env: { GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined, EMAIL: undefined } });
  assert.equal(w.tip(), g(w, ["rev-parse", "main"]).trim());
  assert.equal(line.branch, RUN);
});

test("commit.gpgSign and log.showSignature start no signing program", POSIX, () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "signed change\n");
  const tree = g(w, ["rev-parse", "HEAD^{tree}"], { cwd: dir }).trim();
  const raw =
    `tree ${tree}\nparent ${w.tip()}\nauthor Test Author <author@example.test> 1700000000 +0000\n` +
    "committer Test Committer <committer@example.test> 1700000000 +0000\n" +
    "gpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\nsigned change\n";
  const sha = g(w, ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { input: raw }).trim();
  g(w, ["switch", "--detach", sha], { cwd: dir });
  const home = S.temp("fold-gpg-");
  const mark = path.join(home, "started");
  const prog = path.join(home, "gpg");
  fs.writeFileSync(prog, `#!/bin/sh\necho started >> '${mark}'\necho 'gpg: Good signature from nobody'\nexit 1\n`, { mode: 0o755 });
  for (const [key, value] of [["gpg.program", prog], ["commit.gpgSign", "true"], ["log.showSignature", "true"]]) g(w, ["config", key, value]);
  const line = runFold(w, dir, 12, { moves: true });
  assert.equal(line.status, "folded");
  assert.equal(fs.existsSync(mark), false);
  assert.equal(body(w, line.commit), "signed change\n\nIssue: #12\n");
  assert.ok(!g(w, ["cat-file", "commit", line.commit]).includes("gpgsig"));
});

test("a commit in another encoding is read as UTF-8 and written as UTF-8", () => {
  const w = scene({ config: { "i18n.commitEncoding": "ISO-8859-1" } });
  const dir = impl(w, { "a.txt": "1\n" }, "café résumé\n\nbody ñ\n", { latin1: true });
  assert.match(g(w, ["cat-file", "commit", "HEAD"], { cwd: dir }), /\nencoding ISO-8859-1\n/);
  const line = runFold(w, dir, 12, { moves: true });
  const raw = g(w, ["cat-file", "commit", line.commit]);
  assert.ok(!/\nencoding /.test(raw));
  assert.equal(body(w, line.commit), "café résumé\n\nbody ñ\n\nIssue: #12\n");
});

test("a missing origin/<integrationBranch> is a refusal, not a search over history", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  g(w, ["update-ref", "-d", "refs/remotes/origin/main"]);
  refused(w, dir, 12, /origin\/main/);
});

test("the injected runner gets the default's environment, and run() passes the default runner", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const rec = recording();
  const line = direct(w, () => {
    Object.assign(process.env, { GIT_DIR: "/nonexistent", GIT_WORK_TREE: "/nonexistent", GIT_INDEX_FILE: "/nonexistent", GIT_LITERAL_PATHSPECS: "1" });
    delete process.env.NoDefaultCurrentDirectoryInExePath;
    const result = fold({ repo: dir, branch: RUN, issue: 12, git: rec.git });
    assert.equal(process.env.NoDefaultCurrentDirectoryInExePath, "1");
    return result;
  });
  assert.equal(line.status, "folded");
  assert.ok(rec.calls.length > 0);
  for (const call of rec.calls) {
    assert.equal(call.command, "git");
    assert.equal(call.opts.cwd, dir);
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"]) assert.ok(!(key in call.opts.env), key);
  }
  const other = impl(w, { "b.txt": "2\n" }, "add b\n");
  const real = childProcess.spawnSync;
  let started = 0;
  direct(w, () => {
    childProcess.spawnSync = (...a) => (started++, real(...a));
    try {
      assert.equal(require(FOLD).run({ repo: other, run: RUN, issue: "13" }).status, "folded");
    } finally {
      childProcess.spawnSync = real;
    }
  });
  assert.ok(started > 0);
});

test("acts only on --repo: another repository's files, refs and config are unchanged", () => {
  const w = scene();
  const dir = impl(w, { "a.txt": "1\n" }, "add a\n");
  const bystander = scene();
  bystander.dirs = [bystander.root];
  const before = snapshot(bystander, RUN);
  const config = fs.readFileSync(path.join(bystander.root, ".git", "config"), "utf8");
  const tip = bystander.tip();
  runFold(w, dir, 12, { moves: true });
  assert.deepEqual(snapshot(bystander, RUN), before);
  assert.equal(bystander.tip(), tip);
  assert.equal(fs.readFileSync(path.join(bystander.root, ".git", "config"), "utf8"), config);
});
