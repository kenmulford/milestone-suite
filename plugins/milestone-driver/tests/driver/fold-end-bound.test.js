"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, PLUGIN, POSIX } = require("../engine/support.js");

const S = support();
const FOLD = path.join(PLUGIN, "scripts", "engine", "fold.js");
const RUN = "milestone-4-driver";
// Taken before any test swaps childProcess.spawnSync for the in-process engine call.
const { spawnSync } = childProcess;
const mod = () => require(FOLD);
const RED = String.fromCodePoint(0x1f534);
const NO_SAVE = () => {};

// A world whose checked-out branch is the run branch, one commit above origin/main.
function scene(branch = RUN) {
  const w = S.world();
  w.branch = branch;
  w.git("switch", "-c", branch);
  S.writeFile(w.file("a.txt"), "one\n");
  w.git("add", "a.txt");
  w.git("commit", "-m", "feat: a");
  return w;
}

const tip = (w) => w.git("rev-parse", `refs/heads/${w.branch}`).trim();
const plant = (w, ...messages) => S.plantLocal(w, w.branch, messages, w.branch);
const window = (w) => w.git("log", "--format=%s", `origin/main..refs/heads/${w.branch}`).split("\n").filter(Boolean);
const count = (w, subject) => window(w).filter((s) => s === subject).length;
const parentsOf = (w, sha) => w.git("rev-list", "--parents", "-n1", sha).trim().split(" ").slice(1);

function cli(w, flags, status = 0, o = {}) {
  const branch = o.branch ?? w.branch;
  const line = S.parsed(S.exec(w, ["fold", "--repo", w.root, "--run", branch, ...flags], o), status);
  if (status === 1) {
    assert.ok(!/[\r\n]/.test(line.stop));
    assert.ok(!Object.hasOwn(line, "commit"));
  }
  return line;
}
const fix = (w, status = 0) => cli(w, ["--fix"], status);

// A direct call runs with the world's git environment in this process.
function direct(w, mode, o = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, w.repo.env);
  try {
    return mod().endFold({ repo: w.root, branch: w.branch, mode, items: mode === "halt" ? "a" : null, git: spawnSync, save: NO_SAVE, ...o });
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

// Nothing moved: refs, stash and the checked-out files.
function unchanged(w, fn) {
  const before = [S.refs(w), w.git("status", "--porcelain"), w.git("stash", "list")];
  const result = fn();
  assert.deepEqual([S.refs(w), w.git("status", "--porcelain"), w.git("stash", "list")], before);
  return result;
}

function spy() {
  const calls = [];
  return { calls, save: (...args) => void calls.push(args) };
}

function racer(w, times, before, replace) {
  let swaps = 0;
  return {
    swaps: () => swaps,
    git: (command, args, opts) => {
      if (args.includes("update-ref") && args.includes(`refs/heads/${w.branch}`)) {
        swaps++;
        if (swaps <= times) before(swaps);
        if (replace !== undefined) return replace;
      }
      return spawnSync(command, args, opts);
    },
  };
}

// ---- fix

test("fix: adds an empty Milestone-End-Fix commit on the tip's own tree, counts 1, 2 and 3, and prints one line of exactly those keys", () => {
  const w = scene();
  for (const k of [1, 2, 3]) {
    const before = tip(w);
    const line = fix(w);
    assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "commit", "count"]);
    assert.deepEqual({ ...line, commit: null }, { command: "fold", mode: "fix", status: "folded", branch: RUN, commit: null, count: k });
    assert.equal(tip(w), line.commit);
    assert.deepEqual(parentsOf(w, line.commit), [before]);
    assert.equal(w.git("rev-parse", `${line.commit}^{tree}`), w.git("rev-parse", `${before}^{tree}`));
    assert.equal(w.git("log", "-1", "--format=%B", line.commit), `Milestone-End-Fix: ${k}\n\n`);
  }
  assert.equal(w.git("status", "--porcelain", "--untracked-files=no"), "");
});

test("fix: the fourth is refused with refused bound, adds no commit and runs no save", () => {
  const w = scene();
  for (let i = 0; i < 3; i++) fix(w);
  const spied = spy();
  const direct4 = unchanged(w, () => direct(w, "fix", { save: spied.save }));
  assert.deepEqual(Object.keys(direct4), ["command", "mode", "status", "branch", "refused", "stop"]);
  assert.equal(direct4.refused, "bound");
  assert.equal(spied.calls.length, 0);
  const line = unchanged(w, () => fix(w, 1));
  assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "refused", "stop"]);
  assert.deepEqual({ ...line, stop: null }, { command: "fold", mode: "fix", status: "refused", branch: RUN, refused: "bound", stop: null });
  assert.equal(count(w, "Milestone-End-Fix: 4"), 0);
});

