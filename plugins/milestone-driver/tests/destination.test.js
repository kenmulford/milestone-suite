"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { test } = require("node:test");

const { repoPool, isolateGit, cleanEnv } = require("../../../tests/helpers/repo.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

isolateGit();

const DEST = path.resolve(__dirname, "..", "scripts", "destination.js");
const GATE = path.resolve(__dirname, "..", "scripts", "gate.js");
const LOCKED = path.resolve(__dirname, "..", "scripts", "shared", "locked-run.js");
const { execute } = require(DEST);
const NODE = process.execPath;
const RUN = "milestone-7-tablet";
const TESTS = ["UiTests/SheetTests/testStaysOpen", "UiTests/SheetTests/testKeepsFocus"];
const POSIX = { skip: process.platform === "win32" && "needs POSIX signals, a POSIX shell or a link" };
const MISSING_PROFILE = "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.";
const BASE = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"] };

const newRepo = repoPool();
const temp = tempPool();

// Every test command is this one file, started with the Node of this process.
const PROBE = `"use strict";
const fs = require("node:fs");
const [mode, a, b, c] = process.argv.slice(2);
const bump = (file) => {
  fs.appendFileSync(file, "x\\n");
  return fs.readFileSync(file, "utf8").split("\\n").length - 1;
};
if (mode === "code") {
  console.log("run " + bump(a));
  process.exitCode = Number(fs.readFileSync(b, "utf8").trim());
} else if (mode === "exit") process.exitCode = Number(a);
else if (mode === "noise") {
  console.log("OUT-NOISE");
  console.error("ERR-NOISE");
} else if (mode === "stdin") {
  process.stdin.resume();
  process.stdin.on("end", () => console.log("stdin-closed"));
} else if (mode === "env") {
  fs.writeFileSync(a, JSON.stringify(Object.fromEntries(b.split(",").map((k) => [k, process.env[k] ?? null]))));
} else if (mode === "dump") {
  bump(c);
  fs.writeFileSync(a, JSON.stringify({ cwd: process.cwd(), tag: b }));
} else if (mode === "hold") {
  fs.writeFileSync(a, String(process.pid));
  setInterval(() => {}, 1000);
} else if (mode === "stubborn") {
  process.on("SIGTERM", () => {});
  fs.writeFileSync(a, String(process.pid));
  setInterval(() => {}, 1000);
} else if (mode === "wait") {
  bump(a);
  const timer = setInterval(() => {
    let text = "";
    try {
      text = fs.readFileSync(b, "utf8").trim();
    } catch {}
    if (text !== "") {
      clearInterval(timer);
      process.exitCode = Number(text);
    }
  }, 20);
} else if (mode === "lock") {
  const text = fs.readFileSync(a, "utf8");
  fs.writeFileSync(b, JSON.stringify({ text }));
} else if (mode === "relock") {
  fs.writeFileSync(a, b);
  fs.writeFileSync(c, String(process.pid));
  setInterval(() => {}, 1000);
} else if (mode === "link") fs.symlinkSync(a, b);
else if (mode === "write") fs.writeFileSync(a, b);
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

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== "ESRCH";
  }
};
const deadPid = () => spawnSync(NODE, ["--version"]).pid;

function world({ run = RUN } = {}) {
  const repo = newRepo();
  const root = repo.root;
  fs.mkdirSync(path.join(root, ".milestone-config"));
  fs.writeFileSync(path.join(root, "probe.js"), PROBE);
  const w = {
    repo,
    root,
    run,
    git: (...args) => repo.git(args),
    file: (name) => path.join(root, name),
    folder: path.join(root, ".milestone-config", ".runtime", "driver", run.replaceAll("/", "-")),
  };
  fs.mkdirSync(w.folder, { recursive: true });
  profile(w, { Tablet: { cmd: cmd(w, "exit", "0") } });
  return w;
}

function profile(w, destinations, extra = {}, at = w.root) {
  fs.mkdirSync(path.join(at, ".milestone-config"), { recursive: true });
  const body = { ...BASE, ...extra };
  if (destinations !== undefined) body.testDestinations = destinations;
  fs.writeFileSync(path.join(at, ".milestone-config", "driver.json"), JSON.stringify(body));
}

const cmd = (w, ...args) => [q(NODE), q(path.join(w.root, "probe.js")), ...args.map(q)].join(" ");
const counted = (w, name, code = 0) => {
  fs.writeFileSync(w.file(`code-${name}`), String(code));
  return cmd(w, "code", w.file(`c-${name}`), w.file(`code-${name}`));
};
const setCode = (w, name, code) => fs.writeFileSync(w.file(`code-${name}`), String(code));
const count = (w, name) => {
  try {
    return fs.readFileSync(w.file(`c-${name}`), "utf8").split("\n").length - 1;
  } catch {
    return 0;
  }
};
// A command that starts, counts itself and stays at work until the test writes its exit code into the release file.
const waiting = (w, name) => cmd(w, "wait", w.file(`c-${name}`), w.file(`release-${name}`));
const release = (w, name, code = 0) => fs.writeFileSync(w.file(`release-${name}`), String(code));

const runsPath = (w) => path.join(w.folder, "destinations.json");
const readRuns = (w) => JSON.parse(fs.readFileSync(runsPath(w), "utf8"));
const lockPath = (w) => path.join(w.folder, "gate.lock");
const claimPath = (w, n = 7) => path.join(w.folder, `destination-${n}.lock`);
const workerPath = (w, n = 7) => path.join(w.folder, `destination-${n}.worker`);
const logPath = (w, n, count2) => path.join(w.folder, `destination-${n}-${count2}.log`);
const seedRuns = (w, runs) => fs.writeFileSync(runsPath(w), `${JSON.stringify({ runs })}\n`);
const seed = (n, extra = {}) =>
  Array.from({ length: n }, () => ({ issue: 7, destination: "Tablet", phase: "build-1", tests: TESTS, status: "fail", exitCode: 1, log: "x", ...extra }));

function argv(w, o = {}) {
  const f = { repo: w.root, run: w.run, issue: "7", destination: "Tablet", phase: "build-1", ...o };
  const tests = o.tests ?? TESTS;
  return ["run", "--repo", f.repo, "--run", f.run, "--issue", f.issue, "--destination", f.destination, "--phase", f.phase, ...tests.flatMap((t) => ["--test", t]), ...(o.rerun ? ["--rerun"] : []), ...(o.defer ? ["--defer"] : [])];
}
const cli = (w, o = {}, env = {}, cwd = w.root) => spawnSync(NODE, [DEST, ...argv(w, o)], { cwd, env: { ...w.repo.env, ...env }, encoding: "utf8", timeout: 60000 });
// The in-process call shortens the wait and the polling, and the worker it starts reads them from its argument line.
const inproc = (w, o = {}, options = {}) => execute(argv(w, o), { pollMs: 20, waitMs: 8000, ...options });

function ok(r, status = 0) {
  assert.equal(r.status, status, r.stdout + r.stderr);
  assert.equal(r.stderr, "");
  const lines = r.stdout.split("\n");
  assert.equal(lines.length, 2, r.stdout);
  assert.equal(lines[1], "");
  const out = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(out), ["status", "exitCode", "log", "left"]);
  return out;
}

function refused(r, status, pattern) {
  assert.equal(r.status, status, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  const lines = r.stderr.split("\n");
  assert.equal(lines.length, 2, r.stderr);
  assert.equal(lines[1], "");
  assert.match(lines[0], pattern);
}

const listing = (w) => fs.readdirSync(w.folder).sort();
const lockGone = (w) => {
  assert.ok(!fs.existsSync(lockPath(w)), "gate.lock is still there");
  assert.ok(!fs.existsSync(`${lockPath(w)}.replace`), "gate.lock.replace is still there");
};

// ---- the result

test("a command that exits 1 gives fail and one entry, and the same call with exit 0 gives pass and a second", () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t", 1) } });
  assert.ok(!fs.existsSync(runsPath(w)));
  const first = ok(cli(w), 1);
  assert.deepEqual(first, { status: "fail", exitCode: 1, log: logPath(w, 7, 1), left: 5 });
  assert.equal(path.isAbsolute(first.log), true);
  assert.equal(readRuns(w).runs.length, 1);
  setCode(w, "t", 0);
  const second = ok(cli(w), 0);
  assert.deepEqual(second, { status: "pass", exitCode: 0, log: logPath(w, 7, 2), left: 4 });
  const { runs } = readRuns(w);
  assert.equal(runs.length, 2);
  assert.deepEqual(Object.keys(runs[0]), ["issue", "destination", "phase", "tests", "status", "exitCode", "log"]);
  assert.deepEqual(runs[0], { issue: 7, destination: "Tablet", phase: "build-1", tests: TESTS, status: "fail", exitCode: 1, log: first.log });
  assert.deepEqual(runs[1], { issue: 7, destination: "Tablet", phase: "build-1", tests: TESTS, status: "pass", exitCode: 0, log: second.log });
  assert.equal(count(w, "t"), 2);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(runsPath(w), "utf8"))), ["runs"]);
  lockGone(w);
});

test("the log number is one more than the entries that name the issue, whatever their destination and phase", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "exit", "0") }, Desktop: { cmd: cmd(w, "exit", "0") } });
  seedRuns(w, [...seed(2), ...seed(1, { issue: 8 }), ...seed(1, { destination: "Desktop", phase: "fix-1" })]);
  const out = ok(await inproc(w));
  assert.equal(out.log, logPath(w, 7, 4));
  assert.equal(ok(await inproc(w, { issue: "8" })).log, logPath(w, 8, 2));
  assert.equal(ok(await inproc(w, { issue: "9" })).log, logPath(w, 9, 1));
  assert.equal(readRuns(w).runs.length, 7);
});

test("the command runs in --repo with the environment of the call, the entry's env and the two variables last", { timeout: 60000 }, () => {
  const w = world();
  const names = "MILESTONE_TESTS,MILESTONE_DESTINATION,ENTRY_VAR,SHARED,OTHER_VAR,GIT_AUTHOR_NAME,GIT_INDEX_FILE,GIT_DIR,GIT_WORK_TREE,GIT_LITERAL_PATHSPECS";
  profile(w, { Tablet: { cmd: cmd(w, "env", w.file("env.json"), names), env: { ENTRY_VAR: "entry", SHARED: "entry", MILESTONE_TESTS: "evil", MILESTONE_DESTINATION: "evil" } } });
  const bogus = path.join(w.root, "no-such");
  const env = { OTHER_VAR: "kept", SHARED: "call", GIT_AUTHOR_NAME: "caller", GIT_INDEX_FILE: bogus, GIT_DIR: bogus, GIT_WORK_TREE: bogus, GIT_LITERAL_PATHSPECS: "1" };
  ok(cli(w, {}, env, temp("destination-cwd-")));
  assert.deepEqual(JSON.parse(fs.readFileSync(w.file("env.json"), "utf8")), {
    MILESTONE_TESTS: TESTS.join(" "),
    MILESTONE_DESTINATION: "Tablet",
    ENTRY_VAR: "entry",
    SHARED: "entry",
    OTHER_VAR: "kept",
    GIT_AUTHOR_NAME: "caller",
    GIT_INDEX_FILE: null,
    GIT_DIR: null,
    GIT_WORK_TREE: null,
    GIT_LITERAL_PATHSPECS: null,
  });
});

test("the command's working folder is --repo", () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "dump", w.file("where.json"), "main", w.file("c-where")) } });
  ok(cli(w, {}, {}, temp("destination-cwd-")));
  assert.equal(JSON.parse(fs.readFileSync(w.file("where.json"), "utf8")).cwd, w.root);
});

test("the output of the command goes to the log alone, its stdin is closed and the call prints one line", () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "noise") }, Desktop: { cmd: cmd(w, "stdin") } });
  const noisy = ok(cli(w));
  assert.equal(fs.readFileSync(noisy.log, "utf8").replace(/\r/g, ""), "OUT-NOISE\nERR-NOISE\n");
  const quiet = ok(cli(w, { destination: "Desktop" }));
  assert.equal(fs.readFileSync(quiet.log, "utf8").trim(), "stdin-closed");
});

test("a selector of 200 characters runs and one of 201 is refused", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const long = `a${"b".repeat(199)}`;
  ok(await inproc(w, { tests: [long] }));
  assert.equal(readRuns(w).runs[0].tests[0], long);
  refused(await inproc(w, { tests: [`${long}b`] }), 2, /--test/);
  assert.equal(count(w, "t"), 1);
});

// ---- refusals

test("a profile with no testDestinations or with none in it refuses --destination with one line, starts nothing and writes nothing", async () => {
  const w = world();
  const before = listing(w);
  for (const destinations of [undefined, {}]) {
    profile(w, destinations);
    refused(await inproc(w), 2, /--destination Tablet is not an entry of testDestinations/);
    assert.deepEqual(listing(w), before);
  }
});

test("--test -x, a b and a;b and --destination Phone exit 2 with empty stdout and start no command", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const before = listing(w);
  for (const bad of ["-x", "a b", "a;b", "", "/abs", ".hidden", "a\nb", "a$(x)", "a`b`", "a'b", 'a"b', "-", "a|b", "a&b", "a>b"]) {
    refused(await inproc(w, { tests: [TESTS[0], bad] }), 2, /--test/);
  }
  refused(await inproc(w, { destination: "Phone" }), 2, /--destination Phone is not an entry/);
  refused(await inproc(w, { destination: "constructor" }), 2, /--destination constructor is not an entry/);
  assert.equal(count(w, "t"), 0);
  assert.deepEqual(listing(w), before);
});

test("each missing, repeated or malformed flag exits 2 with one line and starts nothing", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const before = listing(w);
  const good = argv(w);
  const without = (flag) => {
    const i = good.indexOf(flag);
    return [...good.slice(0, i), ...good.slice(i + 2)];
  };
  const cases = [
    [],
    ["start"],
    ["run"],
    ...["--repo", "--run", "--issue", "--destination", "--phase"].map(without),
    good.filter((_, i) => i < good.indexOf("--test")),
    [...good, ...Array.from({ length: 19 }, () => ["--test", "a"]).flat()],
    [...good, "--issue", "7"],
    [...good, "--repo", w.root],
    [...good, "--run", RUN],
    [...good, "--destination", "Tablet"],
    [...good, "--phase", "build-1"],
    [...good, "--bogus", "x"],
    [...good, "extra"],
    [...good, "--until", "5"],
    [...good, "--shell", "sh"],
    [...good, "--poll-ms", "5"],
    [...good, "--timeout-ms", "5"],
    [...good.slice(0, -1)],
  ];
  for (const given of cases) refused(await execute(given), 2, /./);
  for (const bad of ["0", "07", "+7", "7.0", "1e1", " 7", "-7", "", "9007199254740993", "x"]) refused(await inproc(w, { issue: bad }), 2, /--issue/);
  for (const bad of ["main", "../x", "milestone-7/../x", "milestone-0-x", "issue/7/x", "milestone-7-A", "", "milestone-7-t\n"]) refused(await inproc(w, { run: bad }), 2, /--run/);
  const phaseLine = /^--phase .* is not build-1 to build-3, fix-1 to fix-99, diagnose-build-1 to diagnose-build-3 or diagnose-fix-1 to diagnose-fix-99$/;
  for (const bad of ["build-0", "build-4", "fix-0", "fix-100", "fix-01", "build-1 ", "Build-1", "", "build-1\n", "fix-"]) refused(await inproc(w, { phase: bad }), 2, phaseLine);
  assert.equal(count(w, "t"), 0);
  assert.deepEqual(listing(w), before);
});

test("21 selectors are refused and 20 run", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const tests = Array.from({ length: 21 }, (_, i) => `t${i}`);
  refused(await inproc(w, { tests }), 2, /--test/);
  assert.equal(count(w, "t"), 0);
  ok(await inproc(w, { tests: tests.slice(0, 20) }));
  assert.equal(count(w, "t"), 1);
});

test("--repo is the top folder of a work tree", async () => {
  const w = world();
  fs.mkdirSync(w.file("sub"));
  refused(await inproc(w, { repo: w.file("sub") }), 2, /--repo/);
  refused(await inproc(w, { repo: w.file("no-such") }), 2, /--repo/);
});

test("a run folder that does not exist, or is a link, and a destinations.json that does not parse exit 2", POSIX, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  for (const text of ["{ nope", "[]", "null", '{"runs": {}}', '{"runs": [1]}', '{"runs": [{"issue": "7", "destination": "Tablet", "phase": "build-1"}]}', '{"runs": [{"issue": 7, "destination": "Tablet", "phase": "build-1"}]}', ""]) {
    fs.writeFileSync(runsPath(w), text);
    refused(await inproc(w), 2, /destinations\.json/);
    assert.equal(fs.readFileSync(runsPath(w), "utf8"), text);
  }
  fs.rmSync(runsPath(w));
  fs.mkdirSync(runsPath(w));
  refused(await inproc(w), 2, /destinations\.json/);
  fs.rmSync(runsPath(w), { recursive: true });
  const moved = path.join(path.dirname(w.folder), "moved");
  fs.renameSync(w.folder, moved);
  refused(await inproc(w), 2, /run folder/);
  fs.symlinkSync(moved, w.folder);
  refused(await inproc(w), 2, /run folder/);
  assert.equal(count(w, "t"), 0);
  assert.deepEqual(fs.readdirSync(moved), []);
});

test("the flags are judged first, then the profile, then the destination, the run folder and destinations.json", async () => {
  const w = world();
  fs.rmSync(path.join(w.root, ".milestone-config", "driver.json"));
  refused(await inproc(w, { issue: "x" }), 2, /--issue/);
  refused(await inproc(w, { destination: "Phone" }), 3, new RegExp(`^${MISSING_PROFILE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  fs.writeFileSync(path.join(w.root, ".milestone-config", "driver.json"), "{ not json");
  refused(await inproc(w), 3, /^driver\.json: invalid JSON$/);
  profile(w, { Tablet: {} });
  refused(await inproc(w, { destination: "Phone" }), 3, /^driver\.json: testDestinations\.Tablet\.cmd must be a string$/);
  profile(w, { Tablet: { cmd: "x" } });
  fs.writeFileSync(runsPath(w), "{ nope");
  fs.rmSync(w.folder, { recursive: true });
  refused(await inproc(w, { destination: "Phone" }), 2, /--destination Phone/);
  refused(await inproc(w), 2, /run folder/);
  fs.mkdirSync(w.folder, { recursive: true });
  fs.writeFileSync(runsPath(w), "{ nope");
  refused(await inproc(w), 2, /destinations\.json/);
});

