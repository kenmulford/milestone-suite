"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, BASE, POSIX, T } = require("./support.js");
const progress = require("../../scripts/engine/progress.js");

const S = support();
const RED = String.fromCodePoint(0x1f534);
const DONE = String.fromCodePoint(0x2705);
const ARROW = String.fromCodePoint(0x25b6);
const ISSUE_BRANCH = "issue/5-add-export";
const NOW = "2026-12-20T10:00:00Z";
// A time far before any real clock, for the calls that run through engine.js with the real clock.
const LONG_AGO = "2020-01-01T00:00:00Z";
const STEP = 30000;
const MINUTE = 60000;

const row = (number, state = "open", reason = null) => ({ number, title: `Issue ${number}`, state, state_reason: reason });
const open = (...numbers) => numbers.map((n) => row(n));
const listing = (rows) => `${JSON.stringify(rows, null, 2)}\n`;
const trailer = (n) => `feat(#${n}): build ${n}\n\nIssue: #${n}`;
const stamp = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const record = (o = {}) => ({ launched: [1, 2, 3, 4, 5, 6], reported: [], at: "2026-12-20T09:00:00Z", done: [], notes: [], ...o });
const recordText = (o) => `${JSON.stringify(record(o), null, 2)}\n`;

const DESC = [
  "Goal: Export statements",
  "Wave 1: helper classes",
  "Wave 2: statement view models",
  "Wave 3: connect views",
  "",
  "- Wave 1: #1, #2",
  "- Wave 2: #3, #4 (depends on #1, #2)",
  "- Wave 3 (parallel): #5, #77 (depends on #3)",
  "",
].join("\n");

// Wave 1 done, waves 2 and 3 not, and #6 outside every wave.
const BOARD = [
  `${DONE} Wave 1 (2 issues): helper classes`,
  `${ARROW} Wave 2 (0 of 2 issues): statement view models`,
  "   Wave 3 (1 issue): connect views",
  "   Added after the plan (1 issue)",
  "4 of 6 issues left",
];

// A world with the run branch over origin/main, the trailers on it and the run folder `brief` and `progress --launched` leave. `progressFile` null leaves progress.json out.
function setup({ desc = DESC, rows = open(1, 2, 3, 4, 5, 6), branch = BASE, messages = [], progressFile = recordText() } = {}) {
  const w = S.world();
  S.plantLocal(w, branch, messages.map(trailer), "origin/main");
  const folder = S.runFolder(w, branch);
  S.writeFile(path.join(folder, "milestone.md"), desc);
  S.writeFile(path.join(folder, "milestone-issues.json"), listing(rows));
  if (progressFile !== null) S.writeFile(path.join(folder, "progress.json"), progressFile);
  return { w, folder };
}

// The run branch moves on, as when `fold` lands issues.
const fold = (w, ...numbers) => S.plantLocal(w, BASE, numbers.map(trailer), "origin/main");
const call = (w, rest, opts) => {
  const stub = S.mkStub([]);
  return { r: S.exec(w, ["progress", "--repo", w.root, ...rest], { stub, ...opts }), stub };
};
const board = (w, rest) => S.parsed(call(w, rest).r);
const recordOf = (folder) => JSON.parse(fs.readFileSync(path.join(folder, "progress.json"), "utf8"));

function snapshot(folder) {
  const out = {};
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name);
    out[name] = fs.lstatSync(file).isSymbolicLink() ? `link ${fs.readlinkSync(file)}` : fs.readFileSync(file, "utf8");
  }
  return out;
}

// One --wait call with a clock that moves only by sleep, so a simulated 2 hours take no real time. `advance(k)` is how far the k-th sleep moves it, `onSleep(k)` runs after it, and `clock(n, t)` replaces the n-th reading (from 0) of the time t.
function waiting(w, { start = NOW, advance = () => STEP, onSleep = () => {}, clock = (n, t) => t, run = BASE } = {}) {
  let t = Date.parse(start);
  const polls = [];
  const sleeps = [];
  const deps = {
    now: () => {
      const value = clock(polls.length, t);
      polls.push(value);
      return value;
    },
    sleep: (ms) => {
      sleeps.push(ms);
      t += advance(sleeps.length);
      onSleep(sleeps.length);
    },
  };
  const out = progress.run({ _: [], repo: fs.realpathSync.native(w.root), run, wait: true }, deps);
  assert.ok(sleeps.every((ms) => ms === 30000), `every sleep is 30000 ms: ${sleeps}`);
  // A verdict, a stop or an idle ends the loop at a poll, and no sleep follows it.
  assert.equal(sleeps.length, Math.max(polls.length - 1, 0));
  return { out, polls, sleeps };
}

