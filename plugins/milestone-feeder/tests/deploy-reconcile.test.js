"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const {
  skillLines,
  readText,
  assertSkillFile,
  sectionOf,
  ascending,
} = require("../../../tests/helpers/skill-lines.js");
const {
  API,
  TITLE,
  pages,
  write,
  isWrite,
  writesOf,
  scratchConsumer,
  factsRows,
  permissionRows,
} = require("./helpers/deploy-world.js");

const PLUGIN = path.join(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "scripts", "deploy.js");
const SKILL_FILE = path.join(PLUGIN, "skills", "update", "SKILL.md");
const temp = tempPool();
const newStub = stubPool();
const RED = "🔴";

const patchesOf = (stub) =>
  stub.calls().filter((c) => isWrite(c.argv) && c.argv[3] === "PATCH");
const postsOf = (stub) =>
  stub
    .calls()
    .filter(
      (c) => JSON.stringify(c.argv) === JSON.stringify(write("issues", "POST")),
    );
const lines = (text) => text.split("\n").filter(Boolean);
const redLines = (text) => lines(text).filter((l) => l.startsWith(RED));

// The plan carries milestone 7, which the record and the stub table name.
const scratch = (rows, { record, over, name } = {}) =>
  scratchConsumer(rows, {
    temp,
    prefix: "reconcile-",
    record,
    name,
    pretty: true,
    over: { milestoneNumber: 7, ...over },
  });

const recordOf = (repo) => JSON.parse(fs.readFileSync(repo.recordFile, "utf8"));
const record = (issues, over = {}) => ({
  milestone: 7,
  clean: true,
  issues,
  ...over,
});
const milestone = (number = 7, extra = {}) => ({
  number,
  title: TITLE,
  state: "open",
  description: "",
  ...extra,
});

// One gh stub table for a described world: milestone 7 holds `issues`, and every read the script makes is a row, so an unexpected call fails with exit 99.
function table(w = {}) {
  const rows = [];
  const issues = w.issues ?? [];
  const created = (w.creates ?? []).filter(Number.isInteger);
  const perms = { ken: "write", stranger: "none" };
  rows.push({
    match: [
      "api",
      `${API}milestones?state=all&per_page=100`,
      "--paginate",
      "--slurp",
    ],
    stdout: pages(w.milestones ?? [milestone()]),
  });
  rows.push({
    match: [
      "api",
      `${API}issues?milestone=7&state=all&per_page=100`,
      "--paginate",
      "--slurp",
    ],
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
  rows.push({
    match: ["api", `${API}milestones/7`],
    stdout: JSON.stringify({
      number: 7,
      open_issues: issues.length,
      closed_issues: 0,
    }),
  });
  for (const i of issues) rows.push(...factsRows(i));
  rows.push(...permissionRows(perms));
  rows.push({
    match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"],
    stdout: pages([]),
  });
  rows.push({ match: ["label", "create"], stdout: "" });
  for (const c of w.creates ?? [])
    rows.push({
      match: write("issues", "POST"),
      once: true,
      ...(Number.isInteger(c)
        ? { stdout: JSON.stringify({ number: c }) }
        : { status: 1, stderr: `${c.fail}\n` }),
    });
  for (const n of [...issues.map((i) => i.number), ...created]) {
    if ((w.patchFail ?? []).includes(n))
      rows.push({
        match: write(`issues/${n}`, "PATCH"),
        once: true,
        status: 1,
        stderr: "HTTP 500: refused\n",
      });
    rows.push({ match: write(`issues/${n}`, "PATCH"), stdout: "{}" });
  }
  return rows;
}

function reconcile(stub, repo, args) {
  return stub.run(
    process.execPath,
    [SCRIPT, "reconcile", ...(args ?? [repo.planPath])],
    { cwd: repo.dir },
  );
}

// No call closes, deletes, transfers or reopens an issue, and an edit of an existing issue sends the body and nothing else.
function assertSafe(stub) {
  for (const call of stub.calls()) {
    const text = JSON.stringify(call.argv);
    assert.ok(
      !/close|delete|transfer|reopen|--milestone|"-m"/i.test(
        text.replace(/milestones\?|milestone=\d+/g, ""),
      ),
      text,
    );
    assert.notEqual(call.argv[0], "issue", text);
    if (call.argv[3] === "PATCH") {
      assert.ok(/issues\/\d+$/.test(call.argv[1]), text);
      assert.deepEqual(Object.keys(JSON.parse(call.stdin)), ["body"], text);
    }
  }
}

const A_BASE = "One.\n\nTwo.\n\nThree.\n\nFour.\n";

test(
  "a paragraph fixed on GitHub and another changed in the plan are both in the patched body, and the clean merge is printed",
  { skip },
  () => {
    const planBody = "One.\n\nTwo.\n\nThree.\n\nFour changed.\n";
    const live = "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n";
    const merged = "One fixed.\n\nTwo.\n\nThree.\n\nFour changed.\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({ "#A": { number: 11, body: A_BASE } }),
    });
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: live }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, `#A\t11\tmerged\n${merged}`);
    const patches = patchesOf(stub);
    assert.equal(patches.length, 1);
    assert.deepEqual(JSON.parse(patches[0].stdin), { body: merged });
    assert.deepEqual(
      recordOf(repo),
      record({ "#A": { number: 11, body: planBody, title: "First" } }),
    );
    assertSafe(stub);
  },
);

