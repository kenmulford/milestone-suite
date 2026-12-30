"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { skillLines, readText, assertSkillFile, sectionOf, ascending } = require("../../../tests/helpers/skill-lines.js");
const { API, TITLE, pages, write, isWrite, writesOf, scratchConsumer, factsRows, permissionRows, scoped } = require("./helpers/deploy-world.js");

const PLUGIN = path.join(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "scripts", "deploy.js");
const SKILL_FILE = path.join(PLUGIN, "skills", "update", "SKILL.md");
const temp = tempPool();
const newStub = stubPool();
const RED = "🔴";

const patchesOf = (stub) => stub.calls().filter((c) => isWrite(c.argv) && c.argv[3] === "PATCH");
const postsOf = (stub) => stub.calls().filter((c) => JSON.stringify(c.argv) === JSON.stringify(write("issues", "POST")));
const lines = (text) => text.split("\n").filter(Boolean);
const redLines = (text) => lines(text).filter((l) => l.startsWith(RED));

// The plan carries milestone 7, which the record and the stub table name.
const scratch = (rows, { record, over, name } = {}) =>
  scratchConsumer(rows, { temp, prefix: "reconcile-", record, name, pretty: true, over: { milestoneNumber: 7, ...over } });

const recordOf = (repo) => JSON.parse(fs.readFileSync(repo.recordFile, "utf8"));
const record = (issues, over = {}) => ({ milestone: 7, clean: true, issues, ...over });
const milestone = (number = 7, extra = {}) => ({ number, title: TITLE, state: "open", description: "", ...extra });

// One gh stub table for a described world: one milestone, 7 unless `number` names another, holds `issues`, and every read the script makes is a row, so an unexpected call fails with exit 99.
function table(w = {}) {
  const rows = [];
  const issues = w.issues ?? [];
  const number = w.number ?? 7;
  const created = (w.creates ?? []).filter(Number.isInteger);
  const perms = { ken: "write", stranger: "none" };
  rows.push({
    match: ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"],
    stdout: pages(w.milestones ?? [milestone(number)]),
  });
  rows.push({
    match: ["api", `${API}issues?milestone=${number}&state=all&per_page=100`, "--paginate", "--slurp"],
    stdout: pages(
      issues.map((i) => ({
        number: i.number,
        title: i.title,
        state: i.state ?? "open",
        labels: (i.labels ?? []).map((name) => ({ name })),
        user: { login: i.author ?? "ken" },
        created_at: "2026-01-01T00:00:00Z",
      })),
    ),
  });
  rows.push({ match: ["api", `${API}milestones/${number}`], stdout: JSON.stringify({ number, open_issues: issues.length, closed_issues: 0 }) });
  for (const i of issues) rows.push(...factsRows(i));
  rows.push(...permissionRows(perms));
  rows.push({ match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"], stdout: pages([]) });
  rows.push({ match: ["label", "create"], stdout: "" });
  for (const c of w.creates ?? [])
    rows.push({
      match: write("issues", "POST"),
      once: true,
      ...(Number.isInteger(c) ? { stdout: JSON.stringify({ number: c }) } : { status: 1, stderr: `${c.fail}\n` }),
    });
  for (const n of [...issues.map((i) => i.number), ...created]) {
    if ((w.patchFail ?? []).includes(n))
      rows.push({ match: write(`issues/${n}`, "PATCH"), once: true, status: 1, stderr: "HTTP 500: refused\n" });
    rows.push({ match: write(`issues/${n}`, "PATCH"), stdout: "{}" });
  }
  return rows;
}

function reconcile(stub, repo, args) {
  return stub.run(process.execPath, [SCRIPT, "reconcile", ...(args ?? [repo.planPath])], { cwd: repo.dir });
}

// No call closes, deletes, transfers or reopens an issue, and an edit of an existing issue sends the body and nothing else.
function assertSafe(stub) {
  for (const call of stub.calls()) {
    const text = JSON.stringify(call.argv);
    assert.ok(!/close|delete|transfer|reopen|--milestone|"-m"/i.test(text.replace(/milestones\?|milestone=\d+/g, "")), text);
    assert.notEqual(call.argv[0], "issue", text);
    if (call.argv[3] === "PATCH") {
      assert.ok(/issues\/\d+$/.test(call.argv[1]), text);
      assert.deepEqual(Object.keys(JSON.parse(call.stdin)), ["body"], text);
    }
  }
}

const A_BASE = "One.\n\nTwo.\n\nThree.\n\nFour.\n";

test("a paragraph fixed on GitHub and another changed in the plan are both in the patched body, and the clean merge is printed", { skip }, () => {
  const planBody = "One.\n\nTwo.\n\nThree.\n\nFour changed.\n";
  const live = "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n";
  const merged = "One fixed.\n\nTwo.\n\nThree.\n\nFour changed.\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({ "#A": { number: 11, body: A_BASE } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: live }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `#A\t11\tmerged\n${merged}`);
  const patches = patchesOf(stub);
  assert.equal(patches.length, 1);
  assert.deepEqual(JSON.parse(patches[0].stdin), { body: merged });
  assert.deepEqual(recordOf(repo), record({ "#A": { number: 11, body: planBody, title: "First" } }));
  assertSafe(stub);
});

test("a plan row that holds a Hand checks section against a live issue that does not is matched, with zero writes and no comment", { skip }, () => {
  const planBody = "One.\n\n## Hand checks\n\n- Open the export on a phone (staging)\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({ "#A": { number: 11, body: "One.\n", title: "First" } }) });
  const before = fs.readFileSync(repo.recordFile, "utf8");
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "One.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n");
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  assert.equal(out.stderr, "reconcile: update posts no hand-check comment, so the hand checks of issue #11 are not posted by this run: - Open the export on a phone (staging)\n");
});

test("a row created by reconcile holds no hand check in its body, and no comment is posted", { skip }, () => {
  const planBody = "One.\n\n## Hand checks\n\n- Open the export on a phone (staging)\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({}) });
  const stub = newStub(table({ creates: [11] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(JSON.parse(postsOf(stub)[0].stdin).body, "One.\n");
  assert.equal(stub.calls().filter((c) => isWrite(c.argv) && c.argv[1].endsWith("/comments")).length, 0);
  assert.equal(recordOf(repo).issues["#A"].body, "One.\n");
  assert.equal(out.stderr, "reconcile: update posts no hand-check comment, so the hand checks of issue #11 are not posted by this run: - Open the export on a phone (staging)\n");
});

test("a row with no hand check prints no hand-check warning, and a closed row prints none either", { skip }, () => {
  const hand = "One.\n\n## Hand checks\n\n- Open the export on a phone (staging)\n";
  const plain = scratch([{ tag: "#A", title: "First", body: "One.\n" }], { record: record({ "#A": { number: 11, body: "One.\n", title: "First" } }) });
  const quiet = reconcile(newStub(table({ issues: [{ number: 11, title: "First", body: "One.\n" }] })), plain);
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  assert.equal(quiet.stderr, "");
  const closed = scratch([{ tag: "#A", title: "First", body: hand }], { record: record({ "#A": { number: 11, body: "One.\n", title: "First" } }) });
  const out = reconcile(newStub(table({ issues: [{ number: 11, title: "First", state: "closed", body: "One.\n" }] })), closed);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stderr, "");
});

test("a lone CR in a body survives the three-way merge into the printed and patched body", { skip }, () => {
  const base = "One.\n\nTwo\rtwo.\n\nThree.\n";
  const planBody = "One.\n\nTwo\rtwo.\n\nThree changed.\n";
  const live = "One fixed.\n\nTwo\rtwo.\n\nThree.\n";
  const merged = "One fixed.\n\nTwo\rtwo.\n\nThree changed.\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({ "#A": { number: 11, body: base } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: live }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `#A\t11\tmerged\n${merged}`);
  assert.deepEqual(JSON.parse(patchesOf(stub)[0].stdin), { body: merged });
});

test("when only the live body changed, reconcile keeps it, lists it and makes no write", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: A_BASE }], { record: record({ "#A": { number: 11, body: A_BASE } }) });
  const before = fs.readFileSync(repo.recordFile, "utf8");
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tkept\n");
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
});

