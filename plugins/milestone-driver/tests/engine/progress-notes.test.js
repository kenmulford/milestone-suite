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
const SAVED_AT = "2026-12-20T09:00:00Z";

const row = (number, state = "open", reason = null) => ({ number, title: `Issue ${number}`, state, state_reason: reason });
const open = (...numbers) => numbers.map((n) => row(n));
const listing = (rows) => `${JSON.stringify(rows, null, 2)}\n`;
// The message of an implementer's commit: the subject, the Note lines, then the trailer fold writes.
const built = (n, ...notes) => `feat(#${n}): build ${n}\n\n${notes.map((t) => `Note: ${t}\n`).join("")}${notes.length > 0 ? "\n" : ""}Issue: #${n}`;
// A fix commit has no trailer.
const fix = (...notes) => `fix: milestone-end round\n\n${notes.map((t) => `Note: ${t}`).join("\n")}`;
const saved = (o = {}) => ({ launched: [1, 2, 3, 4, 5, 6], at: SAVED_AT, done: [], notes: [], ...o });
const savedText = (o) => `${JSON.stringify(saved(o), null, 2)}\n`;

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
const finalOf = (w, rest = [], run = BASE) => board(w, ["--run", run, "--final", ...rest]);
const recordOf = (folder) => JSON.parse(fs.readFileSync(path.join(folder, "progress.json"), "utf8"));
const direct = (w, extra) => progress.run({ _: [], repo: fs.realpathSync.native(w.root), run: BASE, ...extra }, { now: () => Date.parse(NOW), sleep: () => {} });
const dropBranch = (w, branch = BASE) => w.git("update-ref", "-d", `refs/heads/${branch}`);

function snapshot(folder) {
  const out = {};
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name);
    out[name] = fs.lstatSync(file).isSymbolicLink() ? `link ${fs.readlinkSync(file)}` : fs.readFileSync(file, "utf8");
  }
  return out;
}

// What the call after a launch saved as notes, in the order it saved them, because a launch call saves none.
function notesRead(messages, extra = {}) {
  const { w, folder } = setup({ messages, ...extra });
  board(w, ["--run", BASE, "--launched", "1,2,3,4,5,6"]);
  board(w, ["--run", BASE]);
  return recordOf(folder).notes;
}

test("progress.js and its notes test require Node built-ins and the plugin's own scripts only", () => {
  for (const file of [path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), __filename]) {
    for (const [, id] of fs.readFileSync(file, "utf8").matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || /^\.\.?\//.test(id), `${path.basename(file)}: ${id}`);
  }
});

// ---- reading the Note lines

test("each Note line of a commit message is one note, the text after the label, and a line with no text is no note", T, () => {
  const messages = [
    built(1, "reuses DateParser instead of a new helper", "adds a retry the issue did not name"),
    built(2, "keeps trailing space   "),
    `feat(#3): three\n\nNote:\nNote: \nNote:    \nNote:no space after the colon\n  Note: indented\nChoice: a Note: inside a choice\n\nIssue: #3`,
  ];
  assert.deepEqual(notesRead(messages), [
    { issue: 1, text: "reuses DateParser instead of a new helper" },
    { issue: 1, text: "adds a retry the issue did not name" },
    { issue: 2, text: "keeps trailing space" },
  ]);
});

test("a note over 120 characters is cut to 120 by code point, and a shorter one is kept whole", T, () => {
  const exact = "x".repeat(120);
  const notes = notesRead([built(1, exact, "y".repeat(121), "😀".repeat(130))]);
  assert.deepEqual(
    notes.map((n) => n.text),
    [exact, "y".repeat(120), "😀".repeat(120)],
  );
});

test("a note is folded to one line and stripped of a leading red mark, and a note that holds nothing after the strip is dropped", T, () => {
  const messages = [built(1, `${RED} must act`, `${RED}${RED}`, `a\tb\u2028c`, `keeps a ${RED} inside`, RED)];
  assert.deepEqual(
    notesRead(messages).map((n) => n.text),
    ["must act", "a b c", `keeps a ${RED} inside`],
  );
});

test("a commit with an Issue trailer gives an issue note and a commit with none gives a fix note, in commit order oldest first", T, () => {
  const messages = [built(3, "first of three"), fix("a fix before"), built(1, "second"), fix("a fix after"), built(2, "last")];
  assert.deepEqual(notesRead(messages), [
    { issue: 3, text: "first of three" },
    { issue: null, text: "a fix before" },
    { issue: 1, text: "second" },
    { issue: null, text: "a fix after" },
    { issue: 2, text: "last" },
  ]);
});

test("the notes come from origin/main..<run branch> only, so a commit that origin/main holds gives none", T, () => {
  const w = S.world();
  S.plantRemote(w, "main", [built(9, "an earlier run's note"), fix("an earlier fix")], "origin/main");
  S.plantLocal(w, BASE, [built(1, "this run's note")], "origin/main");
  const folder = S.runFolder(w);
  S.writeFile(path.join(folder, "milestone.md"), DESC);
  S.writeFile(path.join(folder, "milestone-issues.json"), listing(open(1, 2, 3, 4, 5, 6)));
  board(w, ["--run", BASE, "--launched", "1"]);
  board(w, ["--run", BASE]);
  assert.deepEqual(recordOf(folder).notes, [{ issue: 1, text: "this run's note" }]);
});