test("a common git folder that is not named .git names no main working folder and exits 3", () => {
  const base = temp("destination-separate-");
  const work = path.join(base, "work");
  const made = spawnSync("git", ["init", "--separate-git-dir", path.join(base, "store.git"), work], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const real = fs.realpathSync.native(work);
  const r = spawnSync(NODE, [DEST, ...argv({ root: real, run: RUN })], { cwd: real, env: cleanEnv(), encoding: "utf8" });
  refused(r, 3, /not named \.git/);
  assert.deepEqual(fs.readdirSync(real).filter((n) => n !== ".git"), []);
});

// ---- the main working folder

test("a driver.json changed in a linked worktree changes no command, and the entry lands in the main folder's run folder", () => {
  const w = world();
  const linked = w.repo.worktree;
  profile(w, { Tablet: { cmd: cmd(w, "dump", w.file("which.json"), "main", w.file("c-which")) } });
  profile(w, { Tablet: { cmd: cmd(w, "dump", w.file("which.json"), "linked", w.file("c-which")) } }, {}, linked);
  ok(cli(w, { repo: linked }, {}, linked));
  assert.deepEqual(JSON.parse(fs.readFileSync(w.file("which.json"), "utf8")), { cwd: fs.realpathSync.native(linked), tag: "main" });
  assert.equal(readRuns(w).runs.length, 1);
  assert.ok(!fs.existsSync(path.join(linked, ".milestone-config", ".runtime")));
  // A profile the main folder lacks is not found in the linked one.
  fs.rmSync(path.join(w.root, ".milestone-config", "driver.json"));
  refused(cli(w, { repo: linked }, {}, linked), 3, /./);
});

// ---- bound and phases

test("the seventh call of one issue, destination and phase is bound and starts nothing, and build-2 runs after six of build-1", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") }, Desktop: { cmd: counted(w, "d") } });
  seedRuns(w, seed(6));
  const before = fs.readFileSync(runsPath(w), "utf8");
  const files = listing(w);
  const r = await inproc(w);
  assert.equal(r.stdout, '{"status":"bound","exitCode":null,"log":null,"left":0}\n');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, "");
  assert.equal(count(w, "t"), 0);
  assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
  assert.deepEqual(listing(w), files);
  assert.deepEqual(ok(await inproc(w, { phase: "build-2" })), { status: "pass", exitCode: 0, log: logPath(w, 7, 7), left: 5 });
  assert.equal(ok(await inproc(w, { destination: "Desktop" })).left, 5);
  assert.equal(ok(await inproc(w, { issue: "8" })).left, 5);
  assert.equal(count(w, "t"), 2);
});

