"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PLUGIN, TITLE, T, POSIX } = require("./support.js");
const { PROFILE, S, BR, INT, recorder, commitOn, setup, pushed, folder, sha, treeOf, read, settled, writeFinish, writeGates, gatesOf, subcommand } = require("./ready-support.js");
const { statusOf } = require("../../scripts/shared/cli.js");

const SHIP = path.join(PLUGIN, "scripts", "engine", "ship.js");
const PROGRESS = path.join(PLUGIN, "scripts", "engine", "progress.js");
const ship = () => require(SHIP);

const API = "repos/{owner}/{repo}/";
const PR = 7;
const OTHER = "b".repeat(40);
const ISSUE_BRANCH = "issue/120-ship";
const RED = String.fromCodePoint(0x1f534);
const VERSIONED = "Rewrite: Driver v1.2.0";
const TIMEOUT_LINE = `Checks of pull request #${PR} did not finish, so nothing was merged or labeled. The next run continues there.`;

const check = (name, conclusion = "success", status = "completed") => ({ name, status, conclusion });
const row = (w, extra = {}) => ({ number: PR, isCrossRepository: false, headRefOid: sha(w), title: TITLE, ...extra });
const json = (value) => ({ stdout: JSON.stringify(value) });

function answers(w, { prs = [], branch = BR, viewHead, runs = [check("unit-tests")], fail = [] }) {
  return (args) => {
    const call = args[0] === "api" ? args[1].replace(API, "").split("?")[0] : `${args[0]} ${args[1]}`;
    if (fail.includes(call)) return { status: 1, stderr: "gh: boom\nsecond line\n" };
    if (call === "pr list") return json(prs);
    if (call === "pr view") return json({ headRefName: branch, headRefOid: viewHead ?? sha(w) });
    if (call === "milestones") return json([[{ number: 6, title: TITLE, open_issues: 0, closed_issues: 2 }]]);
    if (call === "issues/120") return json({ number: 120, state: "open", title: "Ship it", labels: [] });
    if (call.endsWith("/check-suites")) return json([{ total_count: 0, check_suites: [] }]);
    if (call.endsWith("/check-runs")) return json([{ total_count: runs.length, check_runs: runs }]);
    return { status: 99, stderr: `no answer for ${call}\n` };
  };
}

// ready starts its processes through the recorder; every gh call of ship, ci and the title read goes through childProcess.spawnSync.
function go(w, o = {}) {
  const rec = o.rec ?? recorder();
  const calls = [];
  const answer = answers(w, o);
  const saved = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, opts) => {
    if (command !== "gh") return saved(command, args, opts);
    calls.push(args);
    return { status: 0, stdout: "", stderr: "", ...answer(args) };
  };
  const clock = { t: 0 };
  try {
    const deps = { spawn: rec.spawn, canaries: o.canaries ?? (() => null), now: () => clock.t, sleep: (ms) => (clock.t += ms) };
    const out = ship().run({ _: [], repo: w.root, run: o.branch ?? BR }, deps);
    assert.equal(statusOf(out), out.next === "push" || out.next === "merge" ? 0 : 1, JSON.stringify(out));
    assert.equal(Object.hasOwn(out, "stop"), statusOf(out) === 1, JSON.stringify(out));
    return { out, calls, rec };
  } finally {
    childProcess.spawnSync = saved;
  }
}

const named = (calls, ...words) => calls.filter((args) => words.every((word, i) => args[i] === word));
const waited = (calls) => named(calls, "pr", "view").length > 0;

const versionRecord = (w, extra) => S.writeFile(path.join(folder(w), "version.json"), JSON.stringify({ to: "1.2.0", files: [], ...extra }));

// What progress --final reads beside the run branch, so the save line works.
function writeBoard(w) {
  S.writeFile(path.join(folder(w), "milestone.md"), "Goal: ship\n");
  const issues = [3, 12].map((number) => ({ number, title: `issue ${number}`, state: "open", state_reason: null }));
  S.writeFile(path.join(folder(w), "milestone-issues.json"), JSON.stringify(issues));
}

function settledRun() {
  const w = setup();
  settled(w);
  writeBoard(w);
  return w;
}

