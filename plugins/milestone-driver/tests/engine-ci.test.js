"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, PLUGIN, POSIX, T } = require("./engine/support.js");

const S = support();
const CI = path.join(PLUGIN, "scripts", "engine", "ci.js");
const ci = () => require(CI);
const BRANCH = "issue/120-ci";
const PR = 5;
const RED = String.fromCodePoint(0x1f534);
const VIEW = ["pr", "view", "5", "--json", "headRefName,headRefOid"];
const url = (sha) => `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`;
const OTHER = "b".repeat(40);

const movedLine = (head, sha) => `${RED} Pull request #5 head is ${head}, not ${sha}, the commit ready passed. Not merged; the next run merges it into the run branch before it pushes.`;
const NONE_LINE = `${RED} Pull request #5 has no checks and no passing local gate. Left open. Set unitTestCmd so a local gate can run.`;

// ---- rows the gh stub and the in-process gh answer with

const view = (head, name = BRANCH) => ({ stdout: JSON.stringify({ headRefName: name, headRefOid: head }) });
const runOf = (name, status = "completed", conclusion = "success") => ({ name, status, conclusion });
const pagesOf = (...pages) => ({ stdout: JSON.stringify(pages.map((runs) => ({ total_count: pages.flat().length, check_runs: runs }))) });
const api = (...runs) => pagesOf(runs);
const FAIL = { status: 1, stderr: "gh: boom\nsecond line\n" };
const suitesUrl = (sha) => `repos/{owner}/{repo}/commits/${sha}/check-suites?per_page=100`;
const suiteOf = (slug, status = "completed", count = 1) => ({ status, latest_check_runs_count: count, conclusion: status === "completed" ? "success" : null, app: slug === null ? null : { slug } });
const suitesOf = (...pages) => ({ stdout: JSON.stringify(pages.map((rows) => ({ total_count: pages.flat().length, check_suites: rows }))) });
const suites = (...rows) => suitesOf(rows);
const GATE_PASS = (tree) => ({ tree, gates: [{ name: "unit", command: "x", status: "pass", exitCode: 0, log: null }] });

// ---- a repo with one commit, and the run folder `ready` leaves

function scene({ gates, finish } = {}) {
  const w = S.world();
  const sha = w.git("rev-parse", "HEAD").trim();
  const tree = w.git("rev-parse", "HEAD^{tree}").trim();
  const dir = S.runFolder(w, BRANCH);
  const body = finish === undefined ? { commit: sha, tree, round: 1, findings: [], coherence: null, notices: [] } : finish;
  if (body !== null) S.writeFile(path.join(dir, "finish.json"), typeof body === "string" ? body : JSON.stringify(body));
  if (gates !== undefined) S.writeFile(path.join(dir, "gates.json"), typeof gates === "function" ? JSON.stringify(gates(tree)) : String(gates));
  return { w, root: w.root, sha, tree, dir };
}

function withGh(handler, fn) {
  const saved = childProcess.spawnSync;
  childProcess.spawnSync = (cmd, args, opts) => (cmd === "gh" ? handler(args, opts) : saved(cmd, args, opts));
  try {
    return fn();
  } finally {
    childProcess.spawnSync = saved;
  }
}

// view[0] answers the first gh pr view, which poll 1 reuses; view[k] answers the view of poll k + 1. The last row of a list repeats. A poll reads the view, then the suites (no suite unless a test says otherwise), then the runs.
function script({ view: views, suites: suiteRows = [suites()], api: apis }) {
  const n = { view: 0, suites: 0, api: 0 };
  const calls = [];
  const handler = (args, opts) => {
    calls.push({ args, cwd: opts.cwd });
    const kind = args[0] === "pr" ? "view" : args[1].includes("/check-suites") ? "suites" : "api";
    const list = { view: views, suites: suiteRows, api: apis }[kind];
    const row = list[Math.min(n[kind]++, list.length - 1)];
    return { status: 0, stdout: "", stderr: "", ...row };
  };
  return { handler, calls };
}

function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") {
    out.push(...Object.keys(v));
    Object.values(v).forEach((x) => strings(x, out));
  }
  return out;
}

// What every verdict holds: only moved and none carry a line, a line starts with the red circle and no other string does, and nothing holds a control character.
function invariants(out) {
  const hasLine = Object.hasOwn(out, "line");
  assert.equal(hasLine, out.result === "moved" || out.result === "none", JSON.stringify(out));
  assert.equal(Object.hasOwn(out, "basis"), out.result === "green");
  for (const [key, value] of Object.entries(out)) {
    for (const text of strings(value)) {
      if (key !== "line") assert.ok(!text.startsWith(RED), `${key}: ${JSON.stringify(text)}`);
      assert.ok(!/[\p{Cc}\u2028\u2029]/u.test(text), JSON.stringify(text));
    }
  }
  if (hasLine) assert.ok(out.line.startsWith(RED));
}

// One call of run() against the in-process gh. The clock moves only by sleep, so a simulated hour takes no real time; `advance` changes how far a sleep moves it.
function go(s, spec = {}, { advance = (ms) => ms } = {}) {
  const g = script({ view: spec.view ?? [view(s.sha)], suites: spec.suites, api: spec.api ?? [api(runOf("unit-tests"))] });
  const clock = { t: 0 };
  const polls = [];
  const sleeps = [];
  const deps = {
    now: () => {
      polls.push(clock.t);
      return clock.t;
    },
    sleep: (ms) => {
      sleeps.push(ms);
      clock.t += advance(ms);
    },
  };
  const out = withGh(g.handler, () => ci().run({ _: [String(PR)], repo: s.root }, deps));
  assert.ok(!(out instanceof Promise));
  if (out.result !== undefined) {
    invariants(out);
    // No sleep follows a verdict.
    assert.equal(sleeps.length, polls.length - 1);
    // Only reads, always inside --repo.
    for (const { args, cwd } of g.calls) {
      assert.equal(cwd, s.root);
      const readOnly = (args[0] === "pr" && args[1] === "view") || (args[0] === "api" && !args.some((a) => ["-X", "--method", "-f", "-F", "--field", "--raw-field", "--input"].includes(a)));
      assert.ok(readOnly, JSON.stringify(args));
    }
    // Each poll reads the head, then the suites, then the runs, each by the sha alone.
    g.calls.forEach((c, i) => {
      if (c.args[0] !== "api") return;
      const ofSuites = c.args[1] === suitesUrl(s.sha);
      assert.deepEqual(c.args, ["api", ofSuites ? suitesUrl(s.sha) : url(s.sha), "--paginate", "--slurp"]);
      assert.deepEqual(g.calls[i - 1].args, ofSuites ? VIEW : ["api", suitesUrl(s.sha), "--paginate", "--slurp"]);
    });
  }
  return { out, calls: g.calls, polls, sleeps };
}

