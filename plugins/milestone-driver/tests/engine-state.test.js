"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const { spawnSync } = childProcess;
const test = require("node:test");

const { repoPool } = require("../../../tests/helpers/repo.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { install } = require("../hooks/guard/install.js");

// install and the in-process calls start git from this process, so it holds no GIT_ variable of the session that runs the tests and reads no global config.
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const PLUGIN = path.resolve(__dirname, "..");
const ENGINE = path.join(PLUGIN, "scripts", "engine.js");
const STATE = path.join(PLUGIN, "scripts", "engine", "state.js");
const HOOKS = path.join(PLUGIN, "hooks");
const RULES = JSON.parse(fs.readFileSync(path.join(PLUGIN, "contracts", "permission-rules.json"), "utf8"));
const ALL_RULES = { permissions: { allow: RULES.allow, deny: RULES.deny } };
const ORDERED_RULES = [...RULES.allow, ...RULES.deny];
const BOM = String.fromCharCode(0xfeff);

const T = { skip };
const POSIX = { skip: skip || (process.platform === "win32" && "needs a POSIX shell") };
const API = "repos/{owner}/{repo}/";
const ISSUES = "repos/{owner}/{repo}/issues?milestone=6&state=all&per_page=100";
const FIELDS = "number,headRefName,isCrossRepository,mergedAt,body";
const PROFILE = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"] };
const TITLE = "Rewrite: Driver!";
const BASE = "milestone-6-rewrite-driver";
const MINE = "424242";
const KEYS = ["step", "runBranch", "runFolder", "parked", "failed", "fixCount", "unfolded", "number"];
const NONE = { worktrees: [], stashes: [], savedRefs: [] };
const SPAWN = { spawn: true };

const newRepo = repoPool();
const temp = tempPool();
const mkStub = stubPool();
const st = () => require(STATE);
const engine = () => require(ENGINE);

function writeJson(file, value, bom = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, (bom ? BOM : "") + (typeof value === "string" ? value : JSON.stringify(value)));
}

function world({ profile = PROFILE, settings = false, guard = false } = {}) {
  const repo = newRepo();
  const home = temp("engine-home-");
  if (profile !== null) writeJson(path.join(repo.root, ".milestone-config", "driver.json"), profile);
  if (guard) install({ dir: repo.root, data: temp("engine-data-"), source: HOOKS, say: () => {} });
  if (settings) writeJson(path.join(repo.root, ".claude", "settings.json"), ALL_RULES);
  return { repo, root: repo.root, home };
}

// One plain and one guarded repo serve every test that only reads: the stub table differs per test, the repo does not. A test starts from fresh(), which drops the run branch, the run folder and the lock files.
let plain;
let guarded;
const B = () => (plain ??= world());
const G = () => (guarded ??= world({ guard: true, settings: true }));
const lockFile = (w) => path.join(w.root, ".git", "milestone-driver.lock");

function fresh(w, messages) {
  const quiet = (args) => {
    try {
      w.repo.git(args);
    } catch {
      // The branch or the index entry was not there.
    }
  };
  quiet(["switch", "main"]);
  quiet(["branch", "-D", BASE]);
  fs.rmSync(path.join(w.root, ".milestone-config", ".runtime"), { recursive: true, force: true });
  fs.rmSync(lockFile(w), { force: true });
  fs.rmSync(`${lockFile(w)}.replace`, { force: true });
  if (messages) commitOn(w, BASE, messages);
  return w;
}

function freshG(messages) {
  const w = fresh(G(), messages);
  writeJson(path.join(w.root, ".milestone-config", "driver.json"), PROFILE);
  writeJson(path.join(w.root, ".claude", "settings.json"), ALL_RULES);
  fs.rmSync(path.join(w.root, ".claude", "settings.local.json"), { force: true });
  fs.rmSync(path.join(w.home, ".claude"), { recursive: true, force: true });
  return w;
}

const issue = (number, extra = {}) => ({ number, state: "open", title: `issue ${number}`, labels: [], ...extra });
const labels = (...names) => names.map((name) => ({ name }));
const openPr = (head, extra = {}) => ({ number: 9, headRefName: head, isCrossRepository: false, ...extra });
function pr(head, { number = 1, body = "", commits = [], cross = false, mergedAt = "2026-01-02T00:00:00Z" } = {}) {
  return { number, headRefName: head, isCrossRepository: cross, mergedAt, body, commitMessages: commits };
}

// The rows are what the real gh prints for the argv state sends, and a call the table does not hold exits 99, so a probe the engine adds shows as a failed probe.
function table(o = {}) {
  const ms = o.number ?? 6;
  const rows = [...(o.override ?? [])];
  const add = (match, stdout, status = 0) => rows.push({ match, stdout: JSON.stringify(stdout), status });
  rows.push({ match: ["--milestone-guard"], stdout: o.canaryOut ?? "milestone-guard ok\n", status: o.canaryStatus ?? 0 });
  add(["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"], [o.milestones ?? [{ number: ms, title: o.title ?? TITLE, open_issues: (o.issues ?? []).length, closed_issues: 0 }]]);
  add(["api", `${API}issues?milestone=${ms}&state=all&per_page=100`, "--paginate", "--slurp"], [o.issues ?? []]);
  if (o.single) add(["api", `${API}issues/${o.single.number}`], o.single);
  const merged = o.merged ?? [];
  add(["pr", "list", "--state", "merged", "--base", "main", "--limit", "10000", "--json", FIELDS], merged.map(({ commitMessages, ...row }) => row));
  for (const p of merged) {
    add(["api", `${API}pulls/${p.number}/commits?per_page=100`, "--paginate", "--slurp"], [p.commitMessages.map((message) => ({ commit: { message } }))]);
  }
  add(["pr", "list", "--state", "open"], o.open ?? []);
  for (const n of new Set([...(o.issues ?? []).map((i) => i.number), ...(o.single ? [o.single.number] : [])])) {
    add(["api", `${API}issues/${n}/events?per_page=100`, "--paginate", "--slurp"], [(o.events ?? {})[n] ?? []]);
    add(["api", `${API}issues/${n}/comments?per_page=100`, "--paginate", "--slurp"], [(o.comments ?? {})[n] ?? []]);
  }
  for (const [login, permission] of Object.entries(o.perms ?? {}))
    add(["api", `${API}collaborators/${login}/permission`], { permission });
  return rows;
}

function childEnv(w, stub, env = {}) {
  const e = { ...w.repo.env };
  e.PATH = [stub && stub.dir, path.dirname(process.execPath), e.PATH].filter(Boolean).join(path.delimiter);
  Object.assign(e, { HOME: w.home, USERPROFILE: w.home, CLAUDE_CODE_CHILD_SESSION: "1" }, env);
  for (const key of Object.keys(e)) if (e[key] === undefined) delete e[key];
  return e;
}

// An in-process call reads the gh stub's table here instead of starting the stub's node process for each of the call's eight or so gh calls; the table, its matching, the exit 99 for an unmatched call and the call log are the stub's own. A case that must show the real process runs with spawn.
const ghEnvs = [];
function stubbedSpawn(command, args, opts) {
  if (command === "gh") {
    ghEnvs.push(opts && opts.env);
    const dir = String((opts && opts.env && opts.env.PATH) || "").split(path.delimiter).find((d) => d && fs.existsSync(path.join(d, "gh")));
    if (dir && fs.existsSync(path.join(dir, "table.json"))) {
      const rows = JSON.parse(fs.readFileSync(path.join(dir, "table.json"), "utf8"));
      fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify({ argv: args, stdin: "" }) + "\n");
      const row = rows.find((r) => r.match.length <= args.length && r.match.every((a, j) => a === args[j]));
      if (!row) return { status: 99, stdout: "", stderr: "gh stub: no table row matches argv " + JSON.stringify(args) + "\n" };
      return { status: row.status || 0, stdout: row.stdout || "", stderr: row.stderr || "" };
    }
  }
  return spawnSync(command, args, opts);
}