test(
  "a plan row that holds a Hand checks section against a live issue that does not is matched, with zero writes and no comment",
  { skip },
  () => {
    const planBody =
      "One.\n\n## Hand checks\n\n- Open the export on a phone (staging)\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({ "#A": { number: 11, body: "One.\n", title: "First" } }),
    });
    const before = fs.readFileSync(repo.recordFile, "utf8");
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: "One.\n" }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tmatched\n");
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  },
);

test(
  "a row created by reconcile holds no hand check in its body, and no comment is posted",
  { skip },
  () => {
    const planBody =
      "One.\n\n## Hand checks\n\n- Open the export on a phone (staging)\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({}),
    });
    const stub = newStub(table({ creates: [11] }));
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.deepEqual(JSON.parse(postsOf(stub)[0].stdin).body, "One.\n");
    assert.equal(
      stub
        .calls()
        .filter((c) => isWrite(c.argv) && c.argv[1].endsWith("/comments"))
        .length,
      0,
    );
    assert.equal(recordOf(repo).issues["#A"].body, "One.\n");
  },
);

test(
  "a lone CR in a body survives the three-way merge into the printed and patched body",
  { skip },
  () => {
    const base = "One.\n\nTwo\rtwo.\n\nThree.\n";
    const planBody = "One.\n\nTwo\rtwo.\n\nThree changed.\n";
    const live = "One fixed.\n\nTwo\rtwo.\n\nThree.\n";
    const merged = "One fixed.\n\nTwo\rtwo.\n\nThree changed.\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({ "#A": { number: 11, body: base } }),
    });
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: live }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, `#A\t11\tmerged\n${merged}`);
    assert.deepEqual(JSON.parse(patchesOf(stub)[0].stdin), { body: merged });
  },
);