const kinds = (calls) => calls.map((c) => (c.args[0] === "pr" ? "view" : c.args[1].includes("/check-suites") ? "suites" : "runs"));

const every30 = (n) => Array.from({ length: n }, (_, i) => i * 30000);

// ---- the command line

const suitesRow = (sha, ...rows) => ({ match: ["api", suitesUrl(sha), "--paginate", "--slurp"], ...suites(...rows) });

function cli(s, rows, { spawn = false, rest = [String(PR)] } = {}) {
  // A call that reads the check runs reads the suites first, and no suite is the answer unless a row says otherwise.
  const stub = S.mkStub(rows.some((r) => r.match[0] === "api") ? [...rows, suitesRow(s.sha)] : rows);
  const r = S.exec(s.w, ["ci", "--repo", s.root, ...rest], { stub, spawn });
  return { r, stub };
}
const viewRow = (head, name = BRANCH) => ({ match: VIEW, ...view(head, name) });
const apiRow = (sha, runs) => ({ match: ["api", url(sha), "--paginate", "--slurp"], ...api(...runs) });

test("a <pr> that is not a positive integer without a leading zero, a second argument or an unknown flag is a usage error before any gh call", T, () => {
  const s = scene();
  for (const bad of ["0", "007", "-1", "1e3", "5x", "1.5", " 5", "", "9007199254740993", "0x5"]) {
    const { r, stub } = cli(s, [], { rest: [bad] });
    S.usage(r, /pull request number|required/);
    assert.deepEqual(stub.calls(), [], bad);
  }
  for (const rest of [[], ["5", "6"], ["5", "--force"], ["5", "--run", "x"]]) {
    const { r, stub } = cli(s, [], { rest });
    S.usage(r, /required|unexpected|unknown flag/);
    assert.deepEqual(stub.calls(), []);
  }
  const missingRepo = S.exec(s.w, ["ci", "5"], { stub: S.mkStub([]) });
  S.usage(missingRepo, /--repo/);
  assert.deepEqual(ci().run({ _: ["5"] }), { error: "--repo <dir> is required" });
});

test("a failed first gh pr view prints the stop with the first stderr line and exits 1", T, () => {
  const s = scene();
  let { r } = cli(s, [{ match: VIEW, status: 1, stderr: "boom: not found\nsecond line\n" }]);
  assert.equal(S.stopped(r, /^gh pr view 5 failed: /), "gh pr view 5 failed: boom: not found");
  ({ r } = cli(s, [{ match: VIEW, stdout: "not json" }]));
  assert.equal(S.stopped(r, /^gh pr view 5 failed: /), "gh pr view 5 failed: the output is not JSON");
  ({ r } = cli(s, [{ match: VIEW, stdout: JSON.stringify({ headRefName: BRANCH }) }]));
  assert.equal(S.stopped(r, /^gh pr view 5 failed: /), "gh pr view 5 failed: the output is not the expected shape");
});

test("a head branch that is not a run branch name stops after one gh call and names no folder", T, () => {
  const s = scene();
  for (const name of ["main", "issue/../../x", "milestone-6/..", "issue/120-ci\n", "ISSUE/120-ci", "issue/0120-ci", "../.milestone-config", "issue/120-CI", "milestone-6-x/y"]) {
    const { r, stub } = cli(s, [viewRow(s.sha, name)]);
    S.stopped(r, /is not a run branch name/);
    assert.equal(stub.calls().length, 1, name);
  }
});

test("a finish.json that is missing, unparseable, a link, tracked or without a full commit of this repo is a stop and no check run is read", T, () => {
  const bad = [
    ["missing", null, /finish\.json is missing/],
    ["not JSON", "{", /finish\.json is missing/],
    ["array", "[]", /finish\.json is missing/],
    ["no commit", { tree: "x" }, /no commit/],
    ["number", { commit: 5 }, /no commit/],
    ["a branch name", { commit: "main" }, /no commit/],
    ["HEAD", { commit: "HEAD" }, /no commit/],
    ["upper case", { commit: "A".repeat(40) }, /no commit/],
    ["39 hex", { commit: "a".repeat(39) }, /no commit/],
    ["41 hex", { commit: "a".repeat(41) }, /no commit/],
    ["not hex", { commit: "g".repeat(40) }, /no commit/],
    ["not in the repo", { commit: "0".repeat(40) }, /is not a commit in the repo/],
  ];
  for (const [name, finish, pattern] of bad) {
    const s = scene({ finish });
    const { r, stub } = cli(s, [viewRow(s.sha)]);
    S.stopped(r, pattern);
    assert.equal(stub.calls().length, 1, name);
  }
  const base = scene();
  const treeOnly = scene({ finish: { commit: base.tree } });
  S.stopped(cli(treeOnly, [viewRow(treeOnly.sha)]).r, /is not a commit in the repo/);
  const tagged = scene();
  tagged.w.git("tag", "-a", "-m", "tag", "v1");
  const tagSha = tagged.w.git("rev-parse", "v1").trim();
  assert.notEqual(tagSha, tagged.sha);
  S.writeFile(path.join(tagged.dir, "finish.json"), JSON.stringify({ commit: tagSha }));
  S.stopped(cli(tagged, [viewRow(tagged.sha)]).r, /is not a commit in the repo/);

  const tracked = scene();
  tracked.w.git("add", "-f", ".milestone-config/.runtime");
  S.stopped(cli(tracked, [viewRow(tracked.sha)]).r, /finish\.json is missing/);
});

test("a finish.json that is a link is a stop", POSIX, () => {
  const s = scene({ finish: null });
  fs.mkdirSync(s.dir, { recursive: true });
  const real = path.join(S.temp("ci-link-"), "finish.json");
  fs.writeFileSync(real, JSON.stringify({ commit: s.sha }));
  fs.symlinkSync(real, path.join(s.dir, "finish.json"));
  const { r, stub } = cli(s, [viewRow(s.sha)]);
  S.stopped(r, /finish\.json is missing/);
  assert.equal(stub.calls().length, 1);
});

test("every check run completed with success, neutral or skipped is green on checks, and the one JSON line has the documented keys", T, () => {
  const s = scene();
  const { r, stub } = cli(s, [viewRow(s.sha), apiRow(s.sha, [runOf("unit-tests"), runOf("preflight", "completed", "neutral"), runOf("e2e", "completed", "skipped")])]);
  const out = S.parsed(r);
  assert.deepEqual(out, {
    result: "green",
    pr: 5,
    sha: s.sha,
    head: s.sha,
    checks: [{ name: "unit-tests", state: "pass" }, { name: "preflight", state: "pass" }, { name: "e2e", state: "pass" }],
    basis: "checks",
  });
  assert.deepEqual(Object.keys(out), ["result", "pr", "sha", "head", "checks", "basis"]);
  assert.deepEqual(stub.argv(), [VIEW, ["api", suitesUrl(s.sha), "--paginate", "--slurp"], ["api", url(s.sha), "--paginate", "--slurp"]]);
});