function withEnv(env, fn) {
  const saved = { ...process.env };
  childProcess.spawnSync = stubbedSpawn;
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    childProcess.spawnSync = spawnSync;
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

// A call runs through execute() in this process, which is main() without the process exit code, and a case that has to show the real process runs it with spawn.
function exec(w, args, { stub, env = {}, cwd, spawn = false } = {}) {
  const e = childEnv(w, stub, env);
  if (spawn) return spawnSync(process.execPath, [ENGINE, ...args], { cwd: cwd ?? w.home, env: e, encoding: "utf8" });
  return withEnv(e, () => engine().execute(args));
}

function go(w, o = {}, { args = [], env = {}, key = String(o.number ?? 6), stub = mkStub(table(o)), spawn = false } = {}) {
  const r = exec(w, ["state", "--repo", w.root, "--milestone", key, ...args], { stub, env, spawn });
  return { r, stub };
}

function parsed(r) {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout.split("\n").filter(Boolean);
  assert.equal(out.length, 1, r.stdout);
  assert.equal(r.stderr, "");
  return JSON.parse(out[0]);
}

function stopped(r, pattern) {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const out = r.stdout.split("\n").filter(Boolean);
  assert.equal(out.length, 1, r.stdout);
  const line = JSON.parse(out[0]);
  assert.deepEqual(Object.keys(line), ["stop"]);
  assert.match(line.stop, pattern);
  return line.stop;
}

const stateOf = (w, o, opts) => parsed(go(w, o, opts).r);
const stepOf = (w, o, opts) => stateOf(w, o, opts).step;

// Commits with no file change, so the checkout's index stays as it was. The message goes through a file with its line ends untouched.
function commitOn(w, name, messages = [], { from = "main" } = {}) {
  const git = (args) => w.repo.git(args);
  git(["switch", "-c", name, from]);
  for (const [i, message] of messages.entries()) {
    const file = path.join(w.home, `message-${i}.txt`);
    fs.writeFileSync(file, message);
    git(["commit", "--allow-empty", "--cleanup=verbatim", "-F", file]);
  }
  git(["switch", "main"]);
}

const folderOf = (w, branch = BASE) => path.join(w.root, ".milestone-config", ".runtime", "driver", branch.replaceAll("/", "-"));
const treeOf = (w, branch = BASE) => w.repo.git(["rev-parse", `${branch}^{tree}`]).trim();
const gates = (tree, status = "pass") => ({ tree, gates: [{ name: "unit", command: "c", status, exitCode: 0, log: "l" }] });
const finish = (tree, findings = []) => ({ commit: "abc", tree, round: 1, findings, coherence: null, notices: [] });
function writeRun(w, g, f, branch = BASE) {
  if (g !== undefined) writeJson(path.join(folderOf(w, branch), "gates.json"), g);
  if (f !== undefined) writeJson(path.join(folderOf(w, branch), "finish.json"), f);
}
const fwd = (p) => p.replaceAll("\\", "/");

function comment(login, body, created = "2026-01-01T00:00:00Z") {
  return { user: { login }, body, created_at: created };
}

// The five entries, each as the table and branch state that makes it the first matching row.
const ENTRIES = {
  "15 shipped": [15, () => ({ issues: [issue(5)], merged: [pr(BASE, { body: "Issue: #5" })] }), undefined],
  10: [10, () => ({ issues: [issue(5)], open: [openPr(BASE)] }), ["work"]],
  2: [2, () => ({ issues: [issue(5)] }), undefined],
  8: [8, () => ({ issues: [issue(5)] }), ["work\n\nIssue: #5"]],
  "15 nothing": [15, () => ({}), undefined],
};

// ---- the entry table

test("state prints one JSON line with the seven fields and exits 0", T, () => {
  const w = fresh(B());
  const out = stateOf(w, { issues: [issue(5)] }, SPAWN);
  assert.deepEqual(Object.keys(out), KEYS);
  assert.deepEqual(
    { ...out, runFolder: fwd(out.runFolder) },
    { step: 2, runBranch: BASE, runFolder: fwd(folderOf(w)), parked: [], failed: [], fixCount: 0, unfolded: NONE, number: 6 },
  );
  assert.ok(path.isAbsolute(out.runFolder));
});

test("row 15 (shipped): an open issue named in a counted merged pull request enters at 15 with that pull request's branch and folder", T, () => {
  const w = fresh(B());
  const out = stateOf(w, { issues: [issue(5)], merged: [pr(BASE, { body: "intro\nIssue: #5\n" })] }, SPAWN);
  assert.deepEqual([out.step, out.runBranch, fwd(out.runFolder)], [15, BASE, fwd(folderOf(w))]);
  const newer = stateOf(w, {
    issues: [issue(5)],
    merged: [pr(BASE, { number: 1, body: "Issue: #5" }), pr(`${BASE}-2`, { number: 2, body: "Issue: #5", mergedAt: "2026-02-01T00:00:00Z" })],
    events: { 5: [{ event: "reopened", created_at: "2026-01-15T00:00:00Z" }] },
  });
  assert.deepEqual([newer.step, newer.runBranch], [15, `${BASE}-2`]);
});

test("row 15 (shipped) reads the issue from a commit message of the pull request, through the commits route", T, () => {
  const w = fresh(B());
  assert.equal(stepOf(w, { issues: [issue(5)], merged: [pr(BASE, { commits: ["feat: x\n\nIssue: #5"] })] }), 15);
});

test("the commits of a pull request are read for a counted row only, and a failed, misshapen or cut commits call is a failed probe", T, () => {
  const w = fresh(B());
  const merged = [
    pr(BASE, { number: 3, cross: true, commits: ["a\n\nIssue: #5"] }),
    pr("feature/x", { number: 4, commits: ["a\n\nIssue: #5"] }),
    pr("milestone-60-x", { number: 5 }),
    pr(`${BASE}-9`, { number: 6, commits: ["a\n\nIssue: #5"] }),
  ];
  const { r, stub } = go(w, { issues: [issue(5)], merged });
  assert.equal(parsed(r).step, 15);
  const calls = stub.argv().filter((argv) => argv[0] === "api" && argv[1].includes("/pulls/"));
  assert.deepEqual(calls, [["api", `${API}pulls/6/commits?per_page=100`, "--paginate", "--slurp"]]);
  const commitsRow = (stdout, status = 0) => ({ match: ["api", `${API}pulls/6/commits?per_page=100`], stdout, status });
  const one = { issues: [issue(5)], merged: [merged[3]] };
  stopped(go(w, { ...one, override: [commitsRow("[[]]", 1)] }).r, /gh api pulls\/6\/commits/);
  stopped(go(w, { ...one, override: [commitsRow('[[{"commit":{}}]]')] }).r, /gh api pulls\/6\/commits/);
  stopped(go(w, { ...one, override: [commitsRow("{}")] }).r, /gh api pulls\/6\/commits/);
  const many = (n) => ({ issues: [issue(5)], merged: [pr(BASE, { number: 1, commits: Array(n).fill("m") })] });
  assert.equal(stepOf(w, many(249)), 2);
  stopped(go(w, many(250)).r, /#1 .*250/);
});

test("row 10: a run branch with an open pull request enters at 10, and without one the same state enters at 2", T, () => {
  const w = fresh(B(), ["work"]);
  assert.equal(stepOf(w, { issues: [issue(5)], open: [openPr(BASE)] }, SPAWN), 10);
  assert.equal(stepOf(w, { issues: [issue(5)], open: [] }), 2);
  assert.equal(stepOf(w, { issues: [issue(5)], open: [openPr(BASE, { isCrossRepository: true })] }), 2);
  assert.equal(stepOf(w, { issues: [issue(5)], open: [openPr("elsewhere")] }), 2);
});

test("row 10: both files matching the run branch's tree with nothing open enter at 10", T, () => {
  const w = fresh(B(), ["work"]);
  writeRun(w, gates(treeOf(w)), finish(treeOf(w), [{ id: "1", source: "r", severity: "low", where: "x", text: "t", mustFix: true, state: "fixed" }]));
  assert.equal(stepOf(w, { issues: [issue(5)] }, SPAWN), 10);
});

test("with the run folder deleted every row is the same, and a 10 that rested on the two files becomes 2 or 8", T, () => {
  const w = fresh(B(), ["work"]);
  writeRun(w, gates(treeOf(w)), finish(treeOf(w)));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 10);
  fs.rmSync(path.join(w.root, ".milestone-config", ".runtime"), { recursive: true, force: true });
  assert.equal(stepOf(w, { issues: [issue(5)] }, SPAWN), 2);
  fresh(w, ["work\n\nIssue: #5"]);
  writeRun(w, gates(treeOf(w)), finish(treeOf(w)));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 10);
  fs.rmSync(path.join(w.root, ".milestone-config", ".runtime"), { recursive: true, force: true });
  assert.equal(stepOf(w, { issues: [issue(5)] }, SPAWN), 8);
});

test("a gates.json or finish.json that is not JSON of the recorded shape, mismatches the tree or holds an open item counts as absent", T, () => {
  const w = fresh(B(), ["work"]);
  const tree = treeOf(w);
  const open = [{ id: "1", source: "r", severity: "low", where: "x", text: "t", mustFix: true, state: "open" }];
  const bad = [
    ["gates not JSON", "{nope", finish(tree)],
    ["finish not JSON", gates(tree), "[1"],
    ["gates status unknown", gates(tree, "maybe"), finish(tree)],
    ["gates name unknown", { tree, gates: [{ name: "lint", status: "pass" }] }, finish(tree)],
    ["gates tree not a string", { tree: 1, gates: [] }, finish(tree)],
    ["the destination gate failed", { tree, gates: [{ name: "destination", status: "fail" }] }, finish(tree)],
    ["finish findings missing", gates(tree), { commit: "a", tree }],
    ["finish mustFix not boolean", gates(tree), finish(tree, [{ mustFix: "yes", state: "open" }])],
    ["finish state unknown", gates(tree), finish(tree, [{ mustFix: true, state: "wip" }])],
    ["gates tree differs", gates("0".repeat(40)), finish(tree)],
    ["finish tree differs", gates(tree), finish("0".repeat(40))],
    ["a gate failed", gates(tree, "fail"), finish(tree)],
    ["a finding is open", gates(tree), finish(tree, open)],
  ];
  const settles = () => st().filesSettle(w.root, folderOf(w), `refs/heads/${BASE}`);
  for (const [name, g, f] of bad) {
    fs.rmSync(folderOf(w), { recursive: true, force: true });
    writeRun(w, g, f);
    assert.equal(settles(), false, name);
  }
  writeRun(w, "{nope", finish(tree));
  assert.equal(stepOf(w, { issues: [issue(5)] }, SPAWN), 2);
  fs.rmSync(folderOf(w), { recursive: true, force: true });
  writeRun(w, gates(tree, "n/a"), finish(tree, [{ ...open[0], mustFix: false }]));
  assert.equal(settles(), true);
  fs.rmSync(folderOf(w), { recursive: true, force: true });
  writeRun(w, { tree, gates: [{ name: "unit", status: "pass" }, { name: "destination", status: "pass" }] }, finish(tree));
  assert.equal(settles(), true);
  assert.equal(stepOf(w, { issues: [issue(5)] }), 10);
});

test("a gates.json that git tracks, or one behind a link, counts as absent", T, () => {
  const w = fresh(B(), ["work"]);
  const tree = treeOf(w);
  writeRun(w, gates(tree), finish(tree));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 10);
  w.repo.git(["add", "-f", path.relative(w.root, path.join(folderOf(w), "gates.json"))]);
  assert.equal(stepOf(w, { issues: [issue(5)] }), 2);
  w.repo.git(["rm", "--cached", "-q", "-r", path.relative(w.root, folderOf(w))]);
  assert.equal(stepOf(w, { issues: [issue(5)] }), 10);
  if (process.platform === "win32") return;
  const real = path.join(w.home, "elsewhere");
  fs.rmSync(real, { recursive: true, force: true });
  fs.renameSync(folderOf(w), real);
  fs.symlinkSync(real, folderOf(w));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 2);
  fs.unlinkSync(folderOf(w));
  fs.mkdirSync(folderOf(w));
  fs.symlinkSync(path.join(real, "gates.json"), path.join(folderOf(w), "gates.json"));
  fs.copyFileSync(path.join(real, "finish.json"), path.join(folderOf(w), "finish.json"));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 2);
});