test("the sixth run leaves none, and the call after it is bound", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t", 1) } });
  seedRuns(w, seed(5));
  assert.equal(ok(await inproc(w), 1).left, 0);
  const again = await inproc(w);
  assert.equal(again.status, 1);
  assert.equal(JSON.parse(again.stdout).status, "bound");
  assert.equal(count(w, "t"), 1);
  assert.equal(readRuns(w).runs.length, 6);
});

// ---- the diagnose phases

const DIAGNOSE = ["diagnose-build-1", "diagnose-build-3", "diagnose-fix-1", "diagnose-fix-99"];

test("diagnose-build-1 to diagnose-build-3 and diagnose-fix-1 to diagnose-fix-99 run the command and append a run of that phase", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  for (const [i, phase] of DIAGNOSE.entries()) {
    const out = ok(await inproc(w, { phase }));
    assert.equal(out.status, "pass");
    assert.equal(out.log, logPath(w, 7, i + 1));
    const { runs } = readRuns(w);
    assert.equal(runs.length, i + 1);
    assert.deepEqual(runs[i], { issue: 7, destination: "Tablet", phase, tests: TESTS, status: "pass", exitCode: 0, log: out.log });
    assert.deepEqual(Object.keys(runs[i]), ["issue", "destination", "phase", "tests", "status", "exitCode", "log"]);
  }
  assert.equal(count(w, "t"), 4);
  assert.ok(require(path.resolve(__dirname, "..", "scripts", "engine", "state.js")).validDestinationRuns(readRuns(w)));
});

test("a diagnose phase is bounded at 7 runs: the first call leaves 6, the 7th leaves 0 and the 8th is bound and starts nothing", async () => {
  for (const phase of DIAGNOSE) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t", 1) } });
    assert.deepEqual(ok(await inproc(w, { phase }), 1), { status: "fail", exitCode: 1, log: logPath(w, 7, 1), left: 6 });
    seedRuns(w, seed(6, { phase }));
    assert.equal(ok(await inproc(w, { phase }), 1).left, 0);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    const before = fs.readFileSync(runsPath(w), "utf8");
    const files = listing(w);
    const again = await inproc(w, { phase });
    assert.equal(again.stdout, '{"status":"bound","exitCode":null,"log":null,"left":0}\n');
    assert.equal(again.status, 1);
    assert.equal(again.stderr, "");
    assert.equal(count(w, "t"), 2);
    assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
    assert.equal(readRuns(w).runs.length, 7);
    assert.deepEqual(listing(w), files);
  }
});

test("a busy reply for a diagnose phase reports 7 less the runs of that phase, and one for build-1 does not count them", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, seed(2, { phase: "diagnose-build-1" }));
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  assert.deepEqual(ok(await inproc(w, { phase: "diagnose-build-1" }, { waitMs: 300 })), { status: "busy", exitCode: null, log: null, left: 5 });
  assert.deepEqual(ok(await inproc(w, { phase: "diagnose-fix-1" }, { waitMs: 300 })), { status: "busy", exitCode: null, log: null, left: 7 });
  assert.deepEqual(ok(await inproc(w, { phase: "build-1" }, { waitMs: 300 })), { status: "busy", exitCode: null, log: null, left: 6 });
  assert.equal(count(w, "t"), 0);
});

test("diagnose runs do not count in the limit of build-N or fix-N, which stays 6, and do count in their total", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, seed(7, { phase: "diagnose-build-1" }));
  assert.deepEqual(ok(await inproc(w, { phase: "build-1" })), { status: "pass", exitCode: 0, log: logPath(w, 7, 8), left: 5 });
  assert.equal(ok(await inproc(w, { phase: "fix-1" })).left, 5);
  seedRuns(w, [...seed(6, { phase: "build-2" }), ...seed(7, { phase: "diagnose-build-2" }), ...seed(6, { phase: "fix-2" })]);
  for (const [phase, line] of [["build-2", SPENT_LINE], ["fix-2", BOUND_LINE]]) {
    const again = await inproc(w, { phase });
    assert.equal(again.stdout, line);
    assert.equal(again.status, 1);
  }
  assert.equal(count(w, "t"), 2);
  assert.equal(readRuns(w).runs.length, 19);
});

test("a diagnose phase is refused when its number is out of range or its spelling is not exact, with the one line of the four forms", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const before = listing(w);
  const bads = ["diagnose-build-0", "diagnose-build-4", "diagnose-fix-0", "diagnose-fix-100", "diagnose-fix-01", "diagnose-1", "diagnose-diagnose-build-1", "Diagnose-build-1", "diagnose-build-1 "];
  for (const bad of bads) {
    const r = await inproc(w, { phase: bad });
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, `--phase ${bad.trim()} is not build-1 to build-3, fix-1 to fix-99, diagnose-build-1 to diagnose-build-3 or diagnose-fix-1 to diagnose-fix-99\n`);
  }
  assert.equal(count(w, "t"), 0);
  assert.deepEqual(listing(w), before);
});

// ---- reruns

const ONE = [TESTS[1]];
const BOUND_LINE = '{"status":"bound","exitCode":null,"log":null,"left":0}\n';
const SPENT_LINE = '{"status":"bound","exitCode":null,"log":null,"left":0,"spent":true}\n';
const ENTRY_KEYS = ["issue", "destination", "phase", "tests", "status", "exitCode", "log"];

// Nothing of the run folder changes: no entry, no new file.
async function refusedRerun(w, o, pattern) {
  const read = () => (fs.existsSync(runsPath(w)) ? fs.readFileSync(runsPath(w), "utf8") : null);
  const before = read();
  const files = listing(w);
  refused(await inproc(w, { rerun: true, ...o }), 2, pattern);
  assert.equal(read(), before);
  assert.deepEqual(listing(w), files);
}

test("a rerun after a full run starts the command with its selectors alone and appends an entry whose last key is rerun, which a full run's entry lacks", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "env", w.file("env.json"), "MILESTONE_TESTS") } });
  ok(await inproc(w));
  const out = ok(await inproc(w, { tests: ONE, rerun: true }));
  assert.deepEqual(out, { status: "pass", exitCode: 0, log: logPath(w, 7, 2), left: 4 });
  assert.deepEqual(JSON.parse(fs.readFileSync(w.file("env.json"), "utf8")), { MILESTONE_TESTS: TESTS[1] });
  const { runs } = readRuns(w);
  assert.deepEqual(Object.keys(runs[0]), ENTRY_KEYS);
  assert.deepEqual(Object.keys(runs[1]), [...ENTRY_KEYS, "rerun"]);
  assert.deepEqual(runs[1], { issue: 7, destination: "Tablet", phase: "build-1", tests: ONE, status: "pass", exitCode: 0, log: out.log, rerun: true });
});

test("--rerun stands anywhere among the flags, and a value or a second --rerun exits 2 with one line and starts nothing", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, seed(1));
  const files = listing(w);
  const good = argv(w, { tests: ONE });
  for (const [extra, pattern] of [
    [["--rerun=1"], /^--rerun takes no value$/],
    [["--rerun="], /^--rerun takes no value$/],
    [["--rerun", "--rerun"], /^--rerun given twice$/],
    [["--rerun", "yes"], /^unknown argument yes$/],
  ]) {
    refused(await execute([...good, ...extra]), 2, pattern);
  }
  assert.equal(count(w, "t"), 0);
  assert.deepEqual(listing(w), files);
  for (const at of [1, 3, good.length]) ok(await execute(good.toSpliced(at, 0, "--rerun"), { pollMs: 20, waitMs: 8000 }));
  assert.deepEqual(
    readRuns(w).runs.map((r) => r.rerun),
    [undefined, true, true, true],
  );
});

test("the usage line and the header comment of destination.js name --rerun and --defer", async () => {
  refused(await execute(["start"]), 2, /^usage: .* \[--rerun\] \[--defer\]$/);
  const header = fs.readFileSync(DEST, "utf8").split("\nconst fs")[0];
  assert.match(header, /\[--rerun\] \[--defer\]/);
  assert.match(header, /--defer records .*starts no command/);
});

test("a rerun with no full run of the issue and destination is refused at once, starts nothing and writes nothing", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const line = /^--rerun needs a full run of issue 7 on Tablet first: run every test without --rerun$/;
  await refusedRerun(w, {}, line);
  for (const runs of [[], seed(1, { rerun: true }), seed(1, { issue: 8 }), seed(1, { destination: "Desktop" })]) {
    seedRuns(w, runs);
    await refusedRerun(w, {}, line);
  }
  // The refusal comes before a worker starts, so a held lock of the run does not turn it into busy.
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  await refusedRerun(w, {}, line);
  assert.equal(count(w, "t"), 0);
});

test("a rerun with a selector outside the newest full run of the issue and destination is refused, though an older full run holds it", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, [
    ...seed(1),
    ...seed(1, { phase: "fix-1", tests: [TESTS[0]], status: "timeout" }),
    ...seed(1, { phase: "fix-1", tests: ONE, rerun: true }),
    ...seed(1, { issue: 8 }),
    ...seed(1, { destination: "Desktop" }),
  ]);
  const line = new RegExp(`^--rerun refused: ${TESTS[1]} is not in the newest full run of issue 7 on Tablet$`);
  for (const phase of ["build-1", "fix-1", "diagnose-fix-1"]) await refusedRerun(w, { phase }, line);
  await refusedRerun(w, { phase: "build-2", tests: ONE }, line);
  assert.equal(count(w, "t"), 0);
  // The newest full run of one phase serves the reruns of another.
  assert.equal(ok(await inproc(w, { phase: "build-2", tests: [TESTS[0]], rerun: true })).status, "pass");
});

const TEMPORARY = "UiTests/SheetTests/testTemporaryProbe";

test("a rerun outside a diagnose phase is refused as one with no full run when the issue and destination have diagnose runs alone", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, [...seed(1, { phase: "diagnose-build-1" }), ...seed(1, { phase: "diagnose-fix-1", status: "pass", exitCode: 0 })]);
  const line = /^--rerun needs a full run of issue 7 on Tablet first: run every test without --rerun$/;
  for (const phase of ["build-1", "fix-1"]) await refusedRerun(w, { phase, tests: ONE }, line);
  assert.equal(count(w, "t"), 0);
});