test("a failing check run makes the verdict red, names every check and exits 0 with no line", T, () => {
  const s = scene();
  const { r } = cli(s, [viewRow(s.sha), apiRow(s.sha, [runOf("unit-tests", "completed", "failure"), runOf("preflight")])]);
  assert.deepEqual(S.parsed(r), {
    result: "red",
    pr: 5,
    sha: s.sha,
    head: s.sha,
    checks: [{ name: "unit-tests", state: "fail" }, { name: "preflight", state: "pass" }],
  });
});

test("a head that is not the commit ready passed is moved with the exact line, exit 0, and no check run is read", T, () => {
  const s = scene();
  const { r, stub } = cli(s, [viewRow(OTHER), apiRow(s.sha, [runOf("unit-tests")])]);
  const out = S.parsed(r);
  assert.deepEqual(out, { result: "moved", pr: 5, sha: s.sha, head: OTHER, checks: [], line: movedLine(OTHER, s.sha) });
  assert.deepEqual(stub.argv(), [VIEW]);
});

test("run from another working directory the command prints the same verdict through the real process", POSIX, () => {
  const s = scene();
  const { r } = cli(s, [viewRow(s.sha), apiRow(s.sha, [runOf("unit-tests")])], { spawn: true });
  assert.equal(S.parsed(r).result, "green");
  const moved = cli(s, [viewRow(OTHER)], { spawn: true }).r;
  assert.equal(S.parsed(moved).line, movedLine(OTHER, s.sha));
});

test("running ci twice on the same state prints the same line and leaves git status and the run folder as they were", T, () => {
  const s = scene({ gates: GATE_PASS });
  const state = () => ({
    status: s.w.git("status", "--porcelain=v2", "--untracked-files=all"),
    head: s.w.git("rev-parse", "HEAD"),
    files: Object.fromEntries(
      fs.readdirSync(s.dir).map((name) => [name, fs.readFileSync(path.join(s.dir, name), "utf8") + fs.statSync(path.join(s.dir, name)).mtimeMs]),
    ),
  });
  const rows = [viewRow(s.sha), apiRow(s.sha, [runOf("unit-tests")])];
  const before = state();
  const first = cli(s, rows).r.stdout;
  const second = cli(s, rows).r.stdout;
  assert.equal(first, second);
  assert.deepEqual(state(), before);
});

// ---- the poll

test("a check run that has not completed keeps the poll going every 30 seconds until the checks are green", T, () => {
  const s = scene();
  const r = go(s, { api: [api(runOf("unit-tests", "in_progress", null)), api(runOf("unit-tests", "queued", null)), api(runOf("unit-tests"))] });
  assert.equal(r.out.result, "green");
  assert.deepEqual(r.polls, [0, 30000, 60000]);
  assert.deepEqual(r.sleeps, [30000, 30000]);
});

test("a failed check makes the verdict red only once no check is pending", T, () => {
  const s = scene();
  const r = go(s, { api: [api(runOf("a", "completed", "failure"), runOf("b", "in_progress", null)), api(runOf("a", "completed", "failure"), runOf("b"))] });
  assert.deepEqual(r.polls, [0, 30000]);
  assert.deepEqual(r.out.checks, [{ name: "a", state: "fail" }, { name: "b", state: "pass" }]);
  assert.equal(r.out.result, "red");
});

test("a conclusion other than success, neutral and skipped is red, and so is a completed run with an unknown or missing conclusion", T, () => {
  const s = scene();
  for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", "stale", "startup_failure", "weird", "SUCCESS", "", null, 5, undefined]) {
    const run = { name: "x", status: "completed" };
    if (conclusion !== undefined) run.conclusion = conclusion;
    const r = go(s, { api: [{ stdout: JSON.stringify([{ total_count: 1, check_runs: [run] }]) }] });
    assert.equal(r.out.result, "red", String(conclusion));
    assert.deepEqual(r.polls, [0]);
  }
  for (const conclusion of ["success", "neutral", "skipped"]) assert.equal(go(s, { api: [api(runOf("x", "completed", conclusion))] }).out.result, "green");
});

test("a status other than exactly completed is pending, so the poll waits to the 60 minute limit", T, () => {
  const s = scene();
  for (const status of ["queued", "in_progress", "waiting", "requested", "pending", "weird", "COMPLETED", "", null, undefined]) {
    const run = { name: "x", conclusion: "success" };
    if (status !== undefined) run.status = status;
    const r = go(s, { api: [{ stdout: JSON.stringify([{ total_count: 2, check_runs: [run, runOf("y")] }]) }] });
    assert.equal(r.out.result, "timeout", String(status));
    assert.deepEqual(r.out.checks, [{ name: "x", state: "pending" }, { name: "y", state: "pass" }]);
  }
});

test("two check runs of one name both count, and a page list is joined", T, () => {
  const s = scene();
  const r = go(s, { api: [pagesOf([runOf("unit-tests", "completed", "failure")], [runOf("unit-tests")])] });
  assert.equal(r.out.result, "red");
  assert.deepEqual(r.out.checks, [{ name: "unit-tests", state: "fail" }, { name: "unit-tests", state: "pass" }]);
  assert.equal(go(s, { api: [pagesOf([runOf("a")], [runOf("b")], [runOf("c")])] }).out.checks.length, 3);
});

test("with no check run the poll runs at 0, 30, 60 and 90 seconds and then answers none with its line when no local gate passed", T, () => {
  const s = scene();
  const r = go(s, { api: [api()] });
  assert.deepEqual(r.polls, [0, 30000, 60000, 90000]);
  assert.deepEqual(r.out, { result: "none", pr: 5, sha: s.sha, head: s.sha, checks: [], line: NONE_LINE });
});