test(
  "when only the live body changed, reconcile keeps it, lists it and makes no write",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: A_BASE }], {
      record: record({ "#A": { number: 11, body: A_BASE } }),
    });
    const before = fs.readFileSync(repo.recordFile, "utf8");
    const stub = newStub(
      table({
        issues: [
          {
            number: 11,
            title: "First",
            body: "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n",
          },
        ],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tkept\n");
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  },
);

test(
  "when only the plan changed, reconcile prints the diff live first and patches the live body to the plan body",
  { skip },
  () => {
    const planBody = "One.\n\nTwo changed.\n\nThree.\n\nFour.\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({ "#A": { number: 11, body: A_BASE } }),
    });
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: A_BASE }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const [row, ...rest] = out.stdout.split("\n");
    assert.equal(row, "#A\t11\tpatched");
    const diff = rest.join("\n");
    assert.ok(diff.includes("--- a/live.md"), diff);
    assert.ok(diff.includes("+++ b/plan.md"), diff);
    assert.ok(diff.includes("-Two.\n+Two changed.\n"), diff);
    assert.deepEqual(
      patchesOf(stub).map((c) => JSON.parse(c.stdin)),
      [{ body: planBody }],
    );
    assert.equal(recordOf(repo).issues["#A"].body, planBody);
    assert.equal(recordOf(repo).clean, true);
    assertSafe(stub);
  },
);

test(
  "when neither side changed, reconcile makes zero writes, and a body that differs only by CRLF and a trailing newline is no difference",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: A_BASE }], {
      record: record({ "#A": { number: 11, body: A_BASE } }),
    });
    const before = fs.readFileSync(repo.recordFile, "utf8");
    const live = `${String.fromCharCode(0xfeff)}${A_BASE.replace(/\n/g, "\r\n")}\r\n\r\n`;
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: live }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tmatched\n");
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  },
);

test(
  "a remediated body with an unchanged plan makes zero writes on a first run and on a second run",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: "Text.\n" }], {
      record: record({ "#A": { number: 11, body: "Text.\n" } }),
    });
    const before = fs.readFileSync(repo.recordFile, "utf8");
    for (let run = 0; run < 2; run++) {
      const stub = newStub(
        table({
          issues: [{ number: 11, title: "First", body: "Text remediated.\n" }],
        }),
      );
      const out = reconcile(stub, repo);
      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.equal(out.stdout, "#A\t11\tkept\n");
      assert.deepEqual(writesOf(stub), []);
      assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
    }
  },
);

test(
  "a merged fix reads as a live-only change on the next run, so the second run makes zero writes",
  { skip },
  () => {
    const planBody = "One.\n\nTwo.\n\nThree.\n\nFour changed.\n";
    const merged = "One fixed.\n\nTwo.\n\nThree.\n\nFour changed.\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({ "#A": { number: 11, body: A_BASE } }),
    });
    assert.equal(
      reconcile(
        newStub(
          table({
            issues: [
              {
                number: 11,
                title: "First",
                body: "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n",
              },
            ],
          }),
        ),
        repo,
      ).status,
      0,
    );
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: merged }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.stdout, "#A\t11\tkept\n");
    assert.deepEqual(writesOf(stub), []);
  },
);

test(
  "a fix made on both sides sends no patch and only sets the record body",
  { skip },
  () => {
    const planBody = "One fixed.\n\nTwo.\n\nThree.\n\nFour.\n";
    const repo = scratch([{ tag: "#A", title: "First", body: planBody }], {
      record: record({ "#A": { number: 11, body: A_BASE } }),
    });
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: planBody }] }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tmatched\n");
    assert.deepEqual(writesOf(stub), []);
    assert.equal(recordOf(repo).issues["#A"].body, planBody);
  },
);

test(
  "the same line changed on both sides leaves the live body unwritten, prints the diff after the row and then one red line",
  { skip },
  () => {
    const repo = scratch(
      [{ tag: "#A", title: "First", body: "Line plan.\n" }],
      { record: record({ "#A": { number: 11, body: "Line.\n" } }) },
    );
    const before = fs.readFileSync(repo.recordFile, "utf8");
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: "Line live.\n" }] }),
    );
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
  },
);