test("a rerun outside a diagnose phase takes the build or fix full run, though a diagnose run is newer", async () => {
  for (const phase of ["build-1", "fix-1"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    seedRuns(w, [...seed(1, { phase }), ...seed(1, { phase: `diagnose-${phase}`, tests: [TESTS[0], TEMPORARY] })]);
    await refusedRerun(w, { phase, tests: [TEMPORARY] }, new RegExp(`^--rerun refused: ${TEMPORARY} is not in the newest full run of issue 7 on Tablet$`));
    assert.equal(ok(await inproc(w, { phase, tests: ONE, rerun: true })).status, "pass");
    assert.equal(count(w, "t"), 1);
  }
});

test("a rerun inside a diagnose phase takes the newest full run of any phase, a diagnose one included", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, [...seed(1), ...seed(1, { phase: "diagnose-build-1", tests: [TEMPORARY] })]);
  const line = new RegExp(`^--rerun refused: ${TESTS[1]} is not in the newest full run of issue 7 on Tablet$`);
  for (const phase of ["diagnose-build-1", "diagnose-fix-1"]) await refusedRerun(w, { phase, tests: ONE }, line);
  assert.equal(ok(await inproc(w, { phase: "diagnose-fix-1", tests: [TEMPORARY], rerun: true })).status, "pass");
  assert.equal(count(w, "t"), 1);
});

test("a rerun counts toward the bound, and a build or fix phase with one run left refuses it while the line without --rerun runs", async () => {
  for (const phase of ["build-1", "fix-1"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    seedRuns(w, seed(4, { phase }));
    assert.equal(ok(await inproc(w, { phase, tests: ONE, rerun: true })).left, 1);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    await refusedRerun(w, { phase, tests: ONE }, new RegExp(`^--rerun refused: the last run of ${phase} is kept for the full set: run every test without --rerun$`));
    assert.equal(count(w, "t"), 1);
    assert.equal(ok(await inproc(w, { phase, tests: ONE })).left, 0);
    assert.equal(count(w, "t"), 2);
  }
});

test("a diagnose phase keeps no run back, so a rerun takes its seventh run", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, seed(6, { phase: "diagnose-build-1" }));
  assert.deepEqual(ok(await inproc(w, { phase: "diagnose-build-1", tests: ONE, rerun: true })), { status: "pass", exitCode: 0, log: logPath(w, 7, 7), left: 0 });
  assert.equal(count(w, "t"), 1);
});

test("a rerun with no run left prints bound and exits 1, whatever its selectors are", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  for (const runs of [seed(6), seed(6, { rerun: true })]) {
    seedRuns(w, runs);
    for (const tests of [ONE, ["Other/testNotInTheFullRun"]]) {
      const r = await inproc(w, { tests, rerun: true });
      assert.equal(r.stdout, BOUND_LINE);
      assert.equal(r.status, 1);
      assert.equal(r.stderr, "");
    }
  }
  assert.equal(count(w, "t"), 0);
});

test("a repeated line joins a worker at work only when both have --rerun or both lack it, and a line that differs by the flag alone gets busy", { timeout: 60000 }, async () => {
  for (const rerun of [true, false]) {
    const w = world();
    profile(w, { Tablet: { cmd: waiting(w, "t") } });
    seedRuns(w, seed(1));
    assert.equal(ok(await inproc(w, { rerun }, { waitMs: 300 })).status, "running");
    await waitFor(() => count(w, "t") === 1);
    assert.equal(JSON.parse(fs.readFileSync(workerPath(w), "utf8")).rerun, rerun || undefined);
    assert.deepEqual(ok(await inproc(w, { rerun: !rerun }, { waitMs: 20000 })), { status: "busy", exitCode: null, log: null, left: 5 });
    const joined = inproc(w, { rerun }, { waitMs: 20000 });
    await sleep(150);
    release(w, "t", 0);
    assert.equal(ok(await joined).status, "pass");
    assert.equal(count(w, "t"), 1);
    assert.equal(readRuns(w).runs.length, 2);
    assert.equal(readRuns(w).runs[1].rerun, rerun || undefined);
    await waitFor(() => !fs.existsSync(claimPath(w)));
  }
});

test("a worker word with no rerun key is that of a full run", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, seed(1));
  leftBehind(w, "running", Date.now() + 60000);
  assert.equal(ok(await inproc(w, { rerun: true }, { waitMs: 20000 })).status, "busy");
  assert.equal(ok(await inproc(w, {}, { waitMs: 300 })).status, "running");
  assert.equal(count(w, "t"), 0);
});

test("a finished rerun that outlasted the wait is delivered once to its line, also with one run left, and not to the line without --rerun", { timeout: 60000 }, async () => {
  const finished = async () => {
    const w = world();
    profile(w, { Tablet: { cmd: waiting(w, "t") } });
    seedRuns(w, seed(4));
    assert.equal(ok(await inproc(w, { rerun: true }, { waitMs: 300 })).status, "running");
    await waitFor(() => count(w, "t") === 1);
    release(w, "t", 0);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    assert.equal(JSON.parse(fs.readFileSync(workerPath(w), "utf8")).status, "done");
    return w;
  };
  const same = await finished();
  assert.deepEqual(ok(await inproc(same, { rerun: true })), { status: "pass", exitCode: 0, log: logPath(same, 7, 5), left: 1 });
  assert.equal(count(same, "t"), 1);
  await refusedRerun(same, {}, /kept for the full set/);
  const other = await finished();
  assert.deepEqual(ok(await inproc(other)), { status: "pass", exitCode: 0, log: logPath(other, 7, 6), left: 0 });
  assert.equal(count(other, "t"), 2);
});

test("a rerun that waited for gate.lock is judged again under it, and starts no command when a selector or its spare run is gone", { timeout: 60000 }, async () => {
  for (const [later, pattern] of [
    [[...seed(1), ...seed(1, { tests: [TESTS[0]] })], /^--rerun refused: .* is not in the newest full run of issue 7 on Tablet$/],
    [seed(5), /^--rerun refused: the last run of build-1 is kept for the full set/],
  ]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    seedRuns(w, seed(1));
    fs.writeFileSync(lockPath(w), `${process.pid}\n`);
    const call = inproc(w, { tests: ONE, rerun: true }, { waitMs: 20000 });
    await waitFor(() => fs.existsSync(workerPath(w)));
    seedRuns(w, later);
    const before = fs.readFileSync(runsPath(w), "utf8");
    fs.rmSync(lockPath(w));
    refused(await call, 2, pattern);
    assert.equal(count(w, "t"), 0);
    assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    lockGone(w);
  }
});

test("a run record whose rerun is not true is no record", async () => {
  const { validDestinationRuns } = require(path.resolve(__dirname, "..", "scripts", "engine", "state.js"));
  assert.equal(validDestinationRuns({ runs: seed(1, { rerun: true }) }), true);
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  for (const rerun of [false, null, "true", 1]) {
    assert.equal(validDestinationRuns({ runs: seed(1, { rerun }) }), false, String(rerun));
    seedRuns(w, seed(1, { rerun }));
    refused(await inproc(w), 2, /destinations\.json/);
  }
  assert.equal(count(w, "t"), 0);
});

// ---- the totals

const runsOf = (...groups) => groups.flatMap(([n, phase]) => seed(n, { phase }));

// A bound reply starts no command and writes nothing.
async function boundCall(w, o, line) {
  const before = fs.readFileSync(runsPath(w), "utf8");
  const files = listing(w);
  const started = count(w, "t");
  const r = await inproc(w, o);
  assert.equal(r.stdout, line, o.phase);
  assert.equal(r.status, 1);
  assert.equal(r.stderr, "");
  assert.equal(count(w, "t"), started);
  assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
  assert.deepEqual(listing(w), files);
}

test("the build phases and their diagnose phases of one issue and destination share 13 runs, and the fix phases share another 13", async () => {
  for (const [side, other] of [
    ["build", "fix"],
    ["fix", "build"],
  ]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") }, Desktop: { cmd: counted(w, "d") } });
    seedRuns(w, runsOf([6, `${side}-1`], [7, `diagnose-${side}-1`]));
    // The first two phases are bound by the total alone, the last two by their own limit too.
    for (const phase of [`${side}-2`, `diagnose-${side}-2`, `${side}-1`, `diagnose-${side}-1`]) await boundCall(w, { phase }, SPENT_LINE);
    assert.equal(ok(await inproc(w, { phase: `${other}-1` })).left, 5);
    assert.equal(ok(await inproc(w, { phase: `${side}-2`, destination: "Desktop" })).left, 5);
    assert.equal(ok(await inproc(w, { phase: `${side}-2`, issue: "8" })).left, 5);
  }
});

test("left is the lower count of the phase limit and the total in busy, deferred, running and run result replies", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: waiting(w, "t") } }, { testsAtEnd: true });
  seedRuns(w, runsOf([6, "build-1"], [5, "diagnose-build-1"]));
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  assert.equal(ok(await inproc(w, { phase: "build-2" }, { waitMs: 300 })).left, 2);
  assert.equal(ok(await inproc(w, { phase: "diagnose-build-2" }, { waitMs: 300 })).left, 1);
  fs.rmSync(lockPath(w));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  assert.deepEqual(ok(await inproc(w, { phase: "build-2", defer: true })), deferredReply(2));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  const first = ok(await inproc(w, { phase: "build-2" }, { waitMs: 300 }));
  assert.equal(first.status, "running");
  assert.equal(first.left, 1);
  release(w, "t", 0);
  const last = ok(await inproc(w, { phase: "build-2" }, { waitMs: 20000 }));
  assert.equal(last.status, "pass");
  assert.equal(last.left, 1);

  const even = world();
  profile(even, { Tablet: { cmd: counted(even, "t") } });
  seedRuns(even, runsOf([6, "build-1"], [6, "diagnose-build-1"]));
  const out = ok(await inproc(even, { phase: "build-2" }));
  assert.equal(out.status, "pass");
  assert.equal(out.left, 0);
});