test("row 2: an open issue with no trailer on the run branch enters at 2, even when another issue has one", T, () => {
  const w = fresh(B(), ["work\n\nIssue: #5"]);
  assert.equal(stepOf(w, { issues: [issue(5), issue(7)] }, SPAWN), 2);
  assert.equal(stepOf(w, { issues: [issue(5), issue(7, { state: "closed" })] }), 8);
});

test("row 8: a run branch that holds a trailer, with every open issue carrying one, enters at 8", T, () => {
  const w = fresh(B(), ["a\n\nIssue: #5", "b\n\nIssue: #7"]);
  assert.equal(stepOf(w, { issues: [issue(5), issue(7)] }, SPAWN), 8);
});

test("row 15 (nothing else matched): no open issue, no run branch and no merged pull request enters at 15 with empty lists", T, () => {
  const w = fresh(B());
  const out = stateOf(w, { issues: [issue(5, { state: "closed" })] }, SPAWN);
  assert.deepEqual([out.step, out.runBranch, out.parked, out.failed, out.unfolded], [15, BASE, [], [], NONE]);
});

test("the first matching row wins: 15 over 10, and 10 over 2", T, () => {
  const w = fresh(B(), ["work"]);
  const o = { issues: [issue(5), issue(7)], open: [openPr(BASE)] };
  assert.equal(stepOf(w, o), 10);
  assert.equal(stepOf(w, { ...o, merged: [pr(BASE, { body: "Issue: #7" })] }), 15);
});

test("a killed run between fold and close prints 15 on every call and makes no commit, comment, label or close", T, () => {
  const w = fresh(B());
  const before = [w.repo.git(["rev-parse", "HEAD"]), w.repo.git(["for-each-ref"]), w.repo.git(["status", "--porcelain"])];
  const o = { issues: [issue(5)], merged: [pr(BASE, { body: "Issue: #5" })] };
  const a = go(w, o, SPAWN);
  const b = go(w, o, SPAWN);
  assert.deepEqual([parsed(a.r).step, parsed(b.r)], [15, parsed(a.r)]);
  assert.deepEqual([w.repo.git(["rev-parse", "HEAD"]), w.repo.git(["for-each-ref"]), w.repo.git(["status", "--porcelain"])], before);
  const writes = new Set(["-X", "--method", "-f", "-F", "--field", "--raw-field", "--input"]);
  for (const argv of [...a.stub.argv(), ...b.stub.argv()]) {
    assert.ok(argv[0] === "api" || (argv[0] === "pr" && argv[1] === "list"), JSON.stringify(argv));
    assert.ok(!argv.some((arg) => writes.has(arg)), JSON.stringify(argv));
  }
});

test("a merged run branch name moves the next run branch to -2, and a merged -2 to -3", T, () => {
  const w = fresh(B());
  const one = [pr(BASE, { number: 1, body: "Issue: #9" })];
  assert.equal(stateOf(w, { issues: [issue(5)], merged: one }).runBranch, `${BASE}-2`);
  const two = [...one, pr(`${BASE}-2`, { number: 2, body: "Issue: #9" })];
  assert.equal(stateOf(w, { issues: [issue(5)], merged: two }).runBranch, `${BASE}-3`);
  assert.equal(stateOf(w, { issues: [issue(5)], merged: [one[0], pr(`${BASE}-3`, { number: 3 })] }).runBranch, `${BASE}-2`);
});

test("a trailer in a squash commit of origin/<integrationBranch> is not counted as a trailer on the run branch", T, () => {
  const w = world();
  w.repo.git(["commit", "--allow-empty", "-m", "squash\n\nIssue: #5"]);
  w.repo.git(["push", "origin", "main"]);
  commitOn(w, BASE, ["work"]);
  assert.equal(stepOf(w, { issues: [issue(5)] }, SPAWN), 2);
});

test("a commit that is only on the local integration branch is not a commit of the run branch's range", T, () => {
  const w = world();
  commitOn(w, BASE, ["work"]);
  w.repo.git(["commit", "--allow-empty", "-m", "local only\n\nIssue: #5"]);
  commitOn(w, `${BASE}-2`, ["more\n\nIssue: #5"], { from: "main" });
  assert.equal(stepOf(w, { issues: [issue(5)], merged: [pr(BASE, { body: "Issue: #9" })] }), 8);
});

test("a pull request from a fork, one with another head and one whose number only starts like the milestone's count nowhere", T, () => {
  const w = fresh(B());
  const body = "Issue: #5";
  const none = [
    pr(BASE, { cross: true, body }),
    pr("feature/x", { body }),
    pr("milestone-66-x", { body }),
    pr("milestone-60", { body }),
    pr("issue/55-x", { body }),
  ];
  for (const one of none) {
    const out = stateOf(w, { issues: [issue(5)], merged: [one] });
    assert.deepEqual([out.step, out.runBranch], [2, BASE], one.headRefName);
  }
  assert.equal(stepOf(w, { issues: [issue(5)], merged: [pr("milestone-6", { body })] }), 15);
  assert.equal(stepOf(w, { issues: [issue(5)], merged: [pr("issue/5-x", { body })] }), 15);
});

test("merged pull requests are listed against the integration branch only", T, () => {
  const w = fresh(B());
  const { r, stub } = go(w, { issues: [issue(5)] });
  parsed(r);
  const call = stub.argv().find((argv) => argv[0] === "pr" && argv[2] === "--state" && argv[3] === "merged");
  assert.deepEqual(call, ["pr", "list", "--state", "merged", "--base", "main", "--limit", "10000", "--json", FIELDS]);
});

test("an issue reopened after its pull request merged does not enter at 15, one reopened before it does", T, () => {
  const w = fresh(B());
  const o = { issues: [issue(5)], merged: [pr(BASE, { body: "Issue: #5", mergedAt: "2026-01-10T00:00:00Z" })] };
  const after = { event: "reopened", created_at: "2026-01-11T00:00:00Z" };
  const before = { event: "reopened", created_at: "2026-01-09T00:00:00Z" };
  assert.equal(stepOf(w, { ...o, events: { 5: [after] } }), 2);
  assert.equal(stepOf(w, { ...o, events: { 5: [before, { event: "closed", created_at: "bad" }] } }), 15);
  assert.equal(stepOf(w, { ...o, events: { 5: [{ event: "closed", created_at: "2026-01-11T00:00:00Z" }] } }), 15);
});

test("dates compare as dates, and a date that does not parse stops as a failed probe", T, () => {
  const w = fresh(B());
  const o = { issues: [issue(5)], merged: [pr(BASE, { body: "Issue: #5", mergedAt: "2026-01-10T00:00:00+02:00" })] };
  assert.equal(stepOf(w, { ...o, events: { 5: [{ event: "reopened", created_at: "2026-01-09T23:00:00Z" }] } }), 2);
  assert.equal(stepOf(w, { ...o, events: { 5: [{ event: "reopened", created_at: "2026-01-09T21:00:00Z" }] } }), 15);
  stopped(go(w, { ...o, events: { 5: [{ event: "reopened", created_at: "later" }] } }).r, /date/);
  stopped(go(w, { issues: [issue(5)], merged: [pr(BASE, { body: "Issue: #5", mergedAt: "soon" })] }).r, /date/);
});

test("a trailer is a whole line: Issue: #1 never matches Issue: #12, in a commit or a pull request", T, () => {
  const w = fresh(B(), ["a\n\nIssue: #12"]);
  assert.equal(stepOf(w, { issues: [issue(1)] }), 2);
  assert.equal(stepOf(w, { issues: [issue(12)] }), 8);
  assert.equal(stepOf(w, { issues: [issue(1)], merged: [pr(BASE, { body: "Issue: #12" })] }), 2);
  assert.equal(stepOf(w, { issues: [issue(1)], merged: [pr(BASE, { commits: ["x\n\nIssue: #12\nIssue: #123"] })] }), 2);
  assert.equal(stepOf(w, { issues: [issue(12)], merged: [pr(BASE, { body: "Issue: #12" })] }), 15);
  fresh(w, ["a\n\nsee Issue: #1 for details", "b\n\nIssue: #1 and more", "c\n\nXIssue: #1"]);
  assert.equal(stepOf(w, { issues: [issue(1)] }), 2);
});

test("a trailer is matched over CRLF line ends", T, () => {
  const w = fresh(B(), ["subject\r\n\r\nIssue: #1\r\n"]);
  assert.equal(stepOf(w, { issues: [issue(1)] }), 8);
});

test("milestone number 1 does not match a head of milestone 12", T, () => {
  const w = fresh(B());
  const o = { number: 1, title: "One", issues: [issue(5)] };
  const head = "milestone-1-one";
  assert.equal(stepOf(w, { ...o, merged: [pr("milestone-12-x", { body: "Issue: #5" })] }), 2);
  assert.equal(stepOf(w, { ...o, merged: [pr("milestone-12", { body: "Issue: #5" })] }), 2);
  assert.equal(stepOf(w, { ...o, merged: [pr("milestone-1-x", { body: "Issue: #5" })] }), 15);
  assert.equal(stateOf(w, { ...o, merged: [pr(head, { body: "Issue: #9" })] }).runBranch, `${head}-2`);
});

test("a remote-tracking run branch whose local branch is absent counts as the run branch", T, () => {
  const w = world();
  commitOn(w, BASE, ["work\n\nIssue: #5"]);
  w.repo.git(["push", "origin", BASE]);
  w.repo.git(["branch", "-D", BASE]);
  assert.equal(w.repo.git(["branch", "--list", BASE]).trim(), "");
  assert.equal(stepOf(w, { issues: [issue(5)] }), 8);
});