test("with no check run after 90 seconds only a gates.json of the same tree with a passing gate is green on the gate", T, () => {
  const green = go(scene({ gates: GATE_PASS }), { api: [api()] });
  assert.equal(green.out.result, "green");
  assert.equal(green.out.basis, "gate");
  assert.deepEqual(green.out.checks, []);
  assert.deepEqual(green.polls, [0, 30000, 60000, 90000]);
  const gate = (status) => ({ name: "unit", command: "x", status, exitCode: 0, log: null });
  const none = {
    "another tree": scene({ gates: () => ({ tree: "0".repeat(40), gates: [gate("pass")] }) }),
    "no gates.json": scene(),
    "every gate n/a": scene({ gates: (tree) => ({ tree, gates: [gate("n/a"), gate("n/a")] }) }),
    "a failed gate": scene({ gates: (tree) => ({ tree, gates: [gate("fail")] }) }),
    "a pass and a fail": scene({ gates: (tree) => ({ tree, gates: [gate("pass"), gate("fail")] }) }),
    "no gate": scene({ gates: (tree) => ({ tree, gates: [] }) }),
    "not JSON": scene({ gates: "{" }),
    "no tree": scene({ gates: () => ({ gates: [gate("pass")] }) }),
    "a pass spelled otherwise": scene({ gates: (tree) => ({ tree, gates: [gate("PASS")] }) }),
  };
  for (const [name, s] of Object.entries(none)) assert.equal(go(s, { api: [api()] }).out.result, "none", name);
});

test("a four-gate gates.json is green on a passing destination gate and not on a failed one", T, () => {
  const four = (destination) => (tree) => ({
    tree,
    gates: ["unit", "preflight", "e2e", "destination"].map((name) => {
      const status = name === "destination" ? destination : name === "unit" ? "pass" : "n/a";
      return { name, command: status === "n/a" ? null : "x", status, exitCode: status === "n/a" ? null : status === "pass" ? 0 : 1, log: null };
    }),
  });
  for (const status of ["pass", "n/a"]) {
    const r = go(scene({ gates: four(status) }), { api: [api()] });
    assert.equal(r.out.result, "green", status);
    assert.equal(r.out.basis, "gate", status);
  }
  assert.equal(go(scene({ gates: four("fail") }), { api: [api()] }).out.result, "none");
  const only = (tree) => ({ tree, gates: [{ name: "destination", command: "x", status: "pass", exitCode: 0, log: null }] });
  assert.equal(go(scene({ gates: only }), { api: [api()] }).out.result, "green");
});

test("a rerun mark on a pull request with no checks, with a passing preflight gate, answers none with the rerun line", T, () => {
  const marked = (tree) => ({
    tree,
    gates: [
      { name: "unit", command: "x", status: "pass", exitCode: 0, log: null, rerunOf: "0".repeat(40) },
      { name: "preflight", command: "x", status: "pass", exitCode: 0, log: null },
    ],
  });
  const s = scene({ gates: marked });
  const r = go(s, { api: [api()] });
  const line = `${RED} Pull request #5 has no checks, and its unit gate was a rerun of the failed tests alone. Left open.`;
  assert.deepEqual(r.out, { result: "none", pr: 5, sha: s.sha, head: s.sha, checks: [], line });
  assert.equal(go(s, { api: [api(runOf("unit-tests"))] }).out.result, "green");
});

test("a gates.json that is a link does not count", POSIX, () => {
  const linked = scene();
  const real = path.join(S.temp("ci-gates-"), "gates.json");
  fs.writeFileSync(real, JSON.stringify(GATE_PASS(linked.tree)));
  fs.mkdirSync(linked.dir, { recursive: true });
  fs.symlinkSync(real, path.join(linked.dir, "gates.json"));
  assert.equal(go(linked, { api: [api()] }).out.result, "none");
});

test("a check still pending at 60 minutes is a timeout with the last checks and no line, after 121 polls and 120 sleeps", T, () => {
  const s = scene();
  const r = go(s, { api: [api(runOf("unit-tests"), runOf("slow", "in_progress", null))] });
  assert.deepEqual(r.out, { result: "timeout", pr: 5, sha: s.sha, head: s.sha, checks: [{ name: "unit-tests", state: "pass" }, { name: "slow", state: "pending" }] });
  assert.deepEqual(r.polls, every30(121));
  assert.equal(r.polls[120], 3600000);
  assert.equal(r.sleeps.length, 120);
});

test("the poll at exactly 60 minutes still runs and can answer", T, () => {
  const s = scene();
  const api2 = [...Array.from({ length: 120 }, () => api(runOf("slow", "in_progress", null))), api(runOf("slow"))];
  const r = go(s, { api: api2 });
  assert.equal(r.out.result, "green");
  assert.equal(r.polls.at(-1), 3600000);
});

test("a gh call that fails inside the poll is retried at the next interval, and a run of failures ends as a timeout", T, () => {
  const s = scene({ gates: GATE_PASS });
  const views = go(s, { view: [view(s.sha), FAIL], api: [FAIL] });
  assert.equal(views.out.result, "timeout");
  assert.deepEqual(views.polls, every30(121));
  assert.deepEqual(views.out.checks, []);
  const apis = go(s, { api: [FAIL] });
  assert.equal(apis.out.result, "timeout");
  assert.equal(apis.polls.length, 121);
  const recovered = go(s, { api: [FAIL, FAIL, api(runOf("unit-tests"))] });
  assert.equal(recovered.out.result, "green");
  assert.deepEqual(recovered.polls, [0, 30000, 60000]);
});

test("a failed read at the 90 second mark is no check run: the verdict waits for the next poll", T, () => {
  const none = scene();
  const apiFails = go(none, { api: [api(), api(), api(), FAIL, api()] });
  assert.equal(apiFails.out.result, "none");
  assert.deepEqual(apiFails.polls, every30(5));
  const viewFails = go(none, { view: [view(none.sha), view(none.sha), view(none.sha), FAIL, view(none.sha)], api: [api()] });
  assert.equal(viewFails.out.result, "none");
  assert.deepEqual(viewFails.polls, every30(5));
  const gated = scene({ gates: GATE_PASS });
  const g = go(gated, { api: [api(), api(), api(), FAIL, api()] });
  assert.equal(g.out.basis, "gate");
  assert.deepEqual(g.polls, every30(5));
});

test("a check run list that does not have the documented shape is a failed call, never an empty list", T, () => {
  const s = scene({ gates: GATE_PASS });
  const one = runOf("a");
  const bodies = [
    ["not JSON", "nope"],
    ["empty output", ""],
    ["an object", "{}"],
    ["no page", "[]"],
    ["an empty page", "[{}]"],
    ["null", "null"],
    ["check_runs an object", JSON.stringify([{ total_count: 1, check_runs: {} }])],
    ["total_count short", JSON.stringify([{ total_count: 2, check_runs: [one] }])],
    ["total_count long", JSON.stringify([{ total_count: 0, check_runs: [one] }])],
    ["total_count absent", JSON.stringify([{ check_runs: [one] }])],
    ["total_count a string", JSON.stringify([{ total_count: "1", check_runs: [one] }])],
    ["total_count negative", JSON.stringify([{ total_count: -1, check_runs: [] }])],
    ["pages disagree", JSON.stringify([{ total_count: 1, check_runs: [one] }, { total_count: 2, check_runs: [one] }])],
    ["a page that is an array", JSON.stringify([[one]])],
    ["a run without a name", JSON.stringify([{ total_count: 1, check_runs: [{ status: "completed", conclusion: "success" }] }])],
    ["a run that is a string", JSON.stringify([{ total_count: 1, check_runs: ["a"] }])],
  ];
  for (const [name, stdout] of bodies) {
    const r = go(s, { api: [{ stdout }] });
    assert.equal(r.out.result, "timeout", name);
    assert.equal(r.polls.length, 121, name);
    assert.deepEqual(r.out.checks, [], name);
  }
});