test("a diagnose phase leaves 1 run of its total for the full run that proves a fix", async () => {
  for (const side of ["build", "fix"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    seedRuns(w, runsOf([6, `${side}-1`], [5, `diagnose-${side}-1`]));
    assert.equal(ok(await inproc(w, { phase: `diagnose-${side}-2` })).left, 0);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    await boundCall(w, { phase: `diagnose-${side}-2` }, SPENT_LINE);
    assert.equal(ok(await inproc(w, { phase: `${side}-2` })).left, 0);
    assert.equal(count(w, "t"), 2);
  }
});

test("a build or fix phase refuses a rerun that would take the last run of the total, while the line without --rerun runs", async () => {
  for (const side of ["build", "fix"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    seedRuns(w, runsOf([6, `${side}-1`], [5, `diagnose-${side}-1`]));
    const phase = `${side}-2`;
    assert.equal(ok(await inproc(w, { phase, tests: ONE, rerun: true })).left, 1);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    await refusedRerun(w, { phase, tests: ONE }, new RegExp(`^--rerun refused: the last run of ${phase} is kept for the full set: run every test without --rerun$`));
    assert.equal(ok(await inproc(w, { phase, tests: ONE })).left, 0);
    assert.equal(count(w, "t"), 2);
  }
});

test("a call that waited for gate.lock reads both counts under it, and is bound once other entries spent the total", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, seed(1));
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  const call = inproc(w, { phase: "build-2" }, { waitMs: 20000 });
  await waitFor(() => fs.existsSync(workerPath(w)));
  seedRuns(w, runsOf([6, "build-1"], [7, "diagnose-build-1"]));
  const before = fs.readFileSync(runsPath(w), "utf8");
  fs.rmSync(lockPath(w));
  const r = await call;
  assert.equal(r.stdout, SPENT_LINE, `status ${r.status}, stderr: ${r.stderr}`);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(count(w, "t"), 0);
  assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
  await waitFor(() => !fs.existsSync(claimPath(w)));
  lockGone(w);
});

test("a run folder that already holds more than 13 runs of one total is bound, and its record keeps its shape", async () => {
  const { validDestinationRuns } = require(path.resolve(__dirname, "..", "scripts", "engine", "state.js"));
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, runsOf([6, "build-1"], [7, "diagnose-build-1"], [6, "build-2"]));
  for (const phase of ["build-3", "diagnose-build-3"]) await boundCall(w, { phase }, SPENT_LINE);
  assert.ok(validDestinationRuns(readRuns(w)));
});

const startedAfter = (w, text) => fs.writeFileSync(path.join(w.folder, "destinations-start.json"), text);

test("the runs an earlier start left spend neither the phase limit nor the total, and the runs since the start spend both", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  const earlier = runsOf([6, "build-1"], [7, "diagnose-build-1"], [6, "fix-1"], [7, "diagnose-fix-1"]);
  seedRuns(w, earlier);
  startedAfter(w, `{"earlier":${earlier.length}}\n`);
  for (const phase of ["build-1", "fix-1"]) {
    const out = ok(await inproc(w, { phase }));
    assert.deepEqual([out.left, out.log], [5, logPath(w, 7, readRuns(w).runs.length)]);
    await waitFor(() => !fs.existsSync(claimPath(w)));
  }
  seedRuns(w, [...earlier, ...runsOf([6, "build-1"])]);
  await boundCall(w, { phase: "build-1" }, BOUND_LINE);
  seedRuns(w, [...earlier, ...runsOf([6, "build-1"], [7, "diagnose-build-1"])]);
  await boundCall(w, { phase: "build-2" }, SPENT_LINE);
});

test("a start record that holds no count leaves every run counted", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  seedRuns(w, runsOf([6, "build-1"], [7, "diagnose-build-1"]));
  for (const text of ["{ nope", "null", '{"earlier":"13"}', '{"earlier":-1}']) {
    startedAfter(w, text);
    await boundCall(w, { phase: "build-2" }, SPENT_LINE);
  }
});

// ---- deferrals

// The command counts itself, so a deferral that starts it is seen.
function deferWorld() {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } }, { testsAtEnd: true });
  return w;
}
const NOT_AT_END = /^--defer refused: testsAtEnd is not true in driver\.json of the main working folder$/;
const DEFERRED_ENTRY = { issue: 7, destination: "Tablet", phase: "build-1", tests: TESTS, status: "deferred", exitCode: null, log: "" };
const deferredRuns = (n) => seed(n, { status: "deferred", exitCode: null, log: "" });
const deferredReply = (left) => ({ status: "deferred", exitCode: null, log: null, left });

test("--defer starts no command, writes no log and appends one deferred entry to a destinations.json it creates", async () => {
  const w = deferWorld();
  assert.ok(!fs.existsSync(runsPath(w)));
  const r = cli(w, { defer: true });
  assert.equal(r.stdout, '{"status":"deferred","exitCode":null,"log":null,"left":6}\n');
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  assert.deepEqual(readRuns(w), { runs: [DEFERRED_ENTRY] });
  assert.deepEqual(Object.keys(readRuns(w).runs[0]), ENTRY_KEYS);
  assert.ok(require(path.resolve(__dirname, "..", "scripts", "engine", "state.js")).validDestinationRuns(readRuns(w)));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  assert.deepEqual(listing(w), ["destinations.json"]);
  assert.equal(count(w, "t"), 0);
});

test("--defer is refused with testsAtEnd false or absent, on a phase that is not build- and with --rerun, and changes nothing", async () => {
  const w = deferWorld();
  seedRuns(w, seed(1));
  const before = fs.readFileSync(runsPath(w), "utf8");
  const files = listing(w);
  const refusedDefer = async (o, pattern) => {
    refused(await inproc(w, { defer: true, ...o }), 2, pattern);
    assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
    assert.deepEqual(listing(w), files);
  };
  await refusedDefer({ rerun: true }, /^--defer cannot be given with --rerun$/);
  for (const phase of ["fix-1", "fix-99", "diagnose-build-1", "diagnose-fix-1"]) {
    await refusedDefer({ phase }, new RegExp(`^--defer refused: --phase ${phase} is not a build phase$`));
  }
  for (const extra of [{}, { testsAtEnd: false }]) {
    profile(w, { Tablet: { cmd: counted(w, "t") } }, extra);
    await refusedDefer({}, NOT_AT_END);
  }
  // The two flag judgments come before the profile is read.
  fs.rmSync(path.join(w.root, ".milestone-config", "driver.json"));
  await refusedDefer({ phase: "fix-1" }, /is not a build phase$/);
  await refusedDefer({ rerun: true }, /^--defer cannot be given with --rerun$/);
  assert.equal(count(w, "t"), 0);
});

test("a testsAtEnd true written only in the driver.json of a linked worktree allows no deferral", () => {
  const w = world();
  const linked = w.repo.worktree;
  profile(w, { Tablet: { cmd: counted(w, "t") } }, { testsAtEnd: true }, linked);
  refused(cli(w, { repo: linked, defer: true }, {}, linked), 2, NOT_AT_END);
  assert.deepEqual(listing(w), []);
  assert.equal(count(w, "t"), 0);
});

test("a --defer call that waited for gate.lock is judged again under it, and writes no entry once testsAtEnd is not true", { timeout: 60000 }, async () => {
  const w = deferWorld();
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  const call = inproc(w, { defer: true }, { waitMs: 20000 });
  await waitFor(() => fs.existsSync(workerPath(w)));
  assert.equal(JSON.parse(fs.readFileSync(workerPath(w), "utf8")).defer, true);
  profile(w, { Tablet: { cmd: counted(w, "t") } }, { testsAtEnd: false });
  fs.rmSync(lockPath(w));
  refused(await call, 2, NOT_AT_END);
  assert.ok(!fs.existsSync(runsPath(w)));
  assert.equal(count(w, "t"), 0);
  await waitFor(() => !fs.existsSync(claimPath(w)));
  lockGone(w);
});

test("--defer stands anywhere among the flags, and a value or a second --defer exits 2 with one line and writes nothing", async () => {
  const w = deferWorld();
  const good = argv(w);
  for (const [extra, pattern] of [
    [["--defer=1"], /^--defer takes no value$/],
    [["--defer="], /^--defer takes no value$/],
    [["--defer", "--defer"], /^--defer given twice$/],
  ]) {
    refused(await execute([...good, ...extra]), 2, pattern);
  }
  assert.deepEqual(listing(w), []);
  for (const at of [1, 3, good.length]) assert.deepEqual(ok(await execute(good.toSpliced(at, 0, "--defer"), { pollMs: 20, waitMs: 8000 })), deferredReply(6));
  assert.deepEqual(readRuns(w).runs, [DEFERRED_ENTRY, DEFERRED_ENTRY, DEFERRED_ENTRY]);
  assert.equal(count(w, "t"), 0);
});

test("a --defer call with no --test, an unknown destination, no run folder or a destinations.json that does not parse is refused as a run is", async () => {
  const w = deferWorld();
  fs.writeFileSync(runsPath(w), "{ nope");
  refused(await inproc(w, { defer: true }), 2, /^destinations\.json does not parse$/);
  assert.equal(fs.readFileSync(runsPath(w), "utf8"), "{ nope");
  seedRuns(w, seed(1));
  const before = fs.readFileSync(runsPath(w), "utf8");
  refused(await inproc(w, { defer: true, tests: [] }), 2, /^--test is required$/);
  refused(await inproc(w, { defer: true, destination: "Phone" }), 2, /^--destination Phone is not an entry of testDestinations$/);
  assert.equal(fs.readFileSync(runsPath(w), "utf8"), before);
  assert.deepEqual(listing(w), ["destinations.json"]);
  fs.rmSync(w.folder, { recursive: true });
  refused(await inproc(w, { defer: true }), 2, /run folder/);
  assert.ok(!fs.existsSync(w.folder));
});

test("a gate.lock held for the whole wait gives a --defer call busy, exit 0 and no entry", async () => {
  const w = deferWorld();
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  assert.deepEqual(ok(await inproc(w, { defer: true }, { waitMs: 300 })), { status: "busy", exitCode: null, log: null, left: 6 });
  fs.rmSync(lockPath(w));
  await sleep(300);
  assert.ok(!fs.existsSync(runsPath(w)));
});