test("a run branch whose commits hold no Note line saves no note and prints no note line, as a run that predates the notes does", T, () => {
  const { w, folder } = setup({ messages: [built(1), built(2)], progressFile: savedText() });
  const update = direct(w, { wait: true });
  assert.equal(update.result, "board");
  assert.ok(!update.lines.some((l) => l.startsWith("Note:") || /^and \d+ more$/.test(l)), update.lines.join("|"));
  assert.deepEqual(recordOf(folder).notes, []);
  const out = finalOf(w);
  assert.ok(!out.lines.includes("Changed from the plan:"));
});

// ---- the notes of an update

test("--wait adds one Note line per note of the issues finished since the last board, after the wave lines and before the issues left line, and none for an issue of an earlier board", T, () => {
  const messages = [built(1, "reuses DateParser"), built(2, "second helper", "third thing"), built(3, "was on an earlier board"), fix("a fix is no issue note")];
  const { w } = setup({ messages, progressFile: savedText({ done: [3], notes: [{ issue: 3, text: "was on an earlier board" }] }) });
  const out = direct(w, { wait: true });
  assert.equal(out.result, "board");
  assert.deepEqual(out.lines, [
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${ARROW} Wave 2 (1 of 2 issues): statement view models`,
    "   Wave 3 (1 issue): connect views",
    "   Added after the plan (1 issue)",
    "Note: #1 reuses DateParser",
    "Note: #2 second helper",
    "Note: #2 third thing",
    "3 of 6 issues left",
  ]);
});

test("an update with 5 notes prints the first 3 and then 'and 2 more', and one with 3 notes prints no 'and' line", T, () => {
  const five = setup({ messages: [built(1, "a", "b", "c"), built(2, "d", "e")], progressFile: savedText() });
  const out = direct(five.w, { wait: true });
  const at = out.lines.indexOf("Note: #1 a");
  assert.deepEqual(out.lines.slice(at, at + 5), ["Note: #1 a", "Note: #1 b", "Note: #1 c", "and 2 more", "4 of 6 issues left"]);
  const three = setup({ messages: [built(1, "a", "b"), built(2, "c")], progressFile: savedText() });
  const lines = direct(three.w, { wait: true }).lines;
  assert.deepEqual(lines.slice(-4), ["Note: #1 a", "Note: #1 b", "Note: #2 c", "4 of 6 issues left"]);
  assert.ok(!lines.some((l) => /^and \d+ more$/.test(l)));
});

test("an issue outside the launch that finished since the last board gives its note on the next board", T, () => {
  const { w } = setup({ messages: [built(1, "launched"), built(2, "outside the launch")], progressFile: savedText({ launched: [1, 3, 5] }) });
  const out = direct(w, { wait: true });
  assert.equal(out.result, "board");
  assert.deepEqual(out.lines.slice(-3), ["Note: #1 launched", "Note: #2 outside the launch", "2 of 3 issues left"]);
});

test("the notes of a milestone with no Wave line sit before the issues left line", T, () => {
  const { w } = setup({ desc: "", messages: [built(1, "no waves here")], progressFile: savedText() });
  assert.deepEqual(direct(w, { wait: true }).lines, ["Issues (1 of 6 done)", "Note: #1 no waves here", "5 of 6 issues left"]);
});

test("a launch and a call without a flag add no Note line", T, () => {
  const messages = [built(1, "a note"), built(2, "another")];
  const { w } = setup({ messages, progressFile: savedText() });
  for (const rest of [["--run", BASE, "--launched", "1,2,3,4,5,6"], ["--run", BASE]]) {
    const lines = board(w, rest).lines;
    assert.ok(!lines.some((l) => l.startsWith("Note:") || /^and \d+ more$/.test(l)), lines.join("|"));
  }
});

test("a note that opens with the red mark prints with the mark stripped, so no line of an update starts with it", T, () => {
  const { w } = setup({ messages: [built(1, `${RED} act now`), built(2)], progressFile: savedText() });
  const out = direct(w, { wait: true });
  assert.ok(out.lines.includes("Note: #1 act now"));
  for (const line of out.lines) assert.ok(!line.startsWith(RED), line);
});

// ---- progress.json

test("every call saves the notes it reads beside the done issues, keeps what an earlier call saved and holds no note twice", T, () => {
  const { w, folder } = setup({ messages: [built(1, "one"), built(2, "two")], progressFile: savedText() });
  board(w, ["--run", BASE]);
  assert.deepEqual(recordOf(folder).notes, [
    { issue: 1, text: "one" },
    { issue: 2, text: "two" },
  ]);
  assert.deepEqual(recordOf(folder).done, [1, 2]);
  board(w, ["--run", BASE]);
  assert.deepEqual(recordOf(folder).notes.length, 2);

  // The branch later reads fewer commits, as after the merge, and the first call's notes and done issues stay.
  S.plantLocal(w, BASE, [built(3, "three")], "origin/main");
  board(w, ["--run", BASE]);
  assert.deepEqual(recordOf(folder).notes, [
    { issue: 1, text: "one" },
    { issue: 2, text: "two" },
    { issue: 3, text: "three" },
  ]);
  assert.deepEqual(recordOf(folder).done, [1, 2, 3]);
});

test("a fix note and an issue note of the same text are two notes, and the same note read twice is one", T, () => {
  const { w, folder } = setup({ messages: [built(1, "same"), fix("same"), built(1, "same")], progressFile: savedText() });
  board(w, ["--run", BASE]);
  assert.deepEqual(recordOf(folder).notes, [
    { issue: 1, text: "same" },
    { issue: null, text: "same" },
  ]);
});

test("a --launched call replaces the whole file with an empty list of notes and the done issues it reads, and a later call reads the notes again and keeps what it holds", T, () => {
  const old = saved({ done: [4, 5], notes: [{ issue: 4, text: "stale note" }, { issue: null, text: "stale fix" }] });
  const { w, folder } = setup({ messages: [built(1, "fresh")], progressFile: `${JSON.stringify(old)}\n` });
  board(w, ["--run", BASE, "--launched", "1,2"]);
  assert.deepEqual(recordOf(folder).notes, []);
  assert.deepEqual(recordOf(folder).done, [1]);
  board(w, ["--run", BASE]);
  assert.deepEqual(recordOf(folder).notes, [{ issue: 1, text: "fresh" }]);

  const bare = setup({ progressFile: `${JSON.stringify(old)}\n` });
  board(bare.w, ["--run", BASE, "--launched", "1,2"]);
  assert.deepEqual([recordOf(bare.folder).notes, recordOf(bare.folder).done], [[], []]);

  // A later --wait or --final over the same file keeps what it holds.
  const later = setup({ messages: [built(1, "kept")], progressFile: `${JSON.stringify(saved({ done: [1], notes: [{ issue: 1, text: "kept" }] }))}\n` });
  board(later.w, ["--run", BASE]);
  assert.deepEqual(recordOf(later.folder).notes, [{ issue: 1, text: "kept" }]);
  dropBranch(later.w);
  assert.deepEqual(finalOf(later.w).lines.slice(-3), ["", "Changed from the plan:", "- #1 kept"]);
});

test("a --wait call that returns a board saves the notes and done issues it read and keeps every other key", T, () => {
  const old = { ...saved({ done: [9], notes: [{ issue: 9, text: "older" }] }), extra: { kept: [1] } };
  const { w, folder } = setup({ messages: [built(1, "n1"), built(2)], progressFile: `${JSON.stringify(old, null, 2)}\n` });
  assert.equal(direct(w, { wait: true }).result, "board");
  const now = recordOf(folder);
  assert.deepEqual(Object.keys(now), Object.keys(old));
  assert.deepEqual(now.done, [1, 2, 9]);
  assert.deepEqual(now.notes, [{ issue: 9, text: "older" }, { issue: 1, text: "n1" }]);
  assert.deepEqual(now.extra, { kept: [1] });
});

test("a progress.json whose notes are not notes reads as missing, so a call without --launched stops", T, () => {
  const bad = [["x"], [{ issue: 1 }], [{ text: "no issue key" }], [{ issue: 0, text: "x" }], [{ issue: "1", text: "x" }], [{ issue: 1, text: 3 }], [null]];
  for (const notes of bad) {
    const { w, folder } = setup({ progressFile: `${JSON.stringify(saved({ notes }))}\n` });
    const before = snapshot(folder);
    S.stopped(call(w, ["--run", BASE]).r, /progress\.json is missing, a link or not the expected shape/);
    assert.deepEqual(snapshot(folder), before, JSON.stringify(notes));
  }
});

// ---- the final board

const FINAL_MESSAGES = [built(1), built(2), built(3, "reuses DateParser instead of a new helper"), built(4), built(5), built(6), fix("import kept the old balance after a cancel")];

function finalWorld(extra = {}) {
  const ctx = setup({ messages: FINAL_MESSAGES, progressFile: savedText(), ...extra });
  S.writeFile(path.join(ctx.folder, "coherence-1.json"), `${JSON.stringify({ title: "Coherence: two date formatters", body: "x" })}\n`);
  return ctx;
}

test("--final prints one JSON line with the goal, the waves, and the two sections, with the brief's lines", T, () => {
  const { w } = finalWorld();
  const out = finalOf(w, ["--filed", "1:21"]);
  assert.deepEqual(Object.keys(out), ["lines"]);
  assert.deepEqual(out.lines, [
    "Goal: Export statements",
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${DONE} Wave 2 (2 issues): statement view models`,
    `${DONE} Wave 3 (1 issue): connect views`,
    "",
    "Changed from the plan:",
    "- #3 reuses DateParser instead of a new helper",
    "",
    "Added during the build:",
    "- #6 Issue 6",
    "- Fix: import kept the old balance after a cancel",
    "- Filed #21: Coherence: two date formatters",
  ]);
});