test("a head that is not the commit answers moved at once, at any poll, and the list of that poll is never read", T, () => {
  const s = scene();
  const first = go(s, { view: [view(OTHER)], api: [api(runOf("unit-tests"))] });
  assert.equal(first.out.result, "moved");
  assert.equal(first.out.head, OTHER);
  assert.equal(first.out.line, movedLine(OTHER, s.sha));
  assert.equal(first.calls.length, 1);

  const late = go(s, { view: [view(s.sha), view(s.sha), view(OTHER)], api: [api(runOf("unit-tests", "queued", null))] });
  assert.equal(late.out.result, "moved");
  assert.deepEqual(late.polls, [0, 30000, 60000]);
  assert.deepEqual(kinds(late.calls), ["view", "suites", "runs", "view", "suites", "runs", "view"]);
  assert.deepEqual(late.out.checks, [{ name: "unit-tests", state: "pending" }]);
});

test("every poll reads the head before the check runs, and the list is asked for by the commit sha alone", T, () => {
  const s = scene();
  const r = go(s, { api: [api(runOf("unit-tests", "queued", null)), api(runOf("unit-tests", "queued", null)), api(runOf("unit-tests"))] });
  assert.deepEqual(kinds(r.calls), ["view", "suites", "runs", "view", "suites", "runs", "view", "suites", "runs"]);
  assert.equal(r.calls.filter((c) => c.args[0] === "api").every((c) => [suitesUrl(s.sha), url(s.sha)].includes(c.args[1])), true);
});

test("a clock that stands still, goes backwards or is not a number ends the poll as a timeout", T, () => {
  const s = scene({ gates: GATE_PASS });
  const stuck = go(s, { api: [api()] }, { advance: () => 0 });
  assert.equal(stuck.out.result, "timeout");
  assert.equal(stuck.polls.length, 121);
  assert.equal(stuck.sleeps.length, 120);
  const pending = go(s, { api: [api(runOf("slow", "queued", null))] }, { advance: () => 0 });
  assert.equal(pending.out.result, "timeout");
  assert.equal(pending.polls.length, 121);
  const back = go(s, { api: [api(runOf("slow", "queued", null))] }, { advance: () => -1000 });
  assert.equal(back.out.result, "timeout");
  assert.equal(back.polls.length, 2);
  const nan = go(s, { api: [api(runOf("slow", "queued", null))] }, { advance: () => NaN });
  assert.equal(nan.out.result, "timeout");
  assert.equal(nan.polls.length, 2);
});

test("a check name and a head are data: control characters are folded and nothing but a line starts with the red circle", T, () => {
  const s = scene();
  const names = ["a\nb\rc", "x\u2028y\u2029z", `${RED} boom`, `\n${RED}x`, `${RED}${RED}`, "a\u0000b", "tab\there"];
  const r = go(s, { api: [api(...names.map((n) => runOf(n)))] });
  assert.equal(r.out.result, "green");
  assert.deepEqual(r.out.checks.map((c) => c.name), ["a b c", "x y z", "(red circle) boom", "(red circle)x", "(red circle)", "a b", "tab here"]);

  const head = go(s, { view: [view("ab\ncd\u2028ef")] });
  assert.equal(head.out.head, "ab cd ef");
  assert.equal(head.out.line, movedLine("ab cd ef", s.sha));
  const red = go(s, { view: [view(`${RED}x`)] });
  assert.equal(red.out.head, "(red circle)x");
  assert.equal(red.out.line, movedLine("(red circle)x", s.sha));
  // The line starts with the red circle once.
  assert.equal(red.out.line.split(RED).length, 2);
});

// ---- check suites

const PENDING_SUITES = [
  ["an Actions suite with no run yet", suiteOf("github-actions", "queued", 0)],
  ["an Actions suite in progress", suiteOf("github-actions", "in_progress", 3)],
  ["another app with runs, queued", suiteOf("other-app", "queued", 2)],
  ["another app with runs, in progress", suiteOf("other-app", "in_progress", 1)],
  ["no app, with runs", suiteOf(null, "queued", 1)],
  ["Actions with the count missing", { status: "queued", app: { slug: "github-actions" } }],
  ["another app with the count missing", { status: "queued", app: { slug: "other-app" } }],
  ["another app with the count a string", suiteOf("other-app", "queued", "0")],
  ["another app with the count 1.5", suiteOf("other-app", "queued", 1.5)],
  ["another app with the count -1", suiteOf("other-app", "queued", -1)],
  ["another app with the count null", suiteOf("other-app", "queued", null)],
  ["the status missing, with runs", { latest_check_runs_count: 2, app: { slug: "other-app" } }],
  ["the status COMPLETED, with runs", suiteOf("other-app", "COMPLETED", 2)],
];
const IGNORED_SUITES = [
  ["another app, no run, queued", suiteOf("other-app", "queued", 0)],
  ["another app, no run, in progress", suiteOf("other-app", "in_progress", 0)],
  ["no app, no run", suiteOf(null, "queued", 0)],
  ["the slug in another case", suiteOf("GitHub-Actions", "queued", 0)],
  ["an app that is a string", { status: "queued", latest_check_runs_count: 0, app: "github-actions" }],
  ["an app without a slug", { status: "queued", latest_check_runs_count: 0, app: {} }],
  ["completed, with runs", suiteOf("github-actions", "completed", 4)],
  ["completed, Actions, no run", suiteOf("github-actions", "completed", 0)],
];

test("an unfinished suite that lists a check run or belongs to github-actions keeps the poll going, with check runs listed or without", T, () => {
  const s = scene({ gates: GATE_PASS });
  for (const [name, suite] of PENDING_SUITES) {
    const listed = go(s, { suites: [suites(suite)], api: [api(runOf("unit-tests"))] });
    assert.equal(listed.out.result, "timeout", name);
    assert.equal(listed.polls.length, 121, name);
    const empty = go(s, { suites: [suites(suite)], api: [api()] });
    assert.equal(empty.out.result, "timeout", name);
    assert.equal(empty.polls.length, 121, name);
  }
});