test("progress.js and this test require Node built-ins and the plugin's own scripts only", () => {
  for (const file of [path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), __filename]) {
    for (const [, id] of fs.readFileSync(file, "utf8").matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || /^\.\.?\//.test(id), `${path.basename(file)}: ${id}`);
  }
});

test("--wait takes no value, because wait is listed in BOOLEAN", T, () => {
  assert.ok(progress.BOOLEAN.includes("wait"));
  const { w } = setup();
  S.usage(call(w, ["--run", BASE, "--wait=1"]).r, /--wait takes no value/);
  S.usage(call(w, ["--run", BASE, "--wait", "extra"]).r, /unexpected argument extra/);
  S.usage(call(w, ["--run", BASE, "--wait", "--wait"]).r, /--wait given twice/);
  assert.deepEqual(progress.run({ _: [], repo: w.root, run: BASE, wait: "yes" }), { error: "--wait takes no value" });
});

test("--wait polls at once and ends with the wave and its board when a wave is finished, another has issues left and 10 minutes have passed", T, () => {
  const { w, folder } = setup({ messages: [1, 2] });
  const { out, polls, sleeps } = waiting(w);
  assert.deepEqual(out, { result: "wave", lines: BOARD, watch: true });
  assert.equal(polls.length, 1);
  assert.deepEqual(sleeps, []);
  assert.deepEqual(recordOf(folder).reported, [1]);
});

test("a call through engine.js prints one wave line with exit 0", T, () => {
  const { w } = setup({ messages: [1, 2], progressFile: recordText({ at: LONG_AGO }) });
  const out = board(w, ["--run", BASE, "--wait"]);
  assert.deepEqual(out, { result: "wave", lines: BOARD, watch: true });
});

test("--wait polls every 30 seconds until a wave is finished, and the time it writes is the clock of that poll", T, () => {
  const { w, folder } = setup();
  const start = Date.parse(NOW);
  const { out, polls, sleeps } = waiting(w, { onSleep: (k) => k === 3 && fold(w, 1, 2) });
  assert.equal(out.result, "wave");
  assert.deepEqual(polls, [start, start + STEP, start + 2 * STEP, start + 3 * STEP]);
  assert.equal(sleeps.length, 3);
  assert.equal(recordOf(folder).at, stamp(start + 3 * STEP));
});

test("every unreported wave that is finished at the poll is in the same wave result, and a wave already reported stays reported", T, () => {
  const desc = "- Wave 1: #1\n- Wave 2: #2\n- Wave 3: #3\n- Wave 4: #4\n";
  const launched = recordText({ launched: [1, 2, 3, 4] });
  const first = setup({ desc, messages: [1, 2], progressFile: launched });
  const { out } = waiting(first.w);
  assert.equal(out.result, "wave");
  assert.deepEqual(out.lines.slice(0, 3), [`${DONE} Wave 1 (1 issue): #1`, `${DONE} Wave 2 (1 issue): #2`, `${ARROW} Wave 3 (0 of 1 issues): #3`]);
  assert.deepEqual(recordOf(first.folder).reported, [1, 2]);
  const later = setup({ desc, messages: [1, 2], progressFile: recordText({ launched: [1, 2, 3, 4], reported: [1] }) });
  assert.equal(waiting(later.w).out.result, "wave");
  assert.deepEqual(recordOf(later.folder).reported, [1, 2]);
});

test("a wave held back by a launched issue that never folds does not stop a later wave from being reported", T, () => {
  const { w, folder } = setup({ messages: [1, 3, 4] });
  const { out } = waiting(w);
  assert.equal(out.result, "wave");
  assert.equal(out.lines[0], `${ARROW} Wave 1 (1 of 2 issues): helper classes`);
  assert.equal(out.lines[1], `${DONE} Wave 2 (2 issues): statement view models`);
  assert.deepEqual(recordOf(folder).reported, [2]);
});