test("the wave lines of the final board hold neither the added group nor the issues left line, and mark the waves as the board does", T, () => {
  const { w } = setup({ messages: [built(1), built(3)], progressFile: savedText() });
  assert.deepEqual(finalOf(w).lines, [
    "Goal: Export statements",
    `${ARROW} Wave 1 (1 of 2 issues): helper classes`,
    `${ARROW} Wave 2 (1 of 2 issues): statement view models`,
    "   Wave 3 (1 issue): connect views",
  ]);
});

test("Added during the build lists the done issues no wave names by ascending number with their titles, then fix notes, then filed issues by ascending k", T, () => {
  const titled = { ...row(7), title: "Add an empty state\nto the import screen" };
  const rows = [row(1), row(2), row(8, "closed", "completed"), titled, row(6), row(9)];
  const issues = setup({ rows, messages: [built(7), fix("first fix"), built(6), fix("second fix")], progressFile: savedText({ launched: [6, 7] }) });
  assert.deepEqual(finalOf(issues.w).lines.slice(-5), ["Added during the build:", "- #6 Issue 6", "- #7 Add an empty state to the import screen", "- #8 Issue 8", "and 2 more"]);

  const mixed = setup({ messages: [fix("first fix"), built(6)], progressFile: savedText() });
  S.writeFile(path.join(mixed.folder, "coherence-2.json"), `${JSON.stringify({ title: "Coherence: b" })}\n`);
  S.writeFile(path.join(mixed.folder, "coherence-10.json"), `${JSON.stringify({ title: "Coherence: j" })}\n`);
  assert.deepEqual(finalOf(mixed.w, ["--filed", "10:31,2:30"]).lines.slice(-5), ["Added during the build:", "- #6 Issue 6", "- Fix: first fix", "- Filed #30: Coherence: b", "and 1 more"]);

  const filed = setup({ desc: "", progressFile: savedText() });
  S.writeFile(path.join(filed.folder, "coherence-2.json"), `${JSON.stringify({ title: "Coherence: b" })}\n`);
  S.writeFile(path.join(filed.folder, "coherence-10.json"), `${JSON.stringify({ title: "Coherence: j" })}\n`);
  assert.deepEqual(finalOf(filed.w, ["--filed", "10:31,2:30"]).lines, ["Added during the build:", "- Filed #30: Coherence: b", "- Filed #31: Coherence: j"]);
});