test("any other unfinished suite is not waited for, because an app that never reports leaves its suite queued", T, () => {
  const s = scene();
  for (const [name, suite] of IGNORED_SUITES) {
    const listed = go(s, { suites: [suites(suite)], api: [api(runOf("unit-tests"))] });
    assert.equal(listed.out.result, "green", name);
    assert.deepEqual(listed.polls, [0], name);
    const empty = go(s, { suites: [suites(suite)], api: [api()] });
    assert.equal(empty.out.result, "none", name);
    assert.deepEqual(empty.polls, [0, 30000, 60000, 90000], name);
  }
});

test("job 2 has no check run until it starts: a poll after job 1 passed waits for the suite, and the suites are read before the runs", T, () => {
  const s = scene();
  const running = suites(suiteOf("github-actions", "in_progress", 1));
  const r = go(s, {
    suites: [running, running, suites(suiteOf("github-actions", "completed", 2))],
    api: [api(runOf("job-1")), api(runOf("job-1")), api(runOf("job-1"), runOf("job-2"))],
  });
  assert.equal(r.out.result, "green");
  assert.deepEqual(r.polls, [0, 30000, 60000]);
  assert.deepEqual(r.out.checks, [{ name: "job-1", state: "pass" }, { name: "job-2", state: "pass" }]);
  assert.deepEqual(kinds(r.calls), ["view", "suites", "runs", "view", "suites", "runs", "view", "suites", "runs"]);
});

test("a pending suite holds the no-check rule past 90 seconds, which applies once no suite is pending", T, () => {
  const pending = suites(suiteOf("github-actions", "queued", 0));
  const rows = [pending, pending, pending, pending, pending, suites(suiteOf("github-actions", "completed", 0))];
  const gated = go(scene({ gates: GATE_PASS }), { suites: rows, api: [api()] });
  assert.equal(gated.out.basis, "gate");
  assert.deepEqual(gated.polls, every30(6));
  const none = go(scene(), { suites: rows, api: [api()] });
  assert.equal(none.out.result, "none");
  assert.deepEqual(none.polls, every30(6));
  const forever = go(scene({ gates: GATE_PASS }), { suites: [pending], api: [api()] });
  assert.equal(forever.out.result, "timeout");
  assert.equal(forever.polls.length, 121);
  assert.deepEqual(forever.out.checks, [{ name: "github-actions suite", state: "pending" }]);
});

test("a failed check is red only once no suite is pending either", T, () => {
  const s = scene();
  const r = go(s, { suites: [suites(suiteOf("github-actions", "in_progress", 1)), suites(suiteOf("github-actions", "completed", 1))], api: [api(runOf("a", "completed", "failure"))] });
  assert.equal(r.out.result, "red");
  assert.deepEqual(r.polls, [0, 30000]);
  assert.deepEqual(r.out.checks, [{ name: "a", state: "fail" }]);
});

test("a timeout names a pending suite as a pending check only when no listed run is pending", T, () => {
  const s = scene();
  const wait = (slug, count = 2) => suites(suiteOf(slug, "queued", count));
  const at = (suiteRows, runs) => go(s, { suites: suiteRows, api: [api(...runs)] }).out;
  const pass = runOf("unit-tests");
  assert.deepEqual(at([wait("github-actions", 0)], [pass]).checks, [{ name: "unit-tests", state: "pass" }, { name: "github-actions suite", state: "pending" }]);
  assert.deepEqual(at([wait("github-actions", 0)], [runOf("a", "completed", "failure")]).checks, [{ name: "a", state: "fail" }, { name: "github-actions suite", state: "pending" }]);
  assert.deepEqual(at([wait("a\nb")], [pass]).checks.at(-1), { name: "a b suite", state: "pending" });
  assert.deepEqual(at([wait(`${RED}x`)], [pass]).checks.at(-1), { name: "(red circle)x suite", state: "pending" });
  assert.deepEqual(at([suites(suiteOf(null, "queued", 1))], [pass]).checks.at(-1), { name: "unknown suite", state: "pending" });
  assert.deepEqual(at([suitesOf([suiteOf("one", "queued", 1), suiteOf("two", "queued", 1)])], [pass]).checks.slice(1), [{ name: "one suite", state: "pending" }, { name: "two suite", state: "pending" }]);
  assert.deepEqual(at([wait("github-actions")], [pass, runOf("slow", "in_progress", null)]).checks, [{ name: "unit-tests", state: "pass" }, { name: "slow", state: "pending" }]);
});

test("a check suite list that does not have the documented shape is a failed call and the run list is not read", T, () => {
  const s = scene({ gates: GATE_PASS });
  const one = suiteOf("github-actions", "completed", 1);
  const bodies = [
    ["not JSON", "nope"],
    ["empty output", ""],
    ["an object", "{}"],
    ["no page", "[]"],
    ["an empty page", "[{}]"],
    ["null", "null"],
    ["check_suites an object", JSON.stringify([{ total_count: 1, check_suites: {} }])],
    ["check_runs instead", JSON.stringify([{ total_count: 1, check_runs: [one] }])],
    ["total_count short", JSON.stringify([{ total_count: 2, check_suites: [one] }])],
    ["total_count long", JSON.stringify([{ total_count: 0, check_suites: [one] }])],
    ["total_count absent", JSON.stringify([{ check_suites: [one] }])],
    ["total_count a string", JSON.stringify([{ total_count: "1", check_suites: [one] }])],
    ["total_count negative", JSON.stringify([{ total_count: -1, check_suites: [] }])],
    ["pages disagree", JSON.stringify([{ total_count: 1, check_suites: [one] }, { total_count: 2, check_suites: [one] }])],
    ["a page that is an array", JSON.stringify([[one]])],
    ["a suite that is a string", JSON.stringify([{ total_count: 1, check_suites: ["a"] }])],
    ["a suite that is null", JSON.stringify([{ total_count: 1, check_suites: [null] }])],
  ];
  for (const [name, stdout] of bodies) {
    const r = go(s, { suites: [{ stdout }], api: [api(runOf("unit-tests"))] });
    assert.equal(r.out.result, "timeout", name);
    assert.equal(r.polls.length, 121, name);
    assert.deepEqual(r.out.checks, [], name);
    assert.ok(!kinds(r.calls).includes("runs"), name);
  }
});

