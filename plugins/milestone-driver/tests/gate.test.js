"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { test } = require("node:test");

const { repoPool, isolateGit } = require("../../../tests/helpers/repo.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { support } = require("./engine/support.js");

isolateGit();
const { shimGit } = support();

const GATE = path.resolve(__dirname, "..", "scripts", "gate.js");
const { execute } = require(GATE);
const NODE = process.execPath;
const RUN = "milestone-6-gate";
const POSIX = { skip: process.platform === "win32" && "needs POSIX signals, a POSIX shell or a link" };
const MISSING_PROFILE = "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.";

const newRepo = repoPool();
const temp = tempPool();

// Every test command is this one file, started with the Node of this process.
const PROBE = `"use strict";
const fs = require("node:fs");
const [mode, a, b] = process.argv.slice(2);
const bump = (file) => {
  fs.appendFileSync(file, "x\\n");
  return fs.readFileSync(file, "utf8").split("\\n").length - 1;
};
if (mode === "exit") process.exitCode = Number(a);
else if (mode === "run") {
  console.log("run " + bump(a));
  process.exitCode = Number(fs.readFileSync(b, "utf8").trim());
} else if (mode === "noise") {
  console.log("OUT-NOISE");
  console.error("ERR-NOISE");
} else if (mode === "env") {
  fs.writeFileSync(a, JSON.stringify(Object.fromEntries(b.split(",").map((k) => [k, process.env[k] ?? null]))));
} else if (mode === "write") fs.writeFileSync(a, b);
else if (mode === "append") fs.appendFileSync(a, b);
else if (mode === "link") fs.symlinkSync(a, b);
else if (mode === "hold") {
  fs.writeFileSync(a, String(process.pid));
  setInterval(() => {}, 1000);
} else if (mode === "trap") {
  fs.writeFileSync(a, String(process.pid));
  process.on("SIGTERM", () => process.exit(0));
  setInterval(() => {}, 1000);
} else if (mode === "slow") {
  bump(a);
  setTimeout(() => {}, Number(b));
} else if (mode === "stdin") {
  process.stdin.resume();
  process.stdin.on("end", () => console.log("stdin-closed"));
} else if (mode === "where") {
  const { spawnSync } = require("node:child_process");
  const git = (...args) => spawnSync("git", args, { encoding: "utf8" }).stdout.trim();
  fs.appendFileSync(a, JSON.stringify({ gate: b, cwd: process.cwd(), head: git("rev-parse", "HEAD"), branch: git("symbolic-ref", "-q", "HEAD") }) + "\\n");
}
`;

const q = (p) => `"${p}"`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > end) throw new Error("waitFor timed out");
    await sleep(20);
  }
}

function world({ run = RUN } = {}) {
  const repo = newRepo();
  const root = repo.root;
  fs.mkdirSync(path.join(root, ".milestone-config"));
  fs.writeFileSync(path.join(root, "probe.js"), PROBE);
  fs.writeFileSync(path.join(root, "wrap.js"), `require(${JSON.stringify(GATE)}).main(process.argv.slice(2), { pollMs: 25 });\n`);
  repo.git(["checkout", "-b", run]);
  const w = {
    repo,
    root,
    run,
    git: (...args) => repo.git(args),
    file: (name) => path.join(root, name),
    folder: path.join(root, ".milestone-config", ".runtime", "driver", run.replaceAll("/", "-")),
  };
  profile(w, {});
  return w;
}

function profile(w, extra, base = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"] }) {
  fs.writeFileSync(path.join(w.root, ".milestone-config", "driver.json"), JSON.stringify({ ...base, ...extra }));
}

const cmd = (w, ...args) => [q(NODE), q(path.join(w.root, "probe.js")), ...args.map(q)].join(" ");
const counted = (w, name, code = 0) => {
  fs.writeFileSync(w.file(`code-${name}`), String(code));
  return cmd(w, "run", w.file(`c-${name}`), w.file(`code-${name}`));
};
const setCode = (w, name, code) => fs.writeFileSync(w.file(`code-${name}`), String(code));
const count = (w, name) => {
  try {
    return fs.readFileSync(w.file(`c-${name}`), "utf8").split("\n").length - 1;
  } catch {
    return 0;
  }
};

function commit(w, message, rel = "f.txt") {
  fs.writeFileSync(w.file(rel), `${Math.random()}\n`);
  w.git("add", rel);
  w.git("commit", ...message.flatMap((m) => ["-m", m]));
}

function issueFile(w, n, labels, body = "") {
  fs.mkdirSync(w.folder, { recursive: true });
  fs.writeFileSync(path.join(w.folder, `issue-${n}.md`), `# #${n} title\n\nLabels:${labels === "" ? "" : ` ${labels}`}\n\n## Body\n${body}\n\n## Comments\n`);
}

const gatesPath = (w) => path.join(w.folder, "gates.json");
const lockPath = (w) => path.join(w.folder, "gate.lock");
const readGates = (w) => JSON.parse(fs.readFileSync(gatesPath(w), "utf8"));
const seedLock = (w, text) => {
  fs.mkdirSync(w.folder, { recursive: true });
  fs.writeFileSync(lockPath(w), text);
};
const deadPid = () => spawnSync(NODE, ["--version"]).pid;

function gateRaw(w, argv, env = {}) {
  return spawnSync(NODE, [GATE, ...argv], { cwd: w.root, env: { ...w.repo.env, ...env }, encoding: "utf8", timeout: 40000 });
}
const gate = (w, rest = [], env = {}) => gateRaw(w, ["--run", w.run, "--repo", w.root, ...rest], env);

// The in-process call takes the options a test uses to shorten or watch the wait.
const inproc = (w, options = {}, rest = []) => execute(["--run", w.run, "--repo", w.root, ...rest], { pollMs: 5, ...options });

function start(w, { script = GATE, env = {}, rest = [] } = {}) {
  const child = spawn(NODE, [script, "--run", w.run, "--repo", w.root, ...rest], { cwd: w.root, env: { ...w.repo.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise((resolve) => child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr })));
  return { child, done };
}

function ok(r, status = 0) {
  assert.equal(r.status, status, r.stdout + r.stderr);
  assert.equal(r.stderr, "");
  const lines = r.stdout.split("\n");
  assert.equal(lines.length, 2, r.stdout);
  assert.equal(lines[1], "");
  return JSON.parse(lines[0]);
}

function refused(r, status, pattern) {
  assert.equal(r.status, status, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  const lines = r.stderr.split("\n");
  assert.equal(lines.length, 2, r.stderr);
  assert.equal(lines[1], "");
  assert.match(lines[0], pattern);
}

function untouched(w) {
  assert.ok(!fs.existsSync(gatesPath(w)), "gates.json was written");
}
function lockGone(w) {
  assert.ok(!fs.existsSync(lockPath(w)), "the lock is still there");
  assert.ok(!fs.existsSync(`${lockPath(w)}.replace`), "the replace file is still there");
}

const row = (name, status, exitCode) => ({ name, status, exitCode });
const summary = (out) => out.gates.map((g) => row(g.name, g.status, g.exitCode));

// ---- flags

test("a missing --run, an unknown flag, a repeated flag and a missing value each exit 2 with one line", async () => {
  const w = world();
  const cases = [
    [],
    ["--repo", w.root],
    ["--run"],
    ["--run", "--repo", w.root],
    ["--run", RUN, "--repo"],
    ["--run", RUN, "--run", RUN],
    ["--run", RUN, "--repo", w.root, "--repo", w.root],
    ["--run", RUN, "--bogus", "x"],
    ["--run", RUN, "extra"],
  ];
  for (const argv of cases) {
    refused(await execute(argv), 2, /./);
    assert.ok(!fs.existsSync(path.join(w.root, ".milestone-config", ".runtime")), `${argv.join(" ")} made the runtime folder`);
  }
});

test("--run must be a run branch name, because it becomes a path", async () => {
  const w = world();
  for (const bad of ["main", "../../evil", "milestone-6/../x", "issue/../x", "milestone-0-x", "milestone-6-A", "milestone-6-gate\n", "issue/7/x", ""]) {
    refused(await execute(["--run", bad, "--repo", w.root]), 2, /--run/);
  }
  assert.ok(!fs.existsSync(path.join(w.root, ".milestone-config", ".runtime")));
});

test("--repo must be the top folder of a work tree, and defaults to the working directory", () => {
  const w = world();
  const sub = w.file("sub");
  fs.mkdirSync(sub);
  refused(gateRaw(w, ["--run", RUN, "--repo", sub]), 2, /top folder/);
  refused(gateRaw(w, ["--run", RUN, "--repo", w.file("missing")]), 2, /does not exist/);
  const out = ok(gateRaw(w, [`--run=${RUN}`]));
  assert.equal(out.gates.length, 4);
});

test("a run branch with a slash gets the folder name with a dash", () => {
  const w = world({ run: "issue/115-gate" });
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(gate(w));
  assert.equal(w.folder, path.join(w.root, ".milestone-config", ".runtime", "driver", "issue-115-gate"));
  assert.ok(fs.existsSync(gatesPath(w)));
});

// ---- refusals

test("a dirty tracked file, another branch and a detached HEAD each print one line, exit 2 and write nothing", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  fs.appendFileSync(w.file("README.md"), "dirty\n");
  refused(gate(w), 2, /not clean/);
  untouched(w);
  lockGone(w);
  w.git("checkout", "--", "README.md");
  w.git("checkout", "-b", "other");
  refused(gate(w), 2, /not on/);
  w.git("checkout", "--detach");
  refused(gate(w), 2, /not on/);
  untouched(w);
  lockGone(w);
  assert.equal(count(w, "unit"), 0);
});

test("an untracked file does not make the tree dirty", () => {
  const w = world();
  fs.writeFileSync(w.file("scratch.txt"), "x\n");
  ok(gate(w));
});

test("an untracked file a unit command writes inside a submodule does not make the tree dirty", () => {
  const w = world();
  const inner = newRepo();
  w.git("-c", "protocol.file.allow=always", "submodule", "add", inner.root, "sub");
  w.git("commit", "-m", "add the submodule");
  profile(w, { unitTestCmd: cmd(w, "write", w.file(path.join("sub", "artifact.txt")), "built\n") });
  ok(gate(w));
  assert.ok(fs.existsSync(w.file(path.join("sub", "artifact.txt"))));
});

test("HEAD is judged by its full ref, so a tag with the run branch's name does not refuse it", () => {
  const w = world();
  w.git("tag", RUN);
  ok(gate(w));
});

test("a failed git call is a refusal", POSIX, () => {
  const w = world();
  for (const sub of ["status", "symbolic-ref"]) {
    const dir = shimGit("git", sub, { before: "exit 128" });
    refused(gate(w, [], { PATH: `${dir}${path.delimiter}${w.repo.env.PATH}` }), 2, /./);
    untouched(w);
    lockGone(w);
  }
});