test("a ready result of stop, fix or step9 is printed as next, with no gh call and no wait", T, () => {
  const detached = settledRun();
  detached.git("checkout", "--detach");

  const gate = setup();
  writeFinish(gate);
  writeGates(gate, { unit: "fail" });

  const conflict = setup();
  commitOn(conflict, "f.txt", "mine\n", "mine");
  settled(conflict);
  pushed(conflict, "main", "origin/main", "f.txt", "theirs\n");

  const unreviewed = setup();

  const cases = [
    [detached, { next: "stop", stop: `HEAD is detached, not the run branch ${BR}` }],
    [gate, { next: "fix", stop: "gate failed: unit", gates: ["unit"] }],
    [conflict, { next: "fix", stop: `merge of ${INT} conflicts in f.txt`, ref: INT, files: ["f.txt"] }],
    [unreviewed, { next: "step9", stop: "finish.json is missing, unreadable or for another tree: review the tree again" }],
  ];
  for (const [w, expected] of cases) {
    const { out, calls } = go(w);
    assert.equal(JSON.stringify(out), JSON.stringify(expected));
    assert.deepEqual(calls, []);
  }
});

test("with no open pull request the line is push with the commit of ready, pr null and the milestone title", T, () => {
  const w = settledRun();
  const { out, calls } = go(w);
  assert.equal(JSON.stringify(out), JSON.stringify({ next: "push", sha: sha(w), pr: null, title: TITLE }));
  const list = named(calls, "pr", "list");
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].slice(0, 8), ["pr", "list", "--state", "open", "--head", BR, "--base", "main"]);
  assert.equal(waited(calls), false);
});

test("the wanted title is the title of version.json when it holds one, else the milestone title or the issue title", T, () => {
  const titled = settledRun();
  versionRecord(titled, { title: VERSIONED });
  const first = go(titled);
  assert.equal(first.out.title, VERSIONED);
  assert.equal(named(first.calls, "api").length, 0, "no milestone read");

  const untitled = settledRun();
  versionRecord(untitled);
  assert.equal(go(untitled).out.title, TITLE);

  const w = S.world({ profile: PROFILE });
  commitOn(w, "f.txt", "one\n", "base");
  w.git("push", "origin", "main");
  w.git("switch", "-c", ISSUE_BRANCH);
  commitOn(w, "a120.txt", "120\n", "feat: issue 120\n\nIssue: #120");
  const dir = S.runFolder(w, ISSUE_BRANCH);
  S.writeFile(path.join(dir, "finish.json"), JSON.stringify({ commit: sha(w), tree: treeOf(w), round: 1, findings: [], coherence: null, notices: [] }));
  S.writeFile(path.join(dir, "gates.json"), JSON.stringify({ ...gatesOf(), tree: treeOf(w) }));
  const issue = go(w, { branch: ISSUE_BRANCH });
  assert.equal(JSON.stringify(issue.out), JSON.stringify({ next: "push", sha: sha(w), pr: null, title: "Ship it" }));
  assert.equal(named(issue.calls, "api", `${API}issues/120`).length, 1);
});

test("two titles are compared with the white space at both ends trimmed", T, () => {
  const w = settledRun();
  versionRecord(w, { title: `  ${VERSIONED} ` });
  assert.equal(go(w, { prs: [row(w, { title: VERSIONED })] }).out.next, "merge");
  const v = settledRun();
  assert.equal(go(v, { prs: [row(v, { title: `\t${TITLE}\n` })] }).out.next, "merge");
});

test("a pull request whose head is not the commit of ready is push with no wait, and title is null when it is already right", T, () => {
  const w = settledRun();
  const right = go(w, { prs: [row(w, { headRefOid: OTHER })] });
  assert.equal(JSON.stringify(right.out), JSON.stringify({ next: "push", sha: sha(w), pr: PR, title: null }));
  assert.equal(waited(right.calls), false);
  const wrong = go(w, { prs: [row(w, { headRefOid: OTHER, title: "old" })] });
  assert.equal(JSON.stringify(wrong.out), JSON.stringify({ next: "push", sha: sha(w), pr: PR, title: TITLE }));
  assert.equal(waited(wrong.calls), false);
});

test("a pull request at the commit with another title is push with no wait", T, () => {
  const w = settledRun();
  const { out, calls } = go(w, { prs: [row(w, { title: "old" })] });
  assert.equal(JSON.stringify(out), JSON.stringify({ next: "push", sha: sha(w), pr: PR, title: TITLE }));
  assert.equal(waited(calls), false);
});

