"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, PLUGIN, POSIX, T } = require("./engine/support.js");

const S = support();
const CLEAN = path.join(PLUGIN, "scripts", "engine", "clean.js");
const STATE = path.join(PLUGIN, "scripts", "engine", "state.js");
const MINE = 4242424;
const OTHER = 4242425;
// Taken before any test swaps childProcess.spawnSync for the in-process engine call.
const { spawnSync } = childProcess;

const lockFile = (w) => path.join(w.root, ".git", "milestone-driver.lock");
const guardFile = (w) => `${lockFile(w)}.replace`;
const writeLock = (w, pid, branch = "milestone-6-x") => fs.writeFileSync(lockFile(w), `${JSON.stringify({ pid, branch })}\n`);
const clean = (w, env = { CLAUDE_PID: String(MINE) }, opts = {}) => S.exec(w, ["clean", "--repo", w.root], { ...opts, env });
const line = (r) => S.parsed(r);
const real = (p) => fs.realpathSync(p).replaceAll("\\", "/");
const EMPTY = '{"left":{"worktrees":[],"stashes":[],"savedRefs":[]},"unmerged":[],"lock":"none","failed":[]}\n';
const RUN = "milestone-1-x";
const cleanRun = (w, rest, env = { CLAUDE_PID: String(MINE) }, opts = {}) => S.exec(w, ["clean", "--repo", w.root, ...rest], { ...opts, env });

// A repo that holds each kind of leftover: the linked worktree of the scratch repo, one stash and one saved ref on the tip.
function leftovers() {
  const w = S.world();
  w.head = w.git("rev-parse", "HEAD").trim();
  w.git("update-ref", "refs/milestone-saved/run-a", w.head);
  fs.writeFileSync(w.file("README.md"), "edited\n");
  w.git("stash", "push", "-m", "kept");
  w.stash = w.git("rev-parse", "stash@{0}").trim();
  return w;
}

const snapshot = (w) => ({
  worktrees: w.git("worktree", "list", "--porcelain"),
  stashes: w.git("stash", "list"),
  refs: w.git("for-each-ref", "--format=%(refname) %(objectname)"),
  branches: w.git("branch", "--list", "--all"),
  common: fs.readdirSync(path.join(w.root, ".git")).sort(),
});

test("lists every linked worktree, stash and saved ref with its sha, also the ones already on the integration tip", T, () => {
  const w = leftovers();
  const r = clean(w);
  const out = line(r);
  assert.deepEqual(Object.keys(out), ["left", "unmerged", "lock", "failed"]);
  assert.deepEqual(Object.keys(out.left), ["worktrees", "stashes", "savedRefs"]);
  assert.equal(out.left.worktrees.length, 1);
  assert.deepEqual(Object.keys(out.left.worktrees[0]), ["name", "sha"]);
  assert.equal(real(out.left.worktrees[0].name), real(w.repo.worktree));
  assert.equal(out.left.worktrees[0].sha, w.head);
  assert.deepEqual(out.left.stashes, [{ name: "stash@{0}", sha: w.stash }]);
  assert.deepEqual(out.left.savedRefs, [{ name: "refs/milestone-saved/run-a", sha: w.head }]);
  assert.equal(out.lock, "none");
  assert.deepEqual(out.failed, []);
});

test("lists a second stash by its place in the list and the saved refs by name", T, () => {
  const w = leftovers();
  fs.writeFileSync(w.file("README.md"), "second\n");
  w.git("stash", "push", "-m", "again");
  w.git("update-ref", "refs/milestone-saved/run-b", w.head);
  const out = line(clean(w));
  assert.deepEqual(out.left.stashes.map((s) => s.name), ["stash@{0}", "stash@{1}"]);
  assert.deepEqual(out.left.savedRefs.map((s) => s.name), ["refs/milestone-saved/run-a", "refs/milestone-saved/run-b"]);
});

test("a repo with nothing left and no lock file prints three empty arrays and none, and a second run prints the same line", T, () => {
  const w = S.world();
  w.git("worktree", "remove", "--force", w.repo.worktree);
  const first = clean(w);
  assert.equal(first.status, 0);
  assert.equal(first.stdout, EMPTY);
  assert.equal(clean(w).stdout, EMPTY);
});