test("when only the plan changed, reconcile prints the diff live first and patches the live body to the plan body", { skip }, () => {
  const planBody = "One.\n\nTwo changed.\n\nThree.\n\nFour.\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({ "#A": { number: 11, body: A_BASE } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: A_BASE }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const [row, ...rest] = out.stdout.split("\n");
  assert.equal(row, "#A\t11\tpatched");
  const diff = rest.join("\n");
  assert.ok(diff.includes("--- a/live.md"), diff);
  assert.ok(diff.includes("+++ b/plan.md"), diff);
  assert.ok(diff.includes("-Two.\n+Two changed.\n"), diff);
  assert.deepEqual(patchesOf(stub).map((c) => JSON.parse(c.stdin)), [{ body: planBody }]);
  assert.equal(recordOf(repo).issues["#A"].body, planBody);
  assert.equal(recordOf(repo).clean, true);
  assertSafe(stub);
});

test("when neither side changed, reconcile makes zero writes, and a body that differs only by CRLF and a trailing newline is no difference", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: A_BASE }], { record: record({ "#A": { number: 11, body: A_BASE } }) });
  const before = fs.readFileSync(repo.recordFile, "utf8");
  const live = `${String.fromCharCode(0xfeff)}${A_BASE.replace(/\n/g, "\r\n")}\r\n\r\n`;
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: live }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n");
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
});

test("a remediated body with an unchanged plan makes zero writes on a first run and on a second run", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "Text.\n" }], { record: record({ "#A": { number: 11, body: "Text.\n" } }) });
  const before = fs.readFileSync(repo.recordFile, "utf8");
  for (let run = 0; run < 2; run++) {
    const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Text remediated.\n" }] }));
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tkept\n");
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  }
});

test("a merged fix reads as a live-only change on the next run, so the second run makes zero writes", { skip }, () => {
  const planBody = "One.\n\nTwo.\n\nThree.\n\nFour changed.\n";
  const merged = "One fixed.\n\nTwo.\n\nThree.\n\nFour changed.\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({ "#A": { number: 11, body: A_BASE } }) });
  assert.equal(reconcile(newStub(table({ issues: [{ number: 11, title: "First", body: "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n" }] })), repo).status, 0);
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: merged }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.stdout, "#A\t11\tkept\n");
  assert.deepEqual(writesOf(stub), []);
});

test("a fix made on both sides sends no patch and only sets the record body", { skip }, () => {
  const planBody = "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n";
  const repo = scratch([{ tag: "#A", title: "First", body: planBody }], { record: record({ "#A": { number: 11, body: A_BASE } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: planBody }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n");
  assert.deepEqual(writesOf(stub), []);
  assert.equal(recordOf(repo).issues["#A"].body, planBody);
});

test("the same line changed on both sides leaves the live body unwritten, prints the diff after the row and then one red line", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "Line plan.\n" }], { record: record({ "#A": { number: 11, body: "Line.\n" } }) });
  const before = fs.readFileSync(repo.recordFile, "utf8");
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Line live.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const all = out.stdout.split("\n");
  assert.equal(all[0], "#A\t11\tconflict");
  assert.ok(out.stdout.includes("-Line live.\n+Line plan.\n"), out.stdout);
  assert.equal(redLines(out.stdout).length, 1);
  assert.equal(all.filter(Boolean).at(-1).startsWith(RED), true);
  assert.ok(all.filter(Boolean).at(-1).includes("#11"));
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
});

test("with no deploy record every differing live body is kept and a record is started, and a rerun makes zero writes", { skip }, () => {
  const repo = scratch([
    { tag: "#A", title: "First", body: "Same.\n" },
    { tag: "#B", title: "Second", body: "Plan text.\n" },
  ]);
  const world = { issues: [{ number: 11, title: "First", body: "Same.\n" }, { number: 12, title: "Second", body: "Live text.\n" }] };
  const stub = newStub(table(world));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n#B\t12\tkept\n");
  assert.deepEqual(writesOf(stub), []);
  assert.deepEqual(recordOf(repo), record({ "#A": { number: 11, body: "Same.\n", title: "First" }, "#B": { number: 12, body: "Plan text.\n", title: "Second" } }));
  const again = newStub(table(world));
  assert.equal(reconcile(again, repo).stdout, "#A\t11\tmatched\n#B\t12\tkept\n");
  assert.deepEqual(writesOf(again), []);
});