test("the refusals are judged again after the wait for the lock", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  seedLock(w, `${process.pid}\n`);
  let r = await inproc(w, {
    onWait: () => {
      fs.appendFileSync(w.file("README.md"), "dirty\n");
      fs.rmSync(lockPath(w));
    },
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /not clean/);
  untouched(w);
  lockGone(w);
  w.git("checkout", "--", "README.md");
  seedLock(w, `${process.pid}\n`);
  r = await inproc(w, {
    onWait: () => {
      w.git("checkout", "-b", "other");
      fs.rmSync(lockPath(w));
    },
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /not on/);
  untouched(w);
  lockGone(w);
  assert.equal(count(w, "unit"), 0);
});

test("a missing or invalid driver.json exits 3 with read-config's message and writes nothing", () => {
  const w = world();
  fs.rmSync(path.join(w.root, ".milestone-config", "driver.json"));
  refused(gate(w), 3, new RegExp(`^${MISSING_PROFILE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  untouched(w);
  fs.writeFileSync(path.join(w.root, ".milestone-config", "driver.json"), "{ not json");
  refused(gate(w), 3, /^driver\.json: invalid JSON$/);
  untouched(w);
});

test("a tracked file in the runtime folder is a refusal", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(gate(w));
  w.git("add", "-f", path.relative(w.root, gatesPath(w)));
  w.git("commit", "-m", "track the run folder");
  refused(gate(w), 2, /tracked/);
  assert.equal(count(w, "unit"), 1);
});

// ---- gates

test("the unit, preflight and e2e gates run for a ui issue, and gates.json holds the tree and each result", () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  issueFile(w, 5, "bug, ui");
  profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: counted(w, "preflight"), e2eTestCmd: counted(w, "e2e") });
  const r = gate(w);
  const out = ok(r);
  assert.equal(out.tree, w.git("rev-parse", "HEAD^{tree}").trim());
  assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "pass", 0), row("e2e", "pass", 0), row("destination", "n/a", null)]);
  const p = JSON.parse(fs.readFileSync(w.file(".milestone-config/driver.json"), "utf8"));
  for (const g of out.gates.slice(0, 3)) {
    assert.equal(g.log, path.join(w.folder, `${g.name}.log`));
    assert.equal(g.command, p[{ unit: "unitTestCmd", preflight: "preflightCmd", e2e: "e2eTestCmd" }[g.name]]);
    assert.equal(fs.readFileSync(g.log, "utf8"), "run 1\n");
  }
  assert.equal(r.stdout, fs.readFileSync(gatesPath(w), "utf8"));
  assert.deepEqual(fs.readdirSync(w.folder).sort(), ["e2e.log", "gates.json", "issue-5.md", "preflight.log", "unit.log"]);
});

test("an unset command is n/a and not run, and a profile with none exits 0 with four n/a", () => {
  const w = world();
  const na = (name) => ({ name, command: null, status: "n/a", exitCode: null, log: null });
  assert.deepEqual(ok(gate(w)).gates, [na("unit"), na("preflight"), na("e2e"), na("destination")]);
  assert.deepEqual(fs.readdirSync(w.folder), ["gates.json"]);
  profile(w, { unitTestCmd: "", preflightCmd: "  ", e2eTestCmd: counted(w, "e2e") });
  assert.deepEqual(ok(gate(w)).gates, [na("unit"), na("preflight"), na("e2e"), na("destination")]);
  assert.equal(count(w, "e2e"), 0);
});

test("e2e is n/a when no folded issue carries ui", () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  issueFile(w, 5, "bug");
  profile(w, { unitTestCmd: counted(w, "unit"), e2eTestCmd: counted(w, "e2e") });
  const out = ok(gate(w));
  assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "n/a", null), row("e2e", "n/a", null), row("destination", "n/a", null)]);
  assert.equal(out.gates[2].command, null);
  assert.equal(count(w, "e2e"), 0);
});

// ---- the deferred e2e gate

const DEFERRED_E2E = { name: "e2e", command: null, status: "deferred", exitCode: null, log: null };
const finishPath = (w) => path.join(w.folder, "finish.json");
const finding = (extra = {}) => ({ id: "review-1", mustFix: true, state: "open", ...extra });
// finish.json of the run folder, for the tree of HEAD unless `tree` says another.
function writeFinish(w, findings, tree = w.git("rev-parse", "HEAD^{tree}").trim()) {
  fs.writeFileSync(finishPath(w), `${JSON.stringify({ commit: w.git("rev-parse", "HEAD").trim(), tree, round: 1, findings })}\n`);
}

// A ui issue 5 with every command counted.
function deferWorld() {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  issueFile(w, 5, "ui");
  profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: counted(w, "preflight"), e2eTestCmd: counted(w, "e2e") });
  return w;
}

test("an open must-fix finding on the tree defers e2e: no command, no log, the other gates run and the exit is 0", () => {
  const w = deferWorld();
  writeFinish(w, [finding(), finding({ id: "review-2", mustFix: false })]);
  const out = ok(gate(w));
  assert.deepEqual(out.gates[2], DEFERRED_E2E);
  assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "pass", 0), row("e2e", "deferred", null), row("destination", "n/a", null)]);
  assert.equal(count(w, "e2e"), 0);
  assert.equal(count(w, "unit"), 1);
  assert.equal(count(w, "preflight"), 1);
  assert.ok(!fs.existsSync(path.join(w.folder, "e2e.log")));
  assert.deepEqual(readGates(w).gates[2], DEFERRED_E2E);
  lockGone(w);
});

test("a finish.json for another tree, with only fixed findings or with only open findings that are not must-fix leaves e2e running", () => {
  const cases = {
    "another tree": (w) => writeFinish(w, [finding()], "0".repeat(40)),
    "only fixed findings": (w) => writeFinish(w, [finding({ state: "fixed" })]),
    "no must-fix finding": (w) => writeFinish(w, [finding({ mustFix: false })]),
    "no findings": (w) => writeFinish(w, []),
  };
  for (const [name, make] of Object.entries(cases)) {
    const w = deferWorld();
    make(w);
    const out = ok(gate(w));
    assert.deepEqual(summary(out)[2], row("e2e", "pass", 0), name);
    assert.equal(count(w, "e2e"), 1, name);
  }
});

test("a finish.json that is missing, unreadable, not JSON or not the shape of validFinish leaves e2e running", () => {
  const cases = {
    missing: () => {},
    "not JSON": (w) => fs.writeFileSync(finishPath(w), "{ nope"),
    "an array": (w) => fs.writeFileSync(finishPath(w), "[]"),
    "no findings array": (w) => fs.writeFileSync(finishPath(w), JSON.stringify({ commit: "a", tree: w.git("rev-parse", "HEAD^{tree}").trim() })),
    "a finding with an unknown state": (w) => writeFinish(w, [finding({ state: "parked" })]),
    "a finding with no mustFix flag": (w) => writeFinish(w, [{ id: "review-1", state: "open" }]),
    "a folder at its name": (w) => fs.mkdirSync(finishPath(w)),
  };
  for (const [name, make] of Object.entries(cases)) {
    const w = deferWorld();
    make(w);
    const out = ok(gate(w));
    assert.deepEqual(summary(out)[2], row("e2e", "pass", 0), name);
    assert.equal(count(w, "e2e"), 1, name);
  }
});

// The run folder refuses any link before the gate reads a file, so a link at finish.json never defers e2e.
test("a finish.json that is a link is refused with no gate started, and defers nothing", POSIX, () => {
  const w = deferWorld();
  writeFinish(w, [finding()]);
  const copy = w.file("finish-copy.json");
  fs.renameSync(finishPath(w), copy);
  fs.symlinkSync(copy, finishPath(w));
  refused(gate(w), 2, /must not be a link/);
  assert.equal(count(w, "e2e"), 0);
  untouched(w);
});

test("an e2e gate that is n/a stays n/a under an open must-fix finding, with no e2eTestCmd or with no folded ui issue", () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  issueFile(w, 5, "ui");
  profile(w, { unitTestCmd: counted(w, "unit") });
  writeFinish(w, [finding()]);
  assert.deepEqual(ok(gate(w)).gates[2], na("e2e"));
  const v = world();
  commit(v, ["feat", "Issue: #5"]);
  issueFile(v, 5, "bug");
  profile(v, { unitTestCmd: counted(v, "unit"), e2eTestCmd: counted(v, "e2e") });
  writeFinish(v, [finding()]);
  assert.deepEqual(ok(gate(v)).gates[2], na("e2e"));
  assert.equal(count(v, "e2e"), 0);
});

test("a pass of e2e that gates.json holds for the tree and command is kept under an open must-fix finding", () => {
  const w = deferWorld();
  assert.deepEqual(summary(ok(gate(w)))[2], row("e2e", "pass", 0));
  writeFinish(w, [finding()]);
  const out = ok(gate(w));
  assert.deepEqual(summary(out)[2], row("e2e", "pass", 0));
  assert.equal(count(w, "e2e"), 1);
});

test("a deferred entry is never reused: the next gate on the tree runs e2e once the must-fix finding is fixed, and reuses the green gates", () => {
  const w = deferWorld();
  writeFinish(w, [finding()]);
  assert.deepEqual(ok(gate(w)).gates[2], DEFERRED_E2E);
  writeFinish(w, [finding({ state: "fixed" })]);
  const out = ok(gate(w));
  assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "pass", 0), row("e2e", "pass", 0), row("destination", "n/a", null)]);
  assert.equal(count(w, "e2e"), 1);
  // The deferred gates.json was read as valid, so the green gates beside it were reused.
  assert.equal(count(w, "unit"), 1);
  assert.equal(count(w, "preflight"), 1);
  assert.ok(fs.existsSync(path.join(w.folder, "e2e.log")));
});

test("a deferred e2e is no fail: a failed unit gate is the exit 1, gates.json holds both, and no e2e command starts", () => {
  const w = deferWorld();
  setCode(w, "unit", 3);
  writeFinish(w, [finding()]);
  const out = ok(gate(w), 1);
  assert.deepEqual(summary(out), [row("unit", "fail", 3), row("preflight", "pass", 0), row("e2e", "deferred", null), row("destination", "n/a", null)]);
  assert.deepEqual(readGates(w).gates.map((g) => g.status), ["fail", "pass", "deferred", "n/a"]);
  assert.equal(count(w, "e2e"), 0);
});

test("a deferred e2e does not wait on a destination gate, which runs as before", () => {
  const w = destWorld();
  issueFile(w, 7, "ui");
  profile(w, { testDestinations: { Tablet: { cmd: TABLET } }, e2eTestCmd: counted(w, "e2e") });
  writeFinish(w, [finding()]);
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(out.gates[2], DEFERRED_E2E);
  assert.deepEqual(summary(out)[3], row("destination", "pass", 0));
  assert.equal(count(w, "e2e"), 0);
  assert.equal(ran(w).length, 1);
});

// ---- a light run

const writeOptions = (w, value) => fs.writeFileSync(path.join(w.folder, "options.json"), typeof value === "string" ? value : JSON.stringify(value));
const LIGHT = { light: true, until: "merge", keepOpen: false, reason: "a small change" };

test("a light run starts no e2eTestCmd for a ui issue, writes no e2e.log and records e2e as n/a", () => {
  const w = deferWorld();
  writeOptions(w, LIGHT);
  const out = ok(gate(w));
  assert.deepEqual(out.gates[2], na("e2e"));
  assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "pass", 0), row("e2e", "n/a", null), row("destination", "n/a", null)]);
  assert.equal(count(w, "e2e"), 0);
  assert.ok(!fs.existsSync(path.join(w.folder, "e2e.log")));
  assert.deepEqual(readGates(w).gates[2], na("e2e"));
});

test("a light run still runs unit, preflight and the destination gate, and a failure of any of them is a fail with exit 1", () => {
  for (const failing of ["unit", "preflight", "tablet"]) {
    const w = destWorld();
    issueFile(w, 7, "ui");
    profile(w, { testDestinations: { Tablet: { cmd: TABLET } }, unitTestCmd: counted(w, "unit"), preflightCmd: counted(w, "preflight"), e2eTestCmd: counted(w, "e2e") });
    writeOptions(w, LIGHT);
    setExit(w, failing, 1);
    const out = ok(gate(w, [], withNode), 1);
    const want = (name, key) => row(name, key === failing ? "fail" : "pass", key === failing ? 1 : 0);
    assert.deepEqual(summary(out), [want("unit", "unit"), want("preflight", "preflight"), row("e2e", "n/a", null), want("destination", "tablet")], failing);
    assert.equal(count(w, "unit"), 1, failing);
    assert.equal(count(w, "preflight"), 1, failing);
    assert.equal(count(w, "e2e"), 0, failing);
    assert.equal(ran(w).length, 1, failing);
  }
});

test("a light run with an open must-fix finding on the tree records e2e as n/a, not deferred", () => {
  const w = deferWorld();
  writeOptions(w, LIGHT);
  writeFinish(w, [finding()]);
  assert.deepEqual(ok(gate(w)).gates[2], na("e2e"));
  assert.equal(count(w, "e2e"), 0);
});

test("a light run records an e2e pass held for the tree as n/a, and a later call that is not light runs e2eTestCmd", () => {
  const w = deferWorld();
  assert.deepEqual(summary(ok(gate(w)))[2], row("e2e", "pass", 0));
  writeOptions(w, LIGHT);
  assert.deepEqual(ok(gate(w)).gates[2], na("e2e"));
  assert.equal(count(w, "e2e"), 1);
  writeOptions(w, { ...LIGHT, light: false });
  assert.deepEqual(summary(ok(gate(w)))[2], row("e2e", "pass", 0));
  assert.equal(count(w, "e2e"), 2);
  assert.equal(count(w, "unit"), 1);
});

test("an options.json that is missing, not JSON or holds no boolean true at light leaves every gate as it was", () => {
  const cases = {
    missing: () => {},
    "light false": (w) => writeOptions(w, { ...LIGHT, light: false }),
    "light as a string": (w) => writeOptions(w, { ...LIGHT, light: "true" }),
    "light as a number": (w) => writeOptions(w, { ...LIGHT, light: 1 }),
    "no light key": (w) => writeOptions(w, { until: "pr" }),
    "not JSON": (w) => writeOptions(w, "{ nope"),
    "an array": (w) => writeOptions(w, "[true]"),
    "a bare true": (w) => writeOptions(w, "true"),
    "a folder at its name": (w) => fs.mkdirSync(path.join(w.folder, "options.json")),
  };
  for (const [name, make] of Object.entries(cases)) {
    const w = deferWorld();
    make(w);
    const out = ok(gate(w));
    assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "pass", 0), row("e2e", "pass", 0), row("destination", "n/a", null)], name);
    assert.equal(count(w, "e2e"), 1, name);
  }
});

test("a non-zero exit is a fail with its code and log, the other gates still run and the exit is 1", () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  issueFile(w, 5, "ui");
  profile(w, { unitTestCmd: cmd(w, "exit", "3"), preflightCmd: counted(w, "preflight"), e2eTestCmd: counted(w, "e2e") });
  const out = ok(gate(w), 1);
  assert.deepEqual(summary(out), [row("unit", "fail", 3), row("preflight", "pass", 0), row("e2e", "pass", 0), row("destination", "n/a", null)]);
  assert.ok(fs.existsSync(out.gates[0].log));
  assert.equal(count(w, "preflight"), 1);
  assert.equal(count(w, "e2e"), 1);
  lockGone(w);
});

test("a shell that does not exist is a fail with no exit code, and the next gate still runs", async () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "exit", "0"), preflightCmd: cmd(w, "exit", "0") });
  const r = await inproc(w, { shell: path.join(temp("gate-no-shell-"), "no-such-shell") });
  const out = ok(r, 1);
  assert.deepEqual(summary(out), [row("unit", "fail", null), row("preflight", "fail", null), row("e2e", "n/a", null), row("destination", "n/a", null)]);
  lockGone(w);
});

test("a command that ends on a signal is a fail with no exit code, and the next gate runs", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: "kill -9 $$", preflightCmd: counted(w, "preflight") });
  const out = ok(gate(w), 1);
  assert.deepEqual(summary(out), [row("unit", "fail", null), row("preflight", "pass", 0), row("e2e", "n/a", null), row("destination", "n/a", null)]);
});

test("a missing program is the shell's 127, a fail", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: "no-such-program-for-the-gate-test" });
  assert.deepEqual(summary(ok(gate(w), 1)).slice(0, 1), [row("unit", "fail", 127)]);
});

test("the commands' output goes to the logs alone, and their stdin is closed", { timeout: 30000 }, async () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "noise"), preflightCmd: cmd(w, "stdin") });
  const { done } = start(w);
  const r = await done;
  const out = ok(r);
  assert.equal(fs.readFileSync(out.gates[0].log, "utf8").replace(/\r/g, ""), "OUT-NOISE\nERR-NOISE\n");
  assert.equal(fs.readFileSync(out.gates[1].log, "utf8").trim(), "stdin-closed");
});

// ---- reuse

test("a green gate is reused for its tree, a red one is run again, and each gate is judged alone", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit", 1), preflightCmd: counted(w, "preflight") });
  const first = ok(gate(w), 1);
  assert.equal(first.gates[0].status, "fail");
  const preflightLog = fs.readFileSync(first.gates[1].log, "utf8");
  setCode(w, "unit", 0);
  const second = ok(gate(w));
  assert.equal(count(w, "unit"), 2);
  assert.equal(count(w, "preflight"), 1);
  assert.deepEqual(second.gates[1], first.gates[1]);
  assert.equal(fs.readFileSync(second.gates[1].log, "utf8"), preflightLog);
  assert.equal(fs.readFileSync(second.gates[0].log, "utf8"), "run 2\n");
  const bytes = fs.readFileSync(gatesPath(w), "utf8");
  const third = ok(gate(w));
  assert.deepEqual(third, second);
  assert.equal(fs.readFileSync(gatesPath(w), "utf8"), bytes);
  assert.equal(count(w, "unit"), 2);
  assert.equal(count(w, "preflight"), 1);
});

test("a changed tree and a changed command run the gate again", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: counted(w, "preflight") });
  ok(gate(w));
  commit(w, ["change"]);
  ok(gate(w));
  assert.equal(count(w, "unit"), 2);
  assert.equal(count(w, "preflight"), 2);
  profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: `${counted(w, "preflight")} "again"` });
  ok(gate(w));
  assert.equal(count(w, "unit"), 2);
  assert.equal(count(w, "preflight"), 3);
});

test("a previous gates.json that is not exactly the shape counts as no file", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(gate(w));
  const good = readGates(w);
  const mutations = {
    "tree not hex": (g) => (g.tree = "z".repeat(40)),
    "three entries, as 2.2.2 wrote them": (g) => g.gates.pop(),
    "five entries": (g) => g.gates.push({ ...g.gates[0] }),
    "names out of order": (g) => g.gates.reverse(),
    "unit exit code 1 under pass": (g) => (g.gates[0].exitCode = 1),
    "unit command a number": (g) => (g.gates[0].command = 5),
    "preflight status": (g) => (g.gates[1].status = "bogus"),
    "e2e log a number": (g) => (g.gates[2].log = 5),
    "e2e exit code a string": (g) => (g.gates[2].exitCode = "x"),
    "destination status": (g) => (g.gates[3].status = "bogus"),
    "destination command a number": (g) => (g.gates[3].command = 5),
    "destination log a number": (g) => (g.gates[3].log = 5),
    "destination exit code a string": (g) => (g.gates[3].exitCode = "x"),
    "destination named otherwise": (g) => (g.gates[3].name = "e2e"),
    "gates not a list": (g) => (g.gates = {}),
  };
  let runs = 1;
  for (const [name, mutate] of Object.entries(mutations)) {
    const copy = structuredClone(good);
    mutate(copy);
    fs.writeFileSync(gatesPath(w), JSON.stringify(Array.isArray(copy) ? [1] : copy));
    ok(await inproc(w));
    assert.equal(count(w, "unit"), ++runs, name);
  }
  fs.writeFileSync(gatesPath(w), "not json");
  ok(await inproc(w));
  assert.equal(count(w, "unit"), ++runs);
  ok(await inproc(w));
  assert.equal(count(w, "unit"), runs);
});

// ---- folded issues and the ui label

test("the ui label is the whole token of the first Labels line before the body", async () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  profile(w, { e2eTestCmd: counted(w, "e2e") });
  const cases = [
    ["Labels: ui", true],
    ["Labels: UI", true],
    ["Labels: bug, Ui", true],
    ["Labels: bug, ui", true],
    ["Labels: ui-polish, bug", false],
    ["Labels: bug,ui", false],
    ["Labels:", false],
  ];
  fs.mkdirSync(w.folder, { recursive: true });
  const file = path.join(w.folder, "issue-5.md");
  const write = (head, body = "") => fs.writeFileSync(file, `# #5 title\n\n${head}\n\n## Body\n${body}\n\n## Comments\n`);
  let runs = 0;
  // A new tree each time, so a green e2e of the last case is not reused.
  const expect = async (isUi, name) => {
    commit(w, ["tick"], "tick.txt");
    const out = ok(await inproc(w));
    if (isUi) runs++;
    assert.equal(out.gates[2].status, isUi ? "pass" : "n/a", name);
    assert.equal(count(w, "e2e"), runs, name);
  };
  for (const [head, isUi] of cases) {
    write(head);
    await expect(isUi, head);
  }
  write("Labels: bug", "Labels: ui\n");
  await expect(false, "a Labels line in the body");
  fs.writeFileSync(file, "# #5 title\n\nLabels: bug\n\nLabels: ui\n\n## Body\n\n\n## Comments\n");
  await expect(false, "only the first Labels line");
  // A file that cannot be read for its label counts as ui, so e2e is not skipped on a guess.
  fs.rmSync(file);
  await expect(true, "no file");
  fs.mkdirSync(file);
  await expect(true, "a folder");
  fs.rmdirSync(file);
  fs.writeFileSync(file, "# #5 title\n\n## Body\n\n\n## Comments\n");
  await expect(true, "no Labels line above the body");
  fs.writeFileSync(file, "# #5 title\n\nLabels: bug\n\n## Body\n\n\n## Comments\n");
  fs.chmodSync(file, 0o000);
  let readable = true;
  try {
    fs.readFileSync(file);
  } catch {
    readable = false;
  }
  if (!readable) await expect(true, "cannot be read");
  fs.chmodSync(file, 0o644);
});

// runtimeDir refuses a link that is there when the call starts, so the link appears during the wait for the lock.
test("an issue file that became a link counts as ui", POSIX, async () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  profile(w, { e2eTestCmd: counted(w, "e2e") });
  fs.writeFileSync(w.file("real.md"), "# #5 t\n\nLabels: ui\n\n## Body\n\n");
  seedLock(w, `${process.pid}\n`);
  const r = await inproc(w, {
    onWait: () => {
      fs.symlinkSync(w.file("real.md"), path.join(w.folder, "issue-5.md"));
      fs.rmSync(lockPath(w));
    },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).gates[2].status, "pass");
  assert.equal(count(w, "e2e"), 1);
});

test("only whole trailer lines of commits above origin/<integrationBranch> fold an issue", () => {
  const w = world();
  profile(w, { e2eTestCmd: counted(w, "e2e") });
  issueFile(w, 5, "ui");
  issueFile(w, 9, "ui");
  issueFile(w, 55, "bug");
  commit(w, ["old", "Issue: #9"]);
  w.git("push", "origin", `${RUN}:main`);
  commit(w, ["see Issue: #5 in the text"]);
  commit(w, ["other", "Issue: #55"]);
  assert.equal(ok(gate(w)).gates[2].status, "n/a");
  commit(w, ["new", "Issue: #5"]);
  assert.equal(ok(gate(w)).gates[2].status, "pass");
  assert.equal(count(w, "e2e"), 1);
});

test("a missing origin/<integrationBranch> is a refusal when e2e needs the range", () => {
  const w = world();
  profile(w, { integrationBranch: "nope", e2eTestCmd: counted(w, "e2e") });
  refused(gate(w), 2, /origin\/nope/);
  untouched(w);
  lockGone(w);
  profile(w, { integrationBranch: "nope" });
  ok(gate(w));
});

// ---- a gate that leaves the repo changed

// The first call records a green gates.json; the second runs `at` with a command that changes the repo, and must refuse, name the gate, run no later gate and leave the file as it was.
function changing(title, at, make) {
  test(title, () => {
    const w = world();
    commit(w, ["feat", "Issue: #5"]);
    issueFile(w, 5, "ui");
    const set = (hit) =>
      profile(w, {
        unitTestCmd: hit === "unit" ? make(w) : counted(w, "unit"),
        preflightCmd: hit === "preflight" ? make(w) : counted(w, "preflight"),
        e2eTestCmd: counted(w, "e2e"),
      });
    set(null);
    ok(gate(w));
    const before = fs.readFileSync(gatesPath(w), "utf8");
    commit(w, ["next"], "next.txt");
    set(at);
    refused(gate(w), 2, new RegExp(`the ${at} gate`));
    assert.equal(fs.readFileSync(gatesPath(w), "utf8"), before);
    assert.equal(count(w, "e2e"), 1);
    assert.equal(count(w, at === "unit" ? "preflight" : "unit"), at === "unit" ? 1 : 2);
    lockGone(w);
  });
}

changing("a gate that changes a tracked file is a refusal that names it", "preflight", (w) => cmd(w, "append", w.file("README.md"), "x"));
changing("a gate that commits is a refusal that names it", "unit", (w) => `${cmd(w, "write", w.file("f2.txt"), "x")} && git add f2.txt && git -c commit.gpgsign=false commit -m c`);
changing("a gate that switches the branch is a refusal that names it", "unit", () => "git checkout -b other-branch");

test("a gate that writes an untracked or an ignored file passes", () => {
  const w = world();
  profile(w, {
    unitTestCmd: cmd(w, "write", w.file("made.txt"), "x"),
    preflightCmd: cmd(w, "write", path.join(w.root, ".milestone-config", ".runtime", "ignored.txt"), "x"),
  });
  assert.deepEqual(summary(ok(gate(w))).slice(0, 2), [row("unit", "pass", 0), row("preflight", "pass", 0)]);
});

test("the tree is judged once more before gates.json is written", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(await inproc(w));
  const before = fs.readFileSync(gatesPath(w), "utf8");
  const r = await inproc(w, { beforeWrite: () => fs.appendFileSync(w.file("README.md"), "dirty\n") });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /before gates\.json was written/);
  assert.equal(fs.readFileSync(gatesPath(w), "utf8"), before);
  lockGone(w);
});