test("a --defer line is busy while a worker of the issue is at work on a full run, and neither line gets the other's finished result", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: waiting(w, "t") } }, { testsAtEnd: true });
  assert.equal(ok(await inproc(w, {}, { waitMs: 300 })).status, "running");
  await waitFor(() => count(w, "t") === 1);
  assert.equal(JSON.parse(fs.readFileSync(workerPath(w), "utf8")).defer, undefined);
  assert.deepEqual(ok(await inproc(w, { defer: true }, { waitMs: 20000 })), { status: "busy", exitCode: null, log: null, left: 6 });
  release(w, "t", 0);
  await waitFor(() => !fs.existsSync(claimPath(w)));
  assert.equal(JSON.parse(fs.readFileSync(workerPath(w), "utf8")).status, "done");
  assert.deepEqual(ok(await inproc(w, { defer: true })), deferredReply(5));
  assert.deepEqual(
    readRuns(w).runs.map((r) => r.status),
    ["pass", "deferred"],
  );
  await waitFor(() => !fs.existsSync(claimPath(w)));
  const word = { pid: deadPid(), destination: "Tablet", phase: "build-1", tests: TESTS, defer: true, status: "done", result: deferredReply(1) };
  fs.writeFileSync(workerPath(w), `${JSON.stringify(word)}\n`);
  assert.deepEqual(ok(await inproc(w, {}, { waitMs: 20000 })), { status: "pass", exitCode: 0, log: logPath(w, 7, 3), left: 4 });
  assert.equal(count(w, "t"), 2);
  await waitFor(() => !fs.existsSync(claimPath(w)));
  // The same word is delivered once to the line it belongs to.
  fs.writeFileSync(workerPath(w), `${JSON.stringify(word)}\n`);
  assert.deepEqual(ok(await inproc(w, { defer: true })), deferredReply(1));
  assert.ok(!fs.existsSync(workerPath(w)));
  assert.equal(readRuns(w).runs.length, 3);
});

test("a deferred entry counts toward no bound: left, busy included, and the count under gate.lock skip it", async () => {
  const w = deferWorld();
  seedRuns(w, deferredRuns(6));
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  assert.equal(ok(await inproc(w, {}, { waitMs: 300 })).left, 6);
  fs.rmSync(lockPath(w));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  // The log number still counts every entry of the issue.
  assert.deepEqual(ok(await inproc(w)), { status: "pass", exitCode: 0, log: logPath(w, 7, 7), left: 5 });
  seedRuns(w, [...seed(5), ...deferredRuns(3)]);
  assert.deepEqual(ok(await inproc(w)), { status: "pass", exitCode: 0, log: logPath(w, 7, 9), left: 0 });
  assert.equal((await inproc(w)).stdout, BOUND_LINE);
  assert.equal(count(w, "t"), 2);
});

test("a --defer call is never bound, and on a phase that holds 6 run entries it records the deferral with left 0", async () => {
  const w = deferWorld();
  seedRuns(w, seed(2));
  assert.deepEqual(ok(await inproc(w, { defer: true })), deferredReply(4));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  seedRuns(w, seed(6));
  assert.deepEqual(ok(await inproc(w, { defer: true })), deferredReply(0));
  assert.equal(readRuns(w).runs.length, 7);
  assert.deepEqual(readRuns(w).runs[6], DEFERRED_ENTRY);
  assert.equal(count(w, "t"), 0);
});

test("a --defer call is recorded with left 0 once the total is spent, and deferred entries count toward no total", async () => {
  const w = deferWorld();
  seedRuns(w, [...seed(1), ...deferredRuns(13)]);
  assert.equal(ok(await inproc(w, { phase: "build-2" })).left, 5);
  await waitFor(() => !fs.existsSync(claimPath(w)));
  seedRuns(w, runsOf([6, "build-1"], [7, "diagnose-build-1"]));
  assert.deepEqual(ok(await inproc(w, { phase: "build-2", defer: true })), deferredReply(0));
  assert.equal(readRuns(w).runs.length, 14);
  assert.equal(count(w, "t"), 1);
});

test("a rerun after a deferred entry takes its selectors as the full set", async () => {
  const w = deferWorld();
  ok(await inproc(w, { defer: true }));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  await refusedRerun(w, { tests: ["Other/testNotRecorded"] }, /^--rerun refused: Other\/testNotRecorded is not in the newest full run of issue 7 on Tablet$/);
  assert.deepEqual(ok(await inproc(w, { tests: ONE, rerun: true })), { status: "pass", exitCode: 0, log: logPath(w, 7, 2), left: 5 });
  assert.equal(count(w, "t"), 1);
});

// ---- the lock and the worker

test("a lock held by a live process for the whole wait gives busy, exit 0, no entry and no change to the lock, and the worker starts nothing after", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  const r = await inproc(w, {}, { waitMs: 300 });
  assert.deepEqual(ok(r), { status: "busy", exitCode: null, log: null, left: 6 });
  assert.ok(!fs.existsSync(runsPath(w)));
  assert.equal(fs.readFileSync(lockPath(w), "utf8"), `${process.pid}\n`);
  fs.rmSync(lockPath(w));
  await sleep(300);
  assert.equal(count(w, "t"), 0);
  assert.ok(!fs.existsSync(runsPath(w)));
  assert.ok(!fs.existsSync(claimPath(w)));
});

test("a lock that names a dead process is replaced", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  fs.writeFileSync(lockPath(w), `${deadPid()}\n`);
  ok(await inproc(w));
  assert.equal(count(w, "t"), 1);
  lockGone(w);
});

test("a command still at work when the wait ends prints running, and the same line joins that worker and starts no second command", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: waiting(w, "t") } });
  const first = ok(await inproc(w, {}, { waitMs: 300 }));
  assert.deepEqual(first, { status: "running", exitCode: null, log: logPath(w, 7, 1), left: 5 });
  await waitFor(() => count(w, "t") === 1);
  assert.ok(!fs.existsSync(runsPath(w)));
  const second = inproc(w, {}, { waitMs: 20000 });
  await sleep(150);
  release(w, "t", 0);
  assert.deepEqual(ok(await second), { status: "pass", exitCode: 0, log: first.log, left: 5 });
  assert.equal(count(w, "t"), 1);
  assert.equal(readRuns(w).runs.length, 1);
  await waitFor(() => !fs.existsSync(claimPath(w)));
  lockGone(w);
});

test("the joined result carries the exit code of its status, and a result that landed before the join is delivered once", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: waiting(w, "t") } });
  ok(await inproc(w, {}, { waitMs: 200 }));
  await waitFor(() => count(w, "t") === 1);
  release(w, "t", 3);
  await waitFor(() => fs.existsSync(runsPath(w)));
  const joined = await inproc(w);
  assert.deepEqual(ok(joined, 1), { status: "fail", exitCode: 3, log: logPath(w, 7, 1), left: 5 });
  assert.equal(count(w, "t"), 1);
  // The result went once: the same line now starts a new command, which finds the release file and ends at once.
  await waitFor(() => !fs.existsSync(claimPath(w)));
  assert.deepEqual(ok(await inproc(w), 1), { status: "fail", exitCode: 3, log: logPath(w, 7, 2), left: 4 });
  assert.equal(count(w, "t"), 2);
});

// A worker killed by SIGKILL, the OOM killer or a reboot leaves its word as `waiting` or `running`, and its pid may belong to an unrelated process by the next call. The test's own pid stands for that process.
const strayWord = (w, status, expires) =>
  fs.writeFileSync(
    workerPath(w),
    `${JSON.stringify({ pid: process.pid, destination: "Tablet", phase: "build-1", tests: TESTS, status, ...(status === "running" ? { log: logPath(w, 7, 1), left: 5 } : {}), expires })}\n`,
  );

test("a worker word that is past its expiry is dead whatever process holds its pid, so the same line starts a new worker", async () => {
  for (const status of ["running", "waiting"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    strayWord(w, status, Date.now() - 1000);
    const started = Date.now();
    assert.deepEqual(ok(await inproc(w, {}, { waitMs: 20000 })), { status: "pass", exitCode: 0, log: logPath(w, 7, 1), left: 5 }, status);
    assert.ok(Date.now() - started < 10000, status);
    assert.equal(count(w, "t"), 1, status);
    assert.equal(readRuns(w).runs.length, 1, status);
  }
});

test("a call that joined a worker whose word expires meanwhile ends with a refusal and not with the rest of its wait", async () => {
  for (const status of ["running", "waiting"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    strayWord(w, status, Date.now() + 3000);
    const started = Date.now();
    refused(await inproc(w, {}, { waitMs: 20000 }), 2, /ended without a result/);
    assert.ok(Date.now() - started < 10000, status);
    assert.equal(count(w, "t"), 0, status);
  }
});

test("a worker word with no expiry is no word", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  fs.writeFileSync(workerPath(w), `${JSON.stringify({ pid: process.pid, destination: "Tablet", phase: "build-1", tests: TESTS, status: "waiting" })}\n`);
  ok(await inproc(w, {}, { waitMs: 20000 }));
  assert.equal(count(w, "t"), 1);
});

// What a SIGKILLed worker leaves: its word, its claim and gate.lock, all naming the test's own pid and one expiry.
const leftBehind = (w, status, expires) => {
  strayWord(w, status, expires);
  fs.writeFileSync(claimPath(w), `${process.pid} ${expires}\n`);
  fs.writeFileSync(lockPath(w), `${process.pid} ${expires}\n`);
};

test("the word, the claim and gate.lock of a worker past its expiry are all dead whatever process holds the pid, so the same line runs once and leaves no lock", async () => {
  for (const status of ["running", "waiting"]) {
    const w = world();
    profile(w, { Tablet: { cmd: counted(w, "t") } });
    leftBehind(w, status, Date.now() - 1000);
    assert.deepEqual(ok(await inproc(w, {}, { waitMs: 20000 })), { status: "pass", exitCode: 0, log: logPath(w, 7, 1), left: 5 }, status);
    assert.equal(count(w, "t"), 1, status);
    assert.equal(readRuns(w).runs.length, 1, status);
    await waitFor(() => !fs.existsSync(claimPath(w)));
    lockGone(w);
    assert.ok(!fs.existsSync(`${claimPath(w)}.replace`), status);
  }
});

test("the same three files with a live pid and a future expiry are a worker at work: another key is busy and the same key joins it", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  leftBehind(w, "running", Date.now() + 60000);
  const files = listing(w);
  assert.deepEqual(ok(await inproc(w, { phase: "build-2" }, { waitMs: 20000 })), { status: "busy", exitCode: null, log: null, left: 6 });
  assert.deepEqual(ok(await inproc(w, {}, { waitMs: 300 })), { status: "running", exitCode: null, log: logPath(w, 7, 1), left: 5 });
  assert.equal(count(w, "t"), 0);
  assert.deepEqual(listing(w), files);
});

test("a gate.lock with a bare pid of a live process holds after the word and the claim of a dead worker are replaced", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t") } });
  strayWord(w, "running", Date.now() - 1000);
  fs.writeFileSync(claimPath(w), `${process.pid} ${Date.now() - 1000}\n`);
  fs.writeFileSync(lockPath(w), `${process.pid}\n`);
  assert.deepEqual(ok(await inproc(w, {}, { waitMs: 300 })), { status: "busy", exitCode: null, log: null, left: 6 });
  assert.equal(fs.readFileSync(lockPath(w), "utf8"), `${process.pid}\n`);
  assert.equal(count(w, "t"), 0);
  assert.ok(!fs.existsSync(runsPath(w)));
  await waitFor(() => !fs.existsSync(claimPath(w)));
});

