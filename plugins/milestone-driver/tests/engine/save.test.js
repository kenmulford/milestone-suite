"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, BASE, POSIX, T } = require("./support.js");

const S = support();
const DRIVER = ".milestone-config/driver.json";

// A world with the run branch checked out and the begin list written, as `begin` leaves it: the list holds the files a person had.
function begun(extra = [], { list = true, onRun = true } = {}) {
  const w = S.world();
  w.base = w.git("rev-parse", "HEAD").trim();
  fs.writeFileSync(w.file(".gitignore"), "ign.log\n");
  for (const name of ["a b.txt", "del.txt", "old.txt"]) fs.writeFileSync(w.file(name), `${name}\n`);
  w.git("add", ".gitignore", "a b.txt", "del.txt", "old.txt");
  w.git("commit", "-m", "tracked files");
  w.git("push", "origin", "main");
  if (onRun) w.git("switch", "-c", BASE);
  S.writeFile(w.file(".milestone-config/.runtime/.gitignore"), "*\n");
  if (list) S.writeFile(path.join(S.runFolder(w), "untracked.json"), JSON.stringify([DRIVER, ...extra]));
  return w;
}
const kept = (w, rest) => S.parsed(S.save(w, rest)).kept;
const stashes = (w) => w.git("stash", "list", "--format=%gs").split("\n").filter(Boolean);
const savedRefs = (w) => w.git("for-each-ref", "--format=%(refname)", "refs/milestone-saved/").split("\n").filter(Boolean);
const edit = (w, rel = "README.md", text = "edited\n") => fs.writeFileSync(w.file(rel), text);

function snapshot(w) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === ".git" || e.name === ".milestone-config") continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(w.root, p).replaceAll("\\", "/")] = fs.readFileSync(p, "utf8");
    }
  };
  walk(w.root);
  return out;
}

test("stashes tracked changes and the untracked files absent at begin, and keeps the files present at begin", T, () => {
  const w = begun(["keep.txt"]);
  fs.writeFileSync(w.file("keep.txt"), "mine\n");
  fs.writeFileSync(w.file("new.txt"), "new\n");
  edit(w);
  const names = kept(w);
  assert.equal(names.length, 2);
  assert.deepEqual(stashes(w), [`On ${BASE}: milestone-saved: ${BASE}`, `On ${BASE}: milestone-saved: ${BASE}`]);
  assert.equal(fs.readFileSync(w.file("keep.txt"), "utf8"), "mine\n");
  assert.ok(!fs.existsSync(w.file("new.txt")));
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "scratch\n");
  assert.equal(w.git("status", "--porcelain", "--untracked-files=no").trim(), "");
});

test("a begin list that is missing, does not parse or is a link stashes no untracked file", T, () => {
  const cases = [
    () => begun([], { list: false }),
    () => {
      const w = begun([], { list: false });
      S.writeFile(path.join(S.runFolder(w), "untracked.json"), "{");
      return w;
    },
    () => {
      const w = begun([], { list: false });
      S.writeFile(path.join(S.runFolder(w), "real.json"), JSON.stringify([]));
      fs.symlinkSync(path.join(S.runFolder(w), "real.json"), path.join(S.runFolder(w), "untracked.json"));
      return w;
    },
  ];
  for (const [i, make] of cases.entries()) {
    if (i === 2 && POSIX.skip) continue;
    const w = make();
    fs.writeFileSync(w.file("new.txt"), "new\n");
    edit(w);
    assert.equal(kept(w).length, 1, `case ${i}`);
    assert.ok(fs.existsSync(w.file("new.txt")), `case ${i}`);
  }
});

test("a space in a path, a deleted file, a staged rename, a staged new file and a file in a new folder each survive", T, () => {
  const w = begun();
  edit(w, "a b.txt", "changed\n");
  fs.rmSync(w.file("del.txt"));
  w.git("mv", "old.txt", "renamed.txt");
  fs.writeFileSync(w.file("staged.txt"), "staged\n");
  w.git("add", "staged.txt");
  S.writeFile(w.file("dir/sub/f.txt"), "deep\n");
  fs.writeFileSync(w.file("é ü.txt"), "umlaut\n");
  const before = snapshot(w);
  assert.equal(kept(w).length, 2);
  assert.deepEqual(Object.keys(snapshot(w)).sort(), ["README.md", ".gitignore", "a b.txt", "del.txt", "old.txt"].sort());
  while (stashes(w).length > 0) w.git("stash", "pop");
  assert.deepEqual(snapshot(w), before);
});

test("an untracked name is a literal pathspec: `*` and `:(top)x` stash themselves alone", POSIX, () => {
  const w = begun(["keep.txt"]);
  fs.writeFileSync(w.file("keep.txt"), "mine\n");
  fs.writeFileSync(w.file("*"), "star\n");
  fs.writeFileSync(w.file(":(top)x"), "magic\n");
  assert.equal(kept(w).length, 1);
  const inStash = w.git("stash", "show", "--include-untracked", "--name-only", "stash@{0}").split("\n").filter(Boolean);
  assert.deepEqual(inStash.sort(), [":(top)x", "*"].sort());
  assert.ok(fs.existsSync(w.file("keep.txt")));
  assert.ok(!fs.existsSync(w.file("*")));
});

