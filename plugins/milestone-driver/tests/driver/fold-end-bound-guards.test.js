"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PLUGIN, POSIX, S, RUN, spawnSync, mod, scene, tip, plant, window, count, parentsOf, cli, fix, direct, unchanged, spy, racer } = require("./fold-end-bound-support.js");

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
  assert.deepEqual(mod().BOOLEAN, ["fix", "redesign", "halt", "group"]);
});