test("redesign: one commit, count 1, then refused, and refused with 3 fix commits in the window", () => {
  const w = scene();
  fix(w);
  const first = cli(w, ["--redesign"]);
  assert.deepEqual(Object.keys(first), ["command", "mode", "status", "branch", "commit", "count"]);
  assert.deepEqual({ ...first, commit: null }, { command: "fold", mode: "redesign", status: "folded", branch: RUN, commit: null, count: 1 });
  assert.equal(w.git("log", "-1", "--format=%s", first.commit).trim(), "Milestone-End-Redesign: 1");
  const second = unchanged(w, () => cli(w, ["--redesign"], 1));
  assert.equal(second.refused, "bound");
  assert.equal(second.mode, "redesign");

  const v = scene();
  for (let i = 0; i < 3; i++) fix(v);
  const three = unchanged(v, () => cli(v, ["--redesign"], 1));
  assert.equal(three.refused, "bound");
  assert.match(three.stop, /implementer dispatch/);
  const two = scene();
  fix(two);
  fix(two);
  assert.equal(cli(two, ["--redesign"]).status, "folded");
});

test("redesign: a redesign commit is no implementer dispatch, so three fixes still fit after it", () => {
  const w = scene();
  cli(w, ["--redesign"]);
  for (const k of [1, 2, 3]) assert.equal(fix(w).count, k);
  assert.equal(fix(w, 1).refused, "bound");
});

test("halt: adds Milestone-End-Halt: 1 with count 1 and the red line, from any count, and pushes nothing", () => {
  const w = scene();
  for (let i = 0; i < 3; i++) fix(w);
  const heads = w.git("ls-remote", "--heads", "origin");
  const line = cli(w, ["--halt", "--items", "gate-unit, review-2"]);
  assert.deepEqual(Object.keys(line), ["command", "mode", "status", "branch", "commit", "count", "line"]);
  assert.deepEqual({ ...line, commit: null }, {
    command: "fold", mode: "halt", status: "folded", branch: RUN, commit: null, count: 1,
    line: `${RED} Milestone 4 halted before the PR (cap spent): gate-unit, review-2`,
  });
  assert.equal(tip(w), line.commit);
  assert.equal(w.git("log", "-1", "--format=%s", line.commit).trim(), "Milestone-End-Halt: 1");
  assert.equal(w.git("ls-remote", "--heads", "origin"), heads);
});

test("halt: a second run adds no commit and prints the same line with the same commit", () => {
  const w = scene();
  const first = cli(w, ["--halt", "--items", "a,b"]);
  const refs = S.refs(w);
  assert.deepEqual(cli(w, ["--halt", "--items", "a,b"]), first);
  assert.equal(S.refs(w), refs);
});

test("halt: the number is the one after milestone- or issue/, and --fix works on an issue branch", () => {
  const w = scene("issue/12-fix-loop");
  assert.equal(fix(w).count, 1);
  assert.equal(cli(w, ["--halt", "--items", "x"]).line, `${RED} Milestone 12 halted before the PR (cap spent): x`);
});

test("halt: --items is split on commas, trimmed, emptied of control characters and line separators, and never cut at 300", () => {
  const w = scene();
  const line = cli(w, ["--halt", "--items", [" a , ,b", String.fromCharCode(0x2028), "c,", String.fromCharCode(7), "d\r\ne ,", String.fromCharCode(0x85), "f"].join("")]);
  assert.equal(line.line, `${RED} Milestone 4 halted before the PR (cap spent): a, b c, d e, f`);
  const x = scene();
  const long = Array.from({ length: 60 }, (_, i) => `finding-${i}`).join(",");
  const out = cli(x, ["--halt", "--items", long]);
  assert.ok(out.line.length > 600);
  assert.ok(out.line.endsWith("finding-58, finding-59"));
  assert.ok(!new RegExp("[\\p{Cc}" + String.fromCharCode(0x2028, 0x2029) + "]", "u").test(out.line));
});

