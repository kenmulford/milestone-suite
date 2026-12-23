"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, BASE, POSIX, T } = require("./support.js");

const S = support();
const SEED = { "f.txt": Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n") + "\n", "gone.txt": "gone\n" };
const line5 = (text) => SEED["f.txt"].replace("line 5", text);

// A seed on main and a run branch there, with .milestone-config ignored as in a consumer repo.
function world() {
  const w = S.world();
  S.writeFile(path.join(w.root, ".git", "info", "exclude"), ".milestone-config/\n");
  for (const [name, text] of Object.entries(SEED)) fs.writeFileSync(w.file(name), text);
  w.git("add", "--", ...Object.keys(SEED));
  w.git("commit", "-m", "seed");
  w.git("push", "origin", "main");
  w.git("branch", BASE);
  return w;
}

function linked(w, branch) {
  const dir = S.temp("prepare-wt-");
  w.git("worktree", "add", ...(branch ? ["-b", branch] : ["--detach"]), dir, "main");
  S.writeFile(path.join(dir, ".milestone-config", "driver.json"), fs.readFileSync(w.file(".milestone-config/driver.json"), "utf8"));
  return dir;
}

// One commit of `changes` (null removes the file) on top of `from`, held by `branch`, made in another worktree so the checkout under test is not touched.
function commitOn(w, branch, changes, from = branch) {
  const dir = S.temp("prepare-side-");
  w.git("worktree", "add", "--detach", dir, from);
  for (const [name, text] of Object.entries(changes)) {
    if (text === null) fs.rmSync(path.join(dir, name));
    else S.writeFile(path.join(dir, name), text);
  }
  const names = Object.keys(changes);
  if (names.length > 0) w.git("-C", dir, "add", "--", ...names);
  w.git("-C", dir, "commit", "--allow-empty", "-m", `commit on ${branch}`);
  const sha = w.git("-C", dir, "rev-parse", "HEAD").trim();
  w.git("update-ref", `refs/heads/${branch}`, sha);
  return sha;
}

const prepare = (w, rest = [], { dir = w.root, width = 1, ...opts } = {}) => S.exec(w, ["prepare", "--repo", dir, "--run", BASE, "--width", String(width), ...rest], opts);
const noteFile = (dir) => path.join(S.runFolder({ root: dir }), "start.json");
const note = (dir) => JSON.parse(fs.readFileSync(noteFile(dir), "utf8"));
const at = (w, dir = w.root) => w.git("-C", dir, "rev-parse", "HEAD").trim();
const detached = (w, dir = w.root) => w.git("-C", dir, "rev-parse", "--abbrev-ref", "HEAD").trim() === "HEAD";
const tracked = (w, dir = w.root) => w.git("-C", dir, "status", "--porcelain", "--untracked-files=no");
const staged = (w, dir = w.root) => w.git("-C", dir, "diff", "--cached", "--name-only");
const stashes = (w) => w.git("stash", "list", "--format=%gs").split("\n").filter(Boolean);
const read = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");

test("width 1: the checkout is left detached on the run branch tip and the start is noted in the run folder", T, () => {
  const w = world();
  const tip = commitOn(w, BASE, { "a.txt": "a\n" });
  const main = at(w);
  const out = S.parsed(prepare(w));
  assert.deepEqual(out, { command: "prepare", status: "ready", branch: BASE, commit: tip, kept: [], earlier: "none" });
  assert.deepEqual(Object.keys(out), ["command", "status", "branch", "commit", "kept", "earlier"]);
  assert.ok(detached(w));
  assert.equal(at(w), tip);
  assert.deepEqual(note(w.root), { branch: "main", commit: main, rebases: 0 });
  assert.equal(w.git("status", "--porcelain"), "");
});

test("width 1: the save runs before HEAD moves, and kept is its list", T, () => {
  const w = world();
  commitOn(w, BASE, { "a.txt": "a\n" });
  w.git("switch", BASE);
  S.writeFile(path.join(S.runFolder(w), "untracked.json"), "[]");
  fs.writeFileSync(w.file("f.txt"), "edited\n");
  fs.writeFileSync(w.file("new.txt"), "new\n");
  const out = S.parsed(prepare(w));
  assert.deepEqual(out.kept, ["stash@{1}", "stash@{0}"]);
  // A stash names the branch it was made on, so a save after the switch would read "(no branch)".
  assert.deepEqual(stashes(w), [`On ${BASE}: milestone-saved: ${BASE}`, `On ${BASE}: milestone-saved: ${BASE}`]);
  assert.equal(w.git("status", "--porcelain"), "");
});

test("width 1: a detached commit that no ref holds is kept before the switch leaves it", T, () => {
  const w = world();
  w.git("switch", "--detach", BASE);
  fs.writeFileSync(w.file("own.txt"), "own\n");
  w.git("add", "own.txt");
  w.git("commit", "-m", "unfolded");
  const own = at(w);
  const out = S.parsed(prepare(w));
  assert.deepEqual(out.kept, [`refs/milestone-saved/${own}`]);
  assert.equal(S.sha(w, `refs/milestone-saved/${own}`), own);
  assert.deepEqual(note(w.root), { branch: null, commit: own, rebases: 0 });
});

test("a higher width saves nothing and reads no profile", T, () => {
  const w = world();
  const tip = commitOn(w, BASE, { "a.txt": "a\n" });
  const dir = linked(w, "wt-a");
  fs.writeFileSync(path.join(dir, "gone.txt"), "edited\n");
  fs.writeFileSync(path.join(dir, "new.txt"), "new\n");
  fs.writeFileSync(path.join(dir, ".milestone-config", "driver.json"), "{");
  const main = at(w, dir);
  const out = S.parsed(prepare(w, [], { dir, width: 8 }));
  assert.deepEqual(out, { command: "prepare", status: "ready", branch: BASE, commit: tip, kept: [], earlier: "none" });
  assert.equal(at(w, dir), tip);
  assert.ok(detached(w, dir));
  assert.equal(read(dir, "gone.txt"), "edited\n");
  assert.equal(read(dir, "new.txt"), "new\n");
  assert.deepEqual(stashes(w), []);
  assert.deepEqual(note(dir), { branch: "wt-a", commit: main, rebases: 0 });
  assert.ok(!fs.existsSync(noteFile(w.root)), "the note is in the run folder of --repo");
});

test("a linked worktree with no ignore entry stays clean", T, () => {
  const w = world();
  const dir = linked(w);
  fs.writeFileSync(w.file(".git/info/exclude"), "");
  fs.rmSync(path.join(dir, ".milestone-config"), { recursive: true });
  S.parsed(prepare(w, [], { dir, width: 8 }));
  assert.equal(w.git("-C", dir, "status", "--porcelain", "--untracked-files=all"), "");
});

test("an earlier commit the run branch lacks is brought into the work tree with nothing staged", T, () => {
  const w = world();
  const earlier = commitOn(w, "side", { "f.txt": line5("C5"), "gone.txt": null, "new.txt": "new\n" }, "main");
  const tip = commitOn(w, BASE, { "a.txt": "a\n" });
  const out = S.parsed(prepare(w, ["--earlier", earlier.slice(0, 7)]));
  assert.deepEqual(out, { command: "prepare", status: "ready", branch: BASE, commit: tip, kept: [], earlier: "brought" });
  assert.equal(at(w), tip);
  assert.equal(staged(w), "");
  assert.equal(read(w.root, "f.txt"), line5("C5"));
  assert.equal(read(w.root, "new.txt"), "new\n");
  assert.ok(!fs.existsSync(w.file("gone.txt")));
});

test("an earlier commit the run branch holds brings nothing", T, () => {
  const w = world();
  const earlier = commitOn(w, BASE, { "a.txt": "a\n" });
  const tip = commitOn(w, BASE, { "b.txt": "b\n" });
  const out = S.parsed(prepare(w, ["--earlier", earlier]));
  assert.deepEqual(out, { command: "prepare", status: "ready", branch: BASE, commit: tip, kept: [], earlier: "held" });
  assert.equal(w.git("status", "--porcelain"), "");
});

test("a pick that conflicts is undone: tracked files match HEAD, untracked files stay and the files are named", T, () => {
  const w = world();
  const earlier = commitOn(w, "side", { "f.txt": line5("C5"), "new.txt": "new\n" }, "main");
  const tip = commitOn(w, BASE, { "f.txt": line5("A5") });
  const dir = linked(w);
  fs.writeFileSync(path.join(dir, "keep.txt"), "keep\n");
  const out = S.parsed(prepare(w, ["--earlier", earlier], { dir, width: 8 }));
  assert.deepEqual(out, { command: "prepare", status: "ready", branch: BASE, commit: tip, kept: [], earlier: "conflict", files: ["f.txt"] });
  assert.equal(tracked(w, dir), "");
  assert.equal(read(dir, "f.txt"), line5("A5"));
  assert.ok(!fs.existsSync(path.join(dir, "new.txt")), "a file the pick added is gone");
  assert.equal(read(dir, "keep.txt"), "keep\n");
  assert.throws(() => w.git("-C", dir, "rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD"));
});

test("a pick that changes a file the run branch deleted is undone too", T, () => {
  const w = world();
  const earlier = commitOn(w, "side", { "gone.txt": "changed\n" }, "main");
  commitOn(w, BASE, { "gone.txt": null });
  const out = S.parsed(prepare(w, ["--earlier", earlier]));
  assert.equal(out.earlier, "conflict");
  assert.deepEqual(out.files, ["gone.txt"]);
  assert.equal(w.git("status", "--porcelain"), "");
  assert.ok(!fs.existsSync(w.file("gone.txt")));
});

const refused = (r, pattern) => {
  const out = S.parsed(r, 1);
  assert.deepEqual(Object.keys(out), ["command", "status", "branch", "stop"]);
  assert.equal(out.command, "prepare");
  assert.equal(out.status, "refused");
  assert.equal(out.branch, BASE);
  assert.match(out.stop, pattern);
  assert.ok(!/[\r\n]/.test(out.stop));
};

test("a missing run branch is refused and nothing moves", T, () => {
  const w = world();
  w.git("branch", "-D", BASE);
  fs.writeFileSync(w.file("f.txt"), "edited\n");
  refused(prepare(w), /does not exist/);
  assert.equal(S.head(w), "refs/heads/main");
  assert.equal(read(w.root, "f.txt"), "edited\n");
});

test("a failed save is refused and leaves HEAD where it was", T, () => {
  const w = world();
  commitOn(w, BASE, { "a.txt": "a\n" });
  w.git("switch", BASE);
  fs.writeFileSync(w.file("f.txt"), "edited\n");
  fs.writeFileSync(w.file(".git/index.lock"), "");
  refused(prepare(w), /git stash/);
  fs.rmSync(w.file(".git/index.lock"));
  assert.equal(S.head(w), `refs/heads/${BASE}`);
  assert.equal(read(w.root, "f.txt"), "edited\n");
});

test("a failed git call is refused: a switch that an untracked file blocks, and an earlier commit that does not exist", T, () => {
  const w = world();
  commitOn(w, BASE, { "a.txt": "a\n" });
  const dir = linked(w);
  fs.writeFileSync(path.join(dir, "a.txt"), "in the way\n");
  refused(prepare(w, [], { dir, width: 8 }), /git switch/);
  assert.equal(read(dir, "a.txt"), "in the way\n");
  refused(prepare(w, ["--earlier", "0123456789abcdef"]), /git merge-base/);
});

test("a pick that fails with no conflicted file is a failed git call", T, () => {
  const w = world();
  const earlier = commitOn(w, "side", { "new.txt": "theirs\n" }, "main");
  const dir = linked(w);
  fs.writeFileSync(path.join(dir, "new.txt"), "mine\n");
  refused(prepare(w, ["--earlier", earlier], { dir, width: 8 }), /git cherry-pick/);
  assert.equal(read(dir, "new.txt"), "mine\n");
});

test("a flag that is wrong is a usage error and changes nothing", T, () => {
  const w = world();
  const good = ["--run", BASE, "--width", "1"];
  const bad = [
    [],
    ["--run", BASE],
    ["--width", "1"],
    ["--run", "main", "--width", "1"],
    ["--run", "milestone-0-x", "--width", "1"],
    ["--run", BASE, "--width"],
    ["--run", BASE, "--width", "0"],
    ["--run", BASE, "--width", "01"],
    ["--run", BASE, "--width", "two"],
    [...good, "--earlier"],
    [...good, "--earlier", "abc123"],
    [...good, "--earlier", "ABCDEF1"],
    [...good, "--earlier", "main~~~"],
    [...good, "--earlier", "a".repeat(65)],
    [...good, "--issue", "5"],
    [...good, "extra"],
  ];
  const before = [S.refs(w), S.head(w)];
  for (const rest of bad) S.usage(S.exec(w, ["prepare", "--repo", w.root, ...rest]), /--|unexpected/);
  assert.deepEqual([S.refs(w), S.head(w)], before);
  assert.ok(!fs.existsSync(noteFile(w.root)));
});

test("width 1: a profile error exits 3 with one stderr line", T, () => {
  const w = world();
  fs.writeFileSync(w.file(".milestone-config/driver.json"), "{");
  const r = prepare(w);
  assert.equal(r.status, 3);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "driver.json: invalid JSON\n");
  assert.equal(S.head(w), "refs/heads/main");
});

test("a spawned process prints one JSON line and exits 0", POSIX, () => {
  const w = world();
  const r = prepare(w, [], { spawn: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, "ready");
});
