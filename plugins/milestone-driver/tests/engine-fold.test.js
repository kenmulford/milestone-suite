"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, PLUGIN, PROFILE, POSIX } = require("./engine/support.js");

const S = support();
const FOLD = path.join(PLUGIN, "scripts", "engine", "fold.js");
const ENGINE = path.join(PLUGIN, "scripts", "engine.js");
const RUN = "milestone-4-driver";
// Taken before any test swaps childProcess.spawnSync for the in-process engine call.
const { spawnSync } = childProcess;
const fold = (options) => require(FOLD).fold(options);

function gitRun(w, args, { cwd = w.root, env = {}, input } = {}) {
  return spawnSync("git", args, { cwd, env: { ...w.repo.env, ...env }, encoding: "utf8", input });
}

function g(w, args, o) {
  const r = gitRun(w, args, o);
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

const lines = (edits = {}) => Array.from({ length: 10 }, (_, i) => edits[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";

// A world with origin/main, a run branch at its tip and every checkout the test makes recorded in `dirs`, whose state a call must leave alone.
function scene({ seed = {}, message = "seed", config = {} } = {}) {
  const w = S.world();
  w.dirs = [w.root, w.repo.worktree];
  w.branch = RUN;
  w.indexes = new Map();
  profile(w.repo.worktree);
  for (const [key, value] of Object.entries(config)) g(w, ["config", key, value]);
  const names = Object.keys(seed);
  if (names.length > 0) {
    for (const name of names) S.writeFile(w.file(name), seed[name]);
    g(w, ["add", "--", ...names]);
    g(w, ["commit", "-m", message]);
    g(w, ["push", "origin", "main"]);
  }
  g(w, ["branch", RUN]);
  w.tip = (branch = RUN) => {
    const r = gitRun(w, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return r.status === 0 ? r.stdout.trim() : null;
  };
  return w;
}

function profile(dir) {
  S.writeFile(path.join(dir, ".milestone-config", "driver.json"), JSON.stringify(PROFILE));
}

// A detached checkout one commit above `base` (the run tip when omitted), as the build leaves an implementer's.
function impl(w, files = {}, message = "change\n", { base, env, latin1 = false } = {}) {
  const dir = S.temp("fold-wt-");
  g(w, ["worktree", "add", "--detach", dir, base ?? w.tip()]);
  profile(dir);
  const names = Object.keys(files);
  for (const name of names) S.writeFile(path.join(dir, name), files[name]);
  if (names.length > 0) g(w, ["add", "--", ...names], { cwd: dir });
  const file = path.join(S.temp("fold-msg-"), "message");
  // git does not transcode a message: a commit labelled ISO-8859-1 holds the bytes it was given.
  fs.writeFileSync(file, latin1 ? Buffer.from(message, "latin1") : message);
  g(w, ["commit", "--allow-empty", "--cleanup=verbatim", "-F", file], { cwd: dir, env });
  w.dirs.push(dir);
  return dir;
}

// A checkout whose HEAD is `base` with no commit beyond it.
function idle(w, base = w.tip()) {
  const dir = S.temp("fold-idle-");
  g(w, ["worktree", "add", "--detach", dir, base]);
  profile(dir);
  w.dirs.push(dir);
  return dir;
}

function orphan(w, files = null, name = "orph") {
  const dir = S.temp("fold-orphan-");
  g(w, ["worktree", "add", "--orphan", "-b", name, dir]);
  profile(dir);
  if (files !== null) {
    for (const [file, text] of Object.entries(files)) S.writeFile(path.join(dir, file), text);
    g(w, ["add", "--", ...Object.keys(files)], { cwd: dir });
    g(w, ["commit", "-m", "unrelated root"], { cwd: dir });
  }
  w.dirs.push(dir);
  return dir;
}

function snapshot(w, branch) {
  const refs = g(w, ["for-each-ref", "--format=%(refname) %(objectname)"])
    .split("\n")
    .filter((l) => l !== "" && !l.startsWith(`refs/heads/${branch} `));
  const checkouts = w.dirs
    .filter((dir) => fs.existsSync(dir))
    .map((dir) => {
      if (!w.indexes.has(dir)) w.indexes.set(dir, g(w, ["rev-parse", "--path-format=absolute", "--git-path", "index"], { cwd: dir }).trim());
      const index = w.indexes.get(dir);
      return {
        dir,
        // v2 with --branch also prints HEAD's commit.
        status: g(w, ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z"], { cwd: dir }),
        index: fs.existsSync(index) ? fs.readFileSync(index).toString("hex") : null,
      };
    });
  return { refs, checkouts };
}

// Every outcome leaves the work trees, the indexes and every other ref as they were, and the run ref too unless the call moves it.
function guarded(w, fn, { moves = false, branch = RUN } = {}) {
  const before = snapshot(w, branch);
  const tip = w.tip(branch);
  const result = fn();
  assert.deepEqual(snapshot(w, branch), before);
  if (!moves) assert.equal(w.tip(branch), tip);
  return result;
}

function runFold(w, dir, issue, { branch = RUN, expect = 0, moves = false, env } = {}) {
  return guarded(
    w,
    () => S.parsed(S.exec(w, ["fold", "--repo", dir, "--run", branch, "--issue", String(issue)], { env }), expect),
    { moves, branch },
  );
}

function refused(w, dir, issue, pattern, o = {}) {
  const line = runFold(w, dir, issue, { expect: 1, ...o });
  assert.deepEqual(Object.keys(line), ["command", "status", "branch", "issue", "stop"]);
  assert.equal(line.status, "refused");
  assert.match(line.stop, pattern);
  assert.ok(!/[\r\n]/.test(line.stop));
  return line;
}

// Direct calls of fold() run with the world's git environment in this process.
function direct(w, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, w.repo.env);
  try {
    return fn();
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

function recording() {
  const calls = [];
  return { calls, git: (command, args, opts) => (calls.push({ command, args, opts }), spawnSync(command, args, opts)) };
}

const body = (w, sha) => {
  const raw = g(w, ["cat-file", "commit", sha]);
  return raw.slice(raw.indexOf("\n\n") + 2);
};
const issueLines = (text) => text.split("\n").filter((l) => l.startsWith("Issue: #"));
const parents = (w, sha) => g(w, ["rev-list", "--parents", "-n1", sha]).trim().split(" ").slice(1);
const blob = (w, sha, file) => g(w, ["cat-file", "-p", `${sha}:${file}`]);

// The other writer of the retry tests: a commit on the run tip, moved in with the ref's own compare-and-swap.
function otherWriter(w, message) {
  const tip = w.tip();
  const sha = g(w, ["commit-tree", "-p", tip, "-m", message, `${tip}^{tree}`]).trim();
  g(w, ["update-ref", `refs/heads/${RUN}`, sha, tip]);
  return sha;
}

// Runs `before(n)` ahead of the first `times` swaps of the run ref.
function racer(w, times, before) {
  let swaps = 0;
  return {
    swaps: () => swaps,
    git: (command, args, opts) => {
      if (args.includes("update-ref") && args.includes(`refs/heads/${RUN}`)) {
        swaps++;
        if (swaps <= times) before(swaps);
      }
      return spawnSync(command, args, opts);
    },
  };
}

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