test("the profile is read again after the lock, and only that reading decides the commands", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "old") });
  seedLock(w, `${process.pid}\n`);
  let next;
  const r = await inproc(w, {
    onWait: () => {
      next = counted(w, "new");
      profile(w, { unitTestCmd: next });
      w.git("add", ".milestone-config/driver.json");
      w.git("commit", "-m", "new profile");
      fs.rmSync(lockPath(w));
    },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(count(w, "old"), 0);
  assert.equal(count(w, "new"), 1);
  assert.equal(JSON.parse(r.stdout).gates[0].command, next);
});

// ---- the github-ci sentinel

const na = (name) => ({ name, command: null, status: "n/a", exitCode: null, log: null });

// A program named github-ci on PATH that leaves a mark when it runs.
function stub(w, mark) {
  const dir = temp("gate-github-ci-");
  fs.writeFileSync(path.join(dir, "github-ci"), `#!/bin/sh\necho ran >> '${mark}'\n`, { mode: 0o755 });
  return { PATH: `${dir}${path.delimiter}${w.repo.env.PATH}` };
}

test("a preflightCmd of exactly github-ci, trimmed, is n/a and has no log", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  for (const value of ["github-ci", " github-ci ", "\tgithub-ci\n"]) {
    profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: value });
    const out = ok(gate(w));
    assert.deepEqual(out.gates[1], na("preflight"), JSON.stringify(value));
    assert.equal(out.gates[0].status, "pass");
    assert.ok(!fs.existsSync(path.join(w.folder, "preflight.log")));
  }
});

