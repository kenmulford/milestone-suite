"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { support, BASE, POSIX } = require("./support.js");

const S = support();
const SEED = { "f.txt": Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n") + "\n" };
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
  w.tip = () => w.git("rev-parse", `refs/heads/${BASE}`).trim();
  return w;
}

function linked(w, branch) {
  const dir = S.temp("land-wt-");
  w.git("worktree", "add", ...(branch ? ["-b", branch] : ["--detach"]), dir, "main");
  S.writeFile(path.join(dir, ".milestone-config", "driver.json"), fs.readFileSync(w.file(".milestone-config/driver.json"), "utf8"));
  return dir;
}

// One issue's try in the checkout `dir`: the two commands, and the build between them that the implementer makes itself.
function attempt(w, n, dir = w.root, width = dir === w.root ? 1 : 8) {
  const call = (command, rest, opts) => S.exec(w, [command, "--repo", dir, "--run", BASE, "--width", String(width), ...rest], opts);
  const git = (...args) => w.git("-C", dir, ...args);
  const head = () => git("rev-parse", "HEAD").trim();
  const branch = () => git("rev-parse", "--abbrev-ref", "HEAD").trim();
  const prepare = (rest = [], opts) => {
    const out = S.parsed(call("prepare", rest, opts));
    assert.equal(out.status, "ready");
    return out;
  };
  const stage = (changes) => {
    for (const [name, text] of Object.entries(changes)) S.writeFile(path.join(dir, name), text);
    git("add", "--", ...Object.keys(changes));
  };
  const build = (changes) => {
    stage(changes);
    git("commit", "--allow-empty", "-m", `feat(#${n}): Build it`);
    return head();
  };
  const land = (opts, rest = ["--issue", String(n)]) => call("land", rest, opts);
  const noteFile = path.join(S.runFolder({ root: dir }), "start.json");
  const note = () => JSON.parse(fs.readFileSync(noteFile, "utf8"));
  const rebasing = () => ["rebase-merge", "rebase-apply"].some((sub) => fs.existsSync(path.join(git("rev-parse", "--absolute-git-dir").trim(), sub)));
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  return { dir, git, head, branch, prepare, stage, build, land, noteFile, note, rebasing, read };
}