test("with no record a live body equal to the plan body before the tag rewrite is patched to the rewritten body", { skip }, () => {
  const repo = scratch([
    { tag: "#A", title: "First", body: "Needs #B.\n" },
    { tag: "#B", title: "Second", body: "Last.\n" },
  ]);
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Needs #B.\n" }, { number: 12, title: "Second", body: "Last.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith("#A\t11\tpatched\n"), out.stdout);
  assert.ok(out.stdout.includes("#B\t12\tmatched\n"), out.stdout);
  assert.deepEqual(patchesOf(stub).map((c) => [c.argv[1], JSON.parse(c.stdin)]), [[`${API}issues/11`, { body: "Needs #12.\n" }]]);
  assert.deepEqual(recordOf(repo), record({ "#A": { number: 11, body: "Needs #12.\n", title: "First" }, "#B": { number: 12, body: "Last.\n", title: "Second" } }));
});

test("with no record a row is created only when no issue of any state in the milestone holds its title", { skip }, () => {
  const repo = scratch([
    { tag: "#A", title: "First", body: "One.\n" },
    { tag: "#B", title: "Second", body: "Two.\n" },
  ]);
  const stub = newStub(table({ issues: [{ number: 11, title: "First", state: "closed", body: "One.\n" }], creates: [30] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tclosed\n#B\t30\tcreated\n");
  assert.deepEqual(postsOf(stub).map((c) => JSON.parse(c.stdin).title), ["Second"]);
  assert.deepEqual(JSON.parse(postsOf(stub)[0].stdin).milestone, 7);
  assert.deepEqual(patchesOf(stub), []);
  assertSafe(stub);
});

test("a missing row is created before the three-way pass, so a sibling's tag rewrite sees its number", { skip }, () => {
  const repo = scratch(
    [
      { tag: "#A", title: "First", body: "Needs #B.\n" },
      { tag: "#B", title: "Second", body: "Last.\n" },
    ],
    { record: record({ "#A": { number: 11, body: "Needs #B.\n" } }, { clean: false }) },
  );
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Needs #B.\n" }], creates: [12] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith("#A\t11\tpatched\n"), out.stdout);
  assert.ok(out.stdout.endsWith("#B\t12\tcreated\n"), out.stdout);
  const order = writesOf(stub).map((a) => `${a[3]} ${a[1].replace(API, "")}`);
  assert.deepEqual(order, ["POST issues", "PATCH issues/11"]);
  assert.deepEqual(JSON.parse(patchesOf(stub)[0].stdin), { body: "Needs #12.\n" });
  assert.deepEqual(recordOf(repo), record({ "#A": { number: 11, body: "Needs #12.\n", title: "First" }, "#B": { number: 12, body: "Last.\n", title: "Second" } }));
});

test("a matched issue that is closed is listed and receives no write", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "Plan.\n" }], { record: record({ "#A": { number: 11, body: "Old.\n" } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", state: "closed", body: "Old.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tclosed\n");
  assert.deepEqual(writesOf(stub), []);
});

test("a closed matched issue that still holds a plan tag ends clean with one warning line", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First", body: "Plan.\n" },
    { tag: "#B", title: "Second", body: "Plan B.\n" },
  ];
  const repo = scratch(rows, {
    record: record({ "#A": { number: 11, body: "Plan.\n" }, "#B": { number: 12, body: "Plan B.\n" } }, { clean: false }),
  });
  const stub = newStub(
    table({
      issues: [
        { number: 11, title: "First", state: "closed", body: "Waits on #B\n" },
        { number: 12, title: "Second", body: "Plan B.\n" },
      ],
    }),
  );
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tclosed\n#B\t12\tmatched\n");
  assert.equal(out.stderr, "deploy: issue #11 is closed and still holds plan tag #B\n");
  assert.equal(recordOf(repo).clean, true);
  assert.deepEqual(writesOf(stub), []);
});

test("a row now parked or whose dependencies reach one is listed parked or skipped with its recorded number, with no write and its record entry kept", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First", body: "One.\n" },
    { tag: "#C", title: "Third", marker: "parked", body: "" },
    { tag: "#D", title: "Fourth", body: "## Dependencies\n\n- Depends on #C\n" },
  ];
  const repo = scratch(rows, {
    record: record({ "#A": { number: 11, body: "One.\n" }, "#C": { number: 13, body: "Old.\n" }, "#D": { number: 14, body: "Older.\n" } }),
  });
  const before = fs.readFileSync(repo.recordFile, "utf8");
  const stub = newStub(
    table({ issues: [{ number: 11, title: "First", body: "One.\n" }, { number: 13, title: "Third" }, { number: 14, title: "Fourth" }] }),
  );
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n#C\t13\tparked\n#D\t14\tskipped\n");
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
});

test("an open issue the plan no longer holds gets one red line with its number and, when not outside, its title; a bug issue gets none", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], { record: record({ "#A": { number: 11, body: "One.\n" } }) });
  const stub = newStub(
    table({
      issues: [
        { number: 11, title: "First", body: "One.\n" },
        { number: 21, title: "Old thing", body: "x" },
        { number: 22, title: "Stray title", author: "stranger", body: "x" },
        { number: 23, title: "Bug thing", labels: ["bug"], body: "x" },
        { number: 24, title: "Closed stray", state: "closed", body: "x" },
      ],
    }),
  );
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const red = redLines(out.stdout);
  assert.equal(red.length, 2, out.stdout);
  assert.ok(red[0].includes("#21") && red[0].includes("Old thing"), red[0]);
  assert.ok(red[1].includes("#22") && !red[1].includes("Stray title"), red[1]);
  assert.deepEqual(writesOf(stub), []);
});

