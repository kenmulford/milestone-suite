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
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const NOW = "2026-12-20T10:00:00Z";

const row = (number, state = "open", reason = null) => ({ number, title: `Issue ${number}`, state, state_reason: reason });
const open = (...numbers) => numbers.map((n) => row(n));
const listing = (rows) => `${JSON.stringify(rows, null, 2)}\n`;
const trailer = (n) => `feat(#${n}): build ${n}\n\nIssue: #${n}`;
const stamp = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const DESC = [
  "Goal: Export statements",
  "Added: Exporter",
  "Wave 1: helper classes",
  "Wave 2: statement view models",
  "Wave 3: connect views",
  "",
  "- Wave 1: #1, #2",
  "- Wave 2: #3, #4 (depends on #1, #2)",
  "- Wave 3 (parallel): #5, #77 (depends on #3)",
  "",
].join("\n");

// A world with the run branch planted over origin/main, the trailers on it and the files of the run folder `brief` writes.
function setup({ desc = DESC, rows = open(1, 2, 3, 4, 5, 6), branch = BASE, messages = [], progressFile } = {}) {
  const w = S.world();
  S.plantLocal(w, branch, messages, "origin/main");
  const folder = S.runFolder(w, branch);
  S.writeFile(path.join(folder, "milestone.md"), desc);
  S.writeFile(path.join(folder, "milestone-issues.json"), listing(rows));
  if (progressFile !== undefined) S.writeFile(path.join(folder, "progress.json"), progressFile);
  return { w, folder };
}

const call = (w, rest, opts) => {
  const stub = S.mkStub([]);
  return { r: S.exec(w, ["progress", "--repo", w.root, ...rest], { stub, ...opts }), stub };
};
const board = (w, rest) => S.parsed(call(w, rest).r);
const linesOf = (w, rest) => board(w, rest).lines;
const recordOf = (folder) => JSON.parse(fs.readFileSync(path.join(folder, "progress.json"), "utf8"));
const direct = (w, run, launched, now = NOW) => progress.run({ _: [], repo: fs.realpathSync.native(w.root), run, ...(launched === undefined ? {} : { launched }) }, { now: () => Date.parse(now) });

// Every file of the folder with its bytes, so a call that must write nothing shows it.
function snapshot(folder) {
  const out = {};
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name);
    out[name] = fs.lstatSync(file).isSymbolicLink() ? `link ${fs.readlinkSync(file)}` : fs.readFileSync(file, "utf8");
  }
  return out;
}

const objects = (w) => w.git("count-objects", "-v");

// Three cost records of 20 minutes per shipped issue, so a time on the board would have the records it needs.
function plantCosts(w, until = "2026-12-20T09:00:00Z") {
  const since = stamp(Date.parse(until) - 40 * 60 * 1000);
  for (const name of ["milestone-1-a", "milestone-2-b", "milestone-3-c"]) {
    S.writeFile(path.join(w.root, ".milestone-config", ".runtime", "driver", name, `cost-${name}.json`), `${JSON.stringify({ shipped: 2, since, until })}\n`);
  }
}