test("nothing is executed for the sentinel", POSIX, () => {
  const w = world();
  const mark = w.file("mark.txt");
  profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: "github-ci" });
  assert.deepEqual(ok(gate(w, [], stub(w, mark))).gates[1], na("preflight"));
  assert.ok(!fs.existsSync(mark));
});

test("a green preflight entry made from another command is not kept when the key becomes the sentinel", () => {
  const w = world();
  profile(w, { preflightCmd: counted(w, "preflight") });
  assert.equal(ok(gate(w)).gates[1].status, "pass");
  profile(w, { preflightCmd: "github-ci" });
  assert.deepEqual(ok(gate(w)).gates[1], na("preflight"));
  assert.deepEqual(readGates(w).gates[1], na("preflight"));
  assert.equal(count(w, "preflight"), 1);
});

test("only preflightCmd and only the exact spelling are the sentinel: the others run as commands", () => {
  const w = world();
  profile(w, { unitTestCmd: "github-ci", preflightCmd: "GitHub-CI" });
  const out = ok(gate(w), 1);
  assert.deepEqual(
    out.gates.slice(0, 2).map((g) => [g.name, g.command, g.status]),
    [["unit", "github-ci", "fail"], ["preflight", "GitHub-CI", "fail"]],
  );
  assert.ok(out.gates[0].log !== null && out.gates[1].log !== null);
});

test("unitTestCmd github-ci runs the program of that name", POSIX, () => {
  const w = world();
  const mark = w.file("mark.txt");
  profile(w, { unitTestCmd: "github-ci" });
  const out = ok(gate(w, [], stub(w, mark)));
  assert.deepEqual(summary(out).slice(0, 1), [row("unit", "pass", 0)]);
  assert.ok(fs.existsSync(mark));
});

// ---- environment

test("e2eEnv reaches the e2e command alone, and no git variable reaches any command", () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  issueFile(w, 5, "ui");
  const names = "PROBE_E2E,GIT_INDEX_FILE,GIT_DIR,GIT_WORK_TREE,GIT_LITERAL_PATHSPECS,OTHER_VAR";
  profile(w, {
    e2eEnv: { PROBE_E2E: "yes" },
    unitTestCmd: cmd(w, "env", w.file("env-unit"), names),
    preflightCmd: cmd(w, "env", w.file("env-preflight"), names),
    e2eTestCmd: cmd(w, "env", w.file("env-e2e"), names),
  });
  const bogus = path.join(w.root, "no-such");
  const env = { GIT_INDEX_FILE: bogus, GIT_DIR: bogus, GIT_WORK_TREE: bogus, GIT_LITERAL_PATHSPECS: "1", OTHER_VAR: "kept" };
  ok(gate(w, [], env));
  const seen = (name) => JSON.parse(fs.readFileSync(w.file(`env-${name}`), "utf8"));
  const base = { GIT_INDEX_FILE: null, GIT_DIR: null, GIT_WORK_TREE: null, GIT_LITERAL_PATHSPECS: null, OTHER_VAR: "kept" };
  assert.deepEqual(seen("unit"), { PROBE_E2E: null, ...base });
  assert.deepEqual(seen("preflight"), { PROBE_E2E: null, ...base });
  assert.deepEqual(seen("e2e"), { PROBE_E2E: "yes", ...base });
});

// ---- the destination gate

const TABLET = "node tools/run-tests.js tablet";
const DESKTOP = "node tools/run-tests.js desktop";
const KEEPS = "UiTests/SheetTests/testKeepsFocus";
const STAYS = "UiTests/SheetTests/testStaysOpen";
const NA_DESTINATION = { name: "destination", command: null, status: "n/a", exitCode: null, log: null };
const UNUSABLE = /destinations\.json is not a readable record of runs/;
// The destination command of every test here: it records what it sees in record.log of its working folder, prints one line and exits with the number in code-<name>, or kills itself when that file says signal.
const DEST_RUNNER = `"use strict";
const fs = require("node:fs");
const [dest] = process.argv.slice(2);
fs.appendFileSync("record.log", JSON.stringify({ dest, tests: process.env.MILESTONE_TESTS ?? null, destination: process.env.MILESTONE_DESTINATION ?? null, cwd: process.cwd() }) + "\\n");
console.log("output of " + dest);
const code = fs.existsSync("code-" + dest) ? fs.readFileSync("code-" + dest, "utf8").trim() : "0";
if (code === "signal") process.kill(process.pid, "SIGKILL");
process.exitCode = Number(code);
`;
const withNode = { PATH: `${path.dirname(NODE)}${path.delimiter}${process.env.PATH}` };