test(
  "with no deploy record every differing live body is kept and a record is started, and a rerun makes zero writes",
  { skip },
  () => {
    const repo = scratch([
      { tag: "#A", title: "First", body: "Same.\n" },
      { tag: "#B", title: "Second", body: "Plan text.\n" },
    ]);
    const world = {
      issues: [
        { number: 11, title: "First", body: "Same.\n" },
        { number: 12, title: "Second", body: "Live text.\n" },
      ],
    };
    const stub = newStub(table(world));
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tmatched\n#B\t12\tkept\n");
    assert.deepEqual(writesOf(stub), []);
    assert.deepEqual(
      recordOf(repo),
      record({
        "#A": { number: 11, body: "Same.\n", title: "First" },
        "#B": { number: 12, body: "Plan text.\n", title: "Second" },
      }),
    );
    const again = newStub(table(world));
    assert.equal(
      reconcile(again, repo).stdout,
      "#A\t11\tmatched\n#B\t12\tkept\n",
    );
    assert.deepEqual(writesOf(again), []);
  },
);

test(
  "with no record a live body equal to the plan body before the tag rewrite is patched to the rewritten body",
  { skip },
  () => {
    const repo = scratch([
      { tag: "#A", title: "First", body: "Needs #B.\n" },
      { tag: "#B", title: "Second", body: "Last.\n" },
    ]);
    const stub = newStub(
      table({
        issues: [
          { number: 11, title: "First", body: "Needs #B.\n" },
          { number: 12, title: "Second", body: "Last.\n" },
        ],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.ok(out.stdout.startsWith("#A\t11\tpatched\n"), out.stdout);
    assert.ok(out.stdout.includes("#B\t12\tmatched\n"), out.stdout);
    assert.deepEqual(
      patchesOf(stub).map((c) => [c.argv[1], JSON.parse(c.stdin)]),
      [[`${API}issues/11`, { body: "Needs #12.\n" }]],
    );
    assert.deepEqual(
      recordOf(repo),
      record({
        "#A": { number: 11, body: "Needs #12.\n", title: "First" },
        "#B": { number: 12, body: "Last.\n", title: "Second" },
      }),
    );
  },
);

test(
  "with no record a row is created only when no issue of any state in the milestone holds its title",
  { skip },
  () => {
    const repo = scratch([
      { tag: "#A", title: "First", body: "One.\n" },
      { tag: "#B", title: "Second", body: "Two.\n" },
    ]);
    const stub = newStub(
      table({
        issues: [
          { number: 11, title: "First", state: "closed", body: "One.\n" },
        ],
        creates: [30],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tclosed\n#B\t30\tcreated\n");
    assert.deepEqual(
      postsOf(stub).map((c) => JSON.parse(c.stdin).title),
      ["Second"],
    );
    assert.deepEqual(JSON.parse(postsOf(stub)[0].stdin).milestone, 7);
    assert.deepEqual(patchesOf(stub), []);
    assertSafe(stub);
  },
);

test(
  "a missing row is created before the three-way pass, so a sibling's tag rewrite sees its number",
  { skip },
  () => {
    const repo = scratch(
      [
        { tag: "#A", title: "First", body: "Needs #B.\n" },
        { tag: "#B", title: "Second", body: "Last.\n" },
      ],
      {
        record: record(
          { "#A": { number: 11, body: "Needs #B.\n" } },
          { clean: false },
        ),
      },
    );
    const stub = newStub(
      table({
        issues: [{ number: 11, title: "First", body: "Needs #B.\n" }],
        creates: [12],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.ok(out.stdout.startsWith("#A\t11\tpatched\n"), out.stdout);
    assert.ok(out.stdout.endsWith("#B\t12\tcreated\n"), out.stdout);
    const order = writesOf(stub).map((a) => `${a[3]} ${a[1].replace(API, "")}`);
    assert.deepEqual(order, ["POST issues", "PATCH issues/11"]);
    assert.deepEqual(JSON.parse(patchesOf(stub)[0].stdin), {
      body: "Needs #12.\n",
    });
    assert.deepEqual(
      recordOf(repo),
      record({
        "#A": { number: 11, body: "Needs #12.\n", title: "First" },
        "#B": { number: 12, body: "Last.\n", title: "Second" },
      }),
    );
  },
);

test(
  "a matched issue that is closed is listed and receives no write",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: "Plan.\n" }], {
      record: record({ "#A": { number: 11, body: "Old.\n" } }),
    });
    const stub = newStub(
      table({
        issues: [
          { number: 11, title: "First", state: "closed", body: "Old.\n" },
        ],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tclosed\n");
    assert.deepEqual(writesOf(stub), []);
  },
);

test(
  "a closed matched issue that still holds a plan tag ends clean with one warning line",
  { skip },
  () => {
    const rows = [
      { tag: "#A", title: "First", body: "Plan.\n" },
      { tag: "#B", title: "Second", body: "Plan B.\n" },
    ];
    const repo = scratch(rows, {
      record: record(
        {
          "#A": { number: 11, body: "Plan.\n" },
          "#B": { number: 12, body: "Plan B.\n" },
        },
        { clean: false },
      ),
    });
    const stub = newStub(
      table({
        issues: [
          {
            number: 11,
            title: "First",
            state: "closed",
            body: "Waits on #B\n",
          },
          { number: 12, title: "Second", body: "Plan B.\n" },
        ],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "#A\t11\tclosed\n#B\t12\tmatched\n");
    assert.equal(
      out.stderr,
      "deploy: issue #11 is closed and still holds plan tag #B\n",
    );
    assert.equal(recordOf(repo).clean, true);
    assert.deepEqual(writesOf(stub), []);
  },
);

test(
  "a row now parked or whose dependencies reach one is listed parked or skipped with its recorded number, with no write and its record entry kept",
  { skip },
  () => {
    const rows = [
      { tag: "#A", title: "First", body: "One.\n" },
      { tag: "#C", title: "Third", marker: "parked", body: "" },
      {
        tag: "#D",
        title: "Fourth",
        body: "## Dependencies\n\n- Depends on #C\n",
      },
    ];
    const repo = scratch(rows, {
      record: record({
        "#A": { number: 11, body: "One.\n" },
        "#C": { number: 13, body: "Old.\n" },
        "#D": { number: 14, body: "Older.\n" },
      }),
    });
    const before = fs.readFileSync(repo.recordFile, "utf8");
    const stub = newStub(
      table({
        issues: [
          { number: 11, title: "First", body: "One.\n" },
          { number: 13, title: "Third" },
          { number: 14, title: "Fourth" },
        ],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(
      out.stdout,
      "#A\t11\tmatched\n#C\t13\tparked\n#D\t14\tskipped\n",
    );
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.readFileSync(repo.recordFile, "utf8"), before);
  },
);

test(
  "an open issue the plan no longer holds gets one red line with its number and, when not outside, its title; a bug issue gets none",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], {
      record: record({ "#A": { number: 11, body: "One.\n" } }),
    });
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
    assert.ok(
      red[1].includes("#22") && !red[1].includes("Stray title"),
      red[1],
    );
    assert.deepEqual(writesOf(stub), []);
  },
);

test(
  "a failed gh write prints gh's error and the tag, exits 4, and a rerun resumes from the record",
  { skip },
  () => {
    const rows = [
      { tag: "#A", title: "First", body: "A plan.\n" },
      { tag: "#B", title: "Second", body: "B plan.\n" },
    ];
    const repo = scratch(rows, {
      record: record({
        "#A": { number: 11, body: "A old.\n" },
        "#B": { number: 12, body: "B old.\n" },
      }),
    });
    const first = newStub(
      table({
        issues: [
          { number: 11, title: "First", body: "A old.\n" },
          { number: 12, title: "Second", body: "B old.\n" },
        ],
        patchFail: [12],
      }),
    );
    const out = reconcile(first, repo);
    assert.equal(out.status, 4, out.stdout + out.stderr);
    assert.match(out.stderr, /#B/);
    assert.match(out.stderr, /HTTP 500: refused/);
    assert.equal(recordOf(repo).issues["#A"].body, "A plan.\n");
    assert.equal(recordOf(repo).issues["#B"].body, "B old.\n");
    const second = newStub(
      table({
        issues: [
          { number: 11, title: "First", body: "A plan.\n" },
          { number: 12, title: "Second", body: "B old.\n" },
        ],
      }),
    );
    const resumed = reconcile(second, repo);
    assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
    assert.deepEqual(
      patchesOf(second).map((c) => c.argv[1]),
      [`${API}issues/12`],
    );
    assert.ok(
      resumed.stdout.startsWith("#A\t11\tmatched\n#B\t12\tpatched\n"),
      resumed.stdout,
    );
    assert.equal(recordOf(repo).clean, true);
  },
);

test(
  "a kill between the patch and the record write leaves a live body equal to the plan, which sends no patch and sets the record",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: "A plan.\n" }], {
      record: record({ "#A": { number: 11, body: "A old.\n" } }),
    });
    const stub = newStub(
      table({ issues: [{ number: 11, title: "First", body: "A plan.\n" }] }),
    );
    assert.equal(reconcile(stub, repo).status, 0);
    assert.deepEqual(writesOf(stub), []);
    assert.equal(recordOf(repo).issues["#A"].body, "A plan.\n");
  },
);

test(
  "a plan tag left in a kept live body leaves the record unclean and exits 0",
  { skip },
  () => {
    const repo = scratch(
      [
        { tag: "#A", title: "First", body: "Plan.\n" },
        { tag: "#B", title: "Second", body: "Two.\n" },
      ],
      {
        record: record({
          "#A": { number: 11, body: "Plan.\n" },
          "#B": { number: 12, body: "Two.\n" },
        }),
      },
    );
    const stub = newStub(
      table({
        issues: [
          { number: 11, title: "First", body: "Plan. See #B.\n" },
          { number: 12, title: "Second", body: "Two.\n" },
        ],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(recordOf(repo).clean, false);
    assert.match(out.stderr, /plan tag #B is left in issue #11, line 1/);
  },
);

test("a damaged plan file exits 2 naming the missing heading before any gh call", () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }]);
  const file = path.join(repo.dir, repo.planPath);
  fs.writeFileSync(
    file,
    fs.readFileSync(file, "utf8").replace("\n## Issues\n", "\n"),
  );
  const stub = newStub(table());
  const out = reconcile(stub, repo);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.match(out.stderr, /missing heading ## Issues/);
  assert.deepEqual(stub.calls(), []);
});

test("no plan file and an unknown flag exit 2, and reconcile takes no --adopt-milestone", () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }]);
  const stub = newStub(table());
  for (const args of [
    [],
    [repo.planPath, "--adopt-milestone", "7"],
    [repo.planPath, "--force"],
    [repo.planPath, repo.planPath],
    [".milestone-feeder/plan-none.md"],
  ]) {
    const out = reconcile(stub, repo, args);
    assert.equal(out.status, 2, `${args}: ${out.stdout}${out.stderr}`);
    assert.match(
      out.stderr,
      /deploy\.js reconcile <plan file>|ENOENT|cannot read/,
    );
  }
  assert.deepEqual(stub.calls(), []);
});

test(
  "when neither the record nor the plan names an existing milestone, one red line directs to create, nothing is written and the exit is 3, even with an exact-title milestone",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], {
      over: { milestoneNumber: undefined },
    });
    const stub = newStub(table({ milestones: [milestone(5)] }));
    const out = reconcile(stub, repo);
    assert.equal(out.status, 3, out.stdout + out.stderr);
    assert.equal(redLines(out.stdout).length, 1, out.stdout);
    assert.equal(lines(out.stdout).length, 1, out.stdout);
    assert.ok(out.stdout.includes("/milestone-feeder:create"), out.stdout);
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.existsSync(repo.recordFile), false);
  },
);