test("progress.js and its tests require Node built-ins and the plugin's own scripts only", () => {
  for (const [file, local] of [[path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), /^\.\.?\//], [__filename, /^\.\.?\//]]) {
    for (const [, id] of fs.readFileSync(file, "utf8").matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || local.test(id), `${path.basename(file)}: ${id}`);
  }
});

test("a launch prints the board as one JSON line with the lines and watch, and makes no GitHub call", T, () => {
  const { w } = setup({ messages: [trailer(1), trailer(2), trailer(3)] });
  const { r, stub } = call(w, ["--run", BASE, "--launched", "1,2,3,4,5,6"]);
  const out = S.parsed(r);
  assert.deepEqual(Object.keys(out), ["lines", "watch"]);
  assert.deepEqual(out.lines, [
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${ARROW} Wave 2 (1 of 2 issues): statement view models`,
    "   Wave 3 (1 issue): connect views",
    "   Added after the plan (1 issue)",
    "3 of 6 issues left",
  ]);
  assert.deepEqual(stub.calls(), []);
});

test("--launched writes progress.json with the launched issues, the time, the done issues and no notes", T, () => {
  const { w, folder } = setup({ messages: [trailer(1), trailer(2)] });
  board(w, ["--run", BASE, "--launched", "5,3,3"]);
  const record = recordOf(folder);
  assert.deepEqual(Object.keys(record), ["launched", "at", "done", "notes"]);
  assert.deepEqual(record.launched, [3, 5]);
  assert.match(record.at, STAMP);
  assert.deepEqual(record.done, [1, 2]);
  assert.deepEqual(record.notes, []);
});

test("--launched replaces an old progress.json without reading it, so a damaged file does not stop the call", T, () => {
  for (const damaged of ["not json", "[1, 2", '{"launched": "x"}', ""]) {
    const { w, folder } = setup({ progressFile: damaged });
    board(w, ["--run", BASE, "--launched", "1"]);
    assert.deepEqual(recordOf(folder).launched, [1]);
  }
  if (POSIX.skip) return;
  const { w, folder } = setup();
  fs.writeFileSync(path.join(w.root, "elsewhere.json"), "keep\n");
  fs.symlinkSync(path.join(w.root, "elsewhere.json"), path.join(folder, "progress.json"));
  board(w, ["--run", BASE, "--launched", "1"]);
  assert.equal(fs.readFileSync(path.join(w.root, "elsewhere.json"), "utf8"), "keep\n");
  assert.ok(fs.lstatSync(path.join(folder, "progress.json")).isFile());
});

test("a call without --launched prints the current board, keeps the launched issues and the notes it read, and drops an old reported key", T, () => {
  const old = { launched: [1, 2, 3, 4, 5, 6], reported: [2], at: "2026-12-20T08:00:00Z", done: [], notes: [{ issue: 4, text: "reuses a helper" }, { issue: null, text: "a fix" }] };
  const { w, folder } = setup({ messages: [trailer(1), trailer(2)], progressFile: `${JSON.stringify(old)}\n` });
  const out = board(w, ["--run", BASE]);
  assert.deepEqual(out.lines, [
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${ARROW} Wave 2 (0 of 2 issues): statement view models`,
    "   Wave 3 (1 issue): connect views",
    "   Added after the plan (1 issue)",
    "4 of 6 issues left",
  ]);
  const record = recordOf(folder);
  assert.deepEqual(record.launched, old.launched);
  assert.ok(!("reported" in record));
  assert.deepEqual(record.notes, old.notes);
  assert.deepEqual(record.done, [1, 2]);
  assert.notEqual(record.at, old.at);
  assert.match(record.at, STAMP);
});

test("the time of the board is the clock of the call", T, () => {
  const { w, folder } = setup();
  direct(w, BASE, "1");
  assert.equal(recordOf(folder).at, NOW);
  direct(w, BASE, undefined, "2026-12-20T11:30:15Z");
  assert.equal(recordOf(folder).at, "2026-12-20T11:30:15Z");
});

test("a call changes only progress.json: the other files keep their bytes, no ref moves and no object is written", T, () => {
  const { w, folder } = setup({ messages: [trailer(1)] });
  S.writeFile(path.join(folder, "issue-1.md"), "# #1 One\n");
  S.writeFile(path.join(folder, "bodies.json"), "{}\n");
  const before = snapshot(folder);
  const refs = S.refs(w);
  const counts = objects(w);
  board(w, ["--run", BASE, "--launched", "1,2"]);
  board(w, ["--run", BASE]);
  const after = snapshot(folder);
  assert.deepEqual(Object.keys(after).sort(), [...Object.keys(before), "progress.json"].sort());
  for (const name of Object.keys(before)) assert.equal(after[name], before[name], name);
  assert.equal(S.refs(w), refs);
  assert.equal(objects(w), counts);
});

test("an issue is done by a trailer or by closed as completed, and an issue closed for another reason is neither done nor counted", T, () => {
  const rows = [row(1), row(2, "closed", "completed"), row(3, "closed", "not_planned"), row(4, "closed"), row(5), row(6)];
  const { w, folder } = setup({ rows, messages: [trailer(1)] });
  const out = board(w, ["--run", BASE, "--launched", "1,2,3,4,5,6"]);
  assert.deepEqual(out.lines, [
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${ARROW} Wave 3 (0 of 1 issues): connect views`,
    "   Added after the plan (1 issue)",
    "2 of 4 issues left",
  ]);
  assert.deepEqual(recordOf(folder).done, [1, 2]);
});

test("a wave counts the numbers outside its depends on groups that the issue list holds, and a wave with none is not listed", T, () => {
  const desc = ["- Wave 1: #1, #77, #A", "- Wave 2: #88 (depends on #1)", "- Wave 3: #3 (depends on #1, #2), #4", ""].join("\n");
  const { w } = setup({ desc, rows: open(1, 2, 3, 4) });
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,2,3,4"]), [
    `${ARROW} Wave 1 (0 of 1 issues): #1`,
    "   Wave 3 (2 issues): #3, #4",
    "   Added after the plan (1 issue)",
    "4 of 4 issues left",
  ]);
});

test("a listed wave prints its marker: done when every issue is done, an arrow for the first wave that is not and for any wave with a done issue", T, () => {
  const desc = ["- Wave 1: #1", "- Wave 2: #2, #3", "- Wave 3: #4", "- Wave 4: #5, #6", ""].join("\n");
  const { w } = setup({ desc, rows: open(1, 2, 3, 4, 5, 6), messages: [trailer(1), trailer(3), trailer(6)] });
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,2,3,4,5,6"]), [
    `${DONE} Wave 1 (1 issue): #1`,
    `${ARROW} Wave 2 (1 of 2 issues): #2, #3`,
    "   Wave 3 (1 issue): #4",
    `${ARROW} Wave 4 (1 of 2 issues): #5, #6`,
    "3 of 6 issues left",
  ]);
});