const attempt = (issue, destination, tests, extra = {}) => ({ issue, destination, phase: "build-1", tests, status: "pass", exitCode: 0, log: `destination-${issue}-1.log`, ...extra });
const destLog = (w) => path.join(w.folder, "destination.log");
const ran = (w) => {
  try {
    return fs.readFileSync(w.file("record.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const recordRuns = (w, runs) => {
  fs.mkdirSync(w.folder, { recursive: true });
  fs.writeFileSync(path.join(w.folder, "destinations.json"), typeof runs === "string" ? runs : JSON.stringify({ runs }));
};
const setExit = (w, name, code) => fs.writeFileSync(w.file(`code-${name}`), String(code));
const logText = (file) => fs.readFileSync(file, "utf8").replace(/\r/g, "");

function destWorld({ destinations = { Tablet: { cmd: TABLET } }, runs = [attempt(7, "Tablet", [STAYS, KEEPS])], issues = [7], run = RUN } = {}) {
  const w = world({ run });
  fs.mkdirSync(w.file("tools"));
  fs.writeFileSync(w.file(path.join("tools", "run-tests.js")), DEST_RUNNER);
  for (const n of issues) commit(w, ["feat", `Issue: #${n}`]);
  profile(w, destinations === null ? {} : { testDestinations: destinations });
  if (runs !== null) recordRuns(w, runs);
  return w;
}

test("the destination gate runs the command once with the recorded selectors, and gates.json holds four gates", () => {
  const w = destWorld();
  const r = gate(w, [], withNode);
  const out = ok(r);
  assert.deepEqual(
    out.gates.map((g) => g.name),
    ["unit", "preflight", "e2e", "destination"],
  );
  const text = '[["Tablet","node tools/run-tests.js tablet",["UiTests/SheetTests/testKeepsFocus","UiTests/SheetTests/testStaysOpen"]]]';
  assert.deepEqual(out.gates[3], { name: "destination", command: text, status: "pass", exitCode: 0, log: destLog(w) });
  const seen = ran(w);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].tests, `${KEEPS} ${STAYS}`);
  assert.equal(seen[0].destination, "Tablet");
  assert.equal(fs.realpathSync(seen[0].cwd), fs.realpathSync(w.root));
  assert.equal(logText(destLog(w)), "Tablet\noutput of tablet\n");
  assert.equal(r.stdout, fs.readFileSync(gatesPath(w), "utf8"));
});

test("the selectors are those of the newest entry of each folded issue, and an unfolded issue or an unknown name adds none", () => {
  const w = destWorld({
    issues: [7, 9],
    runs: [
      attempt(7, "Tablet", [STAYS]),
      attempt(8, "Tablet", [STAYS]),
      attempt(9, "Tablet", [KEEPS], { status: "fail", exitCode: 1 }),
      attempt(7, "Phone", [STAYS]),
      attempt(7, "Tablet", [KEEPS], { status: "timeout", exitCode: 1 }),
    ],
  });
  const out = ok(gate(w, [], withNode));
  assert.equal(out.gates[3].command, JSON.stringify([["Tablet", TABLET, [KEEPS]]]));
  assert.deepEqual(
    ran(w).map((x) => x.tests),
    [KEEPS],
  );
});

test("a newest entry that is a rerun leaves the gate on the selectors of the newest full run of the issue", () => {
  const w = destWorld({
    runs: [
      attempt(7, "Tablet", [KEEPS]),
      attempt(7, "Tablet", [STAYS, KEEPS], { status: "fail", exitCode: 1 }),
      attempt(7, "Tablet", [KEEPS], { rerun: true }),
    ],
  });
  const out = ok(gate(w, [], withNode));
  assert.equal(out.gates[3].command, JSON.stringify([["Tablet", TABLET, [KEEPS, STAYS]]]));
  assert.deepEqual(
    ran(w).map((x) => x.tests),
    [`${KEEPS} ${STAYS}`],
  );
  recordRuns(w, [attempt(7, "Tablet", [KEEPS], { rerun: false })]);
  refused(gate(w, [], withNode), 2, UNUSABLE);
});

test("a folded issue whose newest entry with no rerun key is deferred has its selectors in MILESTONE_TESTS", () => {
  const w = destWorld({
    runs: [
      attempt(7, "Tablet", [KEEPS]),
      attempt(7, "Tablet", [STAYS, KEEPS], { status: "deferred", exitCode: null, log: "" }),
      attempt(7, "Tablet", [KEEPS], { rerun: true }),
    ],
  });
  assert.equal(ok(gate(w, [], withNode)).gates[3].status, "pass");
  assert.deepEqual(
    ran(w).map((x) => x.tests),
    [`${KEEPS} ${STAYS}`],
  );
});

const TEMPORARY = "UiTests/SheetTests/testTemporaryProbe";
const diagnosis = (issue, destination, tests, extra = {}) => attempt(issue, destination, tests, { phase: "diagnose-build-1", ...extra });

test("a newer diagnose run leaves the gate on the tests of the build or fix full run, whatever the status of either", () => {
  const failed = { status: "fail", exitCode: 1 };
  const cases = [
    [{ phase: "build-1" }, {}],
    [{ phase: "build-1", ...failed }, {}],
    [{ phase: "fix-1" }, failed],
    [{ phase: "fix-1", ...failed }, { phase: "diagnose-fix-1", ...failed }],
  ];
  for (const [full, later] of cases) {
    const w = destWorld({ runs: [attempt(7, "Tablet", [STAYS], full), diagnosis(7, "Tablet", [STAYS, TEMPORARY], later)] });
    ok(gate(w, [], withNode));
    assert.deepEqual(
      ran(w).map((x) => x.tests),
      [STAYS],
      JSON.stringify([full, later]),
    );
  }
});

test("a deferred entry followed by a newer diagnose run keeps its tests in MILESTONE_TESTS", () => {
  const w = destWorld({
    runs: [attempt(7, "Tablet", [STAYS, KEEPS], { status: "deferred", exitCode: null, log: "" }), diagnosis(7, "Tablet", [TEMPORARY])],
  });
  ok(gate(w, [], withNode));
  assert.deepEqual(
    ran(w).map((x) => x.tests),
    [`${KEEPS} ${STAYS}`],
  );
});

test("an issue with diagnose runs alone gives the gate no selector, so its destination starts no command and the gate is n/a when no destination has one", () => {
  const destinations = { Tablet: { cmd: TABLET }, Desktop: { cmd: DESKTOP } };
  const only = [diagnosis(7, "Tablet", [TEMPORARY]), diagnosis(7, "Desktop", [TEMPORARY], { phase: "diagnose-fix-1" })];
  const w = destWorld({ destinations, issues: [7, 9], runs: only });
  assert.deepEqual(ok(gate(w, [], withNode)).gates[3], NA_DESTINATION);
  assert.deepEqual(ran(w), []);
  recordRuns(w, [...only, attempt(9, "Desktop", [STAYS])]);
  assert.equal(ok(gate(w, [], withNode)).gates[3].command, JSON.stringify([["Desktop", DESKTOP, [STAYS]]]));
  assert.deepEqual(
    ran(w).map((x) => x.destination),
    ["Desktop"],
  );
});

test("the selectors of several issues are joined sorted and without repeats", () => {
  const w = destWorld({ issues: [7, 9], runs: [attempt(9, "Tablet", [KEEPS]), attempt(7, "Tablet", [STAYS, KEEPS, STAYS])] });
  const out = ok(gate(w, [], withNode));
  assert.equal(out.gates[3].command, JSON.stringify([["Tablet", TABLET, [KEEPS, STAYS]]]));
  assert.equal(ran(w)[0].tests, `${KEEPS} ${STAYS}`);
});

test("a destination with no selector is skipped, and destination.log names each destination that ran in profile order", () => {
  const destinations = { Tablet: { cmd: TABLET }, Desktop: { cmd: DESKTOP } };
  const w = destWorld({ destinations, runs: [attempt(7, "Desktop", [STAYS])] });
  const out = ok(gate(w, [], withNode));
  assert.equal(out.gates[3].command, JSON.stringify([["Desktop", DESKTOP, [STAYS]]]));
  assert.deepEqual(
    ran(w).map((x) => x.destination),
    ["Desktop"],
  );
  assert.equal(logText(destLog(w)), "Desktop\noutput of desktop\n");
  recordRuns(w, [attempt(7, "Desktop", [STAYS]), attempt(7, "Tablet", [KEEPS])]);
  const both = ok(gate(w, [], withNode));
  assert.equal(both.gates[3].command, JSON.stringify([["Tablet", TABLET, [KEEPS]], ["Desktop", DESKTOP, [STAYS]]]));
  assert.equal(logText(destLog(w)), "Tablet\noutput of tablet\nDesktop\noutput of desktop\n");
});

test("the name of a destination stands on its own line after output with no final newline", () => {
  const silent = 'node -e "process.stdout.write(\'no newline\')"';
  const w = destWorld({ destinations: { Tablet: { cmd: silent }, Desktop: { cmd: silent } }, runs: [attempt(7, "Tablet", [KEEPS]), attempt(7, "Desktop", [STAYS])] });
  ok(gate(w, [], withNode));
  assert.equal(logText(destLog(w)), "Tablet\nno newline\nDesktop\nno newline");
});

test("every destination runs after one fails, and the gate is fail with the first non-zero code and exit 1", () => {
  const destinations = { Tablet: { cmd: TABLET }, Desktop: { cmd: DESKTOP } };
  const w = destWorld({ destinations, runs: [attempt(7, "Desktop", [STAYS]), attempt(7, "Tablet", [KEEPS])] });
  setExit(w, "tablet", 1);
  setExit(w, "desktop", 3);
  const out = ok(gate(w, [], withNode), 1);
  assert.deepEqual(summary(out)[3], row("destination", "fail", 1));
  assert.deepEqual(
    ran(w).map((x) => x.destination),
    ["Tablet", "Desktop"],
  );
  assert.equal(logText(destLog(w)), "Tablet\noutput of tablet\nDesktop\noutput of desktop\n");
  lockGone(w);
});

test("a destination that ends on a signal has no code, and a later code is the first one", POSIX, () => {
  // `exec` makes node the child itself, because dash (the sh of ubuntu) keeps a forking shell that reports a killed node as its own exit 137 where bash execs it.
  const destinations = { Tablet: { cmd: `exec ${TABLET}` }, Desktop: { cmd: DESKTOP } };
  const w = destWorld({ destinations, runs: [attempt(7, "Tablet", [KEEPS]), attempt(7, "Desktop", [STAYS])] });
  setExit(w, "tablet", "signal");
  assert.deepEqual(summary(ok(gate(w, [], withNode), 1))[3], row("destination", "fail", null));
  assert.equal(ran(w).length, 2);
  setExit(w, "desktop", 3);
  assert.deepEqual(summary(ok(gate(w, [], withNode), 1))[3], row("destination", "fail", 3));
});

test("with no testDestinations the fourth gate is n/a, no command starts, no log is written and origin is not needed", () => {
  const w = destWorld({ destinations: null });
  profile(w, { integrationBranch: "nope" });
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(out.gates[3], NA_DESTINATION);
  assert.deepEqual(ran(w), []);
  assert.ok(!fs.existsSync(destLog(w)));
});

test("with testDestinations and no selector for any destination the fourth gate is n/a and no command starts", () => {
  const shapes = {
    "no destinations.json": null,
    "no entry of a folded issue": JSON.stringify({ runs: [attempt(8, "Tablet", [STAYS]), attempt(7, "Phone", [STAYS])] }),
    "an empty list": JSON.stringify({ runs: [] }),
  };
  const w = destWorld({ runs: null });
  for (const [name, text] of Object.entries(shapes)) {
    fs.rmSync(path.join(w.folder, "destinations.json"), { force: true });
    if (text !== null) recordRuns(w, text);
    assert.deepEqual(ok(gate(w, [], withNode)).gates[3], NA_DESTINATION, name);
    assert.deepEqual(ran(w), [], name);
    assert.ok(!fs.existsSync(destLog(w)), name);
  }
});

test("a destinations.json that exists and is no list of runs is a refusal, with or without testDestinations, because it may hold a deferred test", () => {
  const shapes = {
    "not JSON": "{nope",
    "no runs": "{}",
    "runs not a list": JSON.stringify({ runs: {} }),
    "an entry that is no object": JSON.stringify({ runs: [1] }),
    "tests a string": JSON.stringify({ runs: [attempt(7, "Tablet", STAYS)] }),
    "a selector with a space": JSON.stringify({ runs: [attempt(7, "Tablet", ["a b"])] }),
    "issue a string": JSON.stringify({ runs: [attempt("7", "Tablet", [STAYS])] }),
    "exit code a string": JSON.stringify({ runs: [attempt(7, "Tablet", [STAYS], { exitCode: "x" })] }),
    "log a number": JSON.stringify({ runs: [attempt(7, "Tablet", [STAYS], { log: 5 })] }),
    "one entry good and one bad": JSON.stringify({ runs: [attempt(7, "Tablet", [STAYS]), { issue: 7 }] }),
  };
  const w = destWorld({ runs: null });
  for (const destinations of [{ Tablet: { cmd: TABLET } }, null]) {
    profile(w, destinations === null ? {} : { testDestinations: destinations });
    for (const [name, text] of Object.entries(shapes)) {
      recordRuns(w, text);
      refused(gate(w, [], withNode), 2, UNUSABLE);
      untouched(w);
      lockGone(w);
      assert.deepEqual(ran(w), [], name);
    }
  }
});

// runtimeDir refuses a link that is there when the call starts, so the link appears during the wait for the lock.
test("a destinations.json that became a link is no record to read, so the gate refuses", POSIX, async () => {
  const w = destWorld({ runs: null });
  fs.mkdirSync(w.folder, { recursive: true });
  fs.writeFileSync(w.file("elsewhere.json"), JSON.stringify({ runs: [attempt(7, "Tablet", [STAYS])] }));
  seedLock(w, `${process.pid}\n`);
  const r = await inproc(w, {
    onWait: () => {
      fs.symlinkSync(w.file("elsewhere.json"), path.join(w.folder, "destinations.json"));
      fs.rmSync(lockPath(w));
    },
  });
  refused(r, 2, UNUSABLE);
  untouched(w);
  assert.deepEqual(ran(w), []);
});

const deferred = (issue, destination, tests) => attempt(issue, destination, tests, { status: "deferred", exitCode: null, log: "" });

test("a deferred test of a folded issue on a destination the profile no longer holds is a refusal that names both", () => {
  const dropped = /issue 7 .*Tablet, which is not an entry of testDestinations/;
  const w = destWorld({ runs: null });
  const later = {
    "nothing": [],
    "a rerun": [attempt(7, "Tablet", [STAYS], { rerun: true })],
    "a diagnose run": [attempt(7, "Tablet", [STAYS], { phase: "diagnose-fix-1" })],
  };
  for (const destinations of [{ Desktop: { cmd: DESKTOP } }, null]) {
    profile(w, destinations === null ? {} : { testDestinations: destinations });
    for (const [name, more] of Object.entries(later)) {
      recordRuns(w, [deferred(7, "Tablet", [STAYS]), ...more, attempt(7, "Desktop", [KEEPS])]);
      refused(gate(w, [], withNode), 2, dropped);
      untouched(w);
      lockGone(w);
      assert.deepEqual(ran(w), [], name);
    }
  }
});

test("a dropped destination refuses nothing for an unfolded issue or for a deferred test that a later full run ran", () => {
  const w = destWorld({ destinations: { Desktop: { cmd: DESKTOP } }, runs: [deferred(8, "Tablet", [STAYS]), deferred(7, "Tablet", [STAYS]), attempt(7, "Tablet", [STAYS], { phase: "fix-1" })] });
  assert.deepEqual(ok(gate(w, [], withNode)).gates[3], NA_DESTINATION);
  profile(w, {});
  assert.deepEqual(ok(gate(w, [], withNode)).gates[3], NA_DESTINATION);
  assert.deepEqual(ran(w), []);
});

const EXIT_ZERO = `"${NODE}" -e 0`;

test("each destination command gets timeoutSeconds once for each issue whose tests it runs", async () => {
  const w = destWorld({
    destinations: { Tablet: { cmd: EXIT_ZERO, timeoutSeconds: 90 }, Desktop: { cmd: EXIT_ZERO } },
    issues: [7, 9],
    runs: [attempt(7, "Tablet", [STAYS]), attempt(9, "Tablet", [KEEPS]), attempt(9, "Desktop", [KEEPS])],
  });
  const seen = [];
  ok(await inproc(w, { onStart: (s) => seen.push(s) }));
  assert.deepEqual(seen, [
    { name: "Tablet", timeoutMs: 180000 },
    { name: "Desktop", timeoutMs: 1200000 },
  ]);
});

test("a destination command may take more than an equal share of the time left before the call that runs the gate ends", async () => {
  const w = destWorld({ destinations: { Tablet: { cmd: EXIT_ZERO }, Desktop: { cmd: EXIT_ZERO } }, runs: [attempt(7, "Tablet", [STAYS]), attempt(7, "Desktop", [KEEPS])] });
  const seen = [];
  ok(await inproc(w, { deadlineMs: 60000, onStart: (s) => seen.push(s.timeoutMs) }));
  assert.equal(seen.length, 2);
  assert.ok(seen[0] > 30000 && seen[0] <= 60000, String(seen[0]));
});

// It ends with code 0 on the SIGTERM of the timeout, which must not read as a pass.
const hangingTablet = (w) => {
  profile(w, { testDestinations: { Tablet: { cmd: `exec ${cmd(w, "trap", w.file("pid-tablet"))}` }, Desktop: { cmd: counted(w, "desktop") } } });
};

test("a destination command that outlasts its limit is killed and is a fail that destination.log names, and the next one runs", POSIX, async () => {
  const w = destWorld({ runs: [attempt(7, "Tablet", [STAYS]), attempt(7, "Desktop", [KEEPS])] });
  hangingTablet(w);
  const out = ok(await inproc(w, { deadlineMs: 60000, timeoutMs: 3000 }), 1);
  assert.deepEqual(summary(out)[3], row("destination", "fail", 1));
  assert.match(logText(destLog(w)), /^Tablet\nTablet timed out after 3 seconds\nDesktop\nrun 1\n$/);
  assert.equal(count(w, "desktop"), 1);
  assert.throws(() => process.kill(Number(fs.readFileSync(w.file("pid-tablet"), "utf8")), 0));
  lockGone(w);
});

test("a destination with no time left is not started and is a fail that destination.log names, and gates.json is written", POSIX, async () => {
  const w = destWorld({ runs: [attempt(7, "Tablet", [STAYS]), attempt(7, "Desktop", [KEEPS])] });
  hangingTablet(w);
  const seen = [];
  const out = ok(await inproc(w, { deadlineMs: 5000, onStart: (s) => seen.push(s.name) }), 1);
  assert.deepEqual(summary(out)[3], row("destination", "fail", 1));
  assert.deepEqual(readGates(w), out);
  assert.match(logText(destLog(w)), /^Tablet\nTablet timed out after \d+ seconds\nDesktop\nDesktop was not started: the gate had no time left\n$/);
  assert.deepEqual(seen, ["Tablet"]);
  assert.equal(count(w, "desktop"), 0);
  lockGone(w);
});

test("a destination command that changes the tracked tree is a refusal that leaves gates.json as it was", () => {
  const w = destWorld();
  ok(gate(w, [], withNode));
  const before = fs.readFileSync(gatesPath(w), "utf8");
  commit(w, ["next"], "next.txt");
  profile(w, { testDestinations: { Tablet: { cmd: cmd(w, "append", w.file("README.md"), "x") } } });
  refused(gate(w, [], withNode), 2, /the destination gate changed the repo/);
  assert.equal(fs.readFileSync(gatesPath(w), "utf8"), before);
  lockGone(w);
});

test("a missing origin/<integrationBranch> is a refusal when testDestinations is set, and no command starts", () => {
  const w = destWorld();
  profile(w, { integrationBranch: "nope", testDestinations: { Tablet: { cmd: TABLET } } });
  refused(gate(w, [], withNode), 2, /origin\/nope/);
  untouched(w);
  lockGone(w);
  assert.deepEqual(ran(w), []);
});

test("a second call on the same tree, profile and records reuses the pass, a new entry with another selector and a fail run again", () => {
  const w = destWorld({ runs: [attempt(7, "Tablet", [STAYS])] });
  ok(gate(w, [], withNode));
  assert.equal(ran(w).length, 1);
  const bytes = fs.readFileSync(gatesPath(w), "utf8");
  ok(gate(w, [], withNode));
  assert.equal(ran(w).length, 1);
  assert.equal(fs.readFileSync(gatesPath(w), "utf8"), bytes);
  recordRuns(w, [attempt(7, "Tablet", [STAYS]), attempt(7, "Tablet", [KEEPS, STAYS], { phase: "fix-1" })]);
  ok(gate(w, [], withNode));
  assert.equal(ran(w).length, 2);
  assert.equal(ran(w)[1].tests, `${KEEPS} ${STAYS}`);
  setExit(w, "tablet", 1);
  recordRuns(w, [attempt(7, "Tablet", [KEEPS])]);
  assert.equal(ok(gate(w, [], withNode), 1).gates[3].status, "fail");
  assert.equal(ran(w).length, 3);
  assert.equal(ok(gate(w, [], withNode), 1).gates[3].status, "fail");
  assert.equal(ran(w).length, 4);
});

test("a three-gate gates.json, as 2.2.2 wrote it, is not reused", () => {
  const w = destWorld({ destinations: null });
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(gate(w, [], withNode));
  const four = readGates(w);
  fs.writeFileSync(gatesPath(w), JSON.stringify({ tree: four.tree, gates: four.gates.slice(0, 3) }));
  const out = ok(gate(w, [], withNode));
  assert.equal(count(w, "unit"), 2);
  assert.equal(out.gates.length, 4);
});

test("a destination.log that became a link is not written through, its gate is a fail with no code and no command starts", POSIX, async () => {
  const w = destWorld();
  fs.writeFileSync(w.file("outside.txt"), "keep\n");
  seedLock(w, `${process.pid}\n`);
  const r = await inproc(w, {
    onWait: () => {
      fs.symlinkSync(w.file("outside.txt"), destLog(w));
      fs.rmSync(lockPath(w));
    },
  });
  const out = ok(r, 1);
  assert.deepEqual(summary(out)[3], row("destination", "fail", null));
  assert.equal(fs.readFileSync(w.file("outside.txt"), "utf8"), "keep\n");
  assert.deepEqual(ran(w), []);
});

test("the destination command gets the entry's env and the two variables, and no e2eEnv and no git variable", () => {
  const w = destWorld();
  const names = "PROBE_E2E,PROBE_DEST,MILESTONE_TESTS,MILESTONE_DESTINATION,GIT_INDEX_FILE";
  profile(w, {
    e2eEnv: { PROBE_E2E: "yes" },
    testDestinations: { Tablet: { cmd: cmd(w, "env", w.file("env-tablet"), names), env: { PROBE_DEST: "yes", MILESTONE_TESTS: "evil" } } },
  });
  ok(gate(w, [], { ...withNode, GIT_INDEX_FILE: path.join(w.root, "no-such") }));
  assert.deepEqual(JSON.parse(fs.readFileSync(w.file("env-tablet"), "utf8")), {
    PROBE_E2E: null,
    PROBE_DEST: "yes",
    MILESTONE_TESTS: `${KEEPS} ${STAYS}`,
    MILESTONE_DESTINATION: "Tablet",
    GIT_INDEX_FILE: null,
  });
});

// ---- the quick gate of an issue run

const ISSUE_RUN = "issue/7-sheet";
const MILESTONE_RUN = "milestone-3-sheets";

// A ui issue 7 whose recorded tests are on Tablet, with e2eTestCmd counting its starts and `quick` the value of quickIssueGate (absent when undefined).
function quickWorld(run, quick, { runs, issues } = {}) {
  const w = destWorld({ run, ...(runs === undefined ? {} : { runs }), ...(issues === undefined ? {} : { issues }) });
  for (const n of issues ?? [7]) issueFile(w, n, "ui");
  profile(w, { testDestinations: { Tablet: { cmd: TABLET } }, e2eTestCmd: counted(w, "e2e"), ...(quick === undefined ? {} : { quickIssueGate: quick }) });
  return w;
}

test("an issue run with quickIssueGate true and a selector skips e2e as n/a with no command started, and the destination gate runs", () => {
  const w = quickWorld(ISSUE_RUN, true);
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(out.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.deepEqual(summary(out)[3], row("destination", "pass", 0));
  assert.equal(count(w, "e2e"), 0);
  assert.ok(!fs.existsSync(path.join(w.folder, "e2e.log")));
  assert.equal(ran(w).length, 1);
  assert.deepEqual(readGates(w).gates[2], out.gates[2]);
});

test("an issue run with quickIssueGate absent or false runs e2e", () => {
  for (const quick of [undefined, false]) {
    const w = quickWorld(ISSUE_RUN, quick);
    const out = ok(gate(w, [], withNode));
    assert.deepEqual(summary(out)[2], row("e2e", "pass", 0), String(quick));
    assert.deepEqual(summary(out)[3], row("destination", "pass", 0), String(quick));
    assert.equal(count(w, "e2e"), 1, String(quick));
  }
});

test("an issue run with quickIssueGate true and no selector runs e2e, because a ui issue with no destination test would merge with no ui check", () => {
  const records = { "no destinations.json": null, "only an unfolded issue": [attempt(8, "Tablet", [STAYS])], "only an unknown name": [attempt(7, "Phone", [STAYS])], "only diagnose runs": [diagnosis(7, "Tablet", [TEMPORARY])] };
  for (const [name, runs] of Object.entries(records)) {
    const w = quickWorld(ISSUE_RUN, true, { runs });
    const out = ok(gate(w, [], withNode));
    assert.deepEqual(summary(out)[2], row("e2e", "pass", 0), name);
    assert.deepEqual(out.gates[3], NA_DESTINATION, name);
    assert.equal(count(w, "e2e"), 1, name);
    assert.deepEqual(ran(w), [], name);
  }
});

test("an issue run with quickIssueGate true, a selector and a failing destination command is a fail, e2e is n/a and the exit is 1, because the skip tests for a selector and never for a pass", () => {
  const w = quickWorld(ISSUE_RUN, true);
  setExit(w, "tablet", 1);
  const out = ok(gate(w, [], withNode), 1);
  assert.deepEqual(summary(out)[3], row("destination", "fail", 1));
  assert.deepEqual(out.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.equal(count(w, "e2e"), 0);
  assert.equal(ran(w).length, 1);
  lockGone(w);
});

test("a milestone run with quickIssueGate true and a selector skips e2e as n/a with no command started", () => {
  const w = quickWorld(MILESTONE_RUN, true);
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(out.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.deepEqual(summary(out)[3], row("destination", "pass", 0));
  assert.equal(count(w, "e2e"), 0);
  assert.ok(!fs.existsSync(path.join(w.folder, "e2e.log")));
  assert.equal(ran(w).length, 1);
});

test("a milestone run with two ui issues that each have a selector skips e2e, and the destination gate runs both selector sets in one call", () => {
  const w = quickWorld(MILESTONE_RUN, true, {
    issues: [7, 8],
    runs: [attempt(7, "Tablet", [STAYS]), attempt(8, "Tablet", [KEEPS])],
  });
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(out.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.deepEqual(summary(out)[3], row("destination", "pass", 0));
  assert.equal(count(w, "e2e"), 0);
  assert.ok(!fs.existsSync(path.join(w.folder, "e2e.log")));
  assert.equal(ran(w).length, 1);
  assert.equal(ran(w)[0].tests, `${KEEPS} ${STAYS}`);
});

test("a milestone run with two ui issues where one has no selector runs e2e, because the other issue's selector does not test it", () => {
  const w = quickWorld(MILESTONE_RUN, true, { issues: [7, 8], runs: [attempt(7, "Tablet", [STAYS])] });
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(summary(out)[2], row("e2e", "pass", 0));
  assert.deepEqual(summary(out)[3], row("destination", "pass", 0));
  assert.equal(count(w, "e2e"), 1);
});

test("a ui issue whose only entry is for a name outside the profile keeps e2e for the run, though another folded ui issue has a selector", () => {
  const w = quickWorld(MILESTONE_RUN, true, {
    issues: [7, 8],
    runs: [attempt(7, "Phone", [STAYS]), attempt(8, "Tablet", [KEEPS])],
  });
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(summary(out)[2], row("e2e", "pass", 0));
  assert.equal(count(w, "e2e"), 1);
});

test("a ui issue whose only entry is for an unfolded issue keeps e2e on a milestone run, and so does a run with no destinations.json or no testDestinations", () => {
  const cases = {
    "only an unfolded issue": (w) => recordRuns(w, [attempt(9, "Tablet", [STAYS])]),
    "no destinations.json": (w) => fs.rmSync(path.join(w.folder, "destinations.json")),
    "testDestinations unset": (w) => profile(w, { e2eTestCmd: counted(w, "e2e"), quickIssueGate: true }),
  };
  for (const [name, change] of Object.entries(cases)) {
    const w = quickWorld(MILESTONE_RUN, true);
    change(w);
    const out = ok(gate(w, [], withNode));
    assert.deepEqual(summary(out)[2], row("e2e", "pass", 0), name);
    assert.equal(count(w, "e2e"), 1, name);
  }
});

test("a folded issue that is not ui needs no selector, and a run with no folded ui issue skips e2e under quickIssueGate true", () => {
  const w = quickWorld(MILESTONE_RUN, true, { issues: [7, 8] });
  issueFile(w, 8, "bug");
  const out = ok(gate(w, [], withNode));
  assert.deepEqual(out.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.equal(count(w, "e2e"), 0);

  const none = quickWorld(MILESTONE_RUN, true, { issues: [8], runs: null });
  issueFile(none, 8, "bug");
  const skipped = ok(gate(none, [], withNode));
  assert.deepEqual(skipped.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.equal(count(none, "e2e"), 0);
});

test("a milestone run with quickIssueGate true, two ui issues with selectors and a failing destination command is a fail, e2e is n/a and the exit is 1", () => {
  const w = quickWorld(MILESTONE_RUN, true, {
    issues: [7, 8],
    runs: [attempt(7, "Tablet", [STAYS]), attempt(8, "Tablet", [KEEPS])],
  });
  setExit(w, "tablet", 1);
  const out = ok(gate(w, [], withNode), 1);
  assert.deepEqual(summary(out)[3], row("destination", "fail", 1));
  assert.deepEqual(out.gates[2], { name: "e2e", command: null, status: "n/a", exitCode: null, log: null });
  assert.equal(count(w, "e2e"), 0);
  lockGone(w);
});

test("a milestone run with quickIssueGate absent or false runs e2e for a ui issue with a selector", () => {
  for (const quick of [undefined, false]) {
    const w = quickWorld(MILESTONE_RUN, quick);
    const out = ok(gate(w, [], withNode));
    assert.deepEqual(summary(out)[2], row("e2e", "pass", 0), String(quick));
    assert.equal(count(w, "e2e"), 1, String(quick));
  }
});

// ---- the lock

test("a lock naming a dead process is replaced, and the lock is gone after the run", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  seedLock(w, `${deadPid()}\n`);
  const r = await inproc(w, { onWait: () => assert.fail("a dead holder is not waited for") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(count(w, "unit"), 1);
  lockGone(w);
});

test("a lock held by a live process is waited for and left alone", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  seedLock(w, `${process.pid}\n`);
  let waits = 0;
  const r = await inproc(w, {
    onWait: () => {
      assert.equal(fs.readFileSync(lockPath(w), "utf8"), `${process.pid}\n`);
      assert.equal(count(w, "unit"), 0);
      if (++waits === 3) fs.rmSync(lockPath(w));
    },
  });
  assert.equal(waits, 3);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  lockGone(w);
});

test("a lock that is empty or holds no process id counts as held", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  let runs = 0;
  for (const text of ["", "abc\n", "0\n", "-5\n", "12abc\n",`${process.pid} ${process.pid}\n`]) {
    seedLock(w, text);
    let waits = 0;
    const r = await inproc(w, {
      onWait: () => {
        assert.equal(fs.readFileSync(lockPath(w), "utf8"), text);
        if (++waits === 2) fs.rmSync(lockPath(w));
      },
    });
    assert.equal(waits, 2, JSON.stringify(text));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    runs++;
  }
  assert.equal(runs, 6);
});

test("a lock that is a folder or a link is a refusal", async () => {
  const w = world();
  fs.mkdirSync(lockPath(w), { recursive: true });
  let r = await inproc(w, { onWait: () => assert.fail("waited") });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /gate\.lock/);
  assert.ok(fs.statSync(lockPath(w)).isDirectory());
  untouched(w);
  fs.rmdirSync(lockPath(w));
  if (process.platform !== "win32") {
    fs.writeFileSync(w.file("outside.txt"), "keep\n");
    fs.symlinkSync(w.file("outside.txt"), lockPath(w));
    r = await inproc(w, { onWait: () => assert.fail("waited") });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(fs.readFileSync(w.file("outside.txt"), "utf8"), "keep\n");
    assert.ok(fs.lstatSync(lockPath(w)).isSymbolicLink());
  }
});

test("a dead lock is replaced by one waiter only: the file beside it held by another waiter means wait", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  const dead = `${deadPid()}\n`;
  seedLock(w, dead);
  fs.writeFileSync(`${lockPath(w)}.replace`, "other\n");
  let waits = 0;
  const r = await inproc(w, {
    onWait: () => {
      assert.equal(fs.readFileSync(lockPath(w), "utf8"), dead);
      assert.equal(count(w, "unit"), 0);
      if (++waits === 2) fs.rmSync(`${lockPath(w)}.replace`);
    },
  });
  assert.equal(waits, 2);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(count(w, "unit"), 1);
  lockGone(w);
});

test("a lock a live call took while a waiter held the replace file is not removed", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  seedLock(w, `${deadPid()}\n`);
  let guarded = 0;
  let waits = 0;
  const live = `${process.pid}\n`;
  const r = await inproc(w, {
    afterGuard: () => {
      guarded++;
      fs.writeFileSync(lockPath(w), live);
    },
    onWait: () => {
      assert.equal(fs.readFileSync(lockPath(w), "utf8"), live);
      assert.equal(count(w, "unit"), 0);
      assert.ok(!fs.existsSync(`${lockPath(w)}.replace`));
      if (++waits === 2) fs.rmSync(lockPath(w));
    },
  });
  assert.equal(guarded, 1);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  lockGone(w);
});

test("the release removes the lock only when it still holds this process's id", () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "write", lockPath(w), "424242") });
  const out = ok(gate(w));
  assert.equal(out.gates[0].status, "pass");
  assert.equal(fs.readFileSync(lockPath(w), "utf8"), "424242");
});