test("the window restarts at a Halt commit: the next fix is 1 and a redesign is allowed again", () => {
  const w = scene();
  for (let i = 0; i < 3; i++) fix(w);
  assert.equal(cli(w, ["--redesign"], 1).refused, "bound");
  cli(w, ["--halt", "--items", "x"]);
  assert.equal(fix(w).count, 1);
  assert.equal(cli(w, ["--redesign"]).count, 1);
  assert.equal(fix(w).count, 2);
  assert.equal(fix(w).count, 3);
  assert.equal(fix(w, 1).refused, "bound");
  // A second halt after more commits restarts it again.
  cli(w, ["--halt", "--items", "y"]);
  assert.equal(fix(w).count, 1);
});

test("a redesign spent before a halt does not count after it", () => {
  const w = scene();
  cli(w, ["--redesign"]);
  cli(w, ["--redesign"], 1);
  cli(w, ["--halt", "--items", "x"]);
  assert.equal(cli(w, ["--redesign"]).status, "folded");
});

test("a Halt subject and Fix subjects below the merge base count for nothing", () => {
  const w = S.world();
  S.plantRemote(w, "main", ["Milestone-End-Halt: 1", "Milestone-End-Fix: 1", "Milestone-End-Fix: 2", "Milestone-End-Fix: 3", "Milestone-End-Redesign: 1"]);
  w.branch = RUN;
  w.git("switch", "-c", RUN, "origin/main");
  assert.equal(fix(w).count, 1);
  assert.equal(cli(w, ["--redesign"]).count, 1);
  assert.equal(fix(w).count, 2);
});

test("only a subject that matches exactly counts: a body line, a longer subject, a bad integer and other letter case do not", () => {
  const w = scene();
  plant(
    w,
    "Milestone-End-Fix: 1\n\nbody",
    "feat: x\n\nMilestone-End-Fix: 7",
    "Milestone-End-Fix: 1 extra",
    "Milestone-End-Fix: 1\nsecond line of the subject",
    "Milestone-End-Fix: x",
    "Milestone-End-Fix: 01",
    "Milestone-End-Fix: 0",
    "Milestone-End-Fix: -1",
    "Milestone-End-Fix: 1.5",
    "Milestone-End-Fix:",
    "milestone-end-fix: 3",
    "Milestone-End-Redesign: 2",
    "milestone-end-redesign: 1",
    "Milestone-End-Halt: 2",
    "Milestone-End-Halt: 1 now",
    "Milestone-End-Fix: 2\n\nmore",
  );
  assert.equal(cli(w, ["--redesign"]).count, 1);
  assert.equal(fix(w).count, 3);
  assert.equal(fix(w, 1).refused, "bound");
});

test("a Halt commit with a body still restarts the window, and the log is read in the fixed format", () => {
  const w = scene();
  plant(w, "Milestone-End-Fix: 1", "Milestone-End-Fix: 2", "Milestone-End-Halt: 1\n\nbody", "Milestone-End-Fix: 1");
  const calls = [];
  const rec = (command, args, opts) => (calls.push(args), spawnSync(command, args, opts));
  const line = direct(w, "fix", { git: rec });
  assert.equal(line.count, 2);
  const logs = calls.filter((a) => a.includes("log"));
  assert.ok(logs.length >= 2);
  for (const a of logs) {
    for (const part of ["log.showSignature=false", "-z", "--encoding=UTF-8", "--format=%H%x00%s"]) assert.ok(a.includes(part), `${part} in ${a.join(" ")}`);
    assert.ok(a.includes("--"));
  }
});

// ---- the guards

test("a HEAD that is not the run branch byte for byte is refused before save, with no commit", () => {
  const cases = {
    detached: (w) => w.git("switch", "--detach"),
    "another branch": (w) => w.git("switch", "main"),
    "a longer name": (w) => {
      w.git("switch", "-c", `${RUN}-2`);
    },
  };
  for (const mode of ["fix", "redesign", "halt"]) {
    for (const [name, make] of Object.entries(cases)) {
      const w = scene();
      make(w);
      const spied = spy();
      const line = unchanged(w, () => direct(w, mode, { save: spied.save }));
      assert.equal(line.status, "refused", `${mode} ${name}`);
      assert.match(line.stop, /HEAD/);
      assert.equal(spied.calls.length, 0);
      assert.equal(count(w, "Milestone-End-Halt: 1") + count(w, "Milestone-End-Fix: 1") + count(w, "Milestone-End-Redesign: 1"), 0);
    }
  }
  const w = scene();
  w.git("switch", "--detach");
  const out = S.parsed(S.exec(w, ["fold", "--repo", w.root, "--run", RUN, "--fix"]), 1);
  assert.equal(out.status, "refused");
});