test("a wave with open issues outside the launch says how many, inside the parentheses", T, () => {
  const desc = ["- Wave 1: #1, #2", "- Wave 2: #3, #4", "- Wave 3: #5", ""].join("\n");
  const { w } = setup({ desc, rows: open(1, 2, 3, 4, 5), messages: [trailer(1)] });
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,3"]), [
    `${ARROW} Wave 1 (1 of 2 issues, 1 not in this run): #1, #2`,
    "   Wave 2 (2 issues, 1 not in this run): #3, #4",
    "   Wave 3 (1 issue, 1 not in this run): #5",
    "1 of 2 issues left",
  ]);
});

test("a <d> of <n> count ends in issues for one issue too, in a wave line and in the issues left line", T, () => {
  const { w } = setup({ desc: "- Wave 1: #1\n", rows: open(1) });
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1"]), [
    `${ARROW} Wave 1 (0 of 1 issues): #1`,
    "1 of 1 issues left",
  ]);
});

test("a wave label is read through the contract:folded, cut to 80 characters, stripped of a leading red mark, and the issue numbers stand in for a missing or empty label", T, () => {
  const long = `${"x".repeat(79)}${RED}${RED}`;
  const desc = [
    "Wave 1: ",
    `Wave 2: ${RED}${RED}`,
    `Wave 3: ${RED} keeps the rest`,
    `Wave 4: a\tb\u2028c`,
    `Wave 5: ${long}`,
    "",
    "- Wave 1: #1, #2",
    "- Wave 2: #3",
    "- Wave 3: #4",
    "- Wave 4: #5",
    "- Wave 5: #6",
    "- Wave 6: #7, #8",
    "",
  ].join("\n");
  const { w } = setup({ desc, rows: open(1, 2, 3, 4, 5, 6, 7, 8) });
  const lines = linesOf(w, ["--run", BASE, "--launched", "1,2,3,4,5,6,7,8"]);
  assert.deepEqual(lines.slice(0, 4), [
    `${ARROW} Wave 1 (0 of 2 issues): #1, #2`,
    "   Wave 2 (1 issue): #3",
    "   Wave 3 (1 issue): keeps the rest",
    "   Wave 4 (1 issue): a b c",
  ]);
  assert.equal(lines[4], `   Wave 5 (1 issue): ${"x".repeat(79)}${RED}`);
  assert.equal(lines[5], "   Wave 6 (2 issues): #7, #8");
  for (const line of lines) assert.ok(!line.startsWith(RED), line);
});