test("a milestone with no Wave line lists no issue as added, and the fix notes and filed issues still print", T, () => {
  const { w } = setup({ desc: "Goal: only a goal\nWave 1: a label\n", messages: [built(1), fix("a fix")], progressFile: savedText() });
  assert.deepEqual(finalOf(w, ["--filed", "1:4"]).lines, ["Goal: only a goal", "", "Added during the build:", "- Fix: a fix", "- Filed #4"]);
});

test("a section with no line is left out with its heading, and a run with nothing to add prints the goal and the waves alone", T, () => {
  const { w } = setup({ messages: [built(1), built(2), built(3), built(4), built(5)], progressFile: savedText() });
  assert.deepEqual(finalOf(w).lines, ["Goal: Export statements", `${DONE} Wave 1 (2 issues): helper classes`, `${DONE} Wave 2 (2 issues): statement view models`, `${DONE} Wave 3 (1 issue): connect views`]);
  const noted = setup({ messages: [built(1, "only a note")], progressFile: savedText() });
  const lines = finalOf(noted.w).lines;
  assert.ok(lines.includes("Changed from the plan:"));
  assert.ok(!lines.includes("Added during the build:"));
});

test("every list is capped at 3 lines and ends with 'and <k> more' with k the entries left out", T, () => {
  const messages = [built(1, "n1"), built(2, "n2"), built(3, "n3"), built(4, "n4"), built(5, "n5")];
  const { w } = setup({ messages, progressFile: savedText() });
  const lines = finalOf(w).lines;
  const at = lines.indexOf("Changed from the plan:");
  assert.deepEqual(lines.slice(at), ["Changed from the plan:", "- #1 n1", "- #2 n2", "- #3 n3", "and 2 more"]);
  const exact = setup({ messages: messages.slice(0, 3), progressFile: savedText() });
  assert.deepEqual(finalOf(exact.w).lines.slice(-4), ["Changed from the plan:", "- #1 n1", "- #2 n2", "- #3 n3"]);
  const four = setup({ messages: messages.slice(0, 4), progressFile: savedText() });
  assert.deepEqual(finalOf(four.w).lines.slice(-2), ["- #3 n3", "and 1 more"]);
  const added = setup({ messages: [fix("f1"), fix("f2"), fix("f3"), fix("f4")], progressFile: savedText() });
  assert.deepEqual(finalOf(added.w).lines.slice(-5), ["Added during the build:", "- Fix: f1", "- Fix: f2", "- Fix: f3", "and 1 more"]);
});