test("a failed gh write prints gh's error and the tag, exits 4, and a rerun resumes from the record", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First", body: "A plan.\n" },
    { tag: "#B", title: "Second", body: "B plan.\n" },
  ];
  const repo = scratch(rows, { record: record({ "#A": { number: 11, body: "A old.\n" }, "#B": { number: 12, body: "B old.\n" } }) });
  const first = newStub(
    table({ issues: [{ number: 11, title: "First", body: "A old.\n" }, { number: 12, title: "Second", body: "B old.\n" }], patchFail: [12] }),
  );
  const out = reconcile(first, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /#B/);
  assert.match(out.stderr, /HTTP 500: refused/);
  assert.equal(recordOf(repo).issues["#A"].body, "A plan.\n");
  assert.equal(recordOf(repo).issues["#B"].body, "B old.\n");
  const second = newStub(
    table({ issues: [{ number: 11, title: "First", body: "A plan.\n" }, { number: 12, title: "Second", body: "B old.\n" }] }),
  );
  const resumed = reconcile(second, repo);
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.deepEqual(patchesOf(second).map((c) => c.argv[1]), [`${API}issues/12`]);
  assert.ok(resumed.stdout.startsWith("#A\t11\tmatched\n#B\t12\tpatched\n"), resumed.stdout);
  assert.equal(recordOf(repo).clean, true);
});

test("a kill between the patch and the record write leaves a live body equal to the plan, which sends no patch and sets the record", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "A plan.\n" }], { record: record({ "#A": { number: 11, body: "A old.\n" } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "A plan.\n" }] }));
  assert.equal(reconcile(stub, repo).status, 0);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(recordOf(repo).issues["#A"].body, "A plan.\n");
});

test("a plan tag left in a kept live body leaves the record unclean and exits 0", { skip }, () => {
  const repo = scratch(
    [{ tag: "#A", title: "First", body: "Plan.\n" }, { tag: "#B", title: "Second", body: "Two.\n" }],
    { record: record({ "#A": { number: 11, body: "Plan.\n" }, "#B": { number: 12, body: "Two.\n" } }) },
  );
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Plan. See #B.\n" }, { number: 12, title: "Second", body: "Two.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(recordOf(repo).clean, false);
  assert.match(out.stderr, /plan tag #B is left in issue #11, line 1/);
});

test("a damaged plan file exits 2 naming the missing heading before any gh call", () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }]);
  const file = path.join(repo.dir, repo.planPath);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("\n## Issues\n", "\n"));
  const stub = newStub(table());
  const out = reconcile(stub, repo);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.match(out.stderr, /missing heading ## Issues/);
  assert.deepEqual(stub.calls(), []);
});

test("no plan file and an unknown flag exit 2, and reconcile takes no --adopt-milestone", () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }]);
  const stub = newStub(table());
  for (const args of [[], [repo.planPath, "--adopt-milestone", "7"], [repo.planPath, "--force"], [repo.planPath, repo.planPath], [".milestone-feeder/plan-none.md"]]) {
    const out = reconcile(stub, repo, args);
    assert.equal(out.status, 2, `${args}: ${out.stdout}${out.stderr}`);
    assert.match(out.stderr, /deploy\.js reconcile <plan file>|ENOENT|cannot read/);
  }
  assert.deepEqual(stub.calls(), []);
});

test("when neither the record nor the plan names an existing milestone, one red line directs to create, nothing is written and the exit is 3, even with an exact-title milestone", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], { over: { milestoneNumber: undefined } });
  const stub = newStub(table({ milestones: [milestone(5)] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 3, out.stdout + out.stderr);
  assert.equal(redLines(out.stdout).length, 1, out.stdout);
  assert.equal(lines(out.stdout).length, 1, out.stdout);
  assert.ok(out.stdout.includes("/milestone-feeder:create"), out.stdout);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.existsSync(repo.recordFile), false);
});