test("over 8 wave lines the finished waves fold first and then the last waves, and the added group follows unfolded", T, () => {
  const count = 14;
  const waves = Array.from({ length: count }, (_, i) => `- Wave ${i + 1}: #${i + 1}`);
  const desc = `${waves.join("\n")}\n`;
  const rows = open(...Array.from({ length: count + 1 }, (_, i) => i + 1));
  const messages = [1, 2, 3, 4, 5].map(trailer);
  const { w } = setup({ desc, rows, messages });
  const lines = linesOf(w, ["--run", BASE, "--launched", rows.map((r) => r.number).join(",")]);
  assert.deepEqual(lines, [
    `${DONE} Waves 1-5 (5 issues)`,
    `${ARROW} Wave 6 (0 of 1 issues): #6`,
    ...[7, 8, 9, 10, 11].map((k) => `   Wave ${k} (1 issue): #${k}`),
    "Waves 12-14 (3 issues)",
    "   Added after the plan (1 issue)",
    "10 of 15 issues left",
  ]);
});

test("every counted issue that no Wave line names forms the last group, for several issues and for one", T, () => {
  const desc = "- Wave 1: #1\n- Wave 2: #3 (depends on #2)\n";
  const several = setup({ desc, rows: open(1, 2, 3, 4) });
  assert.deepEqual(linesOf(several.w, ["--run", BASE, "--launched", "1,2,3,4"]), [
    `${ARROW} Wave 1 (0 of 1 issues): #1`,
    "   Wave 2 (1 issue): #3",
    "   Added after the plan (2 issues)",
    "4 of 4 issues left",
  ]);
  const one = setup({ desc, rows: open(1, 2, 3) });
  assert.equal(linesOf(one.w, ["--run", BASE, "--launched", "1,2,3"]).at(-2), "   Added after the plan (1 issue)");
  const none = setup({ desc, rows: open(1, 3) });
  assert.ok(!linesOf(none.w, ["--run", BASE, "--launched", "1,3"]).some((l) => l.includes("Added after the plan")));
});

test("a milestone with no Wave line prints one line of done issues over the open and completed ones, with no added group", T, () => {
  const rows = [row(1), row(2, "closed", "completed"), row(3, "closed", "not_planned"), row(4)];
  for (const desc of ["", "Goal: only a goal\nWave 1: a label\n"]) {
    const { w } = setup({ desc, rows });
    assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1"]), ["Issues (1 of 3 done)", "1 of 1 issues left"]);
  }
  const { w } = setup({ desc: "", rows });
  board(w, ["--run", BASE, "--launched", "1"]);
  w.git("switch", BASE);
  assert.deepEqual(linesOf(w, ["--run", BASE]), ["Issues (1 of 3 done)"]);
});

test("the issues left line counts launched issues that are not done and holds no time, in a repo with 3 cost records", T, () => {
  const messages = [trailer(1), trailer(2), trailer(3)];
  const { w } = setup({ messages });
  plantCosts(w);
  const out = direct(w, BASE, "1,2,3,4,5,6");
  assert.equal(out.lines.at(-2), "   Added after the plan (1 issue)");
  assert.equal(out.lines.at(-1), "3 of 6 issues left");

  const saved = JSON.stringify({ launched: [1, 2, 3, 4, 5, 6], at: "2026-12-20T09:00:00Z", done: [], notes: [] });
  const watched = setup({ messages, progressFile: saved });
  plantCosts(watched.w);
  const update = progress.run({ _: [], repo: fs.realpathSync.native(watched.w.root), run: BASE, wait: true }, { now: () => Date.parse(NOW), sleep: () => {} });
  assert.equal(update.result, "board");
  assert.equal(update.lines.at(-1), "3 of 6 issues left");
});

test("the issues left line leaves out a launched issue that is not counted", T, () => {
  const rows = [row(1), row(2, "closed", "not_planned"), row(3, "closed", "completed"), row(4)];
  const { w } = setup({ desc: "", rows });
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,2,3,4"]), ["Issues (1 of 3 done)", "2 of 3 issues left"]);
});