test("--issue is a list of one on issue/<n>-<slug>", T, () => {
  const w = fresh(B());
  const single = issue(5, { title: "Fix: the Thing" });
  const run = (o, args = ["--issue", "5"], spawn = false) =>
    parsed(exec(w, ["state", "--repo", w.root, ...args], { stub: mkStub(table({ single, ...o })), spawn }));
  const out = run({}, ["--issue", "5"], true);
  assert.deepEqual([out.step, out.runBranch, fwd(out.runFolder)], [2, "issue/5-fix-the-thing", fwd(folderOf(w, "issue/5-fix-the-thing"))]);
  assert.ok(fwd(out.runFolder).endsWith("/driver/issue-5-fix-the-thing"));
  const shipped = run({ merged: [pr("issue/5-fix-the-thing", { body: "Issue: #5" })] });
  assert.deepEqual([shipped.step, shipped.runBranch], [15, "issue/5-fix-the-thing"]);
  assert.equal(run({ merged: [pr("issue/55-x", { body: "Issue: #5" })] }).step, 2);
  assert.equal(run({ merged: [pr("milestone-6-x", { body: "Issue: #5" })] }).step, 2);
  assert.equal(run({ single: { ...single, state: "closed" } }).step, 15);
  assert.equal(run({ merged: [pr("issue/5-fix-the-thing", { body: "Issue: #9" })] }).runBranch, "issue/5-fix-the-thing-2");
});

// ---- the milestone key, the slug and the exported run branch

test("a milestone is found by number or by exact title among open and closed ones, and two or none stop", T, () => {
  const w = fresh(B());
  const milestones = [
    { number: 3, title: "Rewrite: driver!", state: "closed", open_issues: 0, closed_issues: 0 },
    { number: 6, title: TITLE, state: "open", open_issues: 0, closed_issues: 0 },
    { number: 7, title: "7", state: "open", open_issues: 0, closed_issues: 0 },
    { number: 9, title: TITLE, state: "closed", open_issues: 0, closed_issues: 0 },
  ];
  const run = (key, o = {}) => go(w, { milestones, number: 6, ...o }, { key }).r;
  stopped(run(TITLE), /milestone/);
  assert.equal(parsed(run("6")).runBranch, BASE);
  assert.equal(parsed(run("3", { number: 3 })).runBranch, "milestone-3-rewrite-driver");
  stopped(run("rewrite: Driver!"), /milestone/);
  stopped(run("8"), /milestone/);
  assert.equal(parsed(run("7", { number: 7 })).runBranch, "milestone-7-7");
  const unique = milestones.slice(0, 2);
  assert.equal(parsed(run(TITLE, { milestones: unique })).runBranch, BASE);
});

test("a list shorter than the milestone's count stops when a count read after it agrees, a longer list goes on, and the count holds pull requests", T, () => {
  const w = fresh(B());
  const counted = (open, closed = 0) => [{ number: 6, title: TITLE, state: "open", open_issues: open, closed_issues: closed }];
  // The second read of the count; a case with none has no row, so a read there is an unmatched call and stops.
  const recount = (open) => [{ match: ["api", `${API}milestones/6`], stdout: JSON.stringify(counted(open)[0]) }];
  const two = [issue(5), issue(7, { state: "closed" })];
  const short = go(w, { milestones: counted(2, 1), issues: two, override: recount(3) }).r;
  assert.equal(stopped(short, /counts/), "gh api issues: milestone #6 counts 3 issues and pull requests, but the list returned 2");
  assert.equal(stepOf(w, { milestones: counted(3), issues: two, override: recount(2) }), 2);
  const four = [...two, issue(8, { state: "closed" }), issue(10, { state: "closed" })];
  assert.equal(stepOf(w, { milestones: counted(3), issues: four, override: recount(4) }), 2);
  assert.equal(stepOf(w, { milestones: counted(2), issues: [...two, issue(8, { state: "closed" })] }), 2);
  const withPr = { number: 9, state: "open", title: "a pull request", labels: [], pull_request: {} };
  assert.equal(stepOf(w, { milestones: counted(2, 0), issues: [issue(5), withPr] }), 2);
});

test("a title is data: shell text in it never runs, and a title with no letter or digit leaves no trailing dash", T, () => {
  const w = fresh(B());
  const marker = path.join(w.home, "ran");
  const title = `Ship \`touch ${marker}\`; $(touch ${marker}) 'q'`;
  const out = stateOf(w, { title }, { key: title });
  assert.ok(!fs.existsSync(marker));
  assert.match(out.runBranch, /^milestone-6-ship-touch-[a-z0-9-]+-touch-[a-z0-9-]+-q$/);
  const bare = stateOf(w, { title: "!!! ???" });
  assert.equal(bare.runBranch, "milestone-6");
  const second = stateOf(w, { title: "!!!", merged: [pr("milestone-6", { body: "Issue: #9" })], issues: [issue(5)] });
  assert.equal(second.runBranch, "milestone-6-2");
  assert.equal(stateOf(w, { title: "!!!", merged: [pr("milestone-6", { body: "Issue: #5" })], issues: [issue(5)] }).step, 15);
});

test("runBranchName returns the first of the base name, -2 and -3 with no counted merged pull request", T, () => {
  const w = B();
  const { runBranchName } = st();
  const name = (o, target = { milestone: "6" }) =>
    withEnv(childEnv(w, mkStub(table(o))), () => runBranchName(w.root, PROFILE, target));
  assert.equal(name({}), BASE);
  assert.equal(name({ merged: [pr(BASE)] }), `${BASE}-2`);
  assert.equal(name({ merged: [pr(BASE), pr(`${BASE}-2`, { number: 2 })] }), `${BASE}-3`);
  assert.equal(name({ merged: [pr(BASE, { cross: true })] }), BASE);
  assert.equal(name({ single: issue(5, { title: "Fix: the Thing" }) }, { issue: 5 }), "issue/5-fix-the-thing");
  assert.equal(name({ single: issue(5, { title: "Fix: the Thing" }), merged: [pr("issue/5-fix-the-thing")] }, { issue: 5 }), "issue/5-fix-the-thing-2");
});

// ---- parked, failed, write access

test("parked lists an open issue with a deciding label whose newest suite comment opens Parked, failed one that opens Blocked", T, () => {
  const w = fresh(B());
  const o = {
    issues: [
      issue(5, { labels: labels("needs decision") }),
      issue(6, { labels: labels("blocked") }),
      issue(7, { labels: labels("needs design") }),
      issue(8, { labels: labels("needs decision") }),
      issue(9, { labels: labels("ui") }),
      issue(10, { labels: labels("needs decision"), state: "closed" }),
      issue(11, { labels: labels("blocked") }),
    ],
    perms: { ken: "admin", bot: "write", mallory: "read" },
    comments: {
      5: [comment("ken", "🔴 Parked - why", "2026-01-01T00:00:00Z"), comment("ken", "thanks", "2026-01-03T00:00:00Z")],
      6: [comment("bot", "🔴 Parked - old", "2026-01-01T00:00:00Z"), comment("bot", "🔴 Blocked - three tries", "2026-01-02T00:00:00Z")],
      7: [comment("ken", "🔴 Parked - q", "2026-01-02T00:00:00Z")],
      8: [comment("ken", "🔴 Parked - q", "2026-01-01T00:00:00Z"), comment("ken", "🟢 Resolved\n\nok", "2026-01-02T00:00:00Z")],
      9: [comment("ken", "🔴 Parked - q")],
      10: [comment("ken", "🔴 Parked - q")],
      11: [comment("ken", "no opener here")],
    },
  };
  const out = stateOf(w, o, SPAWN);
  assert.deepEqual([out.parked, out.failed], [[5, 7], [6]]);
});

test("a Hand checks comment gates nothing, so an issue whose Parked or Blocked comment it follows is still parked or failed", T, () => {
  const w = fresh(B());
  const o = {
    issues: [
      issue(5, { labels: labels("needs decision") }),
      issue(6, { labels: labels("blocked") }),
      issue(7, { labels: labels("needs decision") }),
      issue(8, { labels: labels("needs decision") }),
    ],
    perms: { ken: "admin", bot: "write" },
    comments: {
      5: [comment("ken", "🔴 Parked - why", "2026-01-01T00:00:00Z"), comment("bot", "## Hand checks\n`a device check`", "2026-01-03T00:00:00Z")],
      6: [comment("bot", "🔴 Blocked - three tries", "2026-01-01T00:00:00Z"), comment("bot", "## Hand checks\n`a device check`", "2026-01-02T00:00:00Z")],
      7: [comment("ken", "## Hand checks\n`a device check`", "2026-01-01T00:00:00Z")],
      8: [comment("ken", "🔴 Parked - why", "2026-01-01T00:00:00Z"), comment("ken", "🟢 Resolved\n\nok", "2026-01-02T00:00:00Z"), comment("ken", "## Hand checks\n`x`", "2026-01-03T00:00:00Z")],
    },
  };
  const out = stateOf(w, o, SPAWN);
  assert.deepEqual([out.parked, out.failed], [[5], [6]]);
});

test("the park labels are compared without case, as the skills compare them", T, () => {
  const w = fresh(B());
  const o = {
    issues: [issue(5, { labels: labels("Needs Decision") }), issue(6, { labels: labels("BLOCKED") }), issue(7, { labels: labels("Needs DESIGN") })],
    perms: { ken: "admin" },
    comments: {
      5: [comment("ken", "🔴 Parked - q", "2026-01-01T00:00:00Z")],
      6: [comment("ken", "🔴 Blocked - three tries", "2026-01-01T00:00:00Z")],
      7: [comment("ken", "🔴 Parked - q", "2026-01-01T00:00:00Z")],
    },
  };
  const out = stateOf(w, o, SPAWN);
  assert.deepEqual([out.parked, out.failed], [[5, 7], [6]]);
});

test("a comment from an account without write access is not read", T, () => {
  const w = fresh(B());
  const o = {
    issues: [issue(5, { labels: labels("needs decision") }), issue(6, { labels: labels("blocked") }), issue(7, { labels: labels("blocked") })],
    perms: { ken: "write", mallory: "read", nobody: "none" },
    comments: {
      5: [comment("mallory", "🔴 Parked - fake")],
      6: [comment("ken", "🔴 Blocked - real", "2026-01-01T00:00:00Z"), comment("mallory", "🟢 Resolved", "2026-01-02T00:00:00Z")],
      7: [comment("nobody", "🔴 Blocked - fake")],
    },
  };
  const { r, stub } = go(w, o);
  const out = parsed(r);
  assert.deepEqual([out.parked, out.failed], [[], [6]]);
  assert.ok(stub.argv().some((argv) => argv[1] === `${API}collaborators/mallory/permission`));
});

