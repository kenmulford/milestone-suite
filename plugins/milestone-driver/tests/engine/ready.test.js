"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { support, PLUGIN, BASE, PROFILE, POSIX, T } = require("./support.js");

const READY = path.join(PLUGIN, "scripts", "engine", "ready.js");
const GATE_JS = path.join(PLUGIN, "scripts", "gate.js");
const FINISH_JS = path.join(PLUGIN, "scripts", "finish.js");
const { ready, run, prBody, LIMIT } = require(READY);

const S = support();
const BR = BASE;
const OLD = `refs/remotes/origin/${BR}`;
const INT = "refs/remotes/origin/main";
const IDENT = { GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.test", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.test" };
// The two words are joined so no line of this file holds the flag or the setting as one literal.
const SKIP_HOOKS = `--no-${"verify"}`;
const HOOKS_PATH = `core.hooks${"Path"}`;
const NAMES = ["unit", "preflight", "e2e"];
const cp = (s) => Array.from(s).length;

// The merge starts with -c pairs that pin the person's git config; the subcommand is the first word after them.
const lead = (args) => {
  let i = 0;
  while (args[i] === "-c") i += 2;
  return i;
};
const subcommand = (args) => args[lead(args)];
const afterConfig = (args) => args.slice(lead(args));
// Spelled out here, not imported, so removing a pair from ready.js fails this file.
const PINNED = ["-c", `branch.${BR}.mergeOptions=`, "-c", "rerere.enabled=false", "-c", "merge.renames=true", "-c", "merge.directoryRenames=conflict", "-c", "merge.renormalize=false", "-c", "i18n.commitEncoding=UTF-8"];

// Every call of ready starts through this runner, which records it and may answer it.
function recorder(hook) {
  const calls = [];
  const spawn = (command, args, opts) => {
    calls.push({ command, args, opts });
    const answer = hook && hook(command, args, opts);
    if (answer) return answer;
    return spawnSync(command, args, { ...opts, env: { ...opts.env, ...IDENT } });
  };
  const git = (sub) => calls.filter((c) => c.command === "git" && subcommand(c.args) === sub);
  const children = () => calls.filter((c) => c.command === process.execPath);
  return { spawn, calls, git, children };
}

const commitOn = (w, rel, content, message) => {
  fs.writeFileSync(w.file(rel), content);
  w.git("add", rel);
  w.git("commit", "-m", message);
};

function setup({ profile = PROFILE, trailers = [3, 12] } = {}) {
  const w = S.world({ profile });
  commitOn(w, "f.txt", "one\ntwo\nthree\n", "base");
  w.git("push", "origin", "main");
  w.git("switch", "-c", BR);
  for (const n of trailers) commitOn(w, `a${n}.txt`, `${n}\n`, `feat: issue ${n}\n\nIssue: #${n}`);
  return w;
}

// A commit made in the second checkout on `parent` and pushed to origin as `remoteBranch`.
function pushed(w, remoteBranch, parent, rel, content, message = `remote ${rel}`) {
  const wt = w.repo.worktree;
  w.repo.git(["checkout", "-q", "-B", "work", parent], wt);
  fs.writeFileSync(path.join(wt, rel), content);
  w.repo.git(["add", rel], wt);
  w.repo.git(["commit", "-m", message], wt);
  w.repo.git(["push", "--force", "origin", `work:refs/heads/${remoteBranch}`], wt);
  return w.repo.git(["rev-parse", "HEAD"], wt).trim();
}

const folder = (w) => S.runFolder(w, BR);
const sha = (w, rev = "HEAD") => w.git("rev-parse", rev).trim();
const treeOf = (w) => sha(w, "HEAD^{tree}");
const read = (p) => fs.readFileSync(p, "utf8");
const finishPath = (w) => path.join(folder(w), "finish.json");
const gatesPath = (w) => path.join(folder(w), "gates.json");
const bodyPath = (w) => path.join(folder(w), "pr-body.md");