test("a symbolic run-branch ref is refused before save: HEAD then reads as the branch it points at", () => {
  const w = scene();
  w.git("branch", "other");
  w.git("symbolic-ref", `refs/heads/${RUN}`, "refs/heads/other");
  const spied = spy();
  for (const mode of ["fix", "halt"]) {
    const line = unchanged(w, () => direct(w, mode, { save: spied.save }));
    assert.equal(line.status, "refused");
    assert.match(line.stop, /HEAD is not the run branch/);
  }
  assert.equal(spied.calls.length, 0);
});

test("a run branch that is not milestone-* or issue/*, or has no number after the prefix, is refused with no git call", () => {
  const names = ["main", "feature-x", "milestone-driver", "milestone-0", "milestone-04", "milestone-4x", "milestone-", "issue/", "issue/x", "issue/0-a", "xmilestone-4", "milestone-4\u0000", "-milestone-4"];
  for (const name of names) {
    for (const mode of ["fix", "redesign", "halt"]) {
      const w = scene();
      const calls = [];
      const spied = spy();
      const line = unchanged(w, () => direct(w, mode, { branch: name, git: (c, a, o) => (calls.push(a), spawnSync(c, a, o)), save: spied.save }));
      assert.equal(line.status, "refused", `${name} ${mode}`);
      assert.equal(spied.calls.length, 0);
      assert.ok(calls.every((a) => !a.includes("commit-tree") && !a.includes("update-ref")), name);
    }
  }
});

test("a missing origin/<integrationBranch> is refused before save, and an unreadable merge base is refused too", () => {
  const w = scene();
  w.git("update-ref", "-d", "refs/remotes/origin/main");
  const spied = spy();
  for (const mode of ["fix", "halt"]) {
    const line = unchanged(w, () => direct(w, mode, { save: spied.save }));
    assert.equal(line.status, "refused");
    assert.match(line.stop, /origin\/main is missing/);
  }
  assert.equal(spied.calls.length, 0);

  const v = S.world();
  v.branch = RUN;
  v.git("switch", "--orphan", RUN);
  v.git("commit", "--allow-empty", "-m", "unrelated root");
  for (const mode of ["fix", "redesign", "halt"]) {
    const line = unchanged(v, () => direct(v, mode, { save: spied.save }));
    assert.equal(line.status, "refused", mode);
    assert.match(line.stop, /merge base/);
    assert.ok(!Object.hasOwn(line, "count"));
  }
  assert.equal(spied.calls.length, 0);
});

test("a git runner that fails a read is a refusal, never an empty count", () => {
  const w = scene();
  for (const sub of ["merge-base", "log", "symbolic-ref"]) {
    const git = (c, a, o) => (a.includes(sub) ? { status: 128, stdout: "", stderr: `fatal: ${sub} broke\n` } : spawnSync(c, a, o));
    const line = unchanged(w, () => direct(w, "fix", { git }));
    assert.equal(line.status, "refused", sub);
    assert.match(line.stop, /broke|HEAD/, sub);
  }
});

// ---- save

test("fix and redesign run save after every check and the bound and before the commit; halt runs none", () => {
  const w = scene();
  const before = tip(w);
  const seen = [];
  const save = (repo, config, branch) => {
    seen.push({ repo, branch, integration: config.integrationBranch, tip: tip(w), window: window(w).length });
  };
  const line = direct(w, "fix", { save });
  assert.deepEqual(seen, [{ repo: w.root, branch: RUN, integration: "main", tip: before, window: 1 }]);
  assert.equal(line.status, "folded");
  seen.length = 0;
  assert.equal(direct(w, "redesign", { save }).status, "folded");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].window, 2);
  seen.length = 0;
  assert.equal(direct(w, "halt", { save }).status, "folded");
  assert.equal(seen.length, 0);
});