test("removes no worktree, stash, saved ref or branch, and only the lock file leaves the common git folder", T, () => {
  const w = leftovers();
  writeLock(w, MINE);
  const before = snapshot(w);
  assert.equal(line(clean(w)).lock, "removed");
  const after = snapshot(w);
  assert.deepEqual({ ...after, common: [] }, { ...before, common: [] });
  assert.deepEqual(after.common, before.common.filter((n) => n !== "milestone-driver.lock"));
  assert.ok(fs.existsSync(w.repo.worktree));
});

test("removes the run lock that records this session's CLAUDE_PID, and a second run prints none", T, () => {
  const w = S.world();
  writeLock(w, MINE);
  assert.equal(line(clean(w)).lock, "removed");
  assert.ok(!fs.existsSync(lockFile(w)));
  assert.ok(!fs.existsSync(guardFile(w)));
  assert.equal(line(clean(w)).lock, "none");
});

test("a lock that records another session, live or dead, stays in place with its bytes", T, () => {
  const dead = spawnSync(process.execPath, ["--version"]).pid;
  for (const pid of [process.pid, dead, OTHER]) {
    const w = S.world();
    writeLock(w, pid);
    const text = fs.readFileSync(lockFile(w), "utf8");
    const out = line(clean(w));
    assert.equal(out.lock, "kept", String(pid));
    assert.deepEqual(out.failed, []);
    assert.equal(fs.readFileSync(lockFile(w), "utf8"), text);
  }
});

test("every lock stays when CLAUDE_PID is unset or is not a positive integer, and the line is still a result", T, () => {
  for (const value of [undefined, "", "0", "-4242424", `0${MINE}`, `${MINE}abc`, "4.2e6", ` ${MINE}`, "0x40D738"]) {
    const w = S.world();
    writeLock(w, MINE);
    const text = fs.readFileSync(lockFile(w), "utf8");
    const out = line(clean(w, { CLAUDE_PID: value }));
    assert.equal(out.lock, "kept", String(value));
    assert.equal(fs.readFileSync(lockFile(w), "utf8"), text);
  }
});

test("with no lock file the answer is none whatever CLAUDE_PID holds", T, () => {
  const w = S.world();
  assert.equal(line(clean(w, { CLAUDE_PID: undefined })).lock, "none");
  assert.equal(line(clean(w, { CLAUDE_PID: "junk" })).lock, "none");
});

test("an unreadable lock is kept and names lock in failed, and the lists are still printed", T, () => {
  for (const body of ["not json", "[]", '{"pid":"x","branch":"b"}', `{"pid":${MINE}}`, `{"pid":0,"branch":"b"}`]) {
    const w = leftovers();
    fs.writeFileSync(lockFile(w), body);
    const out = line(clean(w));
    assert.equal(out.lock, "kept", body);
    assert.deepEqual(out.failed, ["lock"], body);
    assert.equal(out.left.stashes.length, 1);
    assert.equal(fs.readFileSync(lockFile(w), "utf8"), body);
  }
});

test("a lock that is a link or a folder is kept, and a link's target stays", POSIX, () => {
  const w = S.world();
  const target = path.join(w.root, ".git", "target.lock");
  fs.writeFileSync(target, `${JSON.stringify({ pid: MINE, branch: "b" })}\n`);
  fs.symlinkSync(target, lockFile(w));
  const out = line(clean(w));
  assert.equal(out.lock, "kept");
  assert.ok(fs.lstatSync(lockFile(w)).isSymbolicLink());
  assert.ok(fs.existsSync(target));
  const d = S.world();
  fs.mkdirSync(lockFile(d));
  assert.equal(line(clean(d)).lock, "kept");
  assert.ok(fs.statSync(lockFile(d)).isDirectory());
});

// The window between the read of the lock and its removal: takeLock replaces a lock only under the file beside it, so clean removes only under that file and reads the lock again there.
test("a lock that another session took after the first read is kept, because the lock is read again under the guard", T, () => {
  const { release } = require(CLEAN);
  const w = S.world();
  writeLock(w, MINE);
  const taken = `${JSON.stringify({ pid: OTHER, branch: "milestone-9-y" })}\n`;
  const res = release(w.root, MINE, { afterRead: () => fs.writeFileSync(lockFile(w), taken) });
  assert.deepEqual(res, { lock: "kept", failed: false });
  assert.equal(fs.readFileSync(lockFile(w), "utf8"), taken);
  assert.ok(!fs.existsSync(guardFile(w)));
});