function writeFinish(w, extra = {}) {
  const f = { commit: sha(w), tree: treeOf(w), round: 1, findings: [], coherence: null, notices: [], ...extra };
  S.writeFile(finishPath(w), `${JSON.stringify(f, null, 2)}\n`);
  return f;
}

function writeGates(w, status = {}, tree = treeOf(w)) {
  const gates = NAMES.map((name) => {
    const s = status[name] ?? "n/a";
    return { name, command: s === "n/a" ? null : `cmd ${name}`, status: s, exitCode: s === "n/a" ? null : s === "pass" ? 0 : 1, log: s === "n/a" ? null : `${name}.log` };
  });
  S.writeFile(gatesPath(w), `${JSON.stringify({ tree, gates })}\n`);
}

const settled = (w) => {
  writeFinish(w);
  writeGates(w);
};

function go(w, { rec = recorder(), canaries = () => null } = {}) {
  return ready({ repo: w.root, branch: BR, spawn: rec.spawn, canaries });
}

const finding = (n, extra = {}) => ({ id: `review-${n}`, source: "review", severity: "important", where: `src/a${n}.js`, text: `problem ${n}`, mustFix: false, state: "open", ...extra });
const finishOf = (extra = {}) => ({ commit: "a".repeat(40), tree: "b".repeat(40), round: 2, findings: [], coherence: null, notices: [], ...extra });
const gatesOf = (status = {}) => ({
  tree: "b".repeat(40),
  gates: NAMES.map((name) => ({ name, command: status[name] === "pass" ? `cmd ${name}` : null, status: status[name] ?? "n/a", exitCode: null, log: null })),
});

const gateAnswer = (status, stderr = "", write) => (command, args) => {
  if (command !== process.execPath || args[0] !== GATE_JS) return null;
  if (write) write();
  return { status, stdout: "", stderr };
};