test("a failed suite call is retried at the next interval and is never no suite, and the pages of the list are joined", T, () => {
  const recovered = go(scene(), { suites: [FAIL, FAIL, suites()] });
  assert.equal(recovered.out.result, "green");
  assert.deepEqual(recovered.polls, [0, 30000, 60000]);
  const atNinety = go(scene(), { suites: [suites(), suites(), suites(), FAIL, suites()], api: [api()] });
  assert.equal(atNinety.out.result, "none");
  assert.deepEqual(atNinety.polls, every30(5));
  const paged = go(scene(), { suites: [suitesOf([suiteOf("other-app", "completed", 1)], [suiteOf("github-actions", "queued", 0)])] });
  assert.equal(paged.out.result, "timeout");
});

// ---- completed suites that have no check run

// A completed suite with no conclusion key when `conclusion` is undefined, and the count keys the test gives.
const ended = (slug, conclusion, counts = { latest_check_runs_count: 0 }) => {
  const suite = { status: "completed", ...counts, app: slug === null ? null : { slug } };
  if (conclusion !== undefined) suite.conclusion = conclusion;
  return suite;
};
const FAILING = ["startup_failure", "action_required", "failure", "cancelled", "timed_out", "stale", "weird", "", null, 5, undefined];
const suiteName = (slug) => `${slug ?? "unknown"} suite`;
const SLUGS = ["github-actions", "other-app", null];

test("a completed suite with no check run and a conclusion that is not success, neutral or skipped is a failed check: red, listed after the runs, and the local gate is not reached", T, () => {
  const s = scene({ gates: GATE_PASS });
  for (const slug of SLUGS) {
    for (const conclusion of FAILING) {
      const label = `${slug} ${conclusion}`;
      const alone = go(s, { suites: [suites(ended(slug, conclusion))], api: [api()] });
      assert.equal(alone.out.result, "red", label);
      assert.deepEqual(alone.polls, [0], label);
      assert.deepEqual(alone.out.checks, [{ name: suiteName(slug), state: "fail" }], label);
      const beside = go(s, { suites: [suites(ended(slug, conclusion))], api: [api(runOf("unit-tests"))] });
      assert.equal(beside.out.result, "red", label);
      assert.deepEqual(beside.out.checks, [{ name: "unit-tests", state: "pass" }, { name: suiteName(slug), state: "fail" }], label);
    }
  }
});

test("a completed suite with no check run and a passing conclusion changes nothing", T, () => {
  for (const slug of SLUGS) {
    for (const conclusion of ["success", "neutral", "skipped"]) {
      const label = `${slug} ${conclusion}`;
      const rows = { suites: [suites(ended(slug, conclusion))] };
      const listed = go(scene(), { ...rows, api: [api(runOf("unit-tests"))] });
      assert.equal(listed.out.basis, "checks", label);
      assert.deepEqual(listed.out.checks, [{ name: "unit-tests", state: "pass" }], label);
      const gated = go(scene({ gates: GATE_PASS }), { ...rows, api: [api()] });
      assert.equal(gated.out.basis, "gate", label);
      assert.deepEqual(gated.polls, every30(4), label);
      assert.deepEqual(gated.out.checks, [], label);
      assert.equal(go(scene(), { ...rows, api: [api()] }).out.result, "none", label);
    }
  }
});

test("a completed suite with check runs is judged by its runs, and one with an unknown count and a failing conclusion is failed, on the safe side", T, () => {
  const s = scene();
  const three = [runOf("a"), runOf("b"), runOf("c")];
  for (const conclusion of FAILING) {
    const counted = ended("github-actions", conclusion, { latest_check_runs_count: 3 });
    const ok = go(s, { suites: [suites(counted)], api: [api(...three)] });
    assert.equal(ok.out.result, "green", String(conclusion));
    assert.deepEqual(ok.out.checks.map((c) => c.name), ["a", "b", "c"]);
    const bad = go(s, { suites: [suites(counted)], api: [api(runOf("a", "completed", "failure"))] });
    assert.deepEqual(bad.out.checks, [{ name: "a", state: "fail" }]);
  }
  const unknown = [{}, { latest_check_runs_count: "0" }, { latest_check_runs_count: 1.5 }, { latest_check_runs_count: -1 }, { latest_check_runs_count: null }];
  for (const counts of unknown) {
    const label = JSON.stringify(counts);
    const failed = go(s, { suites: [suites(ended("other-app", "startup_failure", counts))], api: [api(runOf("unit-tests"))] });
    assert.equal(failed.out.result, "red", label);
    assert.deepEqual(failed.out.checks, [{ name: "unit-tests", state: "pass" }, { name: "other-app suite", state: "fail" }], label);
    const passed = go(s, { suites: [suites(ended("other-app", "success", counts))], api: [api(runOf("unit-tests"))] });
    assert.equal(passed.out.result, "green", label);
    assert.deepEqual(passed.out.checks, [{ name: "unit-tests", state: "pass" }], label);
  }
});

test("a failed suite is red only once nothing is pending, runs or suites", T, () => {
  const s = scene();
  const bad = ended("other-app", "startup_failure");
  const bySuite = go(s, {
    suites: [suitesOf([bad, suiteOf("github-actions", "in_progress", 1)]), suitesOf([bad, suiteOf("github-actions", "completed", 1)])],
    api: [api(runOf("unit-tests"))],
  });
  assert.equal(bySuite.out.result, "red");
  assert.deepEqual(bySuite.polls, [0, 30000]);
  assert.deepEqual(bySuite.out.checks, [{ name: "unit-tests", state: "pass" }, { name: "other-app suite", state: "fail" }]);
  const byRun = go(s, { suites: [suites(bad)], api: [api(runOf("slow", "in_progress", null)), api(runOf("slow"))] });
  assert.equal(byRun.out.result, "red");
  assert.deepEqual(byRun.polls, [0, 30000]);
  assert.deepEqual(byRun.out.checks, [{ name: "slow", state: "pass" }, { name: "other-app suite", state: "fail" }]);
});

test("a failed suite is listed in every verdict that lists checks, after the runs, with its name folded", T, () => {
  const s = scene();
  const bad = ended("other-app", "action_required");
  const pass = runOf("unit-tests");
  const withRun = go(s, { suites: [suites(bad)], api: [api(runOf("slow", "in_progress", null))] });
  assert.equal(withRun.out.result, "timeout");
  assert.deepEqual(withRun.out.checks, [{ name: "slow", state: "pending" }, { name: "other-app suite", state: "fail" }]);
  const pending = suitesOf([bad, suiteOf("github-actions", "queued", 0)]);
  const withSuite = go(s, { suites: [pending], api: [api(pass)] });
  assert.equal(withSuite.out.result, "timeout");
  assert.deepEqual(withSuite.out.checks, [{ name: "unit-tests", state: "pass" }, { name: "other-app suite", state: "fail" }, { name: "github-actions suite", state: "pending" }]);
  const moved = go(s, { view: [view(s.sha), view(OTHER)], suites: [pending], api: [api(pass)] });
  assert.equal(moved.out.result, "moved");
  assert.deepEqual(moved.out.checks, [{ name: "unit-tests", state: "pass" }, { name: "other-app suite", state: "fail" }]);
  const names = go(s, { suites: [suites(ended("a\nb", "failure"), ended(`${RED}x`, "failure"))], api: [api()] });
  assert.deepEqual(names.out.checks, [{ name: "a b suite", state: "fail" }, { name: "(red circle)x suite", state: "fail" }]);
});