test("more than one open pull request is stop with their numbers, and one of a fork is ignored", T, () => {
  const w = settledRun();
  const two = go(w, { prs: [row(w), row(w, { number: 9 })] });
  assert.deepEqual(two.out, { next: "stop", stop: `Run branch ${BR} has more than one open pull request: ${PR}, 9` });
  assert.equal(waited(two.calls), false);

  const fork = row(w, { number: 3, isCrossRepository: true });
  assert.deepEqual(go(w, { prs: [fork, row(w)] }).out, { next: "merge", sha: sha(w), pr: PR });
  assert.equal(go(w, { prs: [fork] }).out.pr, null);
});

test("a green ci saves the final board and prints merge with no summary", T, () => {
  const w = settledRun();
  const { out, calls } = go(w, { prs: [row(w)] });
  assert.equal(JSON.stringify(out), JSON.stringify({ next: "merge", sha: sha(w), pr: PR }));
  assert.equal(waited(calls), true);
  assert.deepEqual(JSON.parse(read(path.join(folder(w), "progress.json"))).done, [3, 12]);
});

test("a save line that fails in any way still prints merge, with the reason in summary", T, () => {
  const w = setup();
  settled(w);
  const stopped = go(w, { prs: [row(w)] }).out;
  assert.deepEqual(Object.keys(stopped), ["next", "sha", "pr", "summary"]);
  assert.equal(stopped.next, "merge");
  assert.match(stopped.summary, /milestone\.md is missing/);

  const progress = require(PROGRESS);
  const saved = progress.run;
  const fails = [
    [() => ({ error: "bad flag" }), "bad flag"],
    [
      () => {
        throw new Error("boom\nsecond line");
      },
      "boom second line",
    ],
  ];
  try {
    for (const [run, summary] of fails) {
      progress.run = run;
      assert.deepEqual(go(w, { prs: [row(w)] }).out, { next: "merge", sha: sha(w), pr: PR, summary });
    }
  } finally {
    progress.run = saved;
  }
});

test("a red ci is fix with the failed check names, and ci-fix-<pr>.json is neither read nor written", T, () => {
  const w = settledRun();
  const runs = [check("unit-tests", "failure"), check("preflight"), check("e2e", "cancelled")];
  const expected = { next: "fix", stop: `Checks failed on pull request ${PR}: unit-tests, e2e`, sha: sha(w), pr: PR, checks: ["unit-tests", "e2e"] };
  const fixFile = path.join(folder(w), `ci-fix-${PR}.json`);
  assert.equal(JSON.stringify(go(w, { prs: [row(w)], runs }).out), JSON.stringify(expected));
  assert.equal(fs.existsSync(fixFile), false);
  fs.writeFileSync(fixFile, "not json");
  assert.deepEqual(go(w, { prs: [row(w)], runs }).out, expected);
  assert.equal(read(fixFile), "not json");
  assert.equal(fs.existsSync(path.join(folder(w), "progress.json")), false, "no board is saved before a green ci");
});

test("a moved or none answer of ci is stop with its line unchanged, and a timeout is stop with the fixed line", T, () => {
  const w = settledRun();
  const prs = [row(w)];
  const cases = [
    [{ viewHead: OTHER }, "moved", `${RED} Pull request #${PR} head is ${OTHER}, not ${sha(w)}, the commit ready passed. Not merged; the next run merges it into the run branch before it pushes.`],
    [{ runs: [] }, "none", `${RED} Pull request #${PR} has no checks and no passing local gate. Left open. Set unitTestCmd so a local gate can run.`],
    [{ runs: [check("slow", null, "in_progress")] }, "timeout", TIMEOUT_LINE],
  ];
  for (const [o, result, line] of cases) {
    const { out } = go(w, { prs, ...o });
    assert.deepEqual(out, { next: "stop", stop: `ci answered ${result} for pull request #${PR}`, line });
  }
});

test("a failed gh call, a stop of ci included, is stop with its text on one line", T, () => {
  const w = settledRun();
  const prs = [row(w)];
  assert.deepEqual(go(w, { prs, fail: ["pr list"] }).out, { next: "stop", stop: "gh pr list: gh: boom" });
  const title = go(w, { prs, fail: ["milestones"] });
  assert.deepEqual(title.out, { next: "stop", stop: "gh api milestones: gh: boom" });
  assert.equal(waited(title.calls), false);
  assert.deepEqual(go(w, { prs, fail: ["pr view"] }).out, { next: "stop", stop: "gh pr view 7 failed: gh: boom" });

  const thrown = () => {
    throw new Error("broke\nhere");
  };
  assert.deepEqual(go(w, { canaries: thrown }).out, { next: "stop", stop: "broke here" });
});