const hookFile = (w, name, body) => fs.writeFileSync(path.join(w.root, ".git", "hooks", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const hasMergeHead = (w) => {
  try {
    w.git("rev-parse", "-q", "--verify", "MERGE_HEAD");
    return true;
  } catch {
    return false;
  }
};
const clean = (w) => w.git("status", "--porcelain", "--untracked-files=no") === "";

test("the settled tree exits with {commit, tree, merged} and writes pr-body.md", () => {
  const w = setup();
  settled(w);
  const r = go(w);
  assert.deepEqual(Object.keys(r), ["commit", "tree", "merged"]);
  assert.equal(r.commit, sha(w));
  assert.equal(r.tree, treeOf(w));
  assert.deepEqual(r.merged, []);
  const body = read(bodyPath(w));
  assert.ok(body.startsWith("Issue: #3\nIssue: #12\n"), body);
  assert.match(body, /## Gates\n\n- unit: n\/a\n- preflight: n\/a\n- e2e: n\/a\n/);
  assert.match(body, /## Code Review\n\nRound: 1\n/);
});

test("every gate pass or n/a leaves no gate open", () => {
  const w = setup();
  writeFinish(w);
  writeGates(w, { unit: "pass", preflight: "pass", e2e: "n/a" });
  const r = go(w);
  assert.equal(r.commit, sha(w));
  assert.match(read(bodyPath(w)), /- unit: pass `cmd unit`\n- preflight: pass `cmd preflight`\n- e2e: n\/a\n/);
});

test("a second call with nothing new makes no merge and leaves the line, the run folder and the refs as they were", () => {
  const w = setup();
  settled(w);
  const rec = recorder();
  const first = go(w, { rec });
  const snap = () => ({ files: fs.readdirSync(folder(w)).sort().map((n) => [n, fs.readFileSync(path.join(folder(w), n), "utf8")]), refs: S.refs(w) });
  const before = snap();
  const second = go(w, { rec });
  assert.equal(JSON.stringify(second), JSON.stringify(first));
  assert.deepEqual(snap(), before);
  assert.equal(rec.git("merge").length, 0);
});

test("a HEAD that is not the run branch stops before the canaries, the fetch and any merge", () => {
  for (const make of [(w) => w.git("checkout", "--detach"), (w) => w.git("switch", "-c", "milestone-6-other"), (w) => w.git("switch", "-c", `${BR}-2`)]) {
    const w = setup();
    settled(w);
    make(w);
    let canaries = 0;
    const rec = recorder();
    const r = go(w, { rec, canaries: () => (canaries++, null) });
    assert.equal(r.action, "stop");
    assert.match(r.stop, /HEAD (is detached, not|is not) the run branch/);
    assert.equal(canaries, 0);
    assert.equal(rec.git("fetch").length + rec.git("merge").length, 0);
  }
});

test("tracked changes stop before the canaries and name the files", () => {
  const w = setup();
  settled(w);
  fs.writeFileSync(w.file("f.txt"), "edited\n");
  let canaries = 0;
  const rec = recorder();
  const r = go(w, { rec, canaries: () => (canaries++, null) });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /f\.txt/);
  assert.equal(canaries, 0);
  assert.equal(rec.git("merge").length, 0);
});

test("an unfinished merge of a person stops, with MERGE_HEAD alone and with unmerged paths", () => {
  const w = setup();
  settled(w);
  w.git("switch", "-c", "same-tree");
  w.git("commit", "--allow-empty", "-m", "empty");
  w.git("switch", BR);
  w.git("merge", "--no-commit", "--no-ff", "same-tree");
  assert.ok(hasMergeHead(w));
  assert.ok(clean(w));
  let canaries = 0;
  const rec = recorder();
  const r = go(w, { rec, canaries: () => (canaries++, null) });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /unfinished merge|MERGE_HEAD/);
  assert.equal(canaries, 0);
  assert.equal(rec.git("merge").length, 0);

  const c = setup();
  settled(c);
  c.git("switch", "-c", "other", "main");
  commitOn(c, "f.txt", "x\ntwo\nthree\n", "other");
  c.git("switch", BR);
  commitOn(c, "f.txt", "y\ntwo\nthree\n", "mine");
  assert.throws(() => c.git("merge", "other"));
  const r2 = go(c);
  assert.equal(r2.action, "stop");
  assert.match(r2.stop, /unmerged|unfinished merge/);
});

test("an unfinished cherry-pick or revert sequence stops before the canaries, the fetch and any merge", () => {
  const w = setup();
  settled(w);
  fs.mkdirSync(path.join(w.root, ".git", "sequencer"));
  let canaries = 0;
  const rec = recorder();
  const r = go(w, { rec, canaries: () => (canaries++, null) });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /unfinished cherry-pick or revert is in progress \(sequencer\)/);
  assert.equal(canaries, 0);
  assert.equal(rec.git("fetch").length, 0);
  assert.equal(rec.git("merge").length, 0);
});

test("a failed canary stops with its line before the fetch and any merge", () => {
  const w = setup();
  settled(w);
  const rec = recorder();
  const r = go(w, { rec, canaries: () => "canary failed: gh --milestone-guard did not answer" });
  assert.deepEqual(r, { stop: "canary failed: gh --milestone-guard did not answer", action: "stop" });
  assert.equal(rec.git("fetch").length + rec.git("merge").length, 0);
});

test("the engine runs the real canaries: a gh that fails stops before the fetch", POSIX, () => {
  const w = setup();
  settled(w);
  const stub = S.mkStub([{ match: ["--milestone-guard"], stdout: "", status: 1 }]);
  const before = S.refs(w);
  const r = S.exec(w, ["ready", "--repo", w.root, "--run", BR], { stub });
  const line = S.parsed(r, 1);
  assert.equal(line.action, "stop");
  assert.match(line.stop, /gh --milestone-guard/);
  assert.equal(S.refs(w), before);
  assert.equal(read(path.join(stub.dir, "calls.log")).trim().split("\n").length, 1);
});

test("a failed fetch stops and no merge runs", () => {
  const w = setup();
  settled(w);
  w.git("remote", "set-url", "origin", path.join(w.root, "no-such-remote.git"));
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "stop");
  assert.match(r.stop, /git fetch origin/);
  assert.equal(rec.git("merge").length, 0);
});