test("the issues left line is left out when no launched issue is left", T, () => {
  const { w } = setup({ desc: "", rows: open(1, 2), messages: [trailer(1), trailer(2)] });
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,2"]), ["Issues (2 of 2 done)"]);
});

test("the issues left line prints only while the run branch is not checked out", T, () => {
  const { w } = setup({ desc: "", rows: open(1, 2) });
  const root = fs.realpathSync.native(w.root);
  assert.equal(progress.runBranchCheckedOut(root, BASE), false);
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,2"]), ["Issues (0 of 2 done)", "2 of 2 issues left"]);
  w.git("switch", BASE);
  assert.equal(progress.runBranchCheckedOut(root, BASE), true);
  assert.deepEqual(linesOf(w, ["--run", BASE]), ["Issues (0 of 2 done)"]);
  w.git("switch", "--detach", BASE);
  assert.equal(progress.runBranchCheckedOut(root, BASE), false);
});

test("a run branch issue/<n> prints no lines and still writes progress.json", T, () => {
  const { w, folder } = setup({ branch: ISSUE_BRANCH, desc: "- Wave 1: #5\n", rows: open(5), messages: [trailer(5)] });
  assert.equal(path.basename(folder), "issue-5-add-export");
  assert.deepEqual(linesOf(w, ["--run", ISSUE_BRANCH, "--launched", "5"]), []);
  const record = recordOf(folder);
  assert.deepEqual([record.launched, record.done, record.notes], [[5], [5], []]);
  assert.deepEqual(linesOf(w, ["--run", ISSUE_BRANCH]), []);
  assert.equal(board(w, ["--run", ISSUE_BRANCH]).watch, false);
});

test("a run branch that does not exist, a missing run folder and a missing or linked milestone.md each stop with no file written", T, () => {
  const w = S.world();
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /run branch milestone-6-rewrite-driver does not exist/);
  S.plantLocal(w, BASE, [], "origin/main");
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /run folder is missing or holds a link/);
  assert.ok(!fs.existsSync(S.runFolder(w)));
  const folder = S.runFolder(w);
  S.writeFile(path.join(folder, "milestone-issues.json"), listing(open(1)));
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /milestone\.md is missing/);
  assert.deepEqual(fs.readdirSync(folder), ["milestone-issues.json"]);
});

test("a run folder that is a link and a milestone.md that is a link each stop", POSIX, () => {
  const { w, folder } = setup();
  const moved = path.join(w.root, "moved-folder");
  fs.renameSync(folder, moved);
  fs.symlinkSync(moved, folder);
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /run folder is missing or holds a link/);
  fs.unlinkSync(folder);
  fs.renameSync(moved, folder);
  const md = path.join(folder, "milestone.md");
  fs.renameSync(md, path.join(w.root, "real.md"));
  fs.symlinkSync(path.join(w.root, "real.md"), md);
  const before = snapshot(folder);
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /milestone\.md is not a regular file/);
  assert.deepEqual(snapshot(folder), before);
});

test("a milestone-issues.json that is missing, a link or not the expected shape stops with no file written", T, () => {
  const shapes = ["not json", "{}", "[1]", '[{"number":1}]', JSON.stringify([row(1), row(1)]), JSON.stringify([{ ...row(1), state: "merged" }]), JSON.stringify([{ ...row(0) }]), JSON.stringify([{ ...row(1), state_reason: 3 }]), JSON.stringify([{ ...row(1), title: 3 }])];
  for (const text of shapes) {
    const { w, folder } = setup();
    fs.writeFileSync(path.join(folder, "milestone-issues.json"), text);
    const before = snapshot(folder);
    S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /milestone-issues\.json is missing, a link or not the expected shape/);
    assert.deepEqual(snapshot(folder), before, text);
  }
  const { w, folder } = setup();
  fs.rmSync(path.join(folder, "milestone-issues.json"));
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /milestone-issues\.json is missing/);
  assert.ok(!fs.existsSync(path.join(folder, "progress.json")));
});