test(
  "a milestone named only by the plan file's number resolves, and a record is started with it",
  { skip },
  () => {
    const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], {
      over: { milestoneNumber: 9 },
    });
    const stub = newStub([
      {
        match: [
          "api",
          `${API}milestones?state=all&per_page=100`,
          "--paginate",
          "--slurp",
        ],
        stdout: pages([milestone(9)]),
      },
      {
        match: [
          "api",
          `${API}issues?milestone=9&state=all&per_page=100`,
          "--paginate",
          "--slurp",
        ],
        stdout: pages([]),
      },
      {
        match: ["api", `${API}milestones/9`],
        stdout: JSON.stringify({ number: 9, open_issues: 0, closed_issues: 0 }),
      },
      { match: ["label", "create"], stdout: "" },
      {
        match: write("issues", "POST"),
        stdout: JSON.stringify({ number: 40 }),
      },
    ]);
    const made = reconcile(stub, repo);
    assert.equal(made.status, 0, made.stdout + made.stderr);
    assert.equal(made.stdout, "#A\t40\tcreated\n");
    assert.equal(recordOf(repo).milestone, 9);
  },
);

test(
  "the three bodies of a merge are written under .milestone-config/.runtime/feeder/<run>/ with the BOM and CRLF removed and one trailing LF",
  { skip },
  () => {
    const repo = scratch(
      [{ tag: "#A", title: "First", body: "Line plan.\r\n\r\n\r\n" }],
      {
        record: record({
          "#A": { number: 11, body: `${String.fromCharCode(0xfeff)}Line.\r\n` },
        }),
      },
    );
    const stub = newStub(
      table({
        issues: [{ number: 11, title: "First", body: "Line live.\r\n\n" }],
      }),
    );
    const out = reconcile(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const feeder = path.join(
      repo.dir,
      ".milestone-config",
      ".runtime",
      "feeder",
    );
    const runs = fs.readdirSync(feeder);
    assert.equal(runs.length, 1, runs.join());
    assert.match(runs[0], /^\d{8}T\d{6}Z$/);
    const read = (name) =>
      fs.readFileSync(path.join(feeder, runs[0], name), "utf8");
    assert.equal(read("live.md"), "Line live.\n");
    assert.equal(read("base.md"), "Line.\n");
    assert.equal(read("plan.md"), "Line plan.\n");
  },
);

test(
  "a changed record title is written, and a title added to an entry that had none is not a write by itself",
  { skip },
  () => {
    const rows = [{ tag: "#A", title: "New name", body: "One.\n" }];
    const live = [{ number: 11, title: "New name", body: "One.\n" }];
    const retitled = scratch(rows, {
      record: record({
        "#A": { number: 11, body: "One.\n", title: "Old name" },
      }),
    });
    const out = reconcile(newStub(table({ issues: live })), retitled);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(recordOf(retitled).issues["#A"].title, "New name");
    const old = scratch(rows, {
      record: record({ "#A": { number: 11, body: "One.\n" } }),
    });
    const before = fs.readFileSync(old.recordFile, "utf8");
    assert.equal(reconcile(newStub(table({ issues: live })), old).status, 0);
    assert.equal(fs.readFileSync(old.recordFile, "utf8"), before);
  },
);

test("a run with no difference writes no run folder", { skip }, () => {
  const repo = scratch([{ tag: "#A", title: "First", body: "One.\n" }], {
    record: record({ "#A": { number: 11, body: "One.\n" } }),
  });
  const stub = newStub(
    table({ issues: [{ number: 11, title: "First", body: "One.\n" }] }),
  );
  assert.equal(reconcile(stub, repo).status, 0);
  assert.equal(
    fs.existsSync(path.join(repo.dir, ".milestone-config", ".runtime")),
    false,
  );
});

test("reconcile sets the variable that stops Windows from running a git.exe or gh.exe of the checkout", () => {
  const source = fs.readFileSync(
    path.join(path.dirname(SCRIPT), "deploy-reconcile.js"),
    "utf8",
  );
  const start = source.indexOf("function runReconcile");
  assert.ok(start > 0);
  assert.ok(/const startGit = [^\n]*spawnTool\("git"/.test(source));
  const spawn = fs.readFileSync(
    path.join(path.dirname(SCRIPT), "lib", "spawn.js"),
    "utf8",
  );
  assert.ok(
    spawn.includes('const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath"'),
  );
  assert.ok(spawn.includes('process.env[NO_CWD_EXE] = "1"'));
});

test("the update SKILL.md is under 500 lines, has no disable-model-invocation key and puts the stop rules and the loop first", () => {
  const raw = readText(SKILL_FILE);
  assertSkillFile(SKILL_FILE);
  const m = /^---\n([\s\S]*?)\n---\n/.exec(raw);
  assert.ok(m, "frontmatter");
  assert.ok(m[1].split("\n").includes("name: update"));
  assert.ok(!m[1].includes("disable-model-invocation"));
  assert.deepEqual(
    [...raw.matchAll(/^## (.+)$/gm)].map((h) => h[1]),
    ["Stop rules", "Loop"],
  );
  assert.ok(
    raw.includes(
      `A line that needs a human starts with ${RED} and no other line does`,
    ),
  );
  assert.ok(raw.indexOf("## Stop rules") < raw.indexOf("## Loop"));
});

test("update says a reworded row is a new issue and its old issue prints as a stray", () => {
  const step = skillLines(SKILL_FILE).stepText("Reconcile");
  assert.ok(
    step.includes(
      "A row whose title the re-plan changed is created as a new issue, and its old issue prints as a stray.",
    ),
  );
});

test("the loop runs in the order the issue gives, and its commands stand alone and name scripts of the plugin", () => {
  const skill = skillLines(SKILL_FILE);
  assert.deepEqual(
    skill.loopSteps().map(([, name]) => name),
    [
      "Read the config",
      "Choose the plan file",
      "Read the plan file",
      "Compare the brief",
      "Plan again",
      "Reconcile",
    ],
  );
  const commands = skill
    .spansOf(readText(SKILL_FILE))
    .filter((s) => s.includes("${CLAUDE_PLUGIN_ROOT}/scripts/"));
  for (const c of commands)
    assert.ok(
      fs.existsSync(
        path.join(PLUGIN, "scripts", /scripts\/([a-z-]+\.js)/.exec(c)[1]),
      ),
      c,
    );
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
    const target = path
      .join(temp("update-outdir-"), "feeder", "20260101T000000Z")
      .replaceAll("\\", "/");
    const out = skill.runLine(line, { outDir: target });
    assert.equal(out.status, 0, out.stderr);
    assert.ok(fs.statSync(target).isDirectory());
  }
});

test("update hands plan the title as a last line Explicit title, and says why the new plan file keeps its name", () => {
  const skill = skillLines(SKILL_FILE);
  const step = skill.stepText("Plan again");
  assert.ok(
    step.includes(
      "a second line `Explicit title: <milestoneTitle>` with the title step 3 kept",
    ),
  );
  assert.ok(
    step.includes(
      "because `update` no longer renames the milestone, and the same title gives the same slug, so the new plan file keeps its name and its deploy record",
    ),
  );
});

test("the reconcile line fills and runs, and exits 2 for a plan file that does not exist", () => {
  const skill = skillLines(SKILL_FILE);
  const dir = temp("update-line-");
  const line = skill.stepLine(
    (s) => s.includes('deploy.js" reconcile'),
    "the reconcile line",
    "Reconcile",
  );
  const out = skill.runLine(
    line,
    { "plan file": ".milestone-feeder/plan-none.md" },
    { cwd: dir, pluginRoot: PLUGIN },
  );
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
  assert.ok(
    stops.includes(
      'enters a command only as the one double-quoted `"<plan file>"`',
    ),
  );
  assert.ok(stops.includes("`<n>` matches `^[1-9][0-9]*$`"));
});