test("a wave is finished when every launched issue is folded, whatever the issues outside the launch do", T, () => {
  const { w, folder } = setup({ messages: [1], progressFile: recordText({ launched: [1, 3, 5] }) });
  const { out } = waiting(w);
  assert.equal(out.result, "wave");
  assert.deepEqual(recordOf(folder).reported, [1]);
  assert.equal(out.lines[0], `${ARROW} Wave 1 (1 of 2 issues, 1 not in this run): helper classes`);
});

test("before it ends with a wave, --wait writes the reported waves, the time, the done issues and the notes, and keeps every other key as read", T, () => {
  const old = { launched: [1, 2, 3, 4, 5, 6], reported: [3], at: "2026-12-20T08:00:00Z", done: [9], notes: [{ issue: 4, text: "reuses a helper" }], extra: { kept: [1] } };
  const { w, folder } = setup({ messages: [1, 2], progressFile: `${JSON.stringify(old, null, 2)}\n` });
  waiting(w);
  const now = recordOf(folder);
  assert.deepEqual(Object.keys(now), Object.keys(old));
  assert.deepEqual(now.reported, [1, 3]);
  assert.equal(now.at, NOW);
  // The done issues and the notes are saved as every call saves them, and keep what the file held.
  assert.deepEqual(now.done, [1, 2, 9]);
  assert.deepEqual(now.notes, old.notes);
  for (const key of ["launched", "extra"]) assert.deepEqual(now[key], old[key], key);
});

test("the wave result and progress without --wait carry watch, true when at least 2 waves have launched issues left", T, () => {
  const cases = [
    ["1,2,3,4,5,6", [], true],
    ["1,3", [], true],
    ["1,2", [], false],
    ["5", [], false],
    ["6", [], false],
    ["1,2,3,4,5,6", [1, 2, 3, 4], false],
    ["1,2,3,4,5,6", [1, 2, 3], true],
  ];
  for (const [launched, messages, expected] of cases) {
    const { w } = setup({ messages });
    const out = board(w, ["--run", BASE, "--launched", launched]);
    assert.equal(out.watch, expected, `${launched} after ${messages}`);
  }
  const { w } = setup({ progressFile: recordText({ launched: [1, 2] }) });
  assert.equal(board(w, ["--run", BASE]).watch, false);
  // Wave 1 finishes at the second poll and leaves one wave, so the result says no watcher is needed.
  const last = setup({ progressFile: recordText({ launched: [1, 2, 3, 4] }) });
  const { out } = waiting(last.w, { onSleep: (k) => k === 1 && fold(last.w, 1, 2) });
  assert.equal(out.result, "wave");
  assert.equal(out.watch, false);
});

test("progress without --wait says watch is false with no Wave line and for an issue/ run branch", T, () => {
  const none = setup({ desc: "Goal: only a goal\n" });
  assert.equal(board(none.w, ["--run", BASE, "--launched", "1,2,3"]).watch, false);
  const waves = "- Wave 1: #5\n- Wave 2: #6\n";
  const solo = setup({ branch: ISSUE_BRANCH, desc: waves, rows: open(5, 6) });
  const out = board(solo.w, ["--run", ISSUE_BRANCH, "--launched", "5,6"]);
  assert.deepEqual(out, { lines: [], watch: false });
  const same = setup({ branch: BASE, desc: waves, rows: open(5, 6) });
  assert.equal(board(same.w, ["--run", BASE, "--launched", "5,6"]).watch, true);
});

test("a wave finished before 10 minutes have passed since the last board is reported at the first poll after the 10 minutes", T, () => {
  const early = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:55:00Z" }) });
  const { out, polls } = waiting(early.w);
  assert.equal(out.result, "wave");
  assert.equal(polls.length, 11);
  assert.equal(polls.at(-1), Date.parse(NOW) + 5 * MINUTE);
  assert.equal(recordOf(early.folder).at, "2026-12-20T10:05:00Z");

  const exact = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:50:00Z" }) });
  assert.equal(waiting(exact.w).polls.length, 1);
  const short = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:50:01Z" }) });
  assert.equal(waiting(short.w).polls.length, 2);
});

test("a wave is not reported while no other wave has launched issues left", T, () => {
  const { w, folder } = setup({ progressFile: recordText({ launched: [1, 2, 3, 4] }) });
  const before = snapshot(folder);
  const { out, polls } = waiting(w, { advance: () => 11 * STEP, onSleep: (k) => k === 2 && fold(w, 1, 2, 3, 4) });
  assert.deepEqual(out, { result: "idle" });
  assert.equal(polls.length, 21);
  assert.deepEqual(snapshot(folder), before);
});