test("a milestone named only by the plan file's number resolves, and a record is started with it", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], { over: { milestoneNumber: 9 } });
  const stub = newStub([
    { match: ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages([milestone(9)]) },
    { match: ["api", `${API}issues?milestone=9&state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages([]) },
    { match: ["api", `${API}milestones/9`], stdout: JSON.stringify({ number: 9, open_issues: 0, closed_issues: 0 }) },
    { match: ["label", "create"], stdout: "" },
    { match: write("issues", "POST"), stdout: JSON.stringify({ number: 40 }) },
  ]);
  const made = reconcile(stub, repo);
  assert.equal(made.status, 0, made.stdout + made.stderr);
  assert.equal(made.stdout, "#A\t40\tcreated\n");
  assert.equal(recordOf(repo).milestone, 9);
});

test("the three bodies of a merge are written under .milestone-config/.runtime/feeder/<run>/ with the BOM and CRLF removed and one trailing LF", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "Line plan.\r\n\r\n\r\n" }], {
    record: record({ "#A": { number: 11, body: `${String.fromCharCode(0xfeff)}Line.\r\n` } }),
  });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Line live.\r\n\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const feeder = path.join(repo.dir, ".milestone-config", ".runtime", "feeder");
  const runs = fs.readdirSync(feeder);
  assert.equal(runs.length, 1, runs.join());
  assert.match(runs[0], /^\d{8}T\d{6}Z$/);
  const read = (name) => fs.readFileSync(path.join(feeder, runs[0], name), "utf8");
  assert.equal(read("live.md"), "Line live.\n");
  assert.equal(read("base.md"), "Line.\n");
  assert.equal(read("plan.md"), "Line plan.\n");
});

test("a changed record title is written, and a title added to an entry that had none is not a write by itself", { skip }, () => {
  const rows = [{ tag: "#A", title: "New name", body: "One.\n" }];
  const live = [{ number: 11, title: "New name", body: "One.\n" }];
  const retitled = scratch(rows, { record: record({ "#A": { number: 11, body: "One.\n", title: "Old name" } }) });
  const out = reconcile(newStub(table({ issues: live })), retitled);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(recordOf(retitled).issues["#A"].title, "New name");
  const old = scratch(rows, { record: record({ "#A": { number: 11, body: "One.\n" } }) });
  const before = fs.readFileSync(old.recordFile, "utf8");
  assert.equal(reconcile(newStub(table({ issues: live })), old).status, 0);
  assert.equal(fs.readFileSync(old.recordFile, "utf8"), before);
});

test("a run with no difference writes no run folder", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], { record: record({ "#A": { number: 11, body: "One.\n" } }) });
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "One.\n" }] }));
  assert.equal(reconcile(stub, repo).status, 0);
  assert.equal(fs.existsSync(path.join(repo.dir, ".milestone-config", ".runtime")), false);
});

test("reconcile sets the variable that stops Windows from running a git.exe or gh.exe of the checkout", () => {
  const source = fs.readFileSync(path.join(path.dirname(SCRIPT), "deploy-reconcile.js"), "utf8");
  const start = source.indexOf("function runReconcile");
  assert.ok(start > 0);
  assert.ok(/const startGit = [^\n]*spawnTool\("git"/.test(source));
  const spawn = fs.readFileSync(path.join(path.dirname(SCRIPT), "lib", "spawn.js"), "utf8");
  assert.ok(spawn.includes('const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath"'));
  assert.ok(spawn.includes('process.env[NO_CWD_EXE] = "1"'));
});

// ---- adopted milestones

const DIGEST = "0".repeat(64);
const adoptedEntry = (tag, number, action = "rewrite") => ({
  tag,
  number,
  action,
  of: null,
  title: `Old ${tag}`,
  add: [],
  remove: [],
  digests: { title: DIGEST, body: DIGEST, labels: DIGEST },
  questions: [],
});
const newEntry = (tag, of) => ({ tag, number: null, action: "new", of, title: null, add: [], remove: [], digests: null, questions: [] });
const adopted = (rows, entries, given) =>
  scratch(rows, { record: given, over: { adoption: { milestoneNumber: 7, outside: [], rows: entries, unheld: [] } } });

test("a plan that adopts issues is refused before any gh call until its record holds adopted", { skip }, () => {
  for (const given of [undefined, record({ "#A": { number: 11, body: "One.\n" } }), record({}, { clean: false, adopted: false })]) {
    const repo = adopted([{ tag: "#A", title: "First", body: "One.\n" }], [adoptedEntry("#A", 11)], given);
    const stub = newStub(table());
    const out = reconcile(stub, repo);
    assert.equal(out.status, 3, out.stdout + out.stderr);
    assert.equal(lines(out.stdout).length, 1, out.stdout);
    assert.ok(out.stdout.startsWith(RED) && out.stdout.includes("/milestone-feeder:adopt 7"), out.stdout);
    assert.equal(out.stderr, "");
    assert.deepEqual(stub.calls(), []);
  }
});

test("a finished adoption reconciles after a stopped update, and every save keeps adopted and any other extra key", { skip }, () => {
  const given = record({ "#A": { number: 11, body: "Old.\n", title: "First" } }, { clean: false, adopted: true, note: "kept" });
  const repo = adopted([{ tag: "#A", title: "First", body: "Plan.\n" }], [adoptedEntry("#A", 11)], given);
  const stub = newStub(table({ issues: [{ number: 11, title: "First", body: "Old.\n" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith("#A\t11\tpatched\n"), out.stdout);
  assert.deepEqual(recordOf(repo), record({ "#A": { number: 11, body: "Plan.\n", title: "First" } }, { adopted: true, note: "kept" }));
});

test("an unmatched keep, rewrite or split row of an adoption is never created, and its number is no stray", { skip }, () => {
  const tags = ["#A", "#B", "#C"];
  const rows = tags.map((tag) => ({ tag, title: `Title ${tag}`, body: "Plan.\n" }));
  const entries = [adoptedEntry("#A", 11, "keep"), adoptedEntry("#B", 12), adoptedEntry("#C", 13, "split")];
  const given = record(
    { "#A": { number: 11, body: "Plan.\n", title: "Title #A" }, "#B": { number: 12, body: null, title: "Title #B" } },
    { adopted: true },
  );
  const repo = adopted(rows, entries, given);
  const stub = newStub(table({ issues: [{ number: 12, title: "Secret words", author: "stranger", body: "x" }] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(writesOf(stub), []);
  assert.ok(out.stdout.startsWith("#A\t11\tkept\n#B\t12\tkept\n#C\t13\tkept\n"), out.stdout);
  const red = redLines(out.stdout);
  assert.equal(red.length, 3, out.stdout);
  assert.ok(!out.stdout.includes("Secret"), out.stdout);
  assert.deepEqual(recordOf(repo).issues, given.issues);
});

test("a new row that was parked at adopt time is created once, and its source issue gets no write and no record entry", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First", body: "One.\n" },
    { tag: "#D", title: "Shared title", body: "Four.\n" },
  ];
  const given = record({ "#A": { number: 11, body: "One.\n", title: "First" } }, { adopted: true });
  const repo = adopted(rows, [adoptedEntry("#A", 11, "keep"), newEntry("#D", 12)], given);
  const issues = [
    { number: 11, title: "First", body: "One.\n" },
    { number: 12, title: "Shared title", body: "Source.\n" },
  ];
  const stub = newStub(table({ issues, creates: [30] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith("#A\t11\tmatched\n#D\t30\tcreated\n"), out.stdout);
  assert.deepEqual(writesOf(stub).map((a) => `${a[3]} ${a[1].replace(API, "")}`), ["POST issues"]);
  assert.deepEqual(recordOf(repo).issues["#D"], { number: 30, body: "Four.\n", title: "Shared title" });
  assert.ok(!Object.values(recordOf(repo).issues).some((e) => e.number === 12));

  const again = newStub(table({ issues: [...issues, { number: 30, title: "Shared title", body: "Four.\n" }] }));
  const second = reconcile(again, repo);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(again), []);
});

// ---- repo groups

const RA = "o/a";
const RB = "o/b";
const PARENT = 900;
const GROUP_ROWS = [
  { tag: "#A", title: "First thing", repo: RA, body: "New one.\n" },
  { tag: "#C", title: "Third thing", repo: RB, body: "New three.\n" },
  { tag: "#D", title: "Fourth thing", repo: RB, labels: ["ui"], body: "After #C.\n\n## Dependencies\n\n- Depends on o/a#A - needs it.\n" },
];
const D_BODY = "After #21.\n\n## Dependencies\n\n- Depends on o/a#11 - needs it.\n";
const GROUP_RECORD = {
  repos: {
    [RA]: { milestone: 7, clean: true, issues: { "#A": { number: 11, body: "Old one.\n", title: "First thing" } }, note: "kept" },
    [RB]: { milestone: 3, clean: true, issues: { "#C": { number: 21, body: "Old three.\n", title: "Third thing" } } },
  },
  parent: PARENT,
};
const GROUPS = [
  { repo: RA, role: "app", waves: "- Wave 1: #A\n" },
  { repo: RB, role: "service", waves: "- Wave 1: #C, #D\n" },
];
const groupScratch = (groupRecord = GROUP_RECORD, rows = GROUP_ROWS, repos = GROUPS) =>
  scratchConsumer(rows, {
    temp,
    prefix: "reconcile-",
    record: groupRecord,
    pretty: true,
    over: { waves: "", home: RA, repos },
  });
const groupTable = (a = {}, b = {}) => [...scoped(RA, table(a)), ...scoped(RB, table({ number: 3, ...b }))];
const OLD_A = { issues: [{ number: 11, title: "First thing", body: "Old one.\n" }] };
const OLD_B = { issues: [{ number: 21, title: "Third thing", body: "Old three.\n" }], creates: [31] };
const NEW_A = { issues: [{ number: 11, title: "First thing", body: "New one.\n" }] };
const NEW_B = { issues: [{ number: 21, title: "Third thing", body: "New three.\n" }, { number: 31, title: "Fourth thing", body: D_BODY }] };
const writtenTo = (stub) => writesOf(stub).map((a) => (a[0] === "label" ? `label ${a.at(-1)}` : `${a[3]} ${a[1]}`));
const reposOf = (text) => lines(text).filter((l) => l.startsWith("repo\t") || l.startsWith("#"));

test("a two-repo plan is reconciled repo by repo, each gh call names its repo and a new row refers to the earlier repo's issue", { skip }, () => {
  const repo = groupScratch();
  const stub = newStub(groupTable(OLD_A, OLD_B));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(reposOf(out.stdout), [`repo\t${RA}`, "#A\t11\tpatched", `repo\t${RB}`, "#C\t21\tpatched", "#D\t31\tcreated"]);
  assert.ok(out.stdout.startsWith(`repo\t${RA}\n#A\t11\tpatched\n`), out.stdout);
  assert.ok(out.stdout.includes("-Old three.\n+New three.\n"), out.stdout);
  assert.equal(out.stderr, "");
  assert.deepEqual(writtenTo(stub), [
    `PATCH repos/${RA}/issues/11`,
    `label ${RB}`,
    `POST repos/${RB}/issues`,
    `PATCH repos/${RB}/issues/21`,
    `PATCH repos/${RB}/issues/31`,
  ]);
  for (const argv of stub.argv()) {
    const named =
      argv[0] !== "api"
        ? argv.at(-2) === "--repo" && [RA, RB].includes(argv.at(-1))
        : argv[1] === "graphql"
          ? argv.includes("owner=o") && (argv.includes("repo=a") || argv.includes("repo=b"))
          : argv[1].startsWith(`repos/${RA}/`) || argv[1].startsWith(`repos/${RB}/`);
    assert.ok(named, JSON.stringify(argv));
  }
  const created = stub.calls().find((c) => c.argv[1] === `repos/${RB}/issues` && c.argv[3] === "POST");
  assert.equal(JSON.parse(created.stdin).milestone, 3);
  const patched = stub.calls().find((c) => c.argv[1] === `repos/${RB}/issues/31` && c.argv[3] === "PATCH");
  // `#C` is a row of the same repo, so it takes the number that repo's record holds for it.
  assert.deepEqual(JSON.parse(patched.stdin), { body: D_BODY });
  assert.deepEqual(recordOf(repo), {
    repos: {
      [RA]: { milestone: 7, clean: true, issues: { "#A": { number: 11, body: "New one.\n", title: "First thing" } }, note: "kept" },
      [RB]: {
        milestone: 3,
        clean: true,
        issues: {
          "#C": { number: 21, body: "New three.\n", title: "Third thing" },
          "#D": { number: 31, body: D_BODY, title: "Fourth thing" },
        },
      },
    },
    parent: PARENT,
  });
});

test("a rerun of a two-repo plan with nothing changed makes zero writes in every repo and on the parent issue", { skip }, () => {
  const repo = groupScratch();
  assert.equal(reconcile(newStub(groupTable(OLD_A, OLD_B)), repo).status, 0);
  const before = fs.readFileSync(repo.recordFile, "utf8");
  const stub = newStub(groupTable(NEW_A, NEW_B));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tmatched\nrepo\t${RB}\n#C\t21\tmatched\n#D\t31\tmatched\n`);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);

  const issue = { number: PARENT, state: "open", title: TITLE, user: { login: "ken" }, created_at: "2026-01-01T00:00:00Z" };
  const subs = [`https://github.com/${RA}/issues/11`, `https://github.com/${RB}/issues/21`, `https://github.com/${RB}/issues/31`];
  const parent = newStub(
    scoped(RA, [
      { match: ["api", `${API}issues?labels=md-cross-repo&state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages([issue]) },
      ...factsRows(issue, { body: `Test goal\n\n## Repos\n\n- ${RA}\n- ${RB}` }),
      { match: ["api", `${API}issues/${PARENT}/sub_issues?per_page=100`, "--paginate", "--slurp"], stdout: pages(subs.map((html_url) => ({ html_url }))) },
      ...permissionRows({ ken: "write" }),
    ]),
  );
  const linked = parent.run(process.execPath, [SCRIPT, "parent", repo.planPath], { cwd: repo.dir });
  assert.equal(linked.status, 0, linked.stdout + linked.stderr);
  assert.deepEqual(parent.argv().filter((a) => isWrite(a) || a[0] === "issue"), []);
  assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
});

test("each open issue of a repo the plan no longer lists gets one red line under that repo, with no write there", { skip }, () => {
  const repo = groupScratch(GROUP_RECORD, [GROUP_ROWS[0]], [GROUPS[0]]);
  const left = [...NEW_B.issues, { number: 40, title: "Closed thing", state: "closed" }, { number: 41, title: "Bug thing", labels: ["bug"] }];
  const stub = newStub(groupTable(NEW_A, { issues: left }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const stray = (n, title) => `${RED} Issue #${n} ${title}: open in the milestone, and the plan no longer holds it.\n`;
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tmatched\nrepo\t${RB}\n${stray(21, "Third thing")}${stray(31, "Fourth thing")}`);
  assert.deepEqual(writesOf(stub), []);
  assert.deepEqual(recordOf(repo).repos[RB], GROUP_RECORD.repos[RB]);

  // A removed repo this account can no longer read must not end every later update.
  const gone = reconcile(newStub(scoped(RA, table(NEW_A))), repo);
  assert.equal(gone.status, 0, gone.stdout + gone.stderr);
  const red = redLines(gone.stdout);
  assert.equal(red.length, 1, gone.stdout);
  assert.ok(red[0].startsWith(`${RED} ${RB}: the plan no longer holds this repo, and its open issues cannot be read: `), red[0]);

  // GitHub's names are case-insensitive, so a repo the record spells in another case is still listed.
  const cased = groupScratch({ repos: { [RA]: GROUP_RECORD.repos[RA], "O/A": GROUP_RECORD.repos[RA] } }, [GROUP_ROWS[0]], [GROUPS[0]]);
  assert.equal(reconcile(newStub(scoped(RA, table(NEW_A))), cased).stdout, `repo\t${RA}\n#A\t11\tmatched\n`);
});

test("the parent line of update leaves a parent body a person edited and adds only the missing link", { skip }, () => {
  const issues = (entries) => ({ milestone: 7, clean: true, issues: Object.fromEntries(entries.map(([tag, number]) => [tag, { number, body: "x\n" }])) });
  const repo = groupScratch({ repos: { [RA]: issues([["#A", 11]]), [RB]: issues([["#C", 21], ["#D", 31]]) }, parent: PARENT });
  const issue = { number: PARENT, state: "open", title: TITLE, user: { login: "ken" }, created_at: "2026-01-01T00:00:00Z" };
  const urls = [`https://github.com/${RA}/issues/11`, `https://github.com/${RB}/issues/21`, `https://github.com/${RB}/issues/31`];
  const stub = newStub(
    scoped(RA, [
      { match: ["api", `${API}issues?labels=md-cross-repo&state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages([issue]) },
      ...factsRows(issue, { body: `Test goal\n\n## Repos\n\n- ${RA}\n- ${RB}\n\nRollout: the service ships first.` }),
      { match: ["api", `${API}issues/${PARENT}/sub_issues?per_page=100`, "--paginate", "--slurp"], stdout: pages(urls.slice(0, 2).map((html_url) => ({ html_url }))) },
      { match: write(`issues/${PARENT}`, "PATCH"), stdout: "{}" },
      { match: ["issue", "edit", String(PARENT), "--repo", RA, "--add-sub-issue", urls[2]], stdout: "" },
      ...permissionRows({ ken: "write" }),
    ]),
  );
  const line = skillLines(SKILL_FILE).stepLine((s) => s.includes('deploy.js" parent'), "the parent line", "Reconcile");
  const flags = line.split('"<plan file>"')[1].trim().split(/\s+/).filter(Boolean);
  const out = stub.run(process.execPath, [SCRIPT, "parent", repo.planPath, ...flags], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(patchesOf(stub), []);
  assert.deepEqual(stub.argv().filter((a) => a[0] === "issue"), [["issue", "edit", String(PARENT), "--repo", RA, "--add-sub-issue", urls[2]]]);
});

test("a repo with no milestone ends the run with exit 3 and the red line naming it, before any write in any repo", { skip }, () => {
  for (const entry of [{ ...GROUP_RECORD.repos[RB], milestone: 9 }, undefined]) {
    const repo = groupScratch({ repos: { [RA]: GROUP_RECORD.repos[RA], ...(entry && { [RB]: entry }) } });
    const before = fs.readFileSync(repo.recordFile, "utf8");
    const stub = newStub(groupTable(OLD_A, OLD_B));
    const out = reconcile(stub, repo);
    assert.equal(out.status, 3, out.stdout + out.stderr);
    assert.equal(
      out.stdout,
      `${RED} No milestone resolves for ${repo.planPath} in ${RB}, and update never creates one. Run /milestone-feeder:create "${repo.planPath}" first.\n`,
    );
    assert.equal(out.stderr, "");
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  }
});

test("a failed write in the second repo exits 4 with the first repo's rows and warnings kept, and its record entry written", { skip }, () => {
  const [first, ...others] = GROUP_ROWS;
  const repo = groupScratch(GROUP_RECORD, [{ ...first, body: "New one.\n\n## Hand checks\n\n- Open it on a phone\n" }, ...others]);
  const stub = newStub(groupTable(OLD_A, { ...OLD_B, patchFail: [21] }));
  const out = reconcile(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith(`repo\t${RA}\n#A\t11\tpatched\n`), out.stdout);
  assert.ok(out.stdout.endsWith(`repo\t${RB}\n`), out.stdout);
  assert.match(out.stderr, /hand checks of issue #11 are not posted/);
  assert.match(out.stderr, /HTTP 500: refused/);
  assert.equal(recordOf(repo).repos[RA].issues["#A"].body, "New one.\n");
  assert.equal(recordOf(repo).repos[RB].issues["#C"].body, "Old three.\n");
  assert.equal(recordOf(repo).parent, PARENT);
});

test("update runs deploy.js parent after reconcile for a plan with repo groups only, and the skill and README say so", () => {
  const skill = skillLines(SKILL_FILE);
  const step = skill.stepText("Reconcile");
  ascending(step, ['deploy.js" reconcile "<plan file>"', 'deploy.js" parent "<plan file>"']);
  assert.ok(step.includes("reconciles each repo of a plan with repo groups on its own, in `## Repos` order"));
  assert.ok(step.includes("A plan without repo groups never runs it"));
  const stops = sectionOf(readText(SKILL_FILE), "Stop rules");
  assert.ok(stops.includes("The skill writes to GitHub only through `deploy.js reconcile` and `deploy.js parent`"));
  assert.ok(stops.includes(`\`${RED} deploy parent exited <code>; fix what it printed and run /milestone-feeder:update "<plan file>" again\``));
  const readme = sectionOf(readText(path.join(PLUGIN, "README.md")), "update");
  assert.ok(readme.includes("reconciles each repo of a cross-repo plan on its own"), readme);
  assert.ok(readme.includes("`deploy.js parent`"), readme);
  const line = skill.stepLine((s) => s.includes('deploy.js" parent'), "the parent line", "Reconcile");
  const out = skill.runLine(line, { "plan file": ".milestone-feeder/plan-none.md" }, { cwd: temp("update-parent-"), pluginRoot: PLUGIN });
  assert.equal(out.status, 2, out.stdout + out.stderr);
});

test("the update SKILL.md is under 500 lines, has no disable-model-invocation key and puts the stop rules and the loop first", () => {
  const raw = readText(SKILL_FILE);
  assertSkillFile(SKILL_FILE);
  const m = /^---\n([\s\S]*?)\n---\n/.exec(raw);
  assert.ok(m, "frontmatter");
  assert.ok(m[1].split("\n").includes("name: update"));
  assert.ok(!m[1].includes("disable-model-invocation"));
  assert.deepEqual([...raw.matchAll(/^## (.+)$/gm)].map((h) => h[1]), ["Stop rules", "Loop"]);
  assert.ok(raw.includes(`A line that needs a human starts with ${RED} and no other line does`));
  assert.ok(raw.indexOf("## Stop rules") < raw.indexOf("## Loop"));
});

test("update says a reworded row is a new issue and its old issue prints as a stray", () => {
  const step = skillLines(SKILL_FILE).stepText("Reconcile");
  assert.ok(step.includes("A row whose title the re-plan changed is created as a new issue, and its old issue prints as a stray."));
});

test("the loop runs in the order the issue gives, and its commands stand alone and name scripts of the plugin", () => {
  const skill = skillLines(SKILL_FILE);
  assert.deepEqual(
    skill.loopSteps().map(([, name]) => name),
    ["Read the config", "Choose the plan file", "Read the plan file", "Compare the brief", "Plan again", "Reconcile"],
  );
  const commands = skill.spansOf(readText(SKILL_FILE)).filter((s) => s.includes("${CLAUDE_PLUGIN_ROOT}/scripts/"));
  for (const c of commands) assert.ok(fs.existsSync(path.join(PLUGIN, "scripts", /scripts\/([a-z-]+\.js)/.exec(c)[1])), c);
  for (const want of [
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" reconcile "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" read-body "<n>" "<file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" render "<input file>" --out "<new plan file>"',
  ])
    assert.ok(commands.includes(want), want);
});

test("update makes the run folder with mkdir -p before read-body writes into it", () => {
  const skill = skillLines(SKILL_FILE);
  const step = skill.stepText("Compare the brief");
  assert.ok(!step.includes("the Write tool makes it with its first file"));
  ascending(step, ["date -u", 'mkdir -p "<outDir>"', 'deploy.js" read-body']);
  const line = skill.only((s) => s === 'mkdir -p "<outDir>"', "the mkdir line");
  if (process.platform !== "win32") {
    const target = path.join(temp("update-outdir-"), "feeder", "20260101T000000Z").replaceAll("\\", "/");
    const out = skill.runLine(line, { outDir: target });
    assert.equal(out.status, 0, out.stderr);
    assert.ok(fs.statSync(target).isDirectory());
  }
});

test("update hands plan the title as a last line Explicit title, and says why the new plan file keeps its name", () => {
  const skill = skillLines(SKILL_FILE);
  const step = skill.stepText("Plan again");
  assert.ok(step.includes("a second line `Explicit title: <milestoneTitle>` with the title step 3 kept"));
  assert.ok(
    step.includes(
      "because `update` no longer renames the milestone, and the same title gives the same slug, so the new plan file keeps its name and its deploy record",
    ),
  );
});

test("the reconcile line fills and runs, and exits 2 for a plan file that does not exist", () => {
  const skill = skillLines(SKILL_FILE);
  const dir = temp("update-line-");
  const line = skill.stepLine((s) => s.includes('deploy.js" reconcile'), "the reconcile line", "Reconcile");
  const out = skill.runLine(line, { "plan file": ".milestone-feeder/plan-none.md" }, { cwd: dir, pluginRoot: PLUGIN });
  assert.equal(out.status, 2, out.stdout + out.stderr);
});

test("the stop rules hold the lines the issue names, word for word", () => {
  const stops = sectionOf(readText(SKILL_FILE), "Stop rules");
  for (const rule of [
    `\`${RED} No plan file with a deploy record in .milestone-feeder/. Run /milestone-feeder:create first.\``,
    `\`${RED} Several plan files have a deploy record, name one: <path>, <path>\``,
    "An exit 3 of `deploy.js reconcile` is the end of the run",
    "`update` never closes, deletes, moves or reopens an issue and never creates a milestone",
    "whose `read-body` exit is 6 skips the compare",
    "The departures the `plan` run returns are asked by `plan`",
  ])
    assert.ok(stops.includes(rule), rule);
});

test("parse is read only through plan-file.js and the argument enters a command only as the one quoted plan file", () => {
  const stops = sectionOf(readText(SKILL_FILE), "Stop rules");
  assert.ok(stops.includes('enters a command only as the one double-quoted `"<plan file>"`'));
  assert.ok(stops.includes("`<n>` matches `^[1-9][0-9]*$`"));
});