test("a call of an issue whose worker is at work with another destination, phase or selector list prints busy at once and counts no run", { timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: waiting(w, "t") }, Desktop: { cmd: counted(w, "d") } });
  ok(await inproc(w, {}, { waitMs: 200 }));
  await waitFor(() => count(w, "t") === 1);
  const files = listing(w);
  for (const other of [{ destination: "Desktop" }, { phase: "build-2" }, { tests: [TESTS[1], TESTS[0]] }, { tests: [TESTS[0]] }]) {
    const started = Date.now();
    assert.deepEqual(ok(await inproc(w, other, { waitMs: 20000 })), { status: "busy", exitCode: null, log: null, left: 6 });
    assert.ok(Date.now() - started < 5000);
  }
  assert.equal(count(w, "t"), 1);
  assert.equal(count(w, "d"), 0);
  assert.deepEqual(listing(w), files);
  // Another issue is another worker, and it waits for the lock of the run.
  const queued = inproc(w, { issue: "8", destination: "Desktop" }, { waitMs: 200 });
  assert.equal(ok(await queued).status, "busy");
  release(w, "t", 0);
  assert.equal(ok(await inproc(w, {}, { waitMs: 20000 })).status, "pass");
  assert.equal(readRuns(w).runs.length, 1);
});

test("the worker holds gate.lock for the length of the command, and a gate.js call made meanwhile waits for it", { ...POSIX, timeout: 60000 }, async () => {
  const w = world();
  w.git("checkout", "-b", RUN);
  profile(w, { Tablet: { cmd: `${cmd(w, "lock", lockPath(w), w.file("seen.json"))} && ${waiting(w, "t")}` } }, { unitTestCmd: cmd(w, "write", w.file("gate-ran"), "yes") });
  ok(await inproc(w, {}, { waitMs: 300 }));
  await waitFor(() => fs.existsSync(w.file("seen.json")));
  const seen = JSON.parse(fs.readFileSync(w.file("seen.json"), "utf8"));
  const holder = Number(seen.text.trim().split(" ")[0]);
  assert.ok(Number.isSafeInteger(holder) && alive(holder));
  assert.equal(JSON.parse(fs.readFileSync(workerPath(w), "utf8")).pid, holder);
  const gate = spawn(NODE, [GATE, "--run", RUN, "--repo", w.root], { cwd: w.root, env: w.repo.env, stdio: ["ignore", "pipe", "pipe"] });
  const closed = new Promise((resolve) => gate.on("close", (status) => resolve(status)));
  await sleep(1500);
  assert.ok(!fs.existsSync(w.file("gate-ran")), "the gate ran while the command held the lock");
  release(w, "t", 0);
  assert.equal(await closed, 0);
  assert.ok(fs.existsSync(w.file("gate-ran")));
  await waitFor(() => !fs.existsSync(claimPath(w)));
  lockGone(w);
});

test("the lock files are gone after a pass, a fail, a timeout, a missing shell and a bound", async () => {
  const w = world();
  profile(w, { Tablet: { cmd: counted(w, "t", 0) }, Desktop: { cmd: counted(w, "d", 1) } });
  ok(await inproc(w));
  lockGone(w);
  ok(await inproc(w, { destination: "Desktop" }), 1);
  lockGone(w);
  const none = path.join(temp("destination-no-shell-"), "no-such-shell");
  ok(await inproc(w, { phase: "build-2" }, { shell: none }), 1);
  lockGone(w);
  seedRuns(w, seed(6, { phase: "build-3" }));
  await inproc(w, { phase: "build-3" });
  lockGone(w);
  await waitFor(() => !fs.existsSync(claimPath(w)));
});

// ---- timeout, signals and starts that cannot happen

test("a command that outlasts the timeout is killed with its children and recorded as timeout with exit 1", { ...POSIX, timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "hold", w.file("pid")) } });
  // The timer starts at spawn, so a loaded probe needs a window that outlasts its boot before the pid file exists.
  const r = await inproc(w, {}, { timeoutMs: 5000, waitMs: 20000 });
  assert.deepEqual(ok(r, 1), { status: "timeout", exitCode: 1, log: logPath(w, 7, 1), left: 5 });
  assert.deepEqual(readRuns(w).runs[0], { issue: 7, destination: "Tablet", phase: "build-1", tests: TESTS, status: "timeout", exitCode: 1, log: logPath(w, 7, 1) });
  await waitFor(() => fs.existsSync(w.file("pid")) && fs.readFileSync(w.file("pid"), "utf8") !== "");
  await waitFor(() => !alive(Number(fs.readFileSync(w.file("pid"), "utf8"))));
  lockGone(w);
});

test("a command that ignores SIGTERM is killed with SIGKILL after 2000 ms", { ...POSIX, timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "stubborn", w.file("pid")) } });
  const started = Date.now();
  const r = await inproc(w, {}, { timeoutMs: 5000, waitMs: 20000 });
  assert.equal(ok(r, 1).status, "timeout");
  assert.ok(Date.now() - started >= 6900, `${Date.now() - started} ms`);
  await waitFor(() => fs.existsSync(w.file("pid")) && fs.readFileSync(w.file("pid"), "utf8") !== "");
  // A killed grandchild can still exist until init reaps it.
  await waitFor(() => !alive(Number(fs.readFileSync(w.file("pid"), "utf8"))));
  lockGone(w);
});

test("timeoutSeconds is the entry's as readConfig returns it, and 1200 for an entry with cmd alone", async () => {
  const w = world();
  const seen = [];
  const workerArgs = (o) => ["work", ...argv(w, o).slice(1), "--until", String(Date.now() + 5000), "--poll-ms", "20"];
  profile(w, { Tablet: { cmd: counted(w, "t") }, Desktop: { cmd: counted(w, "d"), timeoutSeconds: 90 } });
  await execute(workerArgs({}), { onStart: (info) => seen.push(info.timeoutMs) });
  await execute(workerArgs({ destination: "Desktop" }), { onStart: (info) => seen.push(info.timeoutMs) });
  assert.deepEqual(seen, [1200000, 90000]);
  assert.equal(readRuns(w).runs.length, 2);
});

test("a start that cannot happen, a signal and a spawn error are fail with no exit code", POSIX, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: "kill -9 $$" }, Desktop: { cmd: counted(w, "d") }, Phone: { cmd: counted(w, "p") } });
  assert.deepEqual(ok(await inproc(w), 1), { status: "fail", exitCode: null, log: logPath(w, 7, 1), left: 5 });
  fs.writeFileSync(w.file("outside.txt"), "keep\n");
  fs.symlinkSync(w.file("outside.txt"), logPath(w, 7, 2));
  assert.deepEqual(ok(await inproc(w, { destination: "Desktop" }), 1), { status: "fail", exitCode: null, log: logPath(w, 7, 2), left: 5 });
  assert.equal(fs.readFileSync(w.file("outside.txt"), "utf8"), "keep\n");
  assert.equal(count(w, "d"), 0);
  const none = path.join(temp("destination-no-shell-"), "no-such-shell");
  assert.deepEqual(ok(await inproc(w, { destination: "Phone" }, { shell: none }), 1), { status: "fail", exitCode: null, log: logPath(w, 7, 3), left: 5 });
  assert.deepEqual(
    readRuns(w).runs.map((r) => [r.status, r.exitCode]),
    [["fail", null], ["fail", null], ["fail", null]],
  );
  lockGone(w);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  test(`${signal} to the worker kills the command's process tree, removes its lock and appends no entry`, { ...POSIX, timeout: 60000 }, async () => {
    const w = world();
    profile(w, { Tablet: { cmd: cmd(w, "hold", w.file("pid")) } });
    ok(await inproc(w, {}, { waitMs: 300 }));
    await waitFor(() => fs.existsSync(w.file("pid")) && fs.readFileSync(w.file("pid"), "utf8") !== "");
    const worker = JSON.parse(fs.readFileSync(workerPath(w), "utf8")).pid;
    const command = Number(fs.readFileSync(w.file("pid"), "utf8"));
    assert.ok(alive(worker) && alive(command));
    process.kill(worker, signal);
    await waitFor(() => !alive(worker) && !alive(command));
    lockGone(w);
    assert.ok(!fs.existsSync(claimPath(w)));
    assert.ok(!fs.existsSync(runsPath(w)));
  });
}

test("a signal to the worker leaves a lock that names another process in place", { ...POSIX, timeout: 60000 }, async () => {
  const w = world();
  profile(w, { Tablet: { cmd: cmd(w, "relock", lockPath(w), "424242", w.file("pid")) } });
  ok(await inproc(w, {}, { waitMs: 400 }));
  await waitFor(() => fs.existsSync(w.file("pid")) && fs.readFileSync(w.file("pid"), "utf8") !== "");
  const worker = JSON.parse(fs.readFileSync(workerPath(w), "utf8")).pid;
  process.kill(worker, "SIGTERM");
  await waitFor(() => !alive(worker) && !alive(Number(fs.readFileSync(w.file("pid"), "utf8"))));
  assert.equal(fs.readFileSync(lockPath(w), "utf8"), "424242");
});

// ---- the moved code

test("locked-run.js exports the lock, environment, kill and spawn of the gate, and gate.js defines none of them", () => {
  const moved = require(LOCKED);
  for (const name of ["takeLock", "releaseLock", "readLock", "commandEnv", "killTree", "spawnCommand"]) assert.equal(typeof moved[name], "function", name);
  const gate = fs.readFileSync(GATE, "utf8");
  assert.match(gate, /require\("\.\/shared\/locked-run\.js"\)/);
  for (const name of ["takeLock", "releaseLock", "readLock", "commandEnv", "killTree", "spawnCommand", "isLive", "tryCreate", "replaceDead", "sleep"]) {
    assert.doesNotMatch(gate, new RegExp(`(?:function|const|let|var)\\s+${name}\\b`), name);
  }
  assert.match(fs.readFileSync(DEST, "utf8"), /require\("\.\/shared\/locked-run\.js"\)/);
});