test("two calls started together run the suite once", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "slow", w.file("c-unit"), "800") });
  const a = start(w, { script: w.file("wrap.js") });
  const b = start(w, { script: w.file("wrap.js") });
  const [ra, rb] = await Promise.all([a.done, b.done]);
  assert.equal(ra.status, 0, ra.stdout + ra.stderr);
  assert.equal(rb.status, 0, rb.stdout + rb.stderr);
  assert.equal(count(w, "unit"), 1);
  assert.equal(ra.stdout, rb.stdout);
  assert.equal(JSON.parse(ra.stdout).gates[0].status, "pass");
  lockGone(w);
});

// ---- signals and links

for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]]) {
  test(`${signal} stops the command's group, releases the lock and writes no gates.json`, { ...POSIX, timeout: 60000 }, async () => {
    const w = world();
    profile(w, { unitTestCmd: cmd(w, "hold", w.file("pid")), preflightCmd: counted(w, "preflight") });
    const { child, done } = start(w);
    await waitFor(() => fs.existsSync(w.file("pid")) && fs.readFileSync(w.file("pid"), "utf8") !== "");
    const grandchild = Number(fs.readFileSync(w.file("pid"), "utf8"));
    child.kill(signal);
    const r = await done;
    assert.equal(r.status, code, r.stdout + r.stderr);
    untouched(w);
    lockGone(w);
    await waitFor(() => {
      try {
        process.kill(grandchild, 0);
        return false;
      } catch (err) {
        return err.code === "ESRCH";
      }
    }, 10000);
    assert.equal(count(w, "preflight"), 0);
  });
}