test("an ignored file is never stashed", T, () => {
  const w = begun();
  fs.writeFileSync(w.file("ign.log"), "log\n");
  fs.writeFileSync(w.file("new.txt"), "new\n");
  kept(w);
  assert.ok(fs.existsSync(w.file("ign.log")));
  assert.ok(!w.git("stash", "show", "--include-untracked", "--name-only", "stash@{0}").includes("ign.log"));
});

test("status.showUntrackedFiles, stash.showIncludeUntracked, core.quotePath and log.showSignature of the user change nothing", T, () => {
  const w = begun();
  w.git("config", "status.showUntrackedFiles", "no");
  w.git("config", "stash.showIncludeUntracked", "true");
  w.git("config", "core.quotePath", "true");
  w.git("config", "log.showSignature", "true");
  fs.writeFileSync(w.file("é.txt"), "e\n");
  edit(w);
  assert.equal(kept(w).length, 2);
  assert.ok(!fs.existsSync(w.file("é.txt")));
  assert.equal(w.git("status", "--porcelain", "--untracked-files=no").trim(), "");
});

test("the integration branch and any branch but the run branch change no file and make no stash", T, () => {
  for (const branch of ["main", "feature"]) {
    const w = begun();
    w.git("switch", "-C", branch, "main");
    edit(w);
    fs.writeFileSync(w.file("new.txt"), "new\n");
    assert.deepEqual(kept(w), []);
    assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");
    assert.ok(fs.existsSync(w.file("new.txt")));
    assert.deepEqual(stashes(w), []);
  }
});

test("a detached commit no ref holds is kept under refs/milestone-saved, also another run's, and its files stay", T, () => {
  const w = begun();
  S.plantLocal(w, BASE, ["own commit"], "refs/heads/main");
  const other = S.plant(w, ["other run"], "main");
  w.git("switch", "--detach", other);
  edit(w);
  assert.deepEqual(kept(w), [`refs/milestone-saved/${other}`]);
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");
  assert.deepEqual(stashes(w), []);
  assert.equal(S.sha(w, `refs/milestone-saved/${other}`), other);
});

test("a detached commit that a ref holds gets no refs/milestone-saved", T, () => {
  const w = begun();
  w.git("switch", "--detach", "main");
  assert.deepEqual(kept(w), []);
  assert.deepEqual(savedRefs(w), []);
});

test("detached on the run branch tip, on a commit above it, or on a run commit of its own acts on the checkout", T, () => {
  for (const where of ["tip", "above", "inside"]) {
    const w = begun([], { onRun: false });
    const c1 = S.plantLocal(w, BASE, ["c1"]);
    const c2 = S.plant(w, ["c2"], c1);
    const at = { tip: c1, above: c2, inside: S.plant(w, ["d1", "d2"], "origin/main") };
    if (where === "inside") w.git("update-ref", `refs/heads/${BASE}`, at.inside);
    const target = where === "inside" ? w.git("rev-parse", `${BASE}~1`).trim() : at[where];
    w.git("switch", "--detach", target);
    edit(w);
    const names = kept(w);
    assert.equal(stashes(w).length, 1, where);
    assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "scratch\n", where);
    assert.equal(names.includes(`refs/milestone-saved/${target}`), where === "above", where);
  }
});

test("detached on a commit reachable from origin's integration branch changes no file", T, () => {
  const w = begun([], { onRun: false });
  S.plantLocal(w, BASE, ["c1"]);
  w.git("switch", "--detach", "origin/main");
  edit(w);
  assert.deepEqual(kept(w), []);
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");
});

test("a second save prints nothing new and makes no second stash or ref", T, () => {
  const w = begun();
  const c = S.plant(w, ["c1"], BASE);
  w.git("switch", "--detach", c);
  edit(w);
  fs.writeFileSync(w.file("new.txt"), "new\n");
  assert.equal(kept(w).length, 3);
  const before = [stashes(w), savedRefs(w), S.refs(w)];
  assert.deepEqual(kept(w), []);
  assert.deepEqual([stashes(w), savedRefs(w), S.refs(w)], before);
});

test("a width-1 try killed with an edit, a new file and an unfolded commit loses none of them", T, () => {
  const w = begun();
  w.git("switch", "--detach");
  fs.writeFileSync(w.file("built.txt"), "built\n");
  w.git("add", "built.txt");
  w.git("commit", "-m", "unfolded work\n\nIssue: #5");
  const commit = w.git("rev-parse", "HEAD").trim();
  edit(w);
  fs.writeFileSync(w.file("new.txt"), "new\n");
  kept(w);
  assert.equal(S.sha(w, `refs/milestone-saved/${commit}`), commit);
  assert.equal(stashes(w).length, 2);
  assert.equal(fs.readFileSync(w.file("built.txt"), "utf8"), "built\n");
  w.git("switch", "--detach", "main");
  while (stashes(w).length > 0) w.git("stash", "pop");
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");
  assert.equal(fs.readFileSync(w.file("new.txt"), "utf8"), "new\n");
});