test("a login enters an API path only in GitHub's login form, and a failed permission lookup stops", T, () => {
  const w = fresh(B());
  const odd = "a b;c";
  const { r, stub } = go(w, {
    issues: [issue(5, { labels: labels("needs decision") }), issue(6, { labels: labels("blocked") })],
    perms: { "dependabot[bot]": "write", ken: "admin" },
    comments: { 5: [comment(odd, "🔴 Parked - x"), comment("../ken", "🔴 Parked - y")], 6: [comment("dependabot[bot]", "🔴 Blocked - z")] },
  });
  const out = parsed(r);
  assert.deepEqual([out.parked, out.failed], [[], [6]]);
  assert.ok(!stub.argv().some((argv) => argv.some((arg) => arg.includes(odd) || arg.includes("../ken"))));
  const failing = go(w, {
    issues: [issue(5, { labels: labels("needs decision") })],
    comments: { 5: [comment("ghost", "🔴 Parked - x")] },
    override: [{ match: ["api", `${API}collaborators/ghost/permission`], stdout: "", status: 1 }],
  });
  stopped(failing.r, /permission/);
});

// ---- fixCount and unfolded

test("fixCount counts Milestone-End-Fix commits since the newest Milestone-End-Halt: 1, else since the merge base", T, () => {
  const w = fresh(B(), ["Milestone-End-Fix: a", "Milestone-End-Halt: 1", "Milestone-End-Fix: b", "Milestone-End-Halt: 1\n\nbody", "Milestone-End-Fix: c", "x\n\nMilestone-End-Fix: not a subject", "Milestone-End-Fix: d"]);
  assert.equal(stateOf(w, {}, SPAWN).fixCount, 2);
  fresh(w, ["Milestone-End-Fix: a", "Milestone-End-Fix: b", "other", "Milestone-End-Halt: 12", "Milestone-End-Fix: c"]);
  assert.equal(stateOf(w, {}).fixCount, 3);
  assert.equal(stateOf(fresh(w), {}).fixCount, 0);
});

let dirtied = 0;
function dirty(w) {
  // Each stash holds its own text, so no two share a commit id.
  fs.appendFileSync(path.join(w.root, "README.md"), `change ${++dirtied}\n`);
  w.repo.git(["stash"]);
}

test("unfolded lists each stash, saved ref and linked worktree whose commit is not on the run branch or which has changes", T, () => {
  const w = world();
  commitOn(w, BASE, ["work"]);
  const onRun = w.repo.git(["rev-parse", BASE]).trim();
  commitOn(w, "side", ["side work"]);
  const side = w.repo.git(["rev-parse", "side"]).trim();
  // log.date makes %gd print a date, so a stash is named by its place in the list.
  w.repo.git(["config", "log.date", "iso"]);
  dirty(w);
  dirty(w);
  w.repo.git(["update-ref", "refs/milestone-saved/on-run", onRun]);
  w.repo.git(["update-ref", "refs/milestone-saved/off", side]);
  const wt = (name, branch, create = false) => {
    const dir = path.join(w.home, name);
    w.repo.git(create ? ["worktree", "add", "-b", branch, dir] : ["worktree", "add", dir, branch]);
    return dir;
  };
  const clean = wt("wt clean", BASE);
  const changed = wt("wt changed", `${BASE}-x`, true);
  w.repo.git(["reset", "--hard", BASE], changed);
  fs.writeFileSync(path.join(changed, "new.txt"), "x");
  const ahead = wt("wt ahead", "side");
  const gone = wt("wt gone", "gone", true);
  w.repo.git(["commit", "--allow-empty", "-m", "gone work"], gone);
  const goneSha = w.repo.git(["rev-parse", "HEAD"], gone).trim();
  fs.rmSync(gone, { recursive: true, force: true });
  const goneOnRun = wt("wt gone folded", "gone2", true);
  w.repo.git(["reset", "--hard", BASE], goneOnRun);
  fs.rmSync(goneOnRun, { recursive: true, force: true });
  const out = stateOf(w, {}, SPAWN).unfolded;
  const stashes = [0, 1].map((n) => ({ name: `stash@{${n}}`, sha: w.repo.git(["rev-parse", `stash@{${n}}`]).trim() }));
  assert.deepEqual(out.stashes, stashes);
  assert.deepEqual(out.savedRefs, [{ name: "refs/milestone-saved/off", sha: side }]);
  const listed = out.worktrees.map((x) => [fwd(x.name), x.sha]).sort();
  const expected = [
    [fwd(changed), onRun],
    [fwd(ahead), side],
    [fwd(gone), goneSha],
  ].sort();
  assert.deepEqual(listed, expected);
  assert.ok(!out.worktrees.some((x) => fwd(x.name) === fwd(clean) || fwd(x.name) === fwd(w.root) || fwd(x.name) === fwd(w.repo.worktree)));
});

test("with no run branch every stash, ref and linked worktree with a commit not on origin/<integrationBranch> counts as unfolded", T, () => {
  const w = world();
  dirty(w);
  commitOn(w, "side", ["side work"]);
  const side = w.repo.git(["rev-parse", "side"]).trim();
  const main = w.repo.git(["rev-parse", "origin/main"]).trim();
  w.repo.git(["update-ref", "refs/milestone-saved/off", side]);
  w.repo.git(["update-ref", "refs/milestone-saved/on", main]);
  const dir = path.join(w.home, "wt side");
  w.repo.git(["worktree", "add", dir, "side"]);
  const out = stateOf(w, {}).unfolded;
  assert.deepEqual([out.stashes.length, out.savedRefs.map((x) => x.name), out.worktrees.map((x) => [fwd(x.name), x.sha])], [1, ["refs/milestone-saved/off"], [[fwd(dir), side]]]);
});

test("every git log passes -c log.showSignature=false", POSIX, () => {
  const w = world();
  const marker = path.join(w.home, "gpg-ran");
  const gpg = path.join(w.home, "gpg.sh");
  fs.writeFileSync(gpg, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 });
  w.repo.git(["config", "gpg.program", gpg]);
  w.repo.git(["config", "log.showSignature", "true"]);
  const parent = w.repo.git(["rev-parse", "main"]).trim();
  const tree = w.repo.git(["rev-parse", "main^{tree}"]).trim();
  const raw = `tree ${tree}\nparent ${parent}\nauthor A <a@e.test> 1700000000 +0000\ncommitter A <a@e.test> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\nsigned\n\nIssue: #5\n`;
  const made = spawnSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: w.root, env: w.repo.env, input: raw, encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  w.repo.git(["branch", BASE, made.stdout.trim()]);
  w.repo.git(["log", "-1", BASE]);
  assert.ok(fs.existsSync(marker), "a plain git log runs the signature program");
  fs.rmSync(marker);
  dirty(w);
  assert.equal(stepOf(w, { issues: [issue(5)] }), 8);
  assert.ok(!fs.existsSync(marker), "state ran the signature program");
});

// ---- failed probes and trusted output

test("a failed git or gh probe stops with one line naming the probe and prints no step", T, () => {
  const w = fresh(B());
  const fail = (override) => go(w, { issues: [issue(5)], override }).r;
  stopped(fail([{ match: ["pr", "list", "--state", "merged"], stdout: "[]", status: 1 }]), /gh pr list/);
  stopped(fail([{ match: ["pr", "list", "--state", "open"], stdout: "[]", status: 1 }]), /gh pr list/);
  stopped(fail([{ match: ["api", ISSUES], stdout: "[[]]", status: 1 }]), /gh api/);
  stopped(fail([{ match: ["api", `${API}milestones?state=all&per_page=100`], stdout: "[[]]", status: 1 }]), /gh api/);
  stopped(fail([{ match: ["pr", "list", "--state", "merged"], stdout: "{}" }]), /gh pr list/);
  stopped(fail([{ match: ["pr", "list", "--state", "merged"], stdout: "not json" }]), /gh pr list/);
  stopped(fail([{ match: ["api", ISSUES], stdout: JSON.stringify([[{ number: "5", state: "open" }]]) }]), /gh api/);
  stopped(fail([{ match: ["pr", "list", "--state", "open"], stdout: JSON.stringify([{ headRefName: 7 }]) }]), /gh pr list/);
  const tip = w.repo.git(["rev-parse", "refs/remotes/origin/main"]).trim();
  w.repo.git(["update-ref", "-d", "refs/remotes/origin/main"]);
  try {
    stopped(go(w, { issues: [issue(5)] }, SPAWN).r, /origin\/main/);
  } finally {
    w.repo.git(["update-ref", "refs/remotes/origin/main", tip]);
  }
});

test("exactly 10000 merged pull requests may be a cut list and stop, 9999 do not", T, () => {
  const w = fresh(B());
  const rows = (n) => Array.from({ length: n }, (_, i) => pr(`other-${i}`, { number: i + 1 }));
  assert.equal(stepOf(w, { merged: rows(9999) }), 15);
  stopped(go(w, { merged: rows(10000) }).r, /10000/);
});

test("a permission lookup that fails with HTTP 404 is no write access, and any other failure stops", T, () => {
  const w = fresh(B());
  const o = {
    issues: [issue(5, { labels: labels("needs decision") })],
    comments: { 5: [comment("some-app[bot]", "🔴 Parked - x")] },
  };
  const lookup = (stderr) => [{ match: ["api", `${API}collaborators/some-app[bot]/permission`], stdout: "", stderr, status: 1 }];
  const gone = parsed(go(w, { ...o, override: lookup("gh: Not Found (HTTP 404)\n") }).r);
  assert.deepEqual(gone.parked, []);
  stopped(go(w, { ...o, override: lookup("gh: Server Error (HTTP 500)\n") }).r, /permission/);
});