test("with no wave to report, --wait ends idle at the poll at 110 minutes, with no lines and no write", T, () => {
  const { w, folder } = setup();
  const before = snapshot(folder);
  const refs = S.refs(w);
  const start = Date.parse(NOW);
  const { out, polls } = waiting(w, { advance: () => 11 * STEP });
  assert.deepEqual(out, { result: "idle" });
  assert.equal(polls.length, 21);
  assert.equal(polls.at(-1) - start, 110 * MINUTE);
  assert.deepEqual(snapshot(folder), before);
  assert.equal(S.refs(w), refs);
});

test("the poll at 110 minutes reports a wave it finds instead of ending idle", T, () => {
  const { w } = setup();
  const { out, polls } = waiting(w, { advance: () => 11 * STEP, onSleep: (k) => k === 20 && fold(w, 1, 2) });
  assert.equal(out.result, "wave");
  assert.equal(polls.length, 21);
});

test("with a clock that stands still, --wait ends idle after the 221st poll", T, () => {
  const { w, folder } = setup();
  const before = snapshot(folder);
  const { out, polls, sleeps } = waiting(w, { advance: () => 0 });
  assert.deepEqual(out, { result: "idle" });
  assert.equal(polls.length, 221);
  assert.equal(sleeps.length, 220);
  assert.deepEqual(snapshot(folder), before);
});

test("--wait ends with ended when the run branch is checked out, even with a wave finished, and writes nothing", T, () => {
  const { w, folder } = setup({ messages: [1, 2] });
  w.git("switch", BASE);
  const before = snapshot(folder);
  const { out, polls } = waiting(w);
  assert.deepEqual(out, { result: "ended" });
  assert.equal(polls.length, 1);
  assert.deepEqual(snapshot(folder), before);
  const viaEngine = board(w, ["--run", BASE, "--wait"]);
  assert.deepEqual(viaEngine, { result: "ended" });
});

test("ended is tested at each poll before the waves, and with watch false", T, () => {
  const { w, folder } = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:55:00Z" }) });
  const before = snapshot(folder);
  const { out, polls } = waiting(w, { onSleep: (k) => k === 10 && w.git("switch", BASE) });
  assert.deepEqual(out, { result: "ended" });
  assert.equal(polls.length, 11);
  assert.deepEqual(snapshot(folder), before);
  const one = setup({ progressFile: recordText({ launched: [1] }) });
  one.w.git("switch", BASE);
  assert.deepEqual(waiting(one.w).out, { result: "ended" });
});

test("a checkout detached at the tip of the run branch is not a checkout of it", T, () => {
  const { w } = setup({ messages: [1, 2] });
  w.git("switch", "--detach", BASE);
  assert.equal(waiting(w).out.result, "wave");
});

test("a run branch with no ref and a missing or damaged milestone.md, milestone-issues.json or progress.json each stop, naming it, with no file written", T, () => {
  const none = S.world();
  S.stopped(call(none, ["--run", BASE, "--wait"]).r, /run branch milestone-6-rewrite-driver does not exist/);

  const missing = setup();
  fs.rmSync(path.join(missing.folder, "milestone.md"));
  const before = snapshot(missing.folder);
  S.stopped(call(missing.w, ["--run", BASE, "--wait"]).r, /milestone\.md is missing/);
  assert.deepEqual(snapshot(missing.folder), before);

  const shapes = ["not json", "{}", "[1]", JSON.stringify([row(1), row(1)]), JSON.stringify([{ ...row(1), state: "merged" }])];
  for (const text of shapes) {
    const { w, folder } = setup();
    fs.writeFileSync(path.join(folder, "milestone-issues.json"), text);
    const was = snapshot(folder);
    S.stopped(call(w, ["--run", BASE, "--wait"]).r, /milestone-issues\.json is missing, a link or not the expected shape/);
    assert.deepEqual(snapshot(folder), was, text);
  }

  const good = record();
  const bad = ["not json", "[]", JSON.stringify({ ...good, launched: "1" }), JSON.stringify({ ...good, reported: [1.5] }), JSON.stringify({ ...good, at: "yesterday" }), JSON.stringify({ ...good, notes: {} }), JSON.stringify({ launched: [1] })];
  for (const text of bad) {
    const { w, folder } = setup({ progressFile: text });
    const was = snapshot(folder);
    S.stopped(call(w, ["--run", BASE, "--wait"]).r, /progress\.json is missing, a link or not the expected shape/);
    assert.deepEqual(snapshot(folder), was, text);
  }
  const absent = setup({ progressFile: null });
  S.stopped(call(absent.w, ["--run", BASE, "--wait"]).r, /progress\.json is missing/);
  assert.ok(!fs.existsSync(path.join(absent.folder, "progress.json")));
});