test("a stash that fails stops with one line and the files stay", T, () => {
  const w = begun();
  edit(w);
  fs.writeFileSync(path.join(w.root, ".git", "index.lock"), "");
  const line = S.stopped(S.save(w), /git stash/);
  assert.ok(line.length < 300);
  fs.rmSync(path.join(w.root, ".git", "index.lock"));
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n");
});

test("a stash that exits 0 and takes nothing stops, for tracked changes and for untracked files", POSIX, () => {
  const shim = S.shimGit("noop", "stash", { replace: true });
  for (const untrackedOnly of [false, true]) {
    const w = begun();
    if (!untrackedOnly) edit(w);
    fs.writeFileSync(w.file("new.txt"), "new\n");
    S.stopped(S.save(w, [`--run`, BASE], { shim }), /stash/);
    assert.ok(fs.existsSync(w.file("new.txt")));
  }
});

test("--run must name a run branch, else a usage error", T, () => {
  const w = begun();
  for (const bad of [[], ["--run", "main"], ["--run", "../x"], ["--run", "milestone-0-x"], ["--run", "issue/x"], ["--run", "milestone-6-A"], ["--run", BASE, "--extra", "1"], ["--run"]]) {
    S.usage(S.save(w, bad), /--run|unknown flag/);
  }
});

test("a detached HEAD above another run's commit is not the run's: nothing moves, and the commit is kept only when no ref holds it", T, () => {
  for (const where of ["local", "remote", "loose"]) {
    const w = begun();
    let other;
    if (where === "local") other = S.plantLocal(w, "issue/9-else", ["other"], "main");
    if (where === "remote") other = S.plantRemote(w, "milestone-5-x", ["other"], "main");
    if (where === "loose") other = S.plant(w, ["above"], S.plantRemote(w, "milestone-5-x", ["other"], "main"));
    w.git("switch", "--detach", other);
    edit(w);
    fs.writeFileSync(w.file("new.txt"), "new\n");
    assert.deepEqual(kept(w), where === "loose" ? [`refs/milestone-saved/${other}`] : [], where);
    assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "edited\n", where);
    assert.ok(fs.existsSync(w.file("new.txt")), where);
    assert.deepEqual(stashes(w), [], where);
  }
});

test("a try's own commit above a fresh run branch acts although another run's branch exists", T, () => {
  const w = begun();
  S.plantLocal(w, "issue/9-else", ["other"], "main");
  const own = S.plant(w, ["own"], BASE);
  w.git("switch", "--detach", own);
  edit(w);
  fs.writeFileSync(w.file("new.txt"), "new\n");
  assert.deepEqual(kept(w).filter((n) => n.startsWith("refs/")), [`refs/milestone-saved/${own}`]);
  assert.equal(stashes(w).length, 2);
  assert.equal(fs.readFileSync(w.file("README.md"), "utf8"), "scratch\n");
});

test("a committed file under .milestone-config/.Runtime makes the begin list no list", T, () => {
  const w = begun();
  S.writeFile(w.file(".milestone-config/.Runtime/driver/note.txt"), "x\n");
  w.git("add", "-f", ".milestone-config/.Runtime/driver/note.txt");
  w.git("commit", "-m", "committed runtime file");
  fs.writeFileSync(w.file("new.txt"), "new\n");
  edit(w);
  assert.equal(kept(w).length, 1);
  assert.ok(fs.existsSync(w.file("new.txt")));
});

test("exit codes and one JSON line come out of a spawned process", POSIX, () => {
  const w = begun();
  edit(w);
  const ok = S.save(w, ["--run", BASE], { spawn: true });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(Object.keys(JSON.parse(ok.stdout)), ["kept"]);
  assert.equal(S.save(w, [], { spawn: true }).status, 2);
});

test("trackedChanges ignores an untracked file inside a submodule and sees changed submodule content and a moved commit whatever the ignore settings say", T, () => {
  const { trackedChanges } = require("../../scripts/engine/save.js");
  const w = S.world();
  const sub = S.addSubmodule(w, { hide: true });
  assert.deepEqual(trackedChanges(w.root), []);
  fs.writeFileSync(path.join(sub, "artifact.txt"), "built\n");
  assert.deepEqual(trackedChanges(w.root), []);
  fs.appendFileSync(path.join(sub, "README.md"), "changed\n");
  assert.deepEqual(trackedChanges(w.root), ["sub"]);
  w.repo.git(["checkout", "--", "README.md"], sub);
  assert.deepEqual(trackedChanges(w.root), []);
  w.repo.git(["commit", "--allow-empty", "-m", "moved"], sub);
  assert.deepEqual(trackedChanges(w.root), ["sub"]);
});