test("every gh call drops GH_REPO and the variables that git calls drop", T, () => {
  const w = fresh(B());
  ghEnvs.length = 0;
  const env = { GH_REPO: "o/r", GIT_DIR: path.join(w.home, "elsewhere"), GIT_WORK_TREE: w.home, GIT_INDEX_FILE: path.join(w.home, "index"), GIT_LITERAL_PATHSPECS: "1", KEEP_ME: "1" };
  parsed(go(w, { issues: [issue(5)] }, { env }).r);
  assert.ok(ghEnvs.length > 0);
  for (const e of ghEnvs) {
    for (const key of ["GH_REPO", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_LITERAL_PATHSPECS"]) assert.ok(!(key in e), key);
    assert.equal(e.KEEP_ME, "1");
  }
});

test("number is the milestone number on a milestone run and null on an issue run", T, () => {
  const w = fresh(B());
  assert.equal(stateOf(w, { issues: [issue(5)] }).number, 6);
  const single = issue(5, { title: "Fix: the Thing" });
  const out = parsed(exec(w, ["state", "--repo", w.root, "--issue", "5"], { stub: mkStub(table({ single })) }));
  assert.equal(out.number, null);
});

test("an issue labeled md-epic in any letter case is not in the list of a milestone run, and an issue target is unchanged", T, () => {
  const w = fresh(B());
  assert.equal(stepOf(w, { issues: [issue(5, { labels: labels("MD-Epic") })] }), 15);
  assert.equal(stepOf(w, { issues: [issue(5, { labels: labels("md-epic") }), issue(6)] }), 2);
  const single = issue(5, { labels: labels("md-epic") });
  const out = parsed(exec(w, ["state", "--repo", w.root, "--issue", "5"], { stub: mkStub(table({ single })) }));
  assert.equal(out.step, 2);
});

test("--start stops on an unsafe integrationBranch and in a linked worktree before any gh call", T, () => {
  const w = fresh(B());
  const file = path.join(w.root, ".milestone-config", "driver.json");
  writeJson(file, { ...PROFILE, integrationBranch: "bad name" });
  try {
    const { r, stub } = go(w, {}, { args: ["--start"] });
    stopped(r, /^integrationBranch is not a safe branch name$/);
    assert.equal(stub.argv().length, 0);
  } finally {
    writeJson(file, PROFILE);
  }
  const wt = w.repo.worktree;
  writeJson(path.join(wt, ".milestone-config", "driver.json"), PROFILE);
  const stub = mkStub(table({}));
  const linked = exec(w, ["state", "--repo", wt, "--milestone", "6", "--start"], { stub });
  stopped(linked, /^--repo is a linked worktree, so run state in the main checkout$/);
  assert.equal(stub.argv().length, 0);
});

// ---- --start: canaries and permission rules

test("canaryCommand starts gh directly, and on win32 through sh -c 'exec gh --milestone-guard'", () => {
  const { canaryCommand } = st();
  for (const platform of ["linux", "darwin"]) assert.deepEqual(canaryCommand(platform), { command: "gh", args: ["--milestone-guard"] });
  assert.deepEqual(canaryCommand("win32"), { command: "sh", args: ["-c", "exec gh --milestone-guard"] });
});

test("--start stops naming the failed gh canary, and continues when gh --milestone-guard exits 0 and prints milestone-guard ok", T, () => {
  const w = freshG();
  assert.equal(parsed(go(w, {}, { args: ["--start"], spawn: true }).r).step, 15);
  const line = (o) => stopped(go(w, o, { args: ["--start"] }).r, /gh --milestone-guard/);
  line({ canaryStatus: 1 });
  line({ canaryOut: "" });
  line({ canaryOut: "something else\n" });
  assert.equal(parsed(go(w, { canaryOut: "milestone-guard ok\r\n" }, { args: ["--start"] }).r).step, 15);
});

test("--start stops when git push --dry-run origin HEAD:refs/heads/release/guard-canary is not refused with the deny text", T, () => {
  const w = freshG();
  const unguarded = fresh(B());
  stopped(go(unguarded, {}, { args: ["--start"] }).r, /git push --dry-run origin HEAD:refs\/heads\/release\/guard-canary/);
  const url = w.repo.git(["remote", "get-url", "origin"]).trim();
  w.repo.git(["remote", "set-url", "origin", path.join(w.home, "no-such-remote.git")]);
  try {
    stopped(go(w, {}, { args: ["--start"] }).r, /git push --dry-run/);
  } finally {
    w.repo.git(["remote", "set-url", "origin", url]);
  }
  assert.equal(w.repo.git(["ls-remote", "--heads", w.repo.remote]).includes("guard-canary"), false);
});

test("state without --start runs no canary and no permission check", T, () => {
  const w = fresh(B());
  const trace = path.join(w.home, "trace.log");
  fs.rmSync(trace, { force: true });
  const { r, stub } = go(w, {}, { env: { GIT_TRACE: trace }, spawn: true });
  assert.equal(parsed(r).step, 15);
  assert.ok(!stub.argv().some((argv) => argv[0] === "--milestone-guard"));
  assert.ok(!fs.existsSync(trace) || !/\bpush\b/.test(fs.readFileSync(trace, "utf8")));
  const started = freshG();
  fs.rmSync(trace, { force: true });
  const again = go(started, {}, { args: ["--start"], env: { GIT_TRACE: trace } });
  assert.equal(parsed(again.r).step, 15);
  assert.match(fs.readFileSync(trace, "utf8"), /\bpush\b/);
});

test("--start stops naming /milestone-bootstrapper:plan when a rule is in none of the project, local and user settings", T, () => {
  const w = freshG();
  fs.rmSync(path.join(w.root, ".claude", "settings.json"));
  const line = stopped(go(w, {}, { args: ["--start"], spawn: true }).r, /\/milestone-bootstrapper:plan/);
  assert.ok(line.includes(ORDERED_RULES[0]), line);
});

test("checkPermissionRules finds each rule in any one of the three files, by exact string and by list", T, () => {
  const { checkPermissionRules } = st();
  const w = fresh(B());
  const project = path.join(w.root, ".claude", "settings.json");
  const local = path.join(w.root, ".claude", "settings.local.json");
  const user = path.join(w.home, ".claude", "settings.json");
  for (const f of [project, local, user]) fs.rmSync(f, { force: true });
  const check = (config = PROFILE) => withEnv(childEnv(w, null), () => checkPermissionRules(w.root, config));
  const without = (...drop) => ({ permissions: { allow: RULES.allow.filter((x) => !drop.includes(x)), deny: RULES.deny.filter((x) => !drop.includes(x)) } });
  const none = check();
  assert.match(none, /\/milestone-bootstrapper:plan/);
  assert.ok(none.includes(ORDERED_RULES[0]), none);
  writeJson(project, without(ORDERED_RULES[0], ORDERED_RULES[2]));
  assert.ok(check().includes(ORDERED_RULES[0]));
  writeJson(project, without(ORDERED_RULES[0]));
  assert.ok(check().includes(ORDERED_RULES[0]));
  writeJson(local, { permissions: { allow: [RULES.allow[0]] } });
  writeJson(project, { permissions: { allow: RULES.allow.slice(1) } });
  writeJson(user, { permissions: { deny: RULES.deny } }, true);
  assert.equal(check(), null);
  writeJson(project, { permissions: { allow: RULES.allow.slice(1), deny: [...RULES.deny, RULES.allow[0]] } });
  fs.rmSync(local);
  assert.ok(check().includes(RULES.allow[0]));
  writeJson(project, { permissions: { allow: [...RULES.allow.slice(1), "Bash(gh pr merge *)"], deny: RULES.deny } });
  assert.ok(check().includes(RULES.allow[0]));
  writeJson(project, ALL_RULES);
  assert.equal(check(), null);
  for (const f of [project, user]) fs.rmSync(f, { force: true });
  assert.equal(check({ ...PROFILE, permissionRules: "declined" }), null);
});

test("with permissionRules declined the permission-rule check is skipped", T, () => {
  const w = freshG();
  fs.rmSync(path.join(w.root, ".claude", "settings.json"));
  writeJson(path.join(w.root, ".milestone-config", "driver.json"), { ...PROFILE, permissionRules: "declined" });
  assert.equal(parsed(go(w, {}, { args: ["--start"], spawn: true }).r).step, 15);
});

test("a settings file that exists and is not JSON stops with one line naming it", T, () => {
  const w = freshG();
  fs.writeFileSync(path.join(w.root, ".claude", "settings.local.json"), "{ not json");
  stopped(go(w, {}, { args: ["--start"] }).r, /settings\.local\.json/);
  fs.rmSync(path.join(w.root, ".claude", "settings.local.json"));
  const { checkPermissionRules } = st();
  writeJson(path.join(w.home, ".claude", "settings.json"), "[]");
  assert.throws(() => withEnv(childEnv(w, null), () => checkPermissionRules(w.root, PROFILE)), /settings\.json/);
});

test("runCanaries returns null or the one stop line, on both platforms' commands", T, () => {
  const { runCanaries } = st();
  const call = (w, o, platform) => withEnv(childEnv(w, mkStub(table(o))), () => runCanaries(w.root, platform));
  const guardedRepo = freshG();
  assert.equal(call(guardedRepo, {}), null);
  assert.equal(call(guardedRepo, { canaryOut: "milestone-guard ok\r\n" }), null);
  assert.match(call(guardedRepo, { canaryStatus: 3 }), /gh --milestone-guard/);
  assert.match(call(guardedRepo, { canaryOut: "" }), /gh --milestone-guard/);
  if (process.platform !== "win32") {
    assert.equal(call(guardedRepo, {}, "win32"), null);
    assert.match(call(guardedRepo, { canaryOut: "" }, "win32"), /gh --milestone-guard/);
  }
  const line = call(fresh(B()), {});
  assert.match(line, /git push --dry-run/);
  assert.ok(!line.includes("\n"));
});

// ---- the lock

const deadPid = () => spawnSync(process.execPath, ["--version"]).pid;
const locked = (w, fn, ...pid) => withEnv(childEnv(w, null, { CLAUDE_PID: pid.length > 0 ? pid[0] : MINE }), fn);

test("--lock writes {pid, branch} to milestone-driver.lock in the common git folder, replaces a dead lock, and runs twice", T, () => {
  const w = freshG();
  const env = { CLAUDE_PID: MINE };
  const o = { issues: [issue(5)] };
  fs.writeFileSync(lockFile(w), JSON.stringify({ pid: deadPid(), branch: "other" }));
  const out = parsed(go(w, o, { args: ["--start", "--lock"], env, spawn: true }).r);
  assert.deepEqual(JSON.parse(fs.readFileSync(lockFile(w), "utf8")), { pid: Number(MINE), branch: out.runBranch });
  assert.deepEqual(parsed(go(w, o, { args: ["--start", "--lock"], env }).r), out);
  assert.deepEqual(fs.readdirSync(path.join(w.root, ".git")).filter((n) => n.startsWith("milestone-driver.lock")), ["milestone-driver.lock"]);
  const linked = path.join(w.home, "linked");
  fs.rmSync(linked, { recursive: true, force: true });
  w.repo.git(["worktree", "add", "-f", "-b", "linked-b", linked]);
  assert.ok(fs.existsSync(lockFile(w)) && !fs.existsSync(path.join(linked, ".git", "milestone-driver.lock")));
  w.repo.git(["worktree", "remove", "--force", linked]);
  w.repo.git(["branch", "-D", "linked-b"]);
});

for (const [name, [step, setup, messages]] of Object.entries(ENTRIES)) {
  test(`--lock under another live process id stops naming milestone-driver.lock at entry ${name}`, T, () => {
    const w = freshG(messages);
    const o = setup();
    fs.writeFileSync(lockFile(w), JSON.stringify({ pid: process.pid, branch: "other" }));
    stopped(go(w, o, { args: ["--start", "--lock"], env: { CLAUDE_PID: MINE }, spawn: true }).r, /milestone-driver\.lock/);
    assert.equal(JSON.parse(fs.readFileSync(lockFile(w), "utf8")).pid, process.pid);
    fs.rmSync(lockFile(w));
    assert.equal(parsed(go(w, o, { args: ["--start"] }).r).step, step);
    fresh(w);
  });
}

test("--start --lock records how many runs destinations.json holds, and a call that takes no lock records nothing", T, () => {
  const w = freshG(["work"]);
  const env = { CLAUDE_PID: MINE };
  const o = { issues: [issue(5)] };
  const record = path.join(folderOf(w), "destinations-start.json");
  const start = () => parsed(go(w, o, { args: ["--start", "--lock"], env, spawn: true }).r);
  const run = { issue: 5, destination: "Tablet", phase: "build-1", tests: ["A/b"], status: "fail", exitCode: 1, log: "x" };
  start();
  assert.ok(!fs.existsSync(folderOf(w)), "a start makes no run folder");
  writeJson(path.join(folderOf(w), "destinations.json"), { runs: [run, run] });
  parsed(go(w, o, { args: ["--start"], env }).r);
  assert.ok(!fs.existsSync(record));
  start();
  assert.equal(fs.readFileSync(record, "utf8"), '{"earlier":2}\n');
  fs.rmSync(path.join(folderOf(w), "destinations.json"));
  start();
  assert.equal(fs.readFileSync(record, "utf8"), '{"earlier":0}\n');
  writeJson(path.join(folderOf(w), "destinations.json"), { runs: [run] });
  fs.writeFileSync(lockFile(w), JSON.stringify({ pid: process.pid, branch: "other" }));
  stopped(go(w, o, { args: ["--start", "--lock"], env, spawn: true }).r, /milestone-driver\.lock/);
  assert.equal(fs.readFileSync(record, "utf8"), '{"earlier":0}\n');
  fresh(w);
});

test("takeLock: a process of another user counts as live, a dead one's lock is replaced and this session's own is rewritten", T, () => {
  const { takeLock, readLock } = st();
  const w = fresh(B());
  fs.writeFileSync(lockFile(w), JSON.stringify({ pid: 1, branch: "other" }));
  if (process.getuid && process.getuid() !== 0) assert.throws(() => locked(w, () => takeLock(w.root, "b")), /milestone-driver\.lock/);
  fs.writeFileSync(lockFile(w), JSON.stringify({ pid: deadPid(), branch: "other" }));
  locked(w, () => takeLock(w.root, "b1"));
  assert.deepEqual(readLock(w.root), { pid: Number(MINE), branch: "b1" });
  locked(w, () => takeLock(w.root, "b2"));
  assert.deepEqual(readLock(w.root), { pid: Number(MINE), branch: "b2" });
  fresh(w);
});

test("takeLock serializes a replacement: an existing exclusive file stops naming its path, and a lock that changed under it is judged again", T, () => {
  const { takeLock, readLock, lockGuardPath } = st();
  const w = fresh(B());
  fs.writeFileSync(lockFile(w), JSON.stringify({ pid: deadPid(), branch: "dead" }));
  const guard = lockGuardPath(w.root);
  assert.equal(path.dirname(guard), path.dirname(lockFile(w)));
  fs.writeFileSync(guard, "another session\n");
  assert.throws(() => locked(w, () => takeLock(w.root, "b")), (err) => err.message.includes(guard) && !err.message.includes("\n"));
  assert.equal(fs.readFileSync(guard, "utf8"), "another session\n");
  assert.equal(readLock(w.root).branch, "dead");
  fs.rmSync(guard);

  // Another session takes the lock between this one's start and its exclusive file: the file is made, then the lock holds a live process.
  const real = fs.writeFileSync;
  fs.writeFileSync = function patched(file, ...rest) {
    const out = real.call(this, file, ...rest);
    if (file === guard) real.call(this, lockFile(w), JSON.stringify({ pid: process.pid, branch: "live" }));
    return out;
  };
  try {
    assert.throws(() => locked(w, () => takeLock(w.root, "b")), /held by process/);
  } finally {
    fs.writeFileSync = real;
  }
  assert.equal(readLock(w.root).pid, process.pid);
  assert.ok(!fs.existsSync(guard), "the exclusive file is removed after the call");
  fs.rmSync(lockFile(w));
  locked(w, () => takeLock(w.root, "fresh"));
  assert.ok(!fs.existsSync(guard));
  fresh(w);
});

test("a lock file that cannot be read, is not the recorded shape or holds a bad pid stops naming the file", T, () => {
  const { readLock } = st();
  const w = freshG();
  const bad = ["{nope", "[]", "null", '{"pid":1}', '{"pid":"7","branch":"b"}', '{"pid":0,"branch":"b"}', '{"pid":-4,"branch":"b"}', '{"pid":1.5,"branch":"b"}', '{"pid":1e400,"branch":"b"}', '{"pid":9007199254740993,"branch":"b"}', '{"pid":7,"branch":5}'];
  for (const text of bad) {
    fs.writeFileSync(lockFile(w), text);
    assert.throws(() => readLock(w.root), /milestone-driver\.lock/, text);
  }
  fs.writeFileSync(lockFile(w), "{nope");
  stopped(go(w, {}, { args: ["--start", "--lock"], env: { CLAUDE_PID: MINE }, spawn: true }).r, /milestone-driver\.lock/);
  assert.equal(fs.readFileSync(lockFile(w), "utf8"), "{nope");
  fs.rmSync(lockFile(w));
  fs.mkdirSync(lockFile(w));
  assert.throws(() => readLock(w.root), /milestone-driver\.lock/);
  fs.rmdirSync(lockFile(w));
});

test("an unset CLAUDE_PID, or one that is not a positive integer, stops naming the variable", T, () => {
  const { takeLock } = st();
  const w = fresh(B());
  for (const value of ["", "0", "-3", "12abc", "1.5", " 7", "9007199254740993", "0x10"]) {
    assert.throws(() => locked(w, () => takeLock(w.root, "b"), value), /CLAUDE_PID/, value);
  }
  assert.throws(() => locked(w, () => takeLock(w.root, "b"), undefined), /CLAUDE_PID/);
  assert.ok(!fs.existsSync(lockFile(w)));
  const g = freshG();
  stopped(go(g, {}, { args: ["--start", "--lock"], env: { CLAUDE_PID: undefined }, spawn: true }).r, /CLAUDE_PID/);
  assert.ok(!fs.existsSync(lockFile(g)));
});

test("the lock is taken last: a failed canary, permission check or probe leaves no lock file", T, () => {
  const env = { CLAUDE_PID: MINE };
  const args = ["--start", "--lock"];
  const w = freshG();
  stopped(go(w, { canaryStatus: 1 }, { args, env }).r, /gh --milestone-guard/);
  stopped(go(w, { override: [{ match: ["pr", "list", "--state", "merged"], stdout: "x", status: 1 }] }, { args, env }).r, /gh pr list/);
  fs.rmSync(path.join(w.root, ".claude", "settings.json"));
  stopped(go(w, {}, { args, env }).r, /plan/);
  const push = fresh(B());
  stopped(go(push, {}, { args, env }).r, /git push/);
  assert.ok(!fs.existsSync(lockFile(w)) && !fs.existsSync(lockFile(push)));
});

test("readLock returns {pid, branch} or null and throws naming the file for one it cannot trust", T, () => {
  const { readLock } = st();
  const w = fresh(B());
  assert.equal(readLock(w.root), null);
  fs.writeFileSync(lockFile(w), JSON.stringify({ pid: 77, branch: "b" }));
  assert.deepEqual(readLock(w.root), { pid: 77, branch: "b" });
  fs.writeFileSync(lockFile(w), "garbage");
  assert.throws(() => readLock(w.root), /milestone-driver\.lock/);
  fresh(w);
});

// ---- scan fixes: the tracked check over the whole repo, the push canary's exact line, the printed head

const track = (w, mode, id, rel) => w.repo.git(["update-index", "--add", "--cacheinfo", `${mode},${id},${rel}`]);
const untrack = (w, rel) => w.repo.git(["update-index", "--force-remove", "--", rel]);

test("a tracked entry at or under .milestone-config/.runtime, in any letter case or as a gitlink, makes the run files absent, and a tracked sibling does not", T, () => {
  const w = fresh(B(), ["work"]);
  const tree = treeOf(w);
  writeRun(w, gates(tree), finish(tree));
  const o = { issues: [issue(5)] };
  const blob = w.repo.git(["rev-parse", "HEAD:README.md"]).trim();
  const commit = w.repo.git(["rev-parse", "HEAD"]).trim();
  assert.equal(stepOf(w, o), 10);
  for (const rel of [".milestone-config/notes.txt", ".milestone-config/.runtimes/x", ".milestone-config/.runtime-old"]) {
    track(w, "100644", blob, rel);
    try {
      assert.equal(stepOf(w, o), 10, rel);
    } finally {
      untrack(w, rel);
    }
  }
  const refused = [
    ["100644", blob, ".milestone-config/.Runtime/driver/x.txt"],
    ["100644", blob, ".milestone-config/.RUNTIME/driver/gates.json"],
    ["100644", blob, ".milestone-config/.RunTime"],
    ["160000", commit, ".milestone-config/.runtime"],
    ["160000", commit, ".milestone-config/.Runtime"],
  ];
  for (const [mode, id, rel] of refused) {
    track(w, mode, id, rel);
    try {
      assert.equal(stepOf(w, o), 2, rel);
    } finally {
      untrack(w, rel);
    }
  }
  assert.equal(stepOf(w, o), 10);
});

test("a run folder whose name on disk differs in letter case from .runtime is not read", T, () => {
  const w = fresh(B(), ["work"]);
  // Only a file system that folds case names one folder by two spellings.
  if (!fs.existsSync(path.join(w.root, ".MILESTONE-CONFIG"))) return;
  const tree = treeOf(w);
  const odd = path.join(w.root, ".milestone-config", ".Runtime", "driver", BASE);
  writeJson(path.join(odd, "gates.json"), gates(tree));
  writeJson(path.join(odd, "finish.json"), finish(tree));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 2);
  fs.rmSync(path.join(w.root, ".milestone-config", ".Runtime"), { recursive: true, force: true });
  writeRun(w, gates(tree), finish(tree));
  assert.equal(stepOf(w, { issues: [issue(5)] }), 10);
});

const { denyText } = require("../hooks/guard/profile.js");
const CANARY_TEXT = denyText("push", "release/guard-canary", PROFILE);

function withHook(w, stderrText, fn) {
  const dir = path.join(w.root, ".git", "hooks");
  fs.mkdirSync(dir, { recursive: true });
  const message = path.join(w.home, "hook-message.txt");
  const hook = path.join(dir, "pre-push");
  fs.writeFileSync(message, stderrText);
  fs.writeFileSync(hook, `#!/bin/sh\ncat '${message}' >&2\nexit 1\n`, { mode: 0o755 });
  try {
    return fn();
  } finally {
    fs.rmSync(hook, { force: true });
  }
}

const canaryOf = (w) => withEnv(childEnv(w, mkStub(table({}))), () => st().runCanaries(w.root));

test("the push canary accepts only a whole stderr line equal to the guard's deny text for release/guard-canary", POSIX, () => {
  const w = fresh(B());
  const other = denyText("push", "main", PROFILE);
  const accepted = [`${CANARY_TEXT}\n`, `noise\n  ${CANARY_TEXT}  \r\nmore\n`, `${CANARY_TEXT}\r\n`];
  for (const text of accepted) assert.equal(withHook(w, text, () => canaryOf(w)), null, text);
  const refused = [
    "milestone-driver: push is blocked.\n",
    `remote: ${CANARY_TEXT}\n`,
    `${CANARY_TEXT} and more\n`,
    `${CANARY_TEXT.slice(0, -1)}\n`,
    `${other}\n`,
    "",
  ];
  for (const text of refused) assert.match(withHook(w, text, () => canaryOf(w)), /git push --dry-run/, text);
});

test("the push canary of the installed guard follows the profile: the same text is accepted, and a profile that lets the branch pass fails", T, () => {
  const w = freshG();
  assert.equal(canaryOf(w), null);
  writeJson(path.join(w.root, ".milestone-config", "driver.json"), { ...PROFILE, integrationBranch: "develop" });
  assert.equal(canaryOf(w), null);
  writeJson(path.join(w.root, ".milestone-config", "driver.json"), { ...PROFILE, integrationBranch: "release/guard-canary" });
  assert.match(canaryOf(w), /git push --dry-run/);
});

test("a merged head that is not a run branch name stops naming the pull request and never the head, and one that is prints as it is", T, () => {
  const w = fresh(B());
  const odd = ["milestone-6-a..b", 'milestone-6-a"b', "milestone-6-$(x)", "milestone-6-Upper", "milestone-6-a_b", "milestone-6-"];
  for (const head of odd) {
    const line = stopped(go(w, { issues: [issue(5)], merged: [pr(head, { number: 7, body: "Issue: #5" })] }).r, /#7/);
    assert.ok(!line.includes(head), line);
    const closed = stopped(go(w, { issues: [issue(5, { state: "closed" })], merged: [pr(head, { number: 8 })] }).r, /#8/);
    assert.ok(!closed.includes(head), closed);
  }
  for (const head of ["milestone-6-ok", "milestone-6", "issue/5-ok-2", "milestone-6-a-b-9"]) {
    const out = stateOf(w, { issues: [issue(5)], merged: [pr(head, { number: 7, body: "Issue: #5" })] });
    assert.deepEqual([out.step, out.runBranch], [15, head]);
  }
});

// ---- no writes, profile, usage

test("state without --lock writes no file and never makes the run folder", T, () => {
  const w = fresh(B(), ["work"]);
  const files = (dir) =>
    fs.readdirSync(dir, { recursive: true }).filter((p) => !fwd(p).startsWith(".git/") && fwd(p) !== ".git").sort();
  const before = [files(w.root), w.repo.git(["status", "--porcelain=v1", "-uall"]), w.repo.git(["for-each-ref"])];
  parsed(go(w, { issues: [issue(5)], open: [openPr(BASE)] }, SPAWN).r);
  assert.deepEqual([files(w.root), w.repo.git(["status", "--porcelain=v1", "-uall"]), w.repo.git(["for-each-ref"])], before);
  assert.ok(!fs.existsSync(path.join(w.root, ".milestone-config", ".runtime")));
  assert.ok(!fs.existsSync(lockFile(w)));
});

test("a missing .milestone-config/driver.json exits 3 with the line of read-config.js and prints no step", T, () => {
  const w = world({ profile: null });
  const r = go(w, {}, SPAWN).r;
  assert.deepEqual([r.status, r.stdout, r.stderr], [3, "", "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.\n"]);
  writeJson(path.join(w.root, ".milestone-config", "driver.json"), { integrationBranch: "main" });
  const b = go(w, {}, SPAWN).r;
  assert.deepEqual([b.status, b.stdout, b.stderr], [3, "", "driver.json: missing protectedBranch\n"]);
});

test("engine.js without --repo, with an unknown subcommand, or with a subcommand whose file does not exist exits 2 with {error}", T, () => {
  const w = B();
  const usage = (args, pattern) => {
    const r = exec(w, args, { spawn: true });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    const out = r.stdout.split("\n").filter(Boolean);
    assert.equal(out.length, 1);
    const line = JSON.parse(out[0]);
    assert.deepEqual(Object.keys(line), ["error"]);
    assert.equal(typeof line.error, "string");
    assert.ok(!line.error.includes("\n"));
    if (pattern) assert.match(line.error, pattern);
  };
  usage(["state", "--milestone", "6"]);
  usage([]);
  usage(["--repo", w.root]);
  usage(["nothing", "--repo", w.root]);
  usage(["Bad1", "--repo", w.root]);
  usage(["../state", "--repo", w.root]);
  usage(["state", "--repo", path.join(w.home, "not a repo"), "--milestone", "6"]);
  usage(["state", "--repo", w.home, "--milestone", "6"]);
});

test("a boolean flag given a value is a usage error that names the flag, so no canary is skipped by a typo", T, () => {
  const w = B();
  const usage = (extra, pattern) => {
    const r = exec(w, ["state", "--repo", w.root, "--milestone", "6", ...extra], { spawn: true });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(JSON.parse(r.stdout).error, pattern);
  };
  usage(["--start=true"], /--start/);
  usage(["--start", "--lock=x"], /--lock/);
  usage(["--start=", "--lock"], /--start/);
});

test("state takes exactly one of --milestone and --issue, and --lock needs --start", T, () => {
  const w = B();
  const stub = mkStub(table({}));
  const usage = (args) => {
    const r = exec(w, ["state", "--repo", w.root, ...args], { stub });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["error"]);
  };
  usage([]);
  usage(["--milestone", "6", "--issue", "5"]);
  usage(["--issue", "five"]);
  usage(["--issue", "0"]);
  usage(["--milestone"]);
  usage(["--milestone", "6", "--lock"]);
  usage(["--milestone", "6", "--bogus"]);
  usage(["--milestone", "6", "extra"]);
  usage(["--milestone", "6", "--milestone", "7"]);
  assert.deepEqual(stub.argv(), []);
});

test("a git variable of the caller does not redirect the probes", T, () => {
  const w = fresh(B());
  const other = G();
  const out = parsed(go(w, { issues: [issue(5)] }, { env: { GIT_DIR: path.join(other.root, ".git"), GIT_WORK_TREE: other.root }, spawn: true }).r);
  assert.equal(out.step, 2);
});

test("no file of the plugin's scanned folders other than the mode file names the quoted prompt mode", () => {
  const MENTION = /guard\.js\s+prompt|guard\/prompt|["'`]prompt["'`]/;
  for (const file of [ENGINE, STATE]) assert.ok(!MENTION.test(fs.readFileSync(file, "utf8")), file);
});

test("engine.js and state.js are CommonJS with Node built-ins only, hold no raw control or format character and export what the body names", () => {
  const state = st();
  for (const name of ["run", "runBranchName", "runCanaries", "readLock"]) assert.equal(typeof state[name], "function", name);
  for (const file of [ENGINE, STATE, __filename]) {
    const text = fs.readFileSync(file, "utf8");
    assert.ok(text.startsWith('"use strict";\n'), file);
    assert.ok(!text.includes("\r") && text.endsWith("\n") && text.charCodeAt(0) !== 0xfeff, file);
    assert.doesNotMatch(text.replaceAll("\n", ""), new RegExp("[\\p{Cc}\\p{Cf}" + String.fromCharCode(0x2028, 0x2029) + "]", "u"), file);
    for (const m of text.matchAll(/require\("([^"]+)"\)/g)) assert.ok(m[1].startsWith("node:") || m[1].startsWith("."), m[1]);
  }
  assert.equal(typeof engine().main, "function");
  assert.equal(typeof engine().execute, "function");
});