test("a call stopped part way runs again, and a second call with nothing new prints the same line with no new merge commit", T, () => {
  const w = settledRun();
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const stopped = go(w, { fail: ["pr list"] });
  assert.equal(stopped.out.next, "stop");
  assert.equal(stopped.rec.git("merge").length, 1);
  const merged = sha(w);

  const prs = [row(w)];
  const first = go(w, { prs });
  const second = go(w, { prs });
  assert.equal(JSON.stringify(first.out), JSON.stringify({ next: "merge", sha: merged, pr: PR }));
  assert.equal(JSON.stringify(second.out), JSON.stringify(first.out));
  assert.equal(first.rec.git("merge").length + second.rec.git("merge").length, 0);
  assert.equal(sha(w), merged);
});

test("an unknown flag, a positional argument or a --run that is missing or no run branch is a usage error before anything runs", T, () => {
  const w = settledRun();
  const rec = recorder();
  const base = { _: [], repo: w.root, run: BR };
  const cases = [
    [{ ...base, bogus: true }, /unknown flag --bogus/],
    [{ ...base, _: ["extra"] }, /unexpected argument extra/],
    [{ _: [], repo: w.root }, /--run/],
    [{ ...base, run: true }, /--run/],
    [{ ...base, run: "main" }, /--run/],
  ];
  for (const [args, pattern] of cases) {
    const out = ship().run(args, { spawn: rec.spawn, canaries: () => assert.fail("canaries ran") });
    assert.deepEqual(Object.keys(out), ["error"]);
    assert.match(out.error, pattern);
  }
  assert.equal(rec.calls.length, 0);
  const stub = S.mkStub([]);
  S.usage(S.exec(w, ["ship", "--repo", w.root], { stub }), /--run/);
  S.usage(S.exec(w, ["ship", "--repo", w.root, "--run", BR, "--force"], { stub }), /unknown flag --force/);
  assert.deepEqual(stub.calls(), []);
});

test("a profile that cannot be read exits 3 with one stderr line, whatever the tree holds", T, () => {
  const w = settledRun();
  S.writeFile(path.join(w.root, ".milestone-config", "driver.json"), "{");
  w.git("checkout", "--detach");
  const r = S.exec(w, ["ship", "--repo", w.root, "--run", BR], { stub: S.mkStub([]) });
  assert.equal(r.status, 3, r.stdout);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^driver\.json: invalid JSON\n$/);
});

test("engine.js loads ship by name and prints one line", POSIX, () => {
  const w = settledRun();
  const stub = S.mkStub([{ match: ["--milestone-guard"], stdout: "", status: 1 }]);
  const line = S.parsed(S.exec(w, ["ship", "--repo", w.root, "--run", BR], { stub }), 1);
  assert.equal(line.next, "stop");
  assert.match(line.stop, /gh --milestone-guard/);
});

test("ship runs no push and no pull request create, edit or merge", T, () => {
  const w = settledRun();
  pushed(w, "main", "origin/main", "i.txt", "i\n");
  const first = go(w);
  const second = go(w, { prs: [row(w)] });
  assert.equal(second.out.next, "merge");
  for (const { calls, rec } of [first, second]) {
    for (const args of calls) {
      const readOnly = (args[0] === "pr" && ["list", "view"].includes(args[1])) || (args[0] === "api" && !args.some((a) => ["-X", "--method", "-f", "-F", "--field", "--raw-field", "--input"].includes(a)));
      assert.ok(readOnly, JSON.stringify(args));
    }
    for (const c of rec.calls) assert.ok(c.command !== "gh" && !(c.command === "git" && subcommand(c.args) === "push"), JSON.stringify(c.args));
  }

  const text = fs.readFileSync(SHIP, "utf8");
  assert.doesNotMatch(text, /child_process/);
  for (const word of ["create", "edit", "close", "--input", "-X", "--method"]) assert.ok(!new RegExp(`["'\`]${word}["'\`]`).test(text), word);
});