test("the lock is removed only while the guard file of takeLock exists, and the guard is gone afterwards", T, () => {
  const { release } = require(CLEAN);
  const w = S.world();
  writeLock(w, MINE);
  const seen = [];
  const res = release(w.root, MINE, { afterGuard: () => seen.push(fs.existsSync(guardFile(w)), fs.existsSync(lockFile(w))) });
  assert.deepEqual(seen, [true, true]);
  assert.deepEqual(res, { lock: "removed", failed: false });
  assert.ok(!fs.existsSync(lockFile(w)) && !fs.existsSync(guardFile(w)));
});

test("a guard that already exists means another session is replacing the lock, so the lock and the guard stay", T, () => {
  const { release } = require(CLEAN);
  const w = S.world();
  writeLock(w, MINE);
  fs.writeFileSync(guardFile(w), "99\n");
  const res = release(w.root, MINE);
  assert.equal(res.lock, "kept");
  assert.ok(fs.existsSync(lockFile(w)));
  assert.equal(fs.readFileSync(guardFile(w), "utf8"), "99\n");
  assert.equal(line(clean(w)).lock, "kept");
});

for (const [sub, key] of [["worktree", "worktrees"], ["stash", "stashes"], ["for-each-ref", "savedRefs"]]) {
  test(`a failing ${sub} probe names ${key} in failed while the other lists and the lock are still handled`, POSIX, () => {
    const w = leftovers();
    writeLock(w, MINE);
    const shim = S.shimGit("fail", sub, { before: "echo boom >&2; exit 3" });
    const r = clean(w, { CLAUDE_PID: String(MINE) }, { shim });
    assert.equal(r.status, 0);
    const out = line(r);
    assert.deepEqual(out.failed, [key]);
    assert.deepEqual(out.left[key], []);
    for (const other of ["worktrees", "stashes", "savedRefs"].filter((k) => k !== key)) assert.equal(out.left[other].length, 1, other);
    assert.equal(out.lock, "removed");
    assert.ok(!fs.existsSync(lockFile(w)));
  });
}

test("--run prints the issues of the trailers above origin/main, ascending as numbers and without duplicates, between left and lock", T, () => {
  const w = S.world();
  S.plantLocal(w, RUN, ["first\n\nIssue: #7", "second\n\nIssue: #3", "third\n\nIssue: #7"]);
  const r = cleanRun(w, ["--run", RUN]);
  assert.match(r.stdout, /"unmerged":\[3,7\],"lock":"none","failed":\[\]/);
  const out = line(r);
  assert.deepEqual(Object.keys(out), ["left", "unmerged", "lock", "failed"]);
  assert.deepEqual(out.unmerged, [3, 7]);
});

test("--run sorts the issue numbers as numbers, not as text", T, () => {
  const w = S.world();
  S.plantLocal(w, RUN, ["one\n\nIssue: #10", "two\n\nIssue: #9", "three\n\nIssue: #2"]);
  assert.deepEqual(line(cleanRun(w, ["--run", RUN])).unmerged, [2, 9, 10]);
});

test("--run on a branch with no commit above origin/main, or with commits that carry no trailer line, prints an empty list and no failure", T, () => {
  for (const messages of [[], ["plain"], ["body mentions Issue: #4 in the middle\n\nIssue: #5 and more", "Issue: 6"]]) {
    const w = S.world();
    S.plantLocal(w, RUN, messages);
    const out = line(cleanRun(w, ["--run", RUN]));
    assert.deepEqual(out.unmerged, [], JSON.stringify(messages));
    assert.deepEqual(out.failed, [], JSON.stringify(messages));
  }
});

test("a call with no --run prints an empty unmerged list, reads no profile and never names unmerged in failed", T, () => {
  const w = S.world({ profile: null });
  const out = line(clean(w));
  assert.deepEqual(out.unmerged, []);
  assert.deepEqual(out.failed, []);
  const bare = S.world();
  bare.git("worktree", "remove", "--force", bare.repo.worktree);
  S.plantLocal(bare, RUN, ["x\n\nIssue: #7"]);
  assert.equal(clean(bare).stdout, EMPTY);
});