test("a signal during the wait leaves the live holder's lock in place", { ...POSIX, timeout: 60000 }, async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  seedLock(w, `${process.pid}\n`);
  const { child, done } = start(w, { script: w.file("wrap.js") });
  await sleep(500);
  child.kill("SIGTERM");
  const r = await done;
  assert.notEqual(r.status, 0);
  assert.equal(fs.readFileSync(lockPath(w), "utf8"), `${process.pid}\n`);
  untouched(w);
  assert.equal(count(w, "unit"), 0);
});

test("gates.json is replaced when it became a link, never written through it", POSIX, () => {
  const w = world();
  fs.writeFileSync(w.file("outside.txt"), "keep\n");
  profile(w, { unitTestCmd: cmd(w, "link", w.file("outside.txt"), gatesPath(w)) });
  const out = ok(gate(w));
  assert.equal(fs.readFileSync(w.file("outside.txt"), "utf8"), "keep\n");
  assert.ok(fs.lstatSync(gatesPath(w)).isFile());
  assert.deepEqual(readGates(w), out);
});

test("a log that became a link is not written through, and its gate is a fail", POSIX, () => {
  const w = world();
  fs.writeFileSync(w.file("outside.txt"), "keep\n");
  profile(w, {
    unitTestCmd: cmd(w, "link", w.file("outside.txt"), path.join(w.folder, "preflight.log")),
    preflightCmd: counted(w, "preflight"),
  });
  const out = ok(gate(w), 1);
  assert.deepEqual(summary(out), [row("unit", "pass", 0), row("preflight", "fail", null), row("e2e", "n/a", null), row("destination", "n/a", null)]);
  assert.equal(fs.readFileSync(w.file("outside.txt"), "utf8"), "keep\n");
  assert.equal(count(w, "preflight"), 0);
});

test("changed submodule content and a moved submodule commit make the tree dirty although ignore = all and diff.ignoreSubmodules=all hide them", () => {
  const w = world();
  const inner = newRepo();
  w.git("-c", "protocol.file.allow=always", "submodule", "add", inner.root, "sub");
  w.git("config", "-f", ".gitmodules", "submodule.sub.ignore", "all");
  w.git("config", "diff.ignoreSubmodules", "all");
  w.git("add", ".gitmodules");
  w.git("commit", "-m", "add the submodule");
  const sub = w.file("sub");
  fs.writeFileSync(path.join(sub, "artifact.txt"), "built\n");
  ok(gate(w));
  fs.appendFileSync(path.join(sub, "README.md"), "changed\n");
  refused(gate(w), 2, /not clean/);
  w.repo.git(["checkout", "--", "README.md"], sub);
  w.repo.git(["commit", "--allow-empty", "-m", "moved"], sub);
  refused(gate(w), 2, /not clean/);
});

// ---- the check

const checkPath = (w) => path.join(w.folder, "check.json");
const readCheck = (w) => JSON.parse(fs.readFileSync(checkPath(w), "utf8"));
const treePath = (w) => path.join(w.folder, "check-tree");
const check = (w, env = {}) => gate(w, ["--check"], env);
const inCheck = (w, options = {}) => inproc(w, options, ["--check"]);
const worktrees = (w) =>
  w
    .git("worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.basename(line));
const tip = (w) => w.git("rev-parse", `refs/heads/${w.run}`).trim();
const logOf = (w, name) => path.join(w.folder, `check-${name}.log`);
const checkEntry = (w, name, command, status, exitCode) => ({ name, command, status, exitCode, log: logOf(w, name) });
const onPath = (w, dir) => ({ PATH: `${dir}${path.delimiter}${w.repo.env.PATH}` });
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== "ESRCH";
  }
};

function noTree(w) {
  assert.ok(!fs.existsSync(treePath(w)), "check-tree is still there");
  assert.ok(!worktrees(w).includes("check-tree"), "git still lists check-tree");
}

// The worktree a killed check leaves: a record git lists, with a folder.
function leftTree(w) {
  fs.mkdirSync(w.folder, { recursive: true });
  w.git("worktree", "add", "--detach", treePath(w), "HEAD");
  return treePath(w);
}

test("--check takes no value in any position, and every other flag still needs one", async () => {
  const w = world();
  for (const argv of [
    ["--check", "--run", RUN, "--repo", w.root],
    ["--run", RUN, "--check", "--repo", w.root],
    ["--run", RUN, "--repo", w.root, "--check"],
  ]) {
    assert.deepEqual(ok(await execute(argv)).gates, [], argv.join(" "));
  }
  fs.rmSync(checkPath(w));
  const cases = [
    [["--run", RUN, "--repo", w.root, "--check=yes"], /--check takes no value/],
    [["--run", RUN, "--repo", w.root, "--check="], /--check takes no value/],
    [["--run", RUN, "--repo", w.root, "--check", "yes"], /unknown argument yes/],
    [["--check", "--run", RUN, "--repo", w.root, "--check"], /--check given twice/],
    [["--check", "--run", "--repo", w.root], /--run needs a value/],
    [["--run", RUN, "--check", "--repo"], /--repo needs a value/],
    [["--check", "--repo", w.root], /--run <branch> is required/],
    [["--check", "--run", "main", "--repo", w.root], /not a run branch name/],
  ];
  for (const [argv, pattern] of cases) refused(await execute(argv), 2, pattern);
  assert.ok(!fs.existsSync(checkPath(w)));
});

test("a check runs unit and then preflight in a detached worktree at the tip of the run branch, both after a failure, and removes it", () => {
  const w = world();
  commit(w, ["feat"]);
  const seen = w.file("seen.jsonl");
  profile(w, {
    unitTestCmd: `${cmd(w, "where", seen, "unit")} && ${cmd(w, "exit", "3")}`,
    preflightCmd: cmd(w, "where", seen, "preflight"),
  });
  const out = ok(check(w), 1);
  const rows = fs.readFileSync(seen, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(rows, ["unit", "preflight"].map((name) => ({ gate: name, cwd: treePath(w), head: tip(w), branch: "" })));
  assert.deepEqual(summary(out), [row("unit", "fail", 3), row("preflight", "pass", 0)]);
  noTree(w);
});

test("a check runs no e2eTestCmd and no destination command, and e2eEnv reaches neither of its commands", () => {
  const w = world();
  commit(w, ["feat", "Issue: #7"]);
  issueFile(w, 7, "ui");
  fs.writeFileSync(path.join(w.folder, "destinations.json"), JSON.stringify({ runs: [attempt(7, "Tablet", [KEEPS])] }));
  const dump = (name) => cmd(w, "env", w.file(`env-${name}.json`), "E2E_ONLY,MILESTONE_TESTS");
  profile(w, {
    unitTestCmd: dump("unit"),
    preflightCmd: dump("preflight"),
    e2eTestCmd: counted(w, "e2e"),
    e2eEnv: { E2E_ONLY: "1" },
    testDestinations: { Tablet: { cmd: counted(w, "tablet") } },
  });
  const out = ok(check(w));
  assert.deepEqual(out.gates.map((g) => g.name), ["unit", "preflight"]);
  assert.equal(count(w, "e2e"), 0);
  assert.equal(count(w, "tablet"), 0);
  for (const name of ["unit", "preflight"]) assert.deepEqual(JSON.parse(fs.readFileSync(w.file(`env-${name}.json`), "utf8")), { E2E_ONLY: null, MILESTONE_TESTS: null });
});

test("a dirty tracked file, another branch or a detached HEAD does not refuse a check, which leaves HEAD, the index and the files as they were", () => {
  const w = world();
  commit(w, ["feat"]);
  const tested = tip(w);
  profile(w, { unitTestCmd: counted(w, "unit") });
  const state = () => ({
    head: w.git("rev-parse", "HEAD"),
    ref: fs.readFileSync(path.join(w.root, ".git", "HEAD"), "utf8"),
    index: w.git("ls-files", "-s"),
    status: w.git("status", "--porcelain", "--untracked-files=no"),
    text: fs.readFileSync(w.file("README.md"), "utf8"),
  });
  const unchanged = () => {
    const before = state();
    assert.equal(ok(check(w)).commit, tested);
    assert.deepEqual(state(), before);
  };
  fs.appendFileSync(w.file("README.md"), "staged\n");
  w.git("add", "README.md");
  fs.appendFileSync(w.file("README.md"), "unstaged\n");
  unchanged();
  w.git("checkout", "-b", "other");
  commit(w, ["other"], "other.txt");
  unchanged();
  w.git("checkout", "--detach");
  unchanged();
});

test("a check takes no gate.lock, so it runs while a live process holds it", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  seedLock(w, `${process.pid}\n`);
  ok(await inCheck(w, { onWait: () => assert.fail("the check waited for the lock") }));
  assert.equal(fs.readFileSync(lockPath(w), "utf8"), `${process.pid}\n`);
  assert.equal(count(w, "unit"), 1);
});

test("a check writes check-unit.log and check-preflight.log, and leaves unit.log and preflight.log as they were", () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "noise"), preflightCmd: cmd(w, "noise") });
  fs.mkdirSync(w.folder, { recursive: true });
  for (const name of ["unit", "preflight"]) fs.writeFileSync(path.join(w.folder, `${name}.log`), "of the gate\n");
  ok(check(w));
  for (const name of ["unit", "preflight"]) {
    assert.match(fs.readFileSync(logOf(w, name), "utf8"), /OUT-NOISE[\s\S]*ERR-NOISE|ERR-NOISE[\s\S]*OUT-NOISE/);
    assert.equal(fs.readFileSync(path.join(w.folder, `${name}.log`), "utf8"), "of the gate\n");
  }
});

test("check.json holds the commit, its tree, its folded issues in ascending order and one gate for each set command, and stdout is the same bytes", () => {
  const w = world();
  commit(w, ["nine", "Issue: #9"]);
  commit(w, ["five", "Issue: #5"]);
  const unit = counted(w, "unit");
  const preflight = counted(w, "preflight");
  profile(w, { unitTestCmd: unit, preflightCmd: preflight });
  const r = check(w);
  const out = ok(r);
  assert.equal(r.stdout, fs.readFileSync(checkPath(w), "utf8"));
  assert.deepEqual(Object.keys(out), ["commit", "tree", "issues", "gates"]);
  assert.equal(out.commit, tip(w));
  assert.equal(out.tree, w.git("rev-parse", `${tip(w)}^{tree}`).trim());
  assert.deepEqual(out.issues, [5, 9]);
  assert.deepEqual(out.gates, [checkEntry(w, "unit", unit, "pass", 0), checkEntry(w, "preflight", preflight, "pass", 0)]);
  profile(w, { preflightCmd: preflight });
  assert.deepEqual(ok(check(w)).gates, [checkEntry(w, "preflight", preflight, "pass", 0)]);
});