test("the waves of the final board are capped at 8 lines as the board is", T, () => {
  const count = 14;
  const desc = `${Array.from({ length: count }, (_, i) => `- Wave ${i + 1}: #${i + 1}`).join("\n")}\n`;
  const rows = open(...Array.from({ length: count }, (_, i) => i + 1));
  const { w } = setup({ desc, rows, messages: [1, 2, 3, 4, 5].map((n) => built(n)), progressFile: savedText({ launched: rows.map((r) => r.number) }) });
  assert.deepEqual(finalOf(w).lines, [
    `${DONE} Waves 1-5 (5 issues)`,
    `${ARROW} Wave 6 (0 of 1 issues): #6`,
    ...[7, 8, 9, 10, 11].map((k) => `   Wave ${k} (1 issue): #${k}`),
    "Waves 12-14 (3 issues)",
  ]);
});

test("the goal, a title and a filed title are folded to one line, stripped of a leading red mark and cut by code point, and a text with nothing left is dropped", T, () => {
  const goal = `${RED}  Export\tstatements\u2028and more ${"g".repeat(300)}`;
  const rows = [{ ...row(6), title: `${RED}${RED} A\ttitle` }, { ...row(7), title: "😀".repeat(130) }, { ...row(8), title: RED }];
  const { w } = setup({ desc: `Goal: ${goal}\n- Wave 1: #1\n`, rows, messages: [built(6), built(7), built(8)], progressFile: savedText() });
  const lines = finalOf(w).lines;
  assert.equal(lines[0], `Goal: Export statements and more ${"g".repeat(240 - "Export statements and more ".length)}`);
  assert.equal([...lines[0].slice(6)].length, 240);
  assert.deepEqual(lines.slice(1), ["", "Added during the build:", "- #6 A title", `- #7 ${"😀".repeat(120)}`, "- #8"]);

  const filed = setup({ desc: "", progressFile: savedText() });
  S.writeFile(path.join(filed.folder, "coherence-1.json"), `${JSON.stringify({ title: `${RED} Coherence: a\nb` })}\n`);
  S.writeFile(path.join(filed.folder, "coherence-2.json"), `${JSON.stringify({ title: "f".repeat(130) })}\n`);
  S.writeFile(path.join(filed.folder, "coherence-3.json"), `${JSON.stringify({ title: RED })}\n`);
  assert.deepEqual(finalOf(filed.w, ["--filed", "1:11,2:12,3:13"]).lines, ["Added during the build:", "- Filed #11: Coherence: a b", `- Filed #12: ${"f".repeat(120)}`, "- Filed #13"]);
});

test("the filed lines read the title from coherence-<k>.json of the run folder, and a file that is missing or has no string title prints the number alone", T, () => {
  const { w, folder } = setup({ desc: "", messages: [], progressFile: savedText() });
  S.writeFile(path.join(folder, "coherence-1.json"), `${JSON.stringify({ title: "Coherence: one", body: "b" })}\n`);
  S.writeFile(path.join(folder, "coherence-2.json"), `${JSON.stringify({ title: 5 })}\n`);
  S.writeFile(path.join(folder, "coherence-3.json"), "not json");
  S.writeFile(path.join(folder, "coherence-4.json"), "[]\n");
  const lines = finalOf(w, ["--filed", "1:21,2:22,3:23"]).lines;
  assert.deepEqual(lines, ["Added during the build:", "- Filed #21: Coherence: one", "- Filed #22", "- Filed #23"]);
  assert.deepEqual(finalOf(w, ["--filed", "4:24,5:25"]).lines, ["Added during the build:", "- Filed #24", "- Filed #25"]);
});

test("a coherence-<k>.json that is a link reads as missing", POSIX, () => {
  const { w, folder } = setup({ desc: "", progressFile: savedText() });
  fs.writeFileSync(path.join(w.root, "real.json"), `${JSON.stringify({ title: "Coherence: linked" })}\n`);
  fs.symlinkSync(path.join(w.root, "real.json"), path.join(folder, "coherence-1.json"));
  assert.deepEqual(finalOf(w, ["--filed", "1:9"]).lines, ["Added during the build:", "- Filed #9"]);
});

test("an issue run prints the two sections and no Goal line and no wave line", T, () => {
  const { w } = setup({ branch: ISSUE_BRANCH, desc: "Goal: shown nowhere\n- Wave 1: #5\n", rows: open(5, 6), messages: [built(5, "differs from the issue"), fix("a fix")], progressFile: savedText({ launched: [5] }) });
  const out = finalOf(w, ["--filed", "1:30"], ISSUE_BRANCH);
  assert.deepEqual(out.lines, ["Changed from the plan:", "- #5 differs from the issue", "", "Added during the build:", "- Fix: a fix", "- Filed #30"]);
});

test("a milestone description with no Goal line prints no Goal line, and one with no Wave line prints no wave line", T, () => {
  const { w } = setup({ desc: "Added: Exporter\n- Wave 1: #1\n", messages: [built(1)], progressFile: savedText() });
  assert.deepEqual(finalOf(w).lines, [`${DONE} Wave 1 (1 issue): #1`]);
  const none = setup({ desc: "Goal: only\n", messages: [built(1)], progressFile: savedText() });
  assert.deepEqual(finalOf(none.w).lines, ["Goal: only"]);
  const empty = setup({ desc: "", messages: [built(1)], progressFile: savedText() });
  assert.deepEqual(finalOf(empty.w).lines, []);
});