test("a branch name that starts with - never reaches git, and a name that is no run branch is a usage error", () => {
  const w = setup();
  const rec = recorder();
  for (const branch of ["-x", "--upload-pack=x", "main", "milestone-6;x"]) {
    const r = ready({ repo: w.root, branch, spawn: rec.spawn, canaries: () => null });
    assert.equal(r.action, "stop");
  }
  assert.equal(rec.calls.length, 0);
  assert.match(run({ repo: w.root, run: "-x" }).error, /--run/);
  assert.match(run({ repo: w.root }).error, /--run/);
  assert.match(run({ repo: w.root, run: BR, bogus: "1" }).error, /unknown flag --bogus/);
  S.usage(S.exec(w, ["ready", "--repo", w.root]), /--run/);
});

test("origin/<run branch> merges first and origin/<integration> second, and a finish.json that matched before is stale and returns step9", () => {
  const w = setup();
  settled(w);
  const finishBefore = read(finishPath(w));
  const oldHead = sha(w);
  const remoteRun = pushed(w, BR, BR, "r.txt", "r\n", "remote work\n\nIssue: #40");
  const remoteInt = pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9");
  assert.deepEqual(Object.keys(r), ["stop", "action"]);
  const merges = rec.git("merge");
  assert.equal(merges.length, 2);
  assert.equal(rec.children().filter((c) => c.args[0] === GATE_JS).length, 0);
  assert.deepEqual(merges[0].args, [...PINNED, "merge", "--no-ff", "--no-edit", "--no-gpg-sign", "--no-autostash", "--no-verify-signatures", "--no-log", "-m", `Merge origin/${BR}`, remoteRun]);
  assert.deepEqual(merges[1].args, [...PINNED, "merge", "--no-ff", "--no-edit", "--no-gpg-sign", "--no-autostash", "--no-verify-signatures", "--no-log", "-m", "Merge origin/main", remoteInt]);
  for (const m of merges) {
    assert.ok(!m.args.includes(SKIP_HOOKS));
    assert.ok(!m.args.some((a) => a.includes(HOOKS_PATH)));
  }
  const parents = w.git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ");
  assert.equal(parents.length, 3);
  assert.equal(parents[2], remoteInt);
  assert.equal(w.git("rev-parse", "HEAD^1^2").trim(), remoteRun);
  assert.equal(w.git("rev-parse", "HEAD^1^1").trim(), oldHead);
  assert.equal(w.git("symbolic-ref", "HEAD").trim(), `refs/heads/${BR}`);
  assert.ok(clean(w));
  assert.equal(read(finishPath(w)), finishBefore);
});