test("a fold during a check changes neither the commit, the tree nor the issues it reports", () => {
  const w = world();
  commit(w, ["feat", "Issue: #5"]);
  const tested = tip(w);
  fs.writeFileSync(w.file("fold.js"), `const { execFileSync } = require("node:child_process");\nconst git = (...args) => execFileSync("git", ["-C", ${JSON.stringify(w.root)}, ...args], { encoding: "utf8" }).trim();\nconst next = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "Issue: #6");\ngit("update-ref", "refs/heads/${RUN}", next);\n`);
  profile(w, { unitTestCmd: `${q(NODE)} ${q(w.file("fold.js"))}` });
  const out = ok(check(w));
  assert.notEqual(tip(w), tested);
  assert.equal(out.commit, tested);
  assert.deepEqual(out.issues, [5]);
});

test("with no command set a check makes no worktree and writes check.json with no gate and no issue", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: "  ", preflightCmd: " github-ci ", e2eTestCmd: counted(w, "e2e") });
  const r = check(w, onPath(w, shimGit("git", "add", { before: "exit 128" })));
  assert.deepEqual(ok(r), { commit: tip(w), tree: w.git("rev-parse", "HEAD^{tree}").trim(), issues: [], gates: [] });
  assert.equal(r.stdout, fs.readFileSync(checkPath(w), "utf8"));
  assert.equal(count(w, "e2e"), 0);
  noTree(w);
});

test("a command that exits non-zero or cannot start is a fail, and check.json is still written", async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit", 4) });
  assert.deepEqual(summary(ok(check(w), 1)), [row("unit", "fail", 4)]);
  const out = ok(await inCheck(w, { shell: w.file("no-such-shell") }), 1);
  assert.deepEqual(summary(out), [row("unit", "fail", null)]);
  assert.deepEqual(readCheck(w), out);
});

test("a command that ends on a signal is a fail with no exit code", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: "kill -TERM $$", preflightCmd: counted(w, "preflight") });
  assert.deepEqual(summary(ok(check(w), 1)), [row("unit", "fail", null), row("preflight", "pass", 0)]);
  assert.deepEqual(summary(readCheck(w)), [row("unit", "fail", null), row("preflight", "pass", 0)]);
});

test("a command whose log cannot be opened is a fail that does not start, and check.json is still written", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit"), preflightCmd: counted(w, "preflight") });
  fs.mkdirSync(logOf(w, "unit"), { recursive: true });
  assert.deepEqual(summary(ok(check(w), 1)), [row("unit", "fail", null), row("preflight", "pass", 0)]);
  assert.equal(count(w, "unit"), 0);
});

test("both commands together have 30 minutes, and each gets the time left", async () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "slow", w.file("c-unit"), "300"), preflightCmd: counted(w, "preflight") });
  const starts = [];
  ok(await inCheck(w, { onStart: (s) => starts.push(s) }));
  assert.deepEqual(starts.map((s) => s.name), ["unit", "preflight"]);
  assert.ok(starts[0].timeoutMs <= 30 * 60000 && starts[0].timeoutMs > 29 * 60000, String(starts[0].timeoutMs));
  assert.ok(starts[1].timeoutMs <= starts[0].timeoutMs - 250, `${starts[0].timeoutMs} then ${starts[1].timeoutMs}`);
});

test("a command stopped by the limit is a timeout with no exit code, one with no time left is not started and has its log emptied, and the exit is 0", POSIX, async () => {
  const w = world();
  const unit = cmd(w, "hold", w.file("pid"));
  const preflight = counted(w, "preflight");
  profile(w, { unitTestCmd: unit, preflightCmd: preflight });
  fs.mkdirSync(w.folder, { recursive: true });
  fs.writeFileSync(logOf(w, "preflight"), "old\n");
  const out = ok(await inCheck(w, { deadlineMs: 2000 }));
  assert.deepEqual(out.gates, [checkEntry(w, "unit", unit, "timeout", null), checkEntry(w, "preflight", preflight, "timeout", null)]);
  assert.equal(count(w, "preflight"), 0);
  assert.equal(fs.readFileSync(logOf(w, "preflight"), "utf8"), "");
  await waitFor(() => !alive(Number(fs.readFileSync(w.file("pid"), "utf8"))));
  noTree(w);
});

test("a command that exits 0 on the kill of the limit is still a timeout", POSIX, async () => {
  const w = world();
  profile(w, { unitTestCmd: cmd(w, "trap", w.file("pid")) });
  assert.deepEqual(summary(ok(await inCheck(w, { deadlineMs: 2000 }))), [row("unit", "timeout", null)]);
});

// A first check leaves a check.json; the second runs `command` as `at`, which changes its worktree.
function spoiled(title, at, command) {
  test(title, () => {
    const w = world();
    const set = (hit) => profile(w, { unitTestCmd: hit === "unit" ? command(w) : counted(w, "unit"), preflightCmd: hit === "preflight" ? command(w) : counted(w, "preflight") });
    set(null);
    ok(check(w));
    const before = fs.readFileSync(checkPath(w), "utf8");
    set(at);
    refused(check(w), 2, new RegExp(`the ${at} gate`));
    assert.equal(fs.readFileSync(checkPath(w), "utf8"), before);
    assert.equal(count(w, at === "unit" ? "preflight" : "unit"), at === "unit" ? 1 : 2);
    noTree(w);
  });
}

spoiled("a command that changes a tracked file of the check worktree is exit 2 that names its gate", "unit", (w) => cmd(w, "append", "README.md", "x"));
spoiled("a preflight command that changes a tracked file of the check worktree is exit 2 that names it", "preflight", (w) => cmd(w, "append", "README.md", "x"));
spoiled("a command that commits in the check worktree is exit 2, also with an unchanged tree", "unit", () => "git -c commit.gpgsign=false commit --allow-empty -m c");
spoiled("a command that moves the HEAD of the check worktree onto a branch is exit 2", "unit", () => "git checkout -b other-branch");

test("an untracked or an ignored file that a command writes in the check worktree is no refusal", () => {
  const w = world();
  fs.writeFileSync(w.file(".gitignore"), "ignored.txt\n");
  w.git("add", ".gitignore");
  w.git("commit", "-m", "ignore a file");
  profile(w, { unitTestCmd: cmd(w, "write", "made.txt", "x"), preflightCmd: cmd(w, "write", "ignored.txt", "x") });
  assert.deepEqual(summary(ok(check(w))), [row("unit", "pass", 0), row("preflight", "pass", 0)]);
  noTree(w);
});

test("a check that exits 2 or 3 writes no check.json, leaves an earlier one and prints nothing on stdout", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(check(w));
  const before = fs.readFileSync(checkPath(w), "utf8");
  refused(gateRaw(w, ["--check", "--repo", w.root]), 2, /--run/);
  refused(gateRaw(w, ["--check", "--run", RUN, "--repo", w.file("missing")]), 2, /does not exist/);
  refused(gateRaw(w, ["--check", "--run", "milestone-7-none", "--repo", w.root]), 2, /milestone-7-none has no local branch/);
  w.git("update-ref", "refs/remotes/origin/milestone-7-none", "HEAD");
  refused(gateRaw(w, ["--check", "--run", "milestone-7-none", "--repo", w.root]), 2, /no local branch/);
  profile(w, { integrationBranch: "nope" });
  refused(check(w), 2, /origin\/nope/);
  fs.writeFileSync(path.join(w.root, ".milestone-config", "driver.json"), "{ not json");
  refused(check(w), 3, /^driver\.json: invalid JSON$/);
  fs.rmSync(path.join(w.root, ".milestone-config", "driver.json"));
  refused(check(w), 3, /^No \.milestone-config\/driver\.json/);
  assert.equal(fs.readFileSync(checkPath(w), "utf8"), before);
  assert.equal(count(w, "unit"), 1);
});

test("a worktree that cannot be made is exit 2, and what the add left is removed", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  fs.writeFileSync(path.join(w.root, ".git", "hooks", "post-checkout"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  refused(check(w), 2, /cannot be made/);
  assert.equal(count(w, "unit"), 0);
  assert.ok(!fs.existsSync(checkPath(w)));
  noTree(w);
});

test("a worktree that cannot be removed is exit 2 and writes no check.json", { skip: POSIX.skip || (process.getuid?.() === 0 && "root removes a read-only folder") }, () => {
  const w = world();
  profile(w, { unitTestCmd: "mkdir locked && echo x > locked/f && chmod 500 locked" });
  try {
    refused(check(w), 2, /cannot be removed/);
    assert.ok(!fs.existsSync(checkPath(w)));
  } finally {
    const kept = path.join(treePath(w), "locked");
    if (fs.existsSync(kept)) fs.chmodSync(kept, 0o755);
  }
});

const LEFT = [
  ["is locked", (w) => w.git("worktree", "lock", treePath(w))],
  ["holds a link", (w) => fs.symlinkSync(w.file("outside"), path.join(treePath(w), "link"))],
  ["has lost its folder", (w) => fs.rmSync(treePath(w), { recursive: true })],
  [
    "is locked and has lost its folder",
    (w) => {
      w.git("worktree", "lock", treePath(w));
      fs.rmSync(treePath(w), { recursive: true });
    },
  ],
];

for (const [what, spoil] of LEFT) {
  test(`the next check replaces a check-tree that ${what}, and removes or prunes no other worktree`, what.includes("link") ? POSIX : {}, () => {
    const w = world();
    profile(w, { unitTestCmd: counted(w, "unit") });
    const lost = path.join(temp("gate-lost-"), "lost");
    w.git("worktree", "add", "--detach", lost, "HEAD");
    fs.rmSync(lost, { recursive: true });
    fs.mkdirSync(w.file("outside"));
    fs.writeFileSync(w.file(path.join("outside", "keep.txt")), "keep\n");
    leftTree(w);
    spoil(w);
    const others = () => worktrees(w).filter((name) => name !== "check-tree");
    const before = others();
    assert.deepEqual(summary(ok(check(w))), [row("unit", "pass", 0)]);
    noTree(w);
    assert.deepEqual(others(), before);
    assert.ok(before.includes("lost"));
    assert.equal(fs.readFileSync(w.file(path.join("outside", "keep.txt")), "utf8"), "keep\n");
  });
}

test("the next check replaces a check-tree folder that git does not list", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  fs.mkdirSync(treePath(w), { recursive: true });
  fs.writeFileSync(path.join(treePath(w), "half.txt"), "x\n");
  assert.deepEqual(summary(ok(check(w))), [row("unit", "pass", 0)]);
  noTree(w);
});

test("gate.js without --check removes a check-tree that holds a link and is not refused for it", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  fs.symlinkSync(w.file("README.md"), path.join(leftTree(w), "link"));
  assert.equal(ok(gate(w)).gates[0].status, "pass");
  noTree(w);
  assert.ok(fs.existsSync(w.file("README.md")));
});

test("a check never reads or writes gates.json, so the gate after it runs in full", () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  ok(check(w));
  untouched(w);
  ok(gate(w));
  assert.equal(count(w, "unit"), 2);
  const before = fs.readFileSync(gatesPath(w), "utf8");
  ok(check(w));
  assert.equal(count(w, "unit"), 3);
  assert.equal(fs.readFileSync(gatesPath(w), "utf8"), before);
  fs.writeFileSync(gatesPath(w), "not json");
  ok(check(w));
  assert.equal(fs.readFileSync(gatesPath(w), "utf8"), "not json");
});

for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]]) {
  test(`${signal} during a check stops the command's group, removes the worktree and writes no check.json`, { ...POSIX, timeout: 60000 }, async () => {
    const w = world();
    profile(w, { unitTestCmd: cmd(w, "hold", w.file("pid")), preflightCmd: counted(w, "preflight") });
    const { child, done } = start(w, { rest: ["--check"] });
    await waitFor(() => fs.existsSync(w.file("pid")) && fs.readFileSync(w.file("pid"), "utf8") !== "");
    const grandchild = Number(fs.readFileSync(w.file("pid"), "utf8"));
    child.kill(signal);
    const r = await done;
    assert.equal(r.status, code, r.stdout + r.stderr);
    assert.equal(r.stdout, "");
    assert.ok(!fs.existsSync(checkPath(w)), "check.json was written");
    noTree(w);
    await waitFor(() => !alive(grandchild));
    assert.equal(count(w, "preflight"), 0);
  });
}

test("a signal that also fails the git call in flight still exits 143 and leaves no worktree", POSIX, () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  const killed = shimGit("git", "add", { before: 'kill -TERM "$PPID"; exit 1' });
  const r = check(w, onPath(w, killed));
  assert.equal(r.status, 143, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  assert.ok(!fs.existsSync(checkPath(w)), "check.json was written");
  noTree(w);
});

test("a signal during the removal of the worktree still writes no check.json and exits 143", { ...POSIX, timeout: 60000 }, async () => {
  const w = world();
  profile(w, { unitTestCmd: counted(w, "unit") });
  const slow = shimGit("git", "remove", { before: `echo x > '${w.file("removing")}'; sleep 1` });
  const { child, done } = start(w, { rest: ["--check"], env: onPath(w, slow) });
  await waitFor(() => fs.existsSync(w.file("removing")));
  child.kill("SIGTERM");
  const r = await done;
  assert.equal(r.status, 143, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  assert.ok(!fs.existsSync(checkPath(w)), "check.json was written");
  noTree(w);
});