test("a milestone-issues.json that is a link stops", POSIX, () => {
  const { w, folder } = setup();
  const file = path.join(folder, "milestone-issues.json");
  fs.renameSync(file, path.join(w.root, "real.json"));
  fs.symlinkSync(path.join(w.root, "real.json"), file);
  S.stopped(call(w, ["--run", BASE, "--launched", "1"]).r, /milestone-issues\.json is missing, a link/);
  assert.ok(!fs.existsSync(path.join(folder, "progress.json")));
});

test("without --launched a progress.json that is missing, a link or not the expected shape stops with no file written", T, () => {
  const good = { launched: [1], at: NOW, done: [], notes: [] };
  const bad = [
    "not json",
    "[]",
    JSON.stringify({ ...good, launched: "1" }),
    JSON.stringify({ ...good, launched: [0] }),
    JSON.stringify({ ...good, at: "yesterday" }),
    JSON.stringify({ ...good, at: "2026-02-30T10:00:00Z" }),
    JSON.stringify({ ...good, done: ["1"] }),
    JSON.stringify({ ...good, notes: {} }),
    JSON.stringify({ launched: [1] }),
  ];
  for (const text of bad) {
    const { w, folder } = setup({ progressFile: text });
    const before = snapshot(folder);
    S.stopped(call(w, ["--run", BASE]).r, /progress\.json is missing, a link or not the expected shape/);
    assert.deepEqual(snapshot(folder), before, text);
  }
  const { w, folder } = setup();
  S.stopped(call(w, ["--run", BASE]).r, /progress\.json is missing/);
  assert.ok(!fs.existsSync(path.join(folder, "progress.json")));
  const ok = setup({ progressFile: JSON.stringify(good) });
  assert.ok(Array.isArray(board(ok.w, ["--run", BASE]).lines));
});

test("a progress.json that is a link stops without --launched", POSIX, () => {
  const { w, folder } = setup();
  fs.writeFileSync(path.join(w.root, "real.json"), JSON.stringify({ launched: [1], at: NOW, done: [], notes: [] }));
  fs.symlinkSync(path.join(w.root, "real.json"), path.join(folder, "progress.json"));
  S.stopped(call(w, ["--run", BASE]).r, /progress\.json is missing, a link or not the expected shape/);
});

test("a launched number that the issue list does not hold stops, naming it, with no file written", T, () => {
  const { w, folder } = setup({ progressFile: "kept\n" });
  S.stopped(call(w, ["--run", BASE, "--launched", "1,42"]).r, /#42 .*milestone-issues\.json/);
  assert.equal(fs.readFileSync(path.join(folder, "progress.json"), "utf8"), "kept\n");
  const other = setup();
  S.stopped(call(other.w, ["--run", BASE, "--launched", "42"]).r, /#42/);
  assert.ok(!fs.existsSync(path.join(other.folder, "progress.json")));
});

test("a missing --run, a value that is no run branch, an unknown flag, an extra argument, a repeated flag and a bad --launched are usage errors", T, () => {
  const { w, folder } = setup();
  const before = snapshot(folder);
  const refs = S.refs(w);
  const cases = [
    [[], /--run/],
    [["--run"], /--run needs a run branch/],
    [["--run", "main"], /--run needs a run branch/],
    [["--run", "milestone-6/x"], /--run needs a run branch/],
    [["--run", BASE, "--bogus"], /unknown flag --bogus/],
    [["--run", BASE, "extra"], /unexpected argument extra/],
    [["--run", BASE, "--run", BASE], /--run given twice/],
    [["--run", BASE, "--launched", "1", "--launched", "2"], /--launched given twice/],
    [["--run", BASE, "--launched"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", ""], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "1,"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", ",1"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "1,,2"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "1 2"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "01"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "0"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "#1"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "1;2"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "-1"], /--launched needs issue numbers/],
    [["--run", BASE, "--launched", "99999999999999999999"], /--launched needs issue numbers/],
  ];
  for (const [rest, pattern] of cases) S.usage(call(w, rest).r, pattern);
  assert.deepEqual(snapshot(folder), before);
  assert.equal(S.refs(w), refs);
});

test("the call reads a label from the Wave line and writes none of the summary lines", T, () => {
  const { w, folder } = setup();
  const before = fs.readFileSync(path.join(folder, "milestone.md"), "utf8");
  board(w, ["--run", BASE, "--launched", "1,2,3,4,5"]);
  assert.equal(fs.readFileSync(path.join(folder, "milestone.md"), "utf8"), before);
  assert.doesNotMatch(fs.readFileSync(path.join(folder, "progress.json"), "utf8"), /Goal:|Added:|Changed:|Removed:|Wave \d+:/);
});

test("progress.js starts no command of its own, so no value of milestone.md or milestone-issues.json reaches a command line", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), "utf8");
  assert.doesNotMatch(text, /child_process|\bspawn|\bexecFile/);
});