test("--final with the run branch present reads it and saves as every call does", T, () => {
  const { w, folder } = setup({ messages: [built(1, "kept"), built(2)], progressFile: savedText({ reported: [1] }) });
  finalOf(w);
  const record = recordOf(folder);
  assert.deepEqual(Object.keys(record), ["launched", "at", "done", "notes"]);
  assert.deepEqual([record.launched, record.done, record.notes], [[1, 2, 3, 4, 5, 6], [1, 2], [{ issue: 1, text: "kept" }]]);
  const fresh = setup({ messages: [built(1, "kept")] });
  finalOf(fresh.w);
  assert.deepEqual(recordOf(fresh.folder).notes, [{ issue: 1, text: "kept" }]);
  assert.equal(recordOf(fresh.folder).launched, null);
});

test("a --final call that saved no launch keeps it unknown, so the next --final call prints the same board and no wave says issues are not in this run", T, () => {
  const { w, folder } = setup({ messages: [built(1)] });
  const first = finalOf(w).lines;
  assert.equal(recordOf(folder).launched, null);
  const second = finalOf(w).lines;
  assert.deepEqual(second, first);
  assert.ok(second.includes(`${ARROW} Wave 1 (1 of 2 issues): helper classes`), second.join("|"));
  assert.ok(!second.some((l) => l.includes("not in this run")), second.join("|"));
  dropBranch(w);
  assert.deepEqual(finalOf(w).lines, first);
  assert.equal(recordOf(folder).launched, null);
});

test("a progress.json with an unknown launch is read by a plain call and by --wait as a launch of no issue, and keeps launched null", T, () => {
  const { w, folder } = setup({ messages: [built(1)], progressFile: `${JSON.stringify(saved({ launched: null }))}\n` });
  const lines = board(w, ["--run", BASE]).lines;
  assert.ok(lines.some((l) => l.startsWith(`${ARROW} Wave 1 (1 of 2 issues, 1 not in this run)`)), lines.join("|"));
  assert.equal(recordOf(folder).launched, null);
  assert.match(direct(w, { wait: true }).stop, /no watcher is needed/);
  assert.equal(recordOf(folder).launched, null);
  for (const launched of ["x", [0], {}, undefined]) {
    const bad = setup({ progressFile: `${JSON.stringify(saved({ launched }))}\n` });
    S.stopped(call(bad.w, ["--run", BASE]).r, /progress\.json is missing, a link or not the expected shape/);
  }
});