test("a save that fails is a refusal with its stop and no commit", () => {
  const w = scene();
  const { ProbeError } = require(path.join(PLUGIN, "scripts", "engine", "state.js"));
  const line = unchanged(w, () =>
    direct(w, "fix", {
      save: () => {
        throw new ProbeError("git stash", "the stash did not take the tracked changes");
      },
    }),
  );
  assert.equal(line.status, "refused");
  assert.match(line.stop, /the stash did not take the tracked changes/);
  assert.ok(!Object.hasOwn(line, "refused"));
  assert.throws(() => direct(w, "fix", { save: () => { throw new Error("not a probe"); } }), /not a probe/);
});

test("a commit that save adds is read again: the count, the parent and the bound", () => {
  const w = scene();
  const added = (n) => () => void plant(w, `Milestone-End-Fix: ${n}`);
  const line = direct(w, "fix", { save: added(1) });
  assert.equal(line.count, 2);
  assert.equal(window(w)[1], "Milestone-End-Fix: 1");

  // save.js itself only stashes and keeps refs, so a commit by save is simulated: a real commit that changes the tree. The Fix commit sits on it with that commit's own tree.
  const c = scene();
  const treeBefore = c.git("rev-parse", `${tip(c)}^{tree}`).trim();
  let saved = null;
  const made = direct(c, "fix", {
    save: () => {
      S.writeFile(c.file("a.txt"), "saved\n");
      c.git("add", "a.txt");
      c.git("commit", "-m", "save: keep work");
      saved = tip(c);
    },
  });
  assert.equal(made.status, "folded");
  assert.deepEqual(parentsOf(c, made.commit), [saved]);
  assert.equal(c.git("rev-parse", `${made.commit}^{tree}`).trim(), c.git("rev-parse", `${saved}^{tree}`).trim());
  assert.notEqual(c.git("rev-parse", `${made.commit}^{tree}`).trim(), treeBefore);
  assert.equal(c.git("status", "--porcelain", "--untracked-files=no"), "");

  const v = scene();
  plant(v, "Milestone-End-Fix: 1", "Milestone-End-Fix: 2");
  const before = tip(v);
  const third = direct(v, "fix", { save: () => void plant(v, "Milestone-End-Fix: 3") });
  assert.equal(third.status, "refused");
  assert.equal(third.refused, "bound");
  assert.notEqual(tip(v), before);
  assert.equal(count(v, "Milestone-End-Fix: 4"), 0);
});

test("the real save stashes a tracked change before the commit lands", () => {
  const w = scene();
  S.writeFile(w.file("a.txt"), "changed\n");
  const line = fix(w);
  assert.equal(line.count, 1);
  assert.equal(w.git("stash", "list").split("\n").filter(Boolean).length, 1);
  assert.equal(w.git("status", "--porcelain", "--untracked-files=no"), "");
  assert.equal(fs.readFileSync(w.file("a.txt"), "utf8"), "one\n");
});

// ---- the swap

test("a lost swap reads the tip and the counts again, so two callers cannot both take the last slot", () => {
  const w = scene();
  plant(w, "Milestone-End-Fix: 1", "Milestone-End-Fix: 2");
  let other = null;
  const r = racer(w, 1, () => {
    other = direct(w, "fix");
  });
  const line = direct(w, "fix", { git: r.git });
  assert.equal(other.count, 3);
  assert.equal(line.status, "refused");
  assert.equal(line.refused, "bound");
  assert.equal(r.swaps(), 1);
  assert.equal(count(w, "Milestone-End-Fix: 3"), 1);
  assert.equal(window(w).filter((s) => s.startsWith("Milestone-End-Fix: ")).length, 3);
  assert.equal(tip(w), other.commit);
});

test("a lost swap to a plain commit lands on the new tip with the count read in that attempt", () => {
  const w = scene();
  plant(w, "Milestone-End-Fix: 1");
  const r = racer(w, 1, () => void plant(w, "Milestone-End-Fix: 2"));
  const line = direct(w, "fix", { git: r.git });
  assert.equal(line.status, "folded");
  assert.equal(line.count, 3);
  assert.equal(r.swaps(), 2);
  assert.equal(window(w)[0], "Milestone-End-Fix: 3");
  assert.equal(window(w)[1], "Milestone-End-Fix: 2");
  assert.equal(parentsOf(w, line.commit).length, 1);
});