// ---- the Options line

const options = (o = {}) => `${JSON.stringify({ light: false, until: "merge", keepOpen: false, reason: null, ...o }, null, 2)}\n`;
const ALL = options({ light: true, until: "pr", keepOpen: true, reason: "a person asked" });
const ALL_LINE = "Options: --until pr --keep-open --light - a person asked";
const noted = (n) => `feat(#${n}): build ${n}\n\nNote: note ${n}\n\nIssue: #${n}`;
const dropBranch = (w, branch = BASE) => w.git("update-ref", "-d", `refs/heads/${branch}`);
const withOptions = (ctx, text) => {
  S.writeFile(path.join(ctx.folder, "options.json"), text);
  return ctx;
};

test("with an option set the lines of a launch start with the Options line, the set options in one order", T, () => {
  const cases = [
    [ALL, ALL_LINE],
    [options({ until: "pr", reason: "why" }), "Options: --until pr - why"],
    [options({ keepOpen: true, reason: "why" }), "Options: --keep-open - why"],
    [options({ light: true, reason: "why" }), "Options: --light - why"],
    [options({ light: true, until: "pr", reason: "why" }), "Options: --until pr --light - why"],
  ];
  for (const [text, line] of cases) {
    const { w } = withOptions(setup({ desc: "", rows: open(1, 2) }), text);
    assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1,2"]), [line, "Issues (0 of 2 done)", "2 of 2 issues left"]);
  }
});

test("the reason of options.json prints on one line, with no leading red mark and at most 200 characters", T, () => {
  const { w } = withOptions(setup({ desc: "", rows: open(1) }), options({ light: true, reason: `${RED} two\nlines ${"\u{1F600}".repeat(300)}` }));
  const [first] = linesOf(w, ["--run", BASE, "--launched", "1"]);
  assert.equal(first, `Options: --light - two lines ${"\u{1F600}".repeat(200 - "two lines ".length)}`);
});

test("the options that the options command records are the ones the boards print", T, () => {
  const { w } = setup({ desc: "", rows: open(1) });
  const reason = path.join(w.home, "reason.txt");
  fs.writeFileSync(reason, "a small\nchange\n");
  S.parsed(S.exec(w, ["options", "--repo", w.root, "--run", BASE, "--light", "--reason-file", reason]));
  assert.equal(linesOf(w, ["--run", BASE, "--launched", "1"])[0], "Options: --light - a small change");
  assert.equal(linesOf(w, ["--run", BASE, "--final"])[0], "Options: --light - a small change");
  S.parsed(S.exec(w, ["options", "--repo", w.root, "--run", BASE]));
  assert.deepEqual(linesOf(w, ["--run", BASE, "--launched", "1"]), ["Issues (0 of 1 done)", "1 of 1 issues left"]);
});

test("the final board of a milestone run starts with the Options line, also after the run branch is deleted", T, () => {
  const { w } = withOptions(setup({ messages: [noted(1)] }), ALL);
  const want = [
    ALL_LINE,
    "Goal: Export statements",
    `${ARROW} Wave 1 (1 of 2 issues): helper classes`,
    "   Wave 2 (2 issues): statement view models",
    "   Wave 3 (1 issue): connect views",
    "",
    "Changed from the plan:",
    "- #1 note 1",
  ];
  assert.deepEqual(linesOf(w, ["--run", BASE, "--final"]), want);
  dropBranch(w);
  assert.deepEqual(linesOf(w, ["--run", BASE, "--final"]), want);
});