test("--final with the run branch deleted reads the notes and done issues saved in progress.json and writes no file", T, () => {
  const file = savedText({ done: [1, 2, 3, 4, 5, 6], notes: [{ issue: 3, text: "reuses DateParser" }, { issue: null, text: "a fix" }, { issue: 4, text: "`quoted` text" }] });
  const { w, folder } = setup({ messages: [built(1)], progressFile: file });
  dropBranch(w);
  const before = snapshot(folder);
  const refs = S.refs(w);
  assert.deepEqual(finalOf(w).lines, [
    "Goal: Export statements",
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${DONE} Wave 2 (2 issues): statement view models`,
    `${DONE} Wave 3 (1 issue): connect views`,
    "",
    "Changed from the plan:",
    "- #3 reuses DateParser",
    "- #4 `quoted` text",
    "",
    "Added during the build:",
    "- #6 Issue 6",
    "- Fix: a fix",
  ]);
  assert.deepEqual(snapshot(folder), before);
  assert.equal(S.refs(w), refs);
});

test("--shipped names the done issues when no progress.json was saved, a saved progress.json wins over it, and only the listed issues count", T, () => {
  const noFile = setup({ rows: [row(1), row(2), row(3), row(6), row(7, "closed", "not_planned")] });
  dropBranch(noFile.w);
  const before = snapshot(noFile.folder);
  const lines = finalOf(noFile.w, ["--shipped", "1,2,6,7,99", "--filed", "1:40"]).lines;
  assert.deepEqual(lines, [
    "Goal: Export statements",
    `${DONE} Wave 1 (2 issues): helper classes`,
    `${ARROW} Wave 2 (0 of 1 issues): statement view models`,
    "",
    "Added during the build:",
    "- #6 Issue 6",
    "- Filed #40",
  ]);
  assert.deepEqual(snapshot(noFile.folder), before);

  const wins = setup({ progressFile: savedText({ done: [3] }) });
  dropBranch(wins.w);
  const out = finalOf(wins.w, ["--shipped", "1,2,6"]).lines;
  assert.ok(!out.includes("- #6 Issue 6"));
  assert.equal(out[1], `${ARROW} Wave 1 (0 of 2 issues): helper classes`);
});

test("a save call that passes --shipped saves those issues as done, so a board call without it still shows them, where a save call without it leaves --shipped of the board call ignored", T, () => {
  const stale = () => setup({ rows: [row(1), row(2), row(3)], desc: "- Wave 1: #1, #2\n- Wave 2: #3\n" });
  const withFlag = stale();
  finalOf(withFlag.w, ["--shipped", "1,2"]);
  assert.deepEqual(recordOf(withFlag.folder).done, [1, 2]);
  dropBranch(withFlag.w);
  assert.equal(finalOf(withFlag.w, ["--shipped", "1,2"]).lines[0], `${DONE} Wave 1 (2 issues): #1, #2`);

  const without = stale();
  finalOf(without.w);
  dropBranch(without.w);
  assert.equal(finalOf(without.w, ["--shipped", "1,2"]).lines[0], `${ARROW} Wave 1 (0 of 2 issues): #1, #2`);
});

test("--final reads Goal and the wave labels as they stand and writes none of them", T, () => {
  const { w, folder } = finalWorld();
  const before = fs.readFileSync(path.join(folder, "milestone.md"), "utf8");
  finalOf(w, ["--filed", "1:21"]);
  assert.equal(fs.readFileSync(path.join(folder, "milestone.md"), "utf8"), before);
  assert.doesNotMatch(fs.readFileSync(path.join(folder, "progress.json"), "utf8"), /Goal:|Added:|Changed:|Removed:|Wave \d+:/);
});

test("--final changes only progress.json, and moves no ref and writes no object", T, () => {
  const { w, folder } = finalWorld();
  const before = snapshot(folder);
  const refs = S.refs(w);
  const counts = w.git("count-objects", "-v");
  finalOf(w, ["--filed", "1:21", "--shipped", "1,2"]);
  const after = snapshot(folder);
  for (const name of Object.keys(before)) if (name !== "progress.json") assert.equal(after[name], before[name], name);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  assert.equal(S.refs(w), refs);
  assert.equal(w.git("count-objects", "-v"), counts);
});

test("no summary line starts with the red mark, for a note, a title, a goal or a filed title that opens with it", T, () => {
  const rows = [row(1), { ...row(6), title: `${RED} loud title` }];
  const { w, folder } = setup({ desc: `Goal: ${RED} loud goal\n- Wave 1: #1\n`, rows, messages: [built(1, `${RED} loud note`), built(6, RED + " x"), fix(`${RED}${RED} loud fix`)], progressFile: savedText({ launched: [1] }) });
  S.writeFile(path.join(folder, "coherence-1.json"), `${JSON.stringify({ title: `${RED} loud filed` })}\n`);
  const lines = finalOf(w, ["--filed", "1:3"]).lines;
  assert.deepEqual(lines.slice(0, 2), ["Goal: loud goal", `${DONE} Wave 1 (1 issue): #1`]);
  assert.ok(lines.includes("- #1 loud note"));
  assert.ok(lines.includes("- Fix: loud fix"));
  assert.ok(lines.includes("- Filed #3: loud filed"));
  for (const line of lines) assert.ok(!line.startsWith(RED), line);
});

// ---- the checks of a call

test("--final takes no value, cannot ride with --wait or --launched, and --shipped and --filed need it", T, () => {
  const { w, folder } = setup({ progressFile: savedText() });
  const before = snapshot(folder);
  const refs = S.refs(w);
  const cases = [
    [["--run", BASE, "--final=1"], /--final takes no value/],
    [["--run", BASE, "--final", "--final"], /--final given twice/],
    [["--run", BASE, "--final", "extra"], /unexpected argument extra/],
    [["--run", BASE, "--final", "--wait"], /--final cannot be used with --wait/],
    [["--run", BASE, "--wait", "--final"], /--final cannot be used with --wait/],
    [["--run", BASE, "--final", "--launched", "1"], /--final cannot be used with --launched/],
    [["--run", BASE, "--launched", "1", "--final"], /--final cannot be used with --launched/],
    [["--run", BASE, "--shipped", "1"], /--shipped needs --final/],
    [["--run", BASE, "--filed", "1:2"], /--filed needs --final/],
    [["--run", BASE, "--launched", "1", "--shipped", "1"], /--shipped needs --final/],
    [["--run", BASE, "--final", "--shipped", "1", "--shipped", "2"], /--shipped given twice/],
  ];
  for (const [rest, pattern] of cases) S.usage(call(w, rest).r, pattern);
  assert.deepEqual(progress.run({ _: [], repo: w.root, run: BASE, final: "yes" }), { error: "--final takes no value" });
  assert.ok(progress.BOOLEAN.includes("final"));
  assert.deepEqual(snapshot(folder), before);
  assert.equal(S.refs(w), refs);
});

test("a --shipped value that is not plain-digit numbers joined by commas and a --filed value that is not <k>:<n> pairs joined by commas are usage errors", T, () => {
  const { w, folder } = setup({ progressFile: savedText() });
  const before = snapshot(folder);
  const shipped = ["", "1,", ",1", "1,,2", "1 2", "01", "0", "#1", "1;2", "-1", "1:2", "a", "99999999999999999999"];
  for (const value of shipped) S.usage(call(w, ["--run", BASE, "--final", "--shipped", value]).r, /--shipped needs issue numbers/);
  S.usage(call(w, ["--run", BASE, "--final", "--shipped"]).r, /--shipped needs issue numbers/);
  const filed = ["", "1", "1:", ":1", "1:2,", ",1:2", "1:2,,3:4", "0:1", "1:0", "01:2", "1:02", "1:2:3", "1:2 3", "1;2", "#1:2", "99999999999999999999:1", "1:99999999999999999999"];
  for (const value of filed) S.usage(call(w, ["--run", BASE, "--final", "--filed", value]).r, /--filed needs <k>:<n> pairs/);
  S.usage(call(w, ["--run", BASE, "--final", "--filed"]).r, /--filed needs <k>:<n> pairs/);
  assert.deepEqual(snapshot(folder), before);
  for (const ok of ["1", "1,2", "12,3"]) assert.ok(Array.isArray(finalOf(w, ["--shipped", ok]).lines));
  for (const ok of ["1:2", "1:2,3:4"]) assert.ok(Array.isArray(finalOf(w, ["--filed", ok]).lines));
});

test("a --final call whose milestone.md or milestone-issues.json is missing or not the expected shape stops naming the file, with no file written", T, () => {
  const shapes = ["not json", "{}", "[1]", '[{"number":1}]', JSON.stringify([row(1), row(1)]), JSON.stringify([{ ...row(1), state: "merged" }])];
  for (const text of shapes) {
    const { w, folder } = setup({ progressFile: savedText() });
    fs.writeFileSync(path.join(folder, "milestone-issues.json"), text);
    const before = snapshot(folder);
    S.stopped(call(w, ["--run", BASE, "--final"]).r, /milestone-issues\.json is missing, a link or not the expected shape/);
    assert.deepEqual(snapshot(folder), before, text);
  }
  const noList = setup({ progressFile: savedText() });
  fs.rmSync(path.join(noList.folder, "milestone-issues.json"));
  S.stopped(call(noList.w, ["--run", BASE, "--final"]).r, /milestone-issues\.json is missing/);
  const noDesc = setup({ progressFile: savedText() });
  fs.rmSync(path.join(noDesc.folder, "milestone.md"));
  const before = snapshot(noDesc.folder);
  S.stopped(call(noDesc.w, ["--run", BASE, "--final"]).r, /milestone\.md is missing/);
  assert.deepEqual(snapshot(noDesc.folder), before);
  const deleted = setup({ progressFile: savedText() });
  dropBranch(deleted.w);
  fs.rmSync(path.join(deleted.folder, "milestone.md"));
  S.stopped(call(deleted.w, ["--run", BASE, "--final"]).r, /milestone\.md is missing/);
  S.stopped(call(S.world(), ["--run", BASE, "--final"]).r, /run folder is missing or holds a link/);
});

test("a --final call whose milestone.md or milestone-issues.json is a link stops naming the file", POSIX, () => {
  const { w, folder } = setup({ progressFile: savedText() });
  for (const name of ["milestone.md", "milestone-issues.json"]) {
    const file = path.join(folder, name);
    fs.renameSync(file, path.join(w.root, `real-${name}`));
    fs.symlinkSync(path.join(w.root, `real-${name}`), file);
    const before = snapshot(folder);
    S.stopped(call(w, ["--run", BASE, "--final"]).r, new RegExp(name.replace(".", "\\.")));
    assert.deepEqual(snapshot(folder), before);
    fs.unlinkSync(file);
    fs.renameSync(path.join(w.root, `real-${name}`), file);
  }
});

test("a progress.json that is damaged or a link reads as missing for --final, which then reads the branch or the --shipped list and does not stop", T, () => {
  for (const text of ["not json", "[]", JSON.stringify({ ...saved(), notes: "x" }), JSON.stringify({ ...saved(), at: "yesterday" })]) {
    const { w, folder } = setup({ messages: [built(1, "from the branch")], progressFile: text });
    assert.ok(finalOf(w).lines.includes("- #1 from the branch"), text);
    assert.deepEqual(recordOf(folder).notes, [{ issue: 1, text: "from the branch" }]);
    const gone = setup({ progressFile: text });
    dropBranch(gone.w);
    const before = snapshot(gone.folder);
    assert.deepEqual(finalOf(gone.w, ["--shipped", "6"]).lines.slice(-2), ["Added during the build:", "- #6 Issue 6"]);
    assert.deepEqual(snapshot(gone.folder), before);
  }
});

test("a progress.json that is a link reads as missing for --final", POSIX, () => {
  const { w, folder } = setup({ desc: "- Wave 1: #1\n" });
  dropBranch(w);
  fs.writeFileSync(path.join(w.root, "real.json"), savedText({ done: [1], notes: [{ issue: 1, text: "linked" }] }));
  fs.symlinkSync(path.join(w.root, "real.json"), path.join(folder, "progress.json"));
  assert.deepEqual(finalOf(w).lines, [`${ARROW} Wave 1 (0 of 1 issues): #1`]);
});

test("progress.js starts no command of its own, so no note, title or filed value reaches a command line", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "engine", "progress.js"), "utf8");
  assert.doesNotMatch(text, /child_process|\bspawn|\bexecFile/);
});