test("a swap that fails for ATTEMPTS attempts is a refusal with git's text, and one that loses to a moving tip every time says so", () => {
  const { ATTEMPTS } = mod();
  const w = scene();
  const failing = racer(w, 0, () => {}, { status: 1, stdout: "", stderr: "fatal: cannot lock ref\nmore\n" });
  const line = unchanged(w, () => direct(w, "fix", { git: failing.git }));
  assert.equal(line.status, "refused");
  assert.equal(line.stop, "fatal: cannot lock ref");
  assert.equal(failing.swaps(), ATTEMPTS);

  const v = scene();
  const moving = racer(v, ATTEMPTS, (n) => void plant(v, `other ${n}`));
  const lost = direct(v, "fix", { git: moving.git });
  assert.equal(lost.status, "refused");
  assert.match(lost.stop, new RegExp(`moved ${ATTEMPTS} times`));
  assert.equal(moving.swaps(), ATTEMPTS);
});

test("the commit is made with commit-tree and moved with update-ref --no-deref against the tip read in that attempt", () => {
  const w = scene();
  const calls = [];
  const rec = (c, a, o) => (calls.push(a), spawnSync(c, a, o));
  const before = tip(w);
  const line = direct(w, "fix", { git: rec });
  const made = calls.find((a) => a.includes("commit-tree"));
  assert.ok(made.includes("--no-gpg-sign"));
  assert.deepEqual(made.slice(made.indexOf("-p"), made.indexOf("-p") + 2), ["-p", before]);
  const swap = calls.find((a) => a.includes("update-ref"));
  assert.deepEqual(swap, ["update-ref", "--no-deref", `refs/heads/${RUN}`, line.commit, before]);
  assert.ok(!calls.some((a) => a.includes("commit") && !a.includes("commit-tree")));
});

test("no commit hook runs and a signing setup cannot fail the commit", POSIX, () => {
  const w = scene();
  const hooks = S.temp("fold-hooks-");
  const marker = path.join(hooks, "ran");
  for (const name of ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "pre-merge-commit", "pre-push"]) {
    fs.writeFileSync(path.join(hooks, name), `#!/bin/sh\necho ${name} >> '${marker}'\nexit 1\n`, { mode: 0o755 });
  }
  w.git("config", "core.hooksPath", hooks);
  w.git("config", "commit.gpgsign", "true");
  w.git("config", "gpg.program", path.join(hooks, "missing-gpg"));
  const line = fix(w);
  assert.equal(line.count, 1);
  assert.equal(cli(w, ["--halt", "--items", "x"]).status, "folded");
  assert.ok(!fs.existsSync(marker));
});

// ---- usage

test("usage errors: two modes, a mode with --issue, --items without --halt, --halt without items, a value on a mode", () => {
  const w = scene();
  const bad = [
    [["--fix", "--redesign"], /one of/],
    [["--fix", "--halt", "--items", "a"], /one of/],
    [["--redesign", "--halt", "--items", "a"], /one of/],
    [["--fix", "--redesign", "--halt", "--items", "a"], /one of/],
    [["--fix", "--issue", "3"], /--issue/],
    [["--redesign", "--issue", "3"], /--issue/],
    [["--halt", "--items", "a", "--issue", "3"], /--issue/],
    [["--fix", "--items", "a"], /--items is for --halt/],
    [["--redesign", "--items", "a"], /--items is for --halt/],
    [["--issue", "3", "--items", "a"], /--items is for --halt/],
    [["--halt"], /--items/],
    [["--halt", "--items"], /--items/],
    [["--halt", "--items", " , ,"], /--items/],
    [["--fix=1"], /takes no value/],
    [["--fix", "stray"], /unexpected argument/],
    [["--halt", "--items", "a", "--items", "b"], /given twice/],
    [["--fix", "--bogus", "1"], /unknown flag/],
  ];
  for (const [flags, pattern] of bad) {
    const before = S.refs(w);
    S.usage(S.exec(w, ["fold", "--repo", w.root, "--run", RUN, ...flags]), pattern);
    assert.equal(S.refs(w), before, flags.join(" "));
  }
  S.usage(S.exec(w, ["fold", "--repo", w.root, "--fix"]), /--run <branch> is required/);
});

test("usage: a call without a mode keeps its messages, and every mode of the module is a boolean flag", () => {
  const w = scene();
  S.usage(S.exec(w, ["fold", "--repo", w.root, "--run", RUN]), /--issue <n> is required/);
  S.usage(S.exec(w, ["fold", "--repo", w.root, "--run", RUN, "--issue", "01"]), /leading zero/);
  assert.deepEqual(mod().BOOLEAN, ["fix", "redesign", "halt"]);
});