test("on an issue run one empty entry stands between the Options line and the first section, also after the run branch is deleted", T, () => {
  const { w } = withOptions(setup({ branch: ISSUE_BRANCH, desc: "", rows: open(5), messages: [noted(5)] }), ALL);
  const want = [ALL_LINE, "", "Changed from the plan:", "- #5 note 5"];
  assert.deepEqual(linesOf(w, ["--run", ISSUE_BRANCH, "--final"]), want);
  dropBranch(w, ISSUE_BRANCH);
  assert.deepEqual(linesOf(w, ["--run", ISSUE_BRANCH, "--final"]), want);
  const bare = withOptions(setup({ branch: ISSUE_BRANCH, desc: "", rows: open(5), messages: [trailer(5)] }), ALL);
  assert.deepEqual(linesOf(bare.w, ["--run", ISSUE_BRANCH, "--final"]), [ALL_LINE]);
});

test("with no option set, or an options.json that is missing, damaged, a link or not the expected shape, no Options line prints and nothing else changes", T, () => {
  const set = { light: true, until: "merge", keepOpen: false, reason: "why" };
  const bad = [
    undefined,
    options(),
    options({ reason: "none is set" }),
    "not json",
    "",
    "[]",
    "null",
    JSON.stringify({ ...set, light: "yes" }),
    JSON.stringify({ ...set, keepOpen: 1 }),
    JSON.stringify({ ...set, until: "push" }),
    JSON.stringify({ ...set, reason: null }),
    JSON.stringify({ ...set, reason: 5 }),
    JSON.stringify({ light: false, until: "pr", keepOpen: false, reason: null }),
    JSON.stringify({ until: "merge", keepOpen: true, reason: "why" }),
    JSON.stringify({ light: false, until: "merge", keepOpen: false }),
  ];
  const launch = ["Issues (1 of 2 done)", "1 of 2 issues left"];
  const final = ["Changed from the plan:", "- #1 note 1"];
  const check = (w, label) => {
    assert.deepEqual(board(w, ["--run", BASE, "--launched", "1,2"]), { lines: launch, watch: false }, label);
    assert.deepEqual(linesOf(w, ["--run", BASE, "--final"]), final, label);
  };
  for (const text of bad) {
    const ctx = setup({ desc: "", rows: open(1, 2), messages: [noted(1)] });
    if (text !== undefined) withOptions(ctx, text);
    check(ctx.w, String(text));
  }
  if (POSIX.skip) return;
  const { w, folder } = setup({ desc: "", rows: open(1, 2), messages: [noted(1)] });
  fs.writeFileSync(path.join(w.root, "real.json"), ALL);
  fs.symlinkSync(path.join(w.root, "real.json"), path.join(folder, "options.json"));
  check(w, "a link");
});

test("the watcher board, a call with neither --launched nor --final and a launch of an issue run print no Options line", T, () => {
  const saved = JSON.stringify({ launched: [1, 2, 3], at: "2026-12-20T09:00:00Z", done: [], notes: [] });
  const { w } = withOptions(setup({ desc: "", rows: open(1, 2, 3), messages: [trailer(1)], progressFile: saved }), ALL);
  const update = progress.run({ _: [], repo: fs.realpathSync.native(w.root), run: BASE, wait: true }, { now: () => Date.parse(NOW), sleep: () => {} });
  assert.equal(update.result, "board");
  assert.deepEqual(update.lines, ["Issues (1 of 3 done)", "2 of 3 issues left"]);
  assert.deepEqual(linesOf(w, ["--run", BASE]), ["Issues (1 of 3 done)", "2 of 3 issues left"]);

  const single = withOptions(setup({ branch: ISSUE_BRANCH, desc: "", rows: open(5) }), ALL);
  assert.deepEqual(linesOf(single.w, ["--run", ISSUE_BRANCH, "--launched", "5"]), []);
  assert.deepEqual(linesOf(single.w, ["--run", ISSUE_BRANCH]), []);
});