test("only origin/<integration> ahead: it merges, finish.json moves to the new HEAD, gates.json is stale and gate.js runs as a child", () => {
  const w = setup();
  settled(w);
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const rec = recorder();
  const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
  process.env.GIT_DIR = path.join(w.root, "nowhere");
  process.env.GIT_INDEX_FILE = path.join(w.root, "no-index");
  let r;
  try {
    r = go(w, { rec });
  } finally {
    for (const [key, value] of [["GIT_DIR", saved.dir], ["GIT_INDEX_FILE", saved.index]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.deepEqual(r.merged, [INT]);
  assert.equal(r.commit, sha(w));
  const finish = JSON.parse(read(finishPath(w)));
  assert.equal(finish.commit, sha(w));
  assert.equal(finish.tree, treeOf(w));
  assert.equal(JSON.parse(read(gatesPath(w))).tree, treeOf(w));
  const child = rec.children().find((c) => c.args[0] === GATE_JS);
  assert.equal(child.command, process.execPath);
  assert.deepEqual(child.args, [GATE_JS, "--run", BR, "--repo", w.root]);
  assert.equal(child.opts.cwd, w.root);
  assert.equal(child.opts.stdio[0], "ignore");
  assert.equal(child.opts.maxBuffer, Infinity);
  assert.equal(child.opts.timeout, undefined);
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"]) assert.ok(!(key in child.opts.env), key);
});

test("a kill after a merge of the integration branch leaves a HEAD whose finish.json is the first parent's: the next call answers step9 and writes nothing", () => {
  const w = setup();
  settled(w);
  const finishBefore = read(finishPath(w));
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("fetch", "origin");
  w.git("merge", "--no-ff", "-m", "by hand", "origin/main");
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9");
  assert.equal(rec.git("merge").length, 0);
  assert.equal(rec.children().length, 0);
  assert.equal(read(finishPath(w)), finishBefore);
});

test("a kill between the two merges: the integration merge of the next call leaves finish.json where it was and returns step9", () => {
  const w = setup();
  settled(w);
  const finishBefore = read(finishPath(w));
  pushed(w, BR, BR, "r.txt", "r\n");
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  w.git("fetch", "origin");
  w.git("merge", "--no-ff", "-m", "by hand", OLD);
  const rec = recorder();
  const r = go(w, { rec });
  assert.equal(r.action, "step9");
  assert.equal(rec.git("merge").length, 1);
  assert.equal(read(finishPath(w)), finishBefore);
});

test("a missing, stale or unreadable finish.json, or an open must-fix finding, returns step9 before gate.js runs", () => {
  const cases = [
    () => {},
    (w) => writeFinish(w, { tree: "0".repeat(40) }),
    (w) => writeFinish(w, { findings: [finding(1, { mustFix: true })] }),
    (w) => S.writeFile(finishPath(w), "{}\n"),
    (w) => S.writeFile(finishPath(w), "not json"),
    (w) => writeFinish(w, { round: "1" }),
    (w) => writeFinish(w, { findings: [{ ...finding(1), where: 5 }] }),
  ];
  for (const make of cases) {
    const w = setup();
    make(w);
    const rec = recorder();
    const r = go(w, { rec });
    assert.equal(r.action, "step9", JSON.stringify(r));
    assert.equal(rec.children().length, 0);
    assert.equal(fs.existsSync(gatesPath(w)), false);
  }
});

test("a finding that is open but not must-fix does not stop the call, and a fixed must-fix one does not either", () => {
  const w = setup();
  writeFinish(w, { findings: [finding(1), finding(2, { mustFix: true, state: "fixed" })] });
  writeGates(w);
  const r = go(w);
  assert.equal(r.commit, sha(w));
  assert.match(read(bodyPath(w)), /- `review-1 \(important\) src\/a1\.js: problem 1`\n/);
  assert.ok(!read(bodyPath(w)).includes("review-2"));
});

test("a link at finish.json or gates.json is no file of the run", POSIX, () => {
  const w = setup();
  settled(w);
  const elsewhere = path.join(w.root, "copy.json");
  fs.copyFileSync(finishPath(w), elsewhere);
  fs.rmSync(finishPath(w));
  fs.symlinkSync(elsewhere, finishPath(w));
  assert.equal(go(w).action, "step9");
  fs.rmSync(finishPath(w));
  writeFinish(w);
  const gatesCopy = path.join(w.root, "gates-copy.json");
  fs.copyFileSync(gatesPath(w), gatesCopy);
  fs.rmSync(gatesPath(w));
  fs.symlinkSync(gatesCopy, gatesPath(w));
  const rec = recorder(gateAnswer(2, "refused\n"));
  assert.equal(go(w, { rec }).action, "stop");
  assert.equal(rec.children().length, 1);
});

test("a gate array that lacks a name, repeats one or holds another status is not a pass and gate.js runs", () => {
  const bad = [
    (t) => ({ tree: t, gates: NAMES.slice(0, 2).map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: ["unit", "unit", "preflight"].map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: NAMES.map((name) => ({ name, command: null, status: "skipped", exitCode: null, log: null })) }),
    (t) => ({ tree: t, gates: [...NAMES, "unit"].map((name) => ({ name, command: null, status: "n/a", exitCode: null, log: null })) }),
  ];
  for (const make of bad) {
    const w = setup();
    writeFinish(w);
    S.writeFile(gatesPath(w), JSON.stringify(make(treeOf(w))));
    const rec = recorder(gateAnswer(2, "refused by test\n"));
    const r = go(w, { rec });
    assert.equal(rec.children().length, 1);
    assert.deepEqual(r, { stop: "refused by test", action: "stop" });
  }
});

test("a gate with status fail returns fix with the names in the order unit, preflight, e2e, and gate.js is not run again for the same tree", () => {
  const w = setup();
  writeFinish(w);
  const gates = NAMES.map((name) => ({ name, command: "c", status: name === "preflight" ? "pass" : "fail", exitCode: name === "preflight" ? 0 : 1, log: "l" }));
  S.writeFile(gatesPath(w), JSON.stringify({ tree: treeOf(w), gates: [gates[2], gates[1], gates[0]] }));
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r, { stop: "gate failed: unit, e2e", action: "fix", gates: ["unit", "e2e"] });
  assert.equal(rec.children().length, 0);
});

test("a stale gates.json runs gate.js, and a failed command comes back as fix", () => {
  const probe = (w) => {
    const file = w.file("probe.js");
    fs.writeFileSync(file, "process.exitCode = Number(process.argv[2]);\n");
    return (code) => `"${process.execPath}" "${file}" ${code}`;
  };
  const w = setup({ profile: { ...PROFILE } });
  const cmd = probe(w);
  fs.writeFileSync(w.file(".milestone-config/driver.json"), JSON.stringify({ ...PROFILE, unitTestCmd: cmd(1), preflightCmd: cmd(1) }));
  writeFinish(w);
  writeGates(w, {}, "0".repeat(40));
  const rec = recorder();
  const r = go(w, { rec });
  assert.deepEqual(r, { stop: "gate failed: unit, preflight", action: "fix", gates: ["unit", "preflight"] });
  assert.equal(rec.children().length, 1);
  assert.equal(JSON.parse(read(gatesPath(w))).tree, treeOf(w));
  assert.equal(fs.existsSync(bodyPath(w)), false);
});

test("gate.js that exits 2 or 3, leaves no gates.json, one for another tree or exit 1 with no failed gate is a stop", () => {
  const cases = [
    [gateAnswer(2, "refused one\nsecond line\n"), "refused one"],
    [gateAnswer(3, "profile broke\n"), "profile broke"],
    [gateAnswer(2, ""), /gate\.js exit 2/],
    [gateAnswer(0), /gates\.json/],
    [(w) => gateAnswer(0, "", () => writeGates(w, {}, "0".repeat(40))), /gates\.json/],
    [(w) => gateAnswer(1, "", () => writeGates(w)), /exited 1/],
  ];
  for (const [answer, expect] of cases) {
    const w = setup();
    writeFinish(w);
    const rec = recorder(typeof answer === "function" && answer.length === 1 && !answer.name ? answer(w) : answer);
    const r = go(w, { rec });
    assert.equal(r.action, "stop");
    assert.deepEqual(Object.keys(r), ["stop", "action"]);
    if (typeof expect === "string") assert.equal(r.stop, expect);
    else assert.match(r.stop, expect);
    assert.equal(fs.existsSync(bodyPath(w)), false);
  }
});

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

test("prBody: the Issue lines are the trailer numbers, ascending, and a notice-free body has no Notices heading", () => {
  const body = prBody([12, 3, 3], gatesOf(), finishOf());
  assert.ok(body.startsWith("Issue: #3\nIssue: #12\n\n## Gates"));
  assert.ok(!body.includes("## Notices"));
  assert.ok(body.endsWith("\n"));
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