test("a lock holds a pid or a pid and an expiry, holderDead judges both, and renewLock leaves a lock that names another pid", async () => {
  const { readLock, holderDead, takeLock, renewLock, releaseLock } = require(LOCKED);
  const file = path.join(temp("locked-run-"), "x.lock");
  const write = (text) => fs.writeFileSync(file, text);
  write("123\n");
  assert.deepEqual(readLock(file), { kind: "pid", pid: 123, expires: null });
  write("123 1800000000000\n");
  assert.deepEqual(readLock(file), { kind: "pid", pid: 123, expires: 1800000000000 });
  for (const bad of ["123 abc\n", "123 456\n", "123 1800000000000 5\n", "123 -4\n", ""]) {
    write(bad);
    assert.equal(readLock(file).kind, "unknown", JSON.stringify(bad));
  }
  const now = Date.now();
  assert.equal(holderDead({ pid: process.pid, expires: null }), false);
  assert.equal(holderDead({ pid: process.pid, expires: now + 60000 }), false);
  assert.equal(holderDead({ pid: process.pid, expires: now - 1 }), true);
  assert.equal(holderDead({ pid: deadPid(), expires: null }), true);
  assert.equal(holderDead({ pid: deadPid(), expires: now + 60000 }), true);

  fs.rmSync(file);
  const bare = { lockFile: null };
  await takeLock(file, bare, { pollMs: 10 });
  assert.equal(fs.readFileSync(file, "utf8"), `${process.pid}\n`);
  releaseLock(bare);
  const st = { lockFile: null };
  await takeLock(file, st, { pollMs: 10, expires: now + 5000 });
  assert.equal(fs.readFileSync(file, "utf8"), `${process.pid} ${now + 5000}\n`);
  assert.equal(await renewLock(st, now + 9000), true);
  assert.equal(fs.readFileSync(file, "utf8"), `${process.pid} ${now + 9000}\n`);
  write(`424242 ${now + 9000}\n`);
  assert.equal(await renewLock(st, now + 12000), false);
  assert.equal(fs.readFileSync(file, "utf8"), `424242 ${now + 9000}\n`);
  assert.ok(!fs.existsSync(`${file}.replace`));
  assert.equal(await renewLock({ lockFile: null }, now + 12000), false);
});

test("the sleep, the atomic write, the selector and the run record are defined once, and gate.js and destination.js require them", () => {
  assert.equal(typeof require(LOCKED).sleep, "function");
  assert.equal(typeof require(path.resolve(__dirname, "..", "scripts", "shared", "files.js")).writeAtomic, "function");
  const state = require(path.resolve(__dirname, "..", "scripts", "engine", "state.js"));
  assert.ok(state.SELECTOR instanceof RegExp);
  assert.equal(typeof state.validDestinationRuns, "function");
  assert.equal(typeof state.isDiagnose, "function");
  const defined = (name) => new RegExp(`(?:function|const|let|var|class)\\s+${name}\\b`);
  for (const [file, names] of [
    [GATE, ["sleep", "writeAtomic", "writeGates", "SELECTOR", "validRun", "validRuns", "readText", "isDiagnose", "runOn"]],
    [DEST, ["sleep", "writeAtomic", "SELECTOR", "validRun", "isDiagnose"]],
    [LOCKED, ["Refusal", "readText"]],
  ]) {
    const text = fs.readFileSync(file, "utf8");
    for (const name of names) assert.doesNotMatch(text, defined(name), `${path.basename(file)} ${name}`);
  }
  const files = fs.readFileSync(LOCKED, "utf8");
  assert.match(files, /readPlain/);
});

// The caller polls the worker's file every few milliseconds, and Windows refuses a rename onto a file another process has open at that moment, so the worker that wrote its last word ended with the word of a running worker.
test("the atomic write tries a rename again on Windows when it is refused with EPERM, EACCES or EBUSY, and not on another system or for another code", () => {
  const { writeAtomic } = require(path.resolve(__dirname, "..", "scripts", "shared", "files.js"));
  const dir = temp("atomic-");
  const file = path.join(dir, "word");
  const realRename = fs.renameSync;
  const realPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  const refuse = (code, times) => {
    let calls = 0;
    fs.renameSync = (from, to) => {
      calls++;
      if (calls <= times) throw Object.assign(new Error(`${code}: rename`), { code });
      return realRename(from, to);
    };
    return () => calls;
  };
  const on = (platform) => Object.defineProperty(process, "platform", { ...realPlatform, value: platform });
  try {
    for (const code of ["EPERM", "EACCES", "EBUSY"]) {
      on("win32");
      const calls = refuse(code, 3);
      writeAtomic(file, `${code}\n`, Error);
      assert.equal(fs.readFileSync(file, "utf8"), `${code}\n`);
      assert.equal(calls(), 4);
      assert.deepEqual(fs.readdirSync(dir), ["word"]);
    }
    on("win32");
    let calls = refuse("ENOSPC", 1);
    assert.throws(() => writeAtomic(file, "x\n", Error), /cannot be written \(ENOSPC\)/);
    assert.equal(calls(), 1);
    calls = refuse("EPERM", 1000);
    assert.throws(() => writeAtomic(file, "x\n", Error), /cannot be written \(EPERM\)/);
    assert.ok(calls() > 1 && calls() < 1000);
    on("linux");
    calls = refuse("EPERM", 1);
    assert.throws(() => writeAtomic(file, "x\n", Error), /cannot be written \(EPERM\)/);
    assert.equal(calls(), 1);
    assert.equal(fs.readFileSync(file, "utf8"), "EBUSY\n");
    assert.deepEqual(fs.readdirSync(dir), ["word"]);
  } finally {
    fs.renameSync = realRename;
    Object.defineProperty(process, "platform", realPlatform);
  }
});

// Windows refuses a create or a read of a file that is being deleted, so the refusal is simulated to run on every system.
test("a create or a read of a lock that Windows refuses with EPERM, EACCES or EBUSY is tried again, fails with its code when it lasts, and fails at once on another system", async () => {
  const { readLock, takeLock, renewLock, releaseLock } = require(LOCKED);
  const file = path.join(temp("refused-"), "x.lock");
  const guard = `${file}.replace`;
  const real = { openSync: fs.openSync, lstatSync: fs.lstatSync };
  const realPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  const on = (platform) => Object.defineProperty(process, "platform", { ...realPlatform, value: platform });
  const creates = (target) => ["openSync", (p, flags) => p === target && flags === "wx"];
  const opens = (target) => ["openSync", (p, flags) => p === target && flags !== "wx"];
  const stats = (target) => ["lstatSync", (p) => p === target];
  // Refuses the first `times` calls that match, and counts every one that does.
  const refuse = ([name, matches], code, times) => {
    Object.assign(fs, real);
    let calls = 0;
    fs[name] = (...args) => {
      if (matches(...args) && ++calls <= times) throw Object.assign(new Error(`${code}: operation not permitted`), { code });
      return real[name](...args);
    };
    return () => calls;
  };
  const mine = `${process.pid}\n`;
  const st = { lockFile: null };
  const take = () => takeLock(file, st, { pollMs: 10 });
  try {
    on("win32");
    for (const code of ["EPERM", "EACCES", "EBUSY"]) {
      let calls = refuse(creates(file), code, 3);
      await take();
      assert.equal(calls(), 4);
      assert.equal(fs.readFileSync(file, "utf8"), mine);

      calls = refuse(creates(guard), code, 3);
      assert.equal(await renewLock(st, 1800000000000), true);
      assert.equal(calls(), 4);

      for (const read of [stats(file), opens(file)]) {
        calls = refuse(read, code, 3);
        assert.equal(readLock(file).pid, process.pid);
        assert.equal(calls(), 4);
      }

      calls = refuse(opens(file), code, 3);
      assert.equal(await renewLock(st, 1800000000000), true);
      assert.equal(calls(), 4);

      calls = refuse(opens(file), code, 3);
      releaseLock(st);
      assert.equal(calls(), 4);
      assert.ok(!fs.existsSync(file));

      fs.writeFileSync(file, `${deadPid()}\n`);
      calls = refuse(opens(file), code, 3);
      await take();
      assert.ok(calls() > 3);
      assert.equal(fs.readFileSync(file, "utf8"), mine);
      Object.assign(fs, real);
      releaseLock(st);
    }

    const bounded = (calls) => assert.ok(calls() > 1 && calls() < 1000, String(calls()));
    let calls = refuse(creates(file), "EPERM", 1000);
    await assert.rejects(take(), /x\.lock cannot be created \(EPERM\)/);
    bounded(calls);
    fs.writeFileSync(file, mine);
    calls = refuse(creates(guard), "EACCES", 1000);
    await assert.rejects(renewLock({ lockFile: file }, 1800000000000), /x\.lock\.replace cannot be created \(EACCES\)/);
    bounded(calls);
    for (const read of [stats(file), opens(file)]) {
      calls = refuse(read, "EBUSY", 1000);
      assert.throws(() => readLock(file), /x\.lock cannot be read: EBUSY/);
      bounded(calls);
    }

    on("linux");
    for (const read of [stats(file), opens(file)]) {
      calls = refuse(read, "EPERM", 1);
      assert.throws(() => readLock(file), /x\.lock cannot be read: EPERM/);
      assert.equal(calls(), 1);
    }
    calls = refuse(creates(guard), "EPERM", 1);
    await assert.rejects(renewLock({ lockFile: file }, 1800000000000), /x\.lock\.replace cannot be created \(EPERM\)/);
    assert.equal(calls(), 1);
    fs.rmSync(file);
    calls = refuse(creates(file), "EPERM", 1);
    await assert.rejects(take(), /x\.lock cannot be created \(EPERM\)/);
    assert.equal(calls(), 1);
  } finally {
    Object.assign(fs, real);
    Object.defineProperty(process, "platform", realPlatform);
  }
});

test("a run record with a selector that breaks the pattern or no tests is no record, for destination.js as for gate.js", () => {
  const { SELECTOR, validDestinationRuns } = require(path.resolve(__dirname, "..", "scripts", "engine", "state.js"));
  assert.equal(SELECTOR.test("-x"), false);
  assert.equal(SELECTOR.test("a b"), false);
  assert.equal(SELECTOR.test(TESTS[0]), true);
  assert.equal(validDestinationRuns({ runs: seed(1) }), true);
  assert.equal(validDestinationRuns({ runs: seed(1, { tests: ["a b"] }) }), false);
  assert.equal(validDestinationRuns({ runs: seed(1, { tests: [] }) }), false);
  assert.equal(validDestinationRuns({ runs: seed(1, { exitCode: "1" }) }), false);
  assert.equal(validDestinationRuns({ runs: [] }), true);
  assert.equal(validDestinationRuns({}), false);
});