test("a --run that names no local branch prints an empty list and no failure, and a remote-tracking branch alone is no branch", T, () => {
  const w = S.world();
  const none = line(cleanRun(w, ["--run", RUN]));
  assert.deepEqual(none.unmerged, []);
  assert.deepEqual(none.failed, []);
  S.plantRemote(w, RUN, ["x\n\nIssue: #7"]);
  const remote = line(cleanRun(w, ["--run", RUN]));
  assert.deepEqual(remote.unmerged, []);
  assert.deepEqual(remote.failed, []);
});

test("a profile that is missing, invalid or lacks integrationBranch prints an empty list, names unmerged, prints left and removes this session's lock", T, () => {
  for (const profile of [null, "not json", { protectedBranch: "production", sourceGlobs: ["src/**"] }]) {
    const w = S.world({ profile: typeof profile === "string" ? null : profile });
    if (typeof profile === "string") S.writeFile(w.file(".milestone-config/driver.json"), profile);
    S.plantLocal(w, RUN, ["x\n\nIssue: #7"]);
    writeLock(w, MINE);
    const r = cleanRun(w, ["--run", RUN]);
    assert.equal(r.status, 0);
    const out = line(r);
    assert.deepEqual(out.unmerged, [], JSON.stringify(profile));
    assert.deepEqual(out.failed, ["unmerged"], JSON.stringify(profile));
    assert.deepEqual(Object.keys(out.left), ["worktrees", "stashes", "savedRefs"]);
    assert.equal(out.lock, "removed");
    assert.ok(!fs.existsSync(lockFile(w)));
  }
});

test("a failing git log prints an empty list, names unmerged and still handles the other lists and the lock", POSIX, () => {
  const w = leftovers();
  S.plantLocal(w, RUN, ["x\n\nIssue: #7"]);
  writeLock(w, MINE);
  const shim = S.shimGit("fail", "log", { before: "echo boom >&2; exit 3" });
  const r = cleanRun(w, ["--run", RUN], { CLAUDE_PID: String(MINE) }, { shim });
  assert.equal(r.status, 0);
  const out = line(r);
  assert.deepEqual(out.unmerged, []);
  assert.deepEqual(out.failed, ["unmerged"]);
  assert.equal(out.left.stashes.length, 1);
  assert.equal(out.lock, "removed");
  assert.ok(!fs.existsSync(lockFile(w)));
});

test("a --run with no value or a value that is no run branch prints one error line, exits 2 and leaves the lock file", T, () => {
  const w = S.world();
  writeLock(w, MINE);
  const env = { CLAUDE_PID: String(MINE) };
  S.usage(S.exec(w, ["clean", "--repo", w.root, "--run"], { env }), /--run needs a run branch/);
  for (const value of ["main", "milestone-x", "milestone-0", "feature/1", "issue/0", "issue/", "milestone-1-X", ""]) {
    S.usage(S.exec(w, ["clean", "--repo", w.root, "--run", value], { env }), /--run needs a run branch: milestone-<number>\[-slug\] or issue\/<n>\[-slug\]/);
  }
  assert.ok(fs.existsSync(lockFile(w)));
  const { run } = require(CLEAN);
  assert.match(run({ _: [], repo: w.root, run: true }).error, /--run needs a run branch/);
});

test("a --run removes no worktree, stash, saved ref or branch, and only the lock file leaves the common git folder", T, () => {
  const w = leftovers();
  S.plantLocal(w, RUN, ["x\n\nIssue: #7"]);
  writeLock(w, MINE);
  const before = snapshot(w);
  const out = line(cleanRun(w, ["--run", RUN]));
  assert.deepEqual(out.unmerged, [7]);
  assert.equal(out.lock, "removed");
  const after = snapshot(w);
  assert.deepEqual({ ...after, common: [] }, { ...before, common: [] });
  assert.deepEqual(after.common, before.common.filter((n) => n !== "milestone-driver.lock"));
  assert.ok(fs.existsSync(w.repo.worktree));
});

const onBranch = (w) => w.git("symbolic-ref", "-q", "HEAD").trim();