// ---- preflightCmd github-ci: the pull request's own CI decides

const PROFILE_BASE = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"], unitTestCmd: "node --test" };
const DEFER_LINE = `${RED} Pull request #5 has no checks, and preflightCmd github-ci leaves the decision to them. Left open.`;
const writeProfile = (root, extra, raw) => S.writeFile(path.join(root, ".milestone-config", "driver.json"), raw ?? JSON.stringify({ ...PROFILE_BASE, ...extra }));

test("with preflightCmd github-ci, trimmed, and no check run after 90 seconds the verdict is none with its own line, whatever gates.json holds", T, () => {
  for (const value of ["github-ci", "  github-ci", "github-ci  ", "\tgithub-ci\n"]) {
    const passing = scene({ gates: GATE_PASS });
    writeProfile(passing.root, { preflightCmd: value });
    const r = go(passing, { api: [api()] });
    assert.deepEqual(r.out, { result: "none", pr: 5, sha: passing.sha, head: passing.sha, checks: [], line: DEFER_LINE }, JSON.stringify(value));
    assert.deepEqual(r.polls, every30(4), JSON.stringify(value));
    const bare = scene();
    writeProfile(bare.root, { preflightCmd: value });
    assert.equal(go(bare, { api: [api()] }).out.line, DEFER_LINE);
    const other = scene({ gates: () => ({ tree: "0".repeat(40), gates: [] }) });
    writeProfile(other.root, { preflightCmd: value });
    assert.equal(go(other, { api: [api()] }).out.line, DEFER_LINE);
  }
});

test("with preflightCmd github-ci and check runs listed the verdict is the checks' own", T, () => {
  const s = scene({ gates: GATE_PASS });
  writeProfile(s.root, { preflightCmd: "github-ci" });
  const green = go(s, { api: [api(runOf("unit-tests"))] });
  assert.equal(green.out.result, "green");
  assert.equal(green.out.basis, "checks");
  assert.equal(go(s, { api: [api(runOf("unit-tests", "completed", "failure"))] }).out.result, "red");
});

test("any other preflightCmd, or none, keeps the local-gate rule", T, () => {
  for (const extra of [{ preflightCmd: "GitHub-CI" }, { preflightCmd: "github-ci x" }, { preflightCmd: "" }, { preflightCmd: "npm run lint" }, {}]) {
    const label = JSON.stringify(extra);
    const passing = scene({ gates: GATE_PASS });
    writeProfile(passing.root, extra);
    const green = go(passing, { api: [api()] });
    assert.equal(green.out.basis, "gate", label);
    assert.deepEqual(green.polls, every30(4), label);
    const bare = scene();
    writeProfile(bare.root, extra);
    assert.equal(go(bare, { api: [api()] }).out.line, NONE_LINE, label);
  }
});

test("a profile that cannot be read ends the call with exit 3 and the profile's message before any gh call, and never in a verdict", T, () => {
  const world = (raw) => {
    const w = S.world({ profile: null });
    if (raw !== null) S.writeFile(path.join(w.root, ".milestone-config", "driver.json"), raw);
    return { w, root: w.root, sha: "a".repeat(40) };
  };
  const valid = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"] };
  const cases = [
    ["no driver.json", null],
    ["empty", ""],
    ["not JSON", "{"],
    ["not an object", "[]"],
    ["a key of the wrong type", JSON.stringify({ ...valid, preflightCmd: 5 })],
    ["a required key missing", JSON.stringify({ integrationBranch: "main" })],
  ];
  for (const [name, raw] of cases) {
    const s = world(raw);
    const { r, stub } = cli(s, [viewRow(s.sha, BRANCH), apiRow(s.sha, [runOf("unit-tests")])]);
    assert.equal(r.status, 3, name);
    assert.equal(r.stdout, "", name);
    assert.match(r.stderr, /\S\n$/, name);
    assert.doesNotMatch(r.stderr, /"result"/, name);
    assert.deepEqual(stub.calls(), [], name);
    const seen = [];
    assert.throws(() => withGh((args) => (seen.push(args), { status: 1 }), () => ci().run({ _: ["5"], repo: s.root })), (err) => err.exitCode === 3, name);
    assert.deepEqual(seen, [], name);
  }
});

test("the profile is read once, before the poll: a change during the poll does not change the verdict", T, () => {
  const deferred = scene({ gates: GATE_PASS });
  writeProfile(deferred.root, { preflightCmd: "github-ci" });
  const kept = go(deferred, { api: [api()] }, { advance: (ms) => (writeProfile(deferred.root, {}), ms) });
  assert.equal(kept.out.line, DEFER_LINE);
  const local = scene({ gates: GATE_PASS });
  writeProfile(local.root, {});
  const flipped = go(local, { api: [api()] }, { advance: (ms) => (writeProfile(local.root, { preflightCmd: "github-ci" }), ms) });
  assert.equal(flipped.out.basis, "gate");
});

test("the github-ci value is defined once, in engine/state.js, and ci.js and gate.js read it from there", () => {
  const named = (file) => /const DEFER_TO_CI = "([^"]*)";/.exec(fs.readFileSync(file, "utf8"))?.[1];
  assert.equal(named(path.join(PLUGIN, "scripts", "engine", "state.js")), "github-ci");
  assert.equal(named(CI), undefined);
  assert.equal(named(path.join(PLUGIN, "scripts", "gate.js")), undefined);
});

test("the intervals and limits are 30 seconds, 90 seconds and 60 minutes, and sleep waits and returns at once with nothing to await", () => {
  const c = ci();
  assert.equal(c.INTERVAL_MS, 30000);
  assert.equal(c.NO_CHECK_MS, 90000);
  assert.equal(c.TIMEOUT_MS, 3600000);
  assert.equal(c.MAX_POLLS, 121);
  const t0 = performance.now();
  assert.equal(c.sleep(40), undefined);
  assert.ok(performance.now() - t0 >= 35);
});

test("ci.js holds no write call to gh or git", () => {
  const text = fs.readFileSync(CI, "utf8");
  for (const word of ["push", "merge", "fold", "close", "edit", "create", "--input", "-X", "--method"]) {
    assert.ok(!new RegExp(`["'\`]${word}["'\`]`).test(text), word);
  }
});