test("a file that is damaged after the first poll stops the next poll and is not rewritten", T, () => {
  const { w, folder } = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:55:00Z" }) });
  const { out, sleeps } = waiting(w, { onSleep: (k) => k === 2 && fs.writeFileSync(path.join(folder, "progress.json"), "not json") });
  assert.deepEqual(Object.keys(out), ["stop"]);
  assert.match(out.stop, /progress\.json is missing, a link or not the expected shape/);
  assert.equal(sleeps.length, 2);
  assert.equal(fs.readFileSync(path.join(folder, "progress.json"), "utf8"), "not json");
});

test("a failed git read is a stop", POSIX, () => {
  const { w, folder } = setup({ messages: [1, 2], progressFile: recordText({ at: LONG_AGO }) });
  const before = snapshot(folder);
  const shim = S.shimGit("bad-log", "log", { before: "echo 'fatal: broken store' >&2; exit 128" });
  S.stopped(call(w, ["--run", BASE, "--wait"], { shim }).r, /git log/);
  assert.deepEqual(snapshot(folder), before);
});

test("a failed write of progress.json is a stop that prints no lines", POSIX, () => {
  if (typeof process.getuid === "function" && process.getuid() === 0) return;
  const { w, folder } = setup({ messages: [1, 2], progressFile: recordText({ at: LONG_AGO }) });
  const before = snapshot(folder);
  fs.chmodSync(folder, 0o555);
  try {
    S.stopped(call(w, ["--run", BASE, "--wait"]).r, /progress\.json cannot be written/);
  } finally {
    fs.chmodSync(folder, 0o755);
  }
  assert.deepEqual(snapshot(folder), before);
});

test("a clock that goes backwards or is not a number is a stop naming the clock, never idle", T, () => {
  const { w, folder } = setup();
  const before = snapshot(folder);
  const backwards = waiting(w, { clock: (n, t) => (n === 3 ? t - 2 * STEP : t) });
  assert.deepEqual(Object.keys(backwards.out), ["stop"]);
  assert.match(backwards.out.stop, /clock went backwards/);
  assert.equal(backwards.polls.length, 4);
  for (const bad of [NaN, Infinity, "5", undefined, null, 1e20]) {
    for (const at of [0, 2]) {
      const run = waiting(w, { clock: (n, t) => (n === at ? bad : t) });
      assert.deepEqual(Object.keys(run.out), ["stop"], String(bad));
      assert.match(run.out.stop, /clock is not a number/);
      assert.equal(run.polls.length, at + 1);
    }
  }
  assert.deepEqual(snapshot(folder), before);
});

test("a standing clock is no backwards clock", T, () => {
  const { w } = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:55:00Z" }) });
  assert.equal(waiting(w, { advance: (k) => (k < 5 ? 0 : 5 * MINUTE) }).out.result, "wave");
});

test("a call that starts with the run branch not checked out and with watch false is a stop and waits for nothing", T, () => {
  const cases = [
    setup({ messages: [1], progressFile: recordText({ launched: [1, 2] }) }),
    setup({ desc: "Goal: only a goal\n" }),
    setup({ branch: ISSUE_BRANCH, desc: "- Wave 1: #5\n- Wave 2: #6\n", rows: open(5, 6), progressFile: recordText({ launched: [5, 6] }) }),
  ];
  for (const [i, { w, folder }] of cases.entries()) {
    const before = snapshot(folder);
    const { out, polls, sleeps } = waiting(w, { run: i === 2 ? ISSUE_BRANCH : BASE });
    assert.deepEqual(Object.keys(out), ["stop"], `case ${i}`);
    assert.match(out.stop, /no watcher/);
    assert.equal(polls.length, 1);
    assert.deepEqual(sleeps, []);
    assert.deepEqual(snapshot(folder), before);
  }
});