// A git that logs every call and can answer merge-tree with a conflict in f.txt, once or every time.
function shim(conflict = null) {
  const dir = S.temp("land-shim-");
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const log = path.join(dir, "calls.log");
  const flag = path.join(dir, "once");
  const answer = "printf 'x\\000f.txt\\000'; exit 1";
  const body = [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${log}'`,
    // Apple's /usr/bin/git finds the real git through PATH, so the shim's own folder leaves PATH first.
    'SELF=$(dirname "$0")',
    "PATH=$(printf '%s' \"$PATH\" | tr ':' '\\n' | grep -vxF \"$SELF\" | paste -sd: -)",
    "export PATH",
    'for a in "$@"; do if [ "$a" = merge-tree ]; then',
    conflict === "always" ? answer : conflict === "once" ? `if [ ! -f '${flag}' ]; then : > '${flag}'; ${answer}; fi` : ":",
    "fi; done",
    `exec '${real}' "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "git"), body, { mode: 0o755 });
  // Each call as its words from the subcommand on: the flags of git itself and the values of -c and -C are left out.
  const calls = () =>
    fs
      .readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const words = l.split(" ");
        let i = 0;
        while (i < words.length && words[i].startsWith("-")) i += words[i] === "-c" || words[i] === "-C" ? 2 : 1;
        return words.slice(i);
      });
  const rebases = () => calls().filter((c) => c[0] === "rebase" && !c.includes("--continue")).length;
  return { dir, calls, rebases };
}

const trailers = (w) => w.git("log", "--format=%B", `origin/main..${BASE}`).split("\n").filter((l) => l.startsWith("Issue: #"));
const checkedOut = (w) => w.git("worktree", "list", "--porcelain").split("\n").includes(`branch refs/heads/${BASE}`);

// Two tries of one width that change the same line: the first folds, the second is left to land.
function collide(w, opts) {
  const a = attempt(w, 5, linked(w, "wt-a"));
  const b = attempt(w, 6, linked(w));
  const start = b.head();
  a.prepare();
  b.prepare([], opts);
  a.build({ "f.txt": line5("A5") });
  const own = b.build({ "f.txt": line5("B5") });
  assert.equal(S.parsed(a.land()).status, "folded");
  return { a, b, own, start };
}

test("width 1: land folds the commit and leaves HEAD detached on the new tip", POSIX, () => {
  const w = world();
  const a = attempt(w, 5);
  a.prepare();
  a.build({ "a.txt": "a\n" });
  const out = S.parsed(a.land());
  assert.deepEqual(out, { command: "land", status: "folded", branch: BASE, issue: 5, commit: w.tip() });
  assert.deepEqual(Object.keys(out), ["command", "status", "branch", "issue", "commit"]);
  assert.equal(a.branch(), "HEAD");
  assert.equal(a.head(), w.tip());
  assert.ok(!checkedOut(w));
  assert.deepEqual(trailers(w), ["Issue: #5"]);
});

test("a higher width returns to the start branch, or detached to the start commit", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  const b = attempt(w, 6, linked(w));
  const startB = b.head();
  a.prepare();
  b.prepare();
  a.build({ "a.txt": "a\n" });
  b.build({ "b.txt": "b\n" });
  assert.equal(S.parsed(a.land()).status, "folded");
  assert.equal(a.branch(), "wt-a");
  assert.equal(S.parsed(b.land()).status, "folded");
  assert.equal(b.branch(), "HEAD");
  assert.equal(b.head(), startB);
  assert.deepEqual(trailers(w), ["Issue: #6", "Issue: #5"]);
});

test("--group folds as a group, with mode group in place of issue", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  a.prepare();
  a.build({ "a.txt": "a\n" });
  const out = S.parsed(a.land({}, ["--group"]));
  assert.deepEqual(out, { command: "land", mode: "group", status: "folded", branch: BASE, commit: w.tip() });
  assert.deepEqual(Object.keys(out), ["command", "mode", "status", "branch", "commit"]);
  assert.equal(a.branch(), "wt-a");
  assert.deepEqual(trailers(w), []);
});

test("an issue the run branch holds is a noop with the folded commit and returns to the start", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  a.prepare();
  a.build({ "a.txt": "a\n" });
  a.land();
  const folded = w.tip();
  const again = attempt(w, 5, linked(w, "wt-again"));
  again.prepare();
  again.build({ "b.txt": "b\n" });
  assert.deepEqual(S.parsed(again.land()), { command: "land", status: "noop", branch: BASE, issue: 5, commit: folded });
  assert.equal(again.branch(), "wt-again");
  assert.equal(w.tip(), folded);
});

test("a fold that conflicts and rebases cleanly folds again", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  const b = attempt(w, 6, linked(w, "wt-b"));
  a.prepare();
  b.prepare();
  a.build({ "a.txt": "a\n" });
  b.build({ "b.txt": "b\n" });
  a.land();
  const s = shim("once");
  assert.equal(S.parsed(b.land({ shim: s.dir })).status, "folded");
  assert.equal(s.rebases(), 1);
  assert.equal(b.note().rebases, 1);
  assert.equal(b.branch(), "wt-b");
});

for (const backend of ["merge", "apply"]) {
  test(`a rebase that stops is left stopped, repeats while files are unmerged and is continued once they are staged (${backend} backend)`, POSIX, () => {
    const w = world();
    w.git("config", "rebase.backend", backend);
    w.git("config", "core.editor", "false");
    const { b, own, start } = collide(w);
    const tip = w.tip();

    const first = b.land();
    assert.deepEqual(S.parsed(first, 1), { command: "land", status: "conflict", branch: BASE, issue: 6, files: ["f.txt"], stop: "conflict in f.txt", commit: own });
    assert.deepEqual(Object.keys(JSON.parse(first.stdout)), ["command", "status", "branch", "issue", "files", "stop", "commit"]);
    assert.ok(b.rebasing());
    assert.equal(b.note().rebases, 1);
    assert.equal(w.tip(), tip);

    const state = () => [b.head(), b.git("status", "--porcelain"), b.read("f.txt"), b.note()];
    const before = state();
    const second = b.land();
    assert.equal(second.status, 1);
    assert.equal(second.stdout, first.stdout);
    assert.deepEqual(state(), before);

    b.stage({ "f.txt": line5("A5\nB5") });
    // GIT_EDITOR outranks core.editor, so an editor that fails shows that the continue overrides both.
    const done = S.parsed(b.land({ env: { GIT_EDITOR: "false" } }));
    assert.equal(done.status, "folded");
    assert.equal(done.commit, w.tip());
    assert.ok(!b.rebasing());
    assert.equal(b.head(), start);
    assert.equal(b.branch(), "HEAD");
    assert.equal(w.git("show", `${BASE}:f.txt`), line5("A5\nB5"));
    assert.deepEqual(trailers(w), ["Issue: #6", "Issue: #5"]);
  });
}

test("a fold that still conflicts after the third rebase is refused, starts no rebase and stays on the commit", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  const b = attempt(w, 6, linked(w, "wt-b"));
  a.prepare();
  b.prepare();
  a.build({ "a.txt": "a\n" });
  b.build({ "b.txt": "b\n" });
  a.land();
  const tip = w.tip();
  const s = shim("always");
  const out = S.parsed(b.land({ shim: s.dir }), 1);
  assert.deepEqual(out, { command: "land", status: "refused", branch: BASE, issue: 6, files: ["f.txt"], stop: "conflict in f.txt after 3 rebases", commit: b.head() });
  assert.deepEqual(Object.keys(out), ["command", "status", "branch", "issue", "files", "stop", "commit"]);
  assert.equal(s.rebases(), 3);
  assert.equal(b.note().rebases, 3);
  assert.equal(b.branch(), "HEAD");
  assert.equal(b.read("b.txt"), "b\n");
  assert.equal(w.tip(), tip);

  assert.equal(S.parsed(b.land({ shim: s.dir }), 1).status, "refused");
  assert.equal(s.rebases(), 3, "the bound holds over every land of one prepare");
  b.prepare();
  assert.equal(b.note().rebases, 0);
});

test("the rebases of an earlier land of the same prepare count toward the bound", POSIX, () => {
  const w = world();
  const { b } = collide(w);
  assert.equal(S.parsed(b.land(), 1).status, "conflict");
  b.stage({ "f.txt": line5("A5\nB5") });
  const s = shim("always");
  assert.equal(S.parsed(b.land({ shim: s.dir }), 1).status, "refused");
  assert.equal(s.rebases(), 2);
  assert.equal(b.note().rebases, 3);
});

const refused = (r, commit, pattern) => {
  const out = S.parsed(r, 1);
  assert.deepEqual(Object.keys(out), ["command", "status", "branch", "issue", "stop", "commit"]);
  assert.equal(out.status, "refused");
  assert.match(out.stop, pattern);
  assert.ok(!/[\r\n]/.test(out.stop));
  assert.equal(out.commit, commit);
};

test("a missing or unreadable start note is refused with the commit, and nothing moves", POSIX, () => {
  const w = world();
  const a = attempt(w, 5);
  w.git("switch", "--detach", BASE);
  const own = a.build({ "a.txt": "a\n" });
  const tip = w.tip();
  refused(a.land(), own, /start note/);
  for (const text of ["{", "{}", JSON.stringify({ branch: "-x", commit: own, rebases: 0 }), JSON.stringify({ branch: null, commit: "main", rebases: 0 })]) {
    S.writeFile(a.noteFile, text);
    refused(a.land(), own, /start note/);
  }
  assert.equal(a.head(), own);
  assert.equal(w.tip(), tip);
});

test("a fold that returns refused gives its stop and the commit, with no return to the start", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  a.prepare();
  const own = a.build({ "a.txt": "a\n" });
  w.git("worktree", "add", S.temp("blocker-"), BASE);
  refused(a.land(), own, /checked out in a worktree/);
  assert.equal(a.head(), own);
  assert.equal(a.branch(), "HEAD");
});

test("a failed git call is refused with the commit", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  const b = attempt(w, 6, linked(w, "wt-b"));
  a.prepare();
  b.prepare();
  a.build({ "a.txt": "a\n" });
  const own = b.build({ "b.txt": "b\n" });
  a.land();
  fs.writeFileSync(path.join(b.dir, "f.txt"), "not staged\n");
  refused(b.land({ shim: shim("once").dir }), own, /git rebase/);
  assert.equal(b.head(), own);
  assert.equal(b.read("f.txt"), "not staged\n");
});

test("a return to the start that fails keeps the status and the commit, adds stop and exits 1", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  a.prepare();
  a.build({ "a.txt": "a\n" });
  w.git("branch", "-D", "wt-a");
  for (const status of ["folded", "noop"]) {
    const out = S.parsed(a.land(), 1);
    assert.deepEqual(Object.keys(out), ["command", "status", "branch", "issue", "commit", "stop"]);
    assert.equal(out.status, status);
    assert.equal(out.commit, w.tip());
    assert.match(out.stop, /git switch/);
  }
});

test("a flag that is wrong is a usage error and changes nothing", POSIX, () => {
  const w = world();
  const a = attempt(w, 5);
  a.prepare();
  a.build({ "a.txt": "a\n" });
  const good = ["--run", BASE, "--width", "1"];
  const bad = [
    [...good],
    [...good, "--issue", "5", "--group"],
    [...good, "--issue"],
    [...good, "--issue", "0"],
    [...good, "--issue", "05"],
    [...good, "--issue", "five"],
    [...good, "--group", "yes"],
    [...good, "--group=yes"],
    [...good, "--issue", "5", "--earlier", "abcdef1"],
    [...good, "--issue", "5", "extra"],
    ["--run", "main", "--width", "1", "--issue", "5"],
    ["--run", BASE, "--issue", "5"],
    ["--run", BASE, "--width", "0", "--issue", "5"],
    ["--width", "1", "--issue", "5"],
  ];
  const state = () => [S.refs(w), a.head(), a.note()];
  const before = state();
  for (const rest of bad) S.usage(S.exec(w, ["land", "--repo", w.root, ...rest]), /--|unexpected/);
  assert.deepEqual(state(), before);
});

test("a profile error exits 3 with one stderr line, and --group reads no profile", POSIX, () => {
  const w = world();
  const a = attempt(w, 5, linked(w, "wt-a"));
  a.prepare();
  a.build({ "a.txt": "a\n" });
  fs.writeFileSync(path.join(a.dir, ".milestone-config", "driver.json"), "{");
  const r = a.land();
  assert.equal(r.status, 3);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "driver.json: invalid JSON\n");
  assert.equal(S.parsed(a.land({}, ["--group"])).status, "folded");
});

test("neither command runs git add or git commit", POSIX, () => {
  const w = world();
  const s = shim();
  const opts = { shim: s.dir };
  const earlier = attempt(w, 4, linked(w, "wt-early"));
  earlier.prepare();
  const picked = earlier.build({ "f.txt": line5("E5") });

  // A width-1 try killed on the run branch, so this prepare saves before it picks.
  const one = attempt(w, 3);
  w.git("switch", BASE);
  fs.writeFileSync(w.file("f.txt"), "left over\n");
  assert.equal(one.prepare(["--earlier", picked], opts).kept.length, 1);

  const { b } = collide(w, opts);
  const c = attempt(w, 7, linked(w, "wt-c"));
  c.prepare(["--earlier", picked], opts);
  assert.equal(S.parsed(b.land(opts), 1).status, "conflict");
  b.stage({ "f.txt": line5("A5\nB5") });
  assert.equal(S.parsed(b.land(opts)).status, "folded");
  const names = s.calls().map((c) => c[0]);
  assert.ok(names.includes("cherry-pick") && names.includes("rebase") && names.includes("switch"), "the shim saw the calls");
  assert.deepEqual(names.filter((n) => n === "add" || n === "commit"), []);
});