test("a checkout detached at the run branch tip goes back to the integration branch, with the run branch ref and the untracked files as they were", T, () => {
  const w = S.world();
  const tip = S.plantLocal(w, RUN, ["x\n\nIssue: #7"]);
  w.git("switch", "--detach", RUN);
  fs.writeFileSync(w.file("notes.txt"), "mine\n");
  const out = line(cleanRun(w, ["--run", RUN]));
  assert.deepEqual(out.failed, []);
  assert.deepEqual(out.unmerged, [7]);
  assert.equal(onBranch(w), "refs/heads/main");
  assert.equal(S.sha(w, `refs/heads/${RUN}`), tip);
  assert.equal(fs.readFileSync(w.file("notes.txt"), "utf8"), "mine\n");
});

test("a checkout detached at the run branch tip with a tracked change stays detached with the change, because the edit is a person's", T, () => {
  const w = S.world();
  const tip = S.plantLocal(w, RUN, ["x"]);
  w.git("switch", "--detach", RUN);
  fs.writeFileSync(w.file("README.md"), "edited\n");
  const out = line(cleanRun(w, ["--run", RUN]));
  assert.deepEqual(out.failed, []);
  assert.equal(S.sha(w, "HEAD"), tip);
  assert.throws(() => onBranch(w));
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");
});

test("a checkout detached anywhere but at the run branch tip, or on a branch, or called with no --run, is left where it is", T, () => {
  const w = S.world();
  const first = S.plantLocal(w, RUN, ["a"]);
  S.plantLocal(w, RUN, ["b"], first);
  w.git("switch", "--detach", first);
  assert.deepEqual(line(cleanRun(w, ["--run", RUN])).failed, []);
  assert.equal(S.sha(w, "HEAD"), first);
  assert.throws(() => onBranch(w));
  w.git("switch", "--detach", RUN);
  assert.deepEqual(line(clean(w)).failed, []);
  assert.throws(() => onBranch(w));
  w.git("switch", "main");
  w.git("branch", "-f", "milestone-2-y", RUN);
  w.git("switch", "milestone-2-y");
  assert.deepEqual(line(cleanRun(w, ["--run", RUN])).failed, []);
  assert.equal(onBranch(w), "refs/heads/milestone-2-y");
});

test("a switch that fails names checkout in failed, leaves the checkout detached and still releases the lock", T, () => {
  const w = S.world();
  const tip = S.plantLocal(w, RUN, ["x"]);
  w.git("switch", "--detach", RUN);
  w.git("worktree", "add", path.join(w.home, "holds-main"), "main");
  writeLock(w, MINE);
  const r = cleanRun(w, ["--run", RUN]);
  assert.equal(r.status, 0);
  const out = line(r);
  assert.deepEqual(out.failed, ["checkout"]);
  assert.equal(out.lock, "removed");
  assert.equal(S.sha(w, "HEAD"), tip);
  assert.throws(() => onBranch(w));
});

test("a missing --repo prints one error line and exits 2, and an unknown flag or argument does the same without touching the lock", T, () => {
  const w = S.world();
  writeLock(w, MINE);
  S.usage(S.exec(w, ["clean"], { env: { CLAUDE_PID: String(MINE) } }), /--repo/);
  S.usage(S.exec(w, ["clean", "--repo", w.root, "--force"], { env: { CLAUDE_PID: String(MINE) } }), /unknown flag --force/);
  S.usage(S.exec(w, ["clean", "--repo", w.root, "extra"], { env: { CLAUDE_PID: String(MINE) } }), /extra/);
  assert.ok(fs.existsSync(lockFile(w)));
  const { run } = require(CLEAN);
  assert.match(run({ _: [] }).error, /--repo/);
});

test("a directory that is not a git repository prints one stop line and exits 1 from the command, and touches nothing", T, () => {
  const dir = S.temp("clean-not-git-");
  const { run } = require(CLEAN);
  const result = run({ _: [], repo: dir });
  assert.deepEqual(Object.keys(result), ["stop"]);
  assert.ok(!/[\r\n]/.test(result.stop));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("lockPath is exported by engine/state.js and names the lock in the common git folder", T, () => {
  const { lockPath } = require(STATE);
  const w = S.world();
  assert.equal(typeof lockPath, "function");
  assert.equal(real(path.dirname(lockPath(w.root))), real(path.join(w.root, ".git")));
  assert.equal(path.basename(lockPath(w.root)), "milestone-driver.lock");
  const linked = lockPath(w.repo.worktree);
  assert.equal(real(path.dirname(linked)), real(path.join(w.root, ".git")));
});