test("a flag other than --run, --repo and --wait, no --run and a value that is no run branch name are usage errors with --wait", T, () => {
  const { w, folder } = setup();
  const before = snapshot(folder);
  const refs = S.refs(w);
  const cases = [
    [["--wait"], /--run/],
    [["--wait", "--run"], /--run needs a run branch/],
    [["--wait", "--run", "main"], /--run needs a run branch/],
    [["--wait", "--run", "milestone-6;touch-x"], /--run needs a run branch/],
    [["--wait", "--run", "milestone-6$(x)"], /--run needs a run branch/],
    [["--run", BASE, "--wait", "--launched", "1,2"], /--launched cannot be used with --wait/],
    [["--run", BASE, "--wait", "--final"], /--final cannot be used with --wait/],
    [["--run", BASE, "--wait", "--bogus", "1"], /unknown flag --bogus/],
  ];
  for (const [rest, pattern] of cases) S.usage(call(w, rest).r, pattern);
  assert.deepEqual(snapshot(folder), before);
  assert.equal(S.refs(w), refs);
});

test("--wait reads local git alone: no gh call, no lock file, no ref change and no object written", T, () => {
  const { w } = setup({ messages: [1, 2], progressFile: recordText({ at: LONG_AGO }) });
  const refs = S.refs(w);
  const counts = w.git("count-objects", "-v");
  const common = path.resolve(w.root, w.git("rev-parse", "--git-common-dir").trim());
  const { r, stub } = call(w, ["--run", BASE, "--wait"]);
  assert.equal(S.parsed(r).result, "wave");
  assert.deepEqual(stub.calls(), []);
  assert.deepEqual(
    fs.readdirSync(common, { recursive: true }).filter((name) => /\.lock(?:\.|$)/.test(String(name)) || String(name).includes("milestone-driver.lock")),
    [],
  );
  assert.equal(S.refs(w), refs);
  assert.equal(w.git("count-objects", "-v"), counts);
  const stay = setup({ messages: [1, 2], progressFile: recordText({ at: "2026-12-20T09:55:00Z" }) });
  const stayRefs = S.refs(stay.w);
  waiting(stay.w);
  assert.equal(S.refs(stay.w), stayRefs);
});

test("--wait writes progress.json alone: every other file of the run folder keeps its bytes", T, () => {
  const { w, folder } = setup({ messages: [1, 2] });
  S.writeFile(path.join(folder, "issue-1.md"), "# #1 One\n");
  S.writeFile(path.join(folder, "bodies.json"), "{}\n");
  const before = snapshot(folder);
  assert.equal(waiting(w).out.result, "wave");
  const after = snapshot(folder);
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const name of Object.keys(before)) if (name !== "progress.json") assert.equal(after[name], before[name], name);
  assert.notEqual(after["progress.json"], before["progress.json"]);
});

test("the lines of a wave result are the board of progress without --wait, from one function", T, () => {
  const { w } = setup({ messages: [1, 2] });
  const waved = waiting(w).out;
  assert.deepEqual(board(w, ["--run", BASE]).lines, waved.lines);
  const text = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), "utf8");
  assert.equal(text.split("Added after the plan").length - 1, 1);
});

test("no line of a wave result starts with the red mark, and a label is one line", T, () => {
  const desc = [`Wave 1: ${RED} helper\u2028x`, `Wave 2: ${RED}${RED}`, `Wave 3: ${RED}${RED} keeps`, "", "- Wave 1: #1, #2", "- Wave 2: #3, #4", "- Wave 3: #5", ""].join("\n");
  const { w } = setup({ desc, messages: [1, 2] });
  const { out } = waiting(w);
  assert.equal(out.result, "wave");
  assert.equal(out.lines[0], `${DONE} Wave 1 (2 issues): helper x`);
  assert.equal(out.lines[1], `${ARROW} Wave 2 (0 of 2 issues): #3, #4`);
  assert.equal(out.lines[2], "   Wave 3 (1 issue): keeps");
  for (const line of out.lines) {
    assert.ok(!line.startsWith(RED), line);
    assert.doesNotMatch(line, /[\r\n\u2028\u2029]/);
  }
});

test("progress.js starts no command of its own, so no value of the run folder reaches a command line", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), "utf8");
  assert.doesNotMatch(text, /child_process|\bspawn|\bexecFile/);
});
