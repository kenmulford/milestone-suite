"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { checkMapping, labelDigest } = require("../scripts/adoption.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "adoption.js");
const USAGE = '{"error":"usage: adoption <milestone file> <rows file> <repo root>"}\n';

const temp = tempPool();
const sha = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

function run(args) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  assert.equal(res.stderr, "", "nothing goes to stderr");
  return res;
}

function body({ design = [], depends = [] } = {}) {
  return [
    "## Summary",
    "Text.",
    "## Acceptance criteria",
    "- [ ] It works.",
    "## Design (recorded, consistent)",
    ...design,
    "## Dependencies",
    ...depends.map((n) => `- Depends on #${n} - it reads the file`),
    "",
  ].join("\n");
}

const issue = (number, fields = {}) => ({ number, title: `Issue ${number}`, body: body(), labels: [], comments: [], ...fields });
const row = (tag, fields = {}) => ({ tag, title: `Row ${tag}`, surface: "logic", risk: "light", sketch: "S.", ...fields });
const slice = (candidates, fields = {}) => ({ candidates, edges: [], invariants: [], productGaps: [], ...fields });
const gap = (issues) => ({ what: "w", why: "y", blocks: [], issues });
const edge = (from, to) => `${from} depends_on ${to} - it reads the file`;

function files(issues, milestones, extra = {}) {
  const dir = temp("adoption-");
  const milestone = path.join(dir, "milestone.json");
  const rows = path.join(dir, "rows.json");
  fs.writeFileSync(milestone, JSON.stringify({ milestone: { number: 1 }, issues, closed: [], outside: [], ...extra }));
  fs.writeFileSync(rows, JSON.stringify({ milestones }));
  return { dir, milestone, rows, root: temp("adoption-root-") };
}

function adopt(issues, milestones, extra) {
  const at = files(issues, milestones, extra);
  const res = run([at.milestone, at.rows, at.root]);
  return { ...at, status: res.status, stdout: res.stdout, out: JSON.parse(res.stdout) };
}

const facts = (out) => out.rows.map((r) => [r.milestone, r.tag, r.number, r.action, r.of]);

test("a sole row keeps a passing body and prints every field", () => {
  const res = adopt([issue(4, { labels: ["risk:light", "docs"] })], [slice([row("#A", { sources: [4] })])]);
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trimEnd().split("\n").length, 1);
  assert.deepEqual(res.out, {
    rows: [
      {
        milestone: 1,
        tag: "#A",
        number: 4,
        action: "keep",
        of: null,
        title: "Issue 4",
        add: [],
        remove: [],
        digests: { title: sha("Issue 4"), body: sha(body()), labels: sha('["docs","risk:light"]') },
      },
    ],
  });
});

test("a body that fails the check is rewrite, as is a check that exits 2", () => {
  const failing = adopt([issue(4, { body: "Just text.\n" })], [slice([row("#A", { sources: [4] })])]);
  assert.equal(failing.out.rows[0].action, "rewrite");
  const at = files([issue(4)], [slice([row("#A", { sources: [4] })])]);
  const noRoot = JSON.parse(run([at.milestone, at.rows, path.join(at.root, "absent")]).stdout);
  assert.equal(noRoot.rows[0].action, "rewrite");
});

test("edges are checked as issue numbers, and an edge to a row with no number is rewrite", () => {
  const rows = [row("#A", { sources: [4] }), row("#B", { sources: [5] })];
  const held = adopt(
    [issue(4, { body: body({ depends: [5] }) }), issue(5)],
    [slice(rows, { edges: [edge("#A", "#B")] })],
  );
  assert.deepEqual(held.out.rows.map((r) => r.action), ["keep", "keep"]);
  assert.equal(fs.readFileSync(path.join(held.dir, "edges-4.txt"), "utf8"), "#5\n");
  assert.equal(fs.readFileSync(path.join(held.dir, "original-4.md"), "utf8"), body({ depends: [5] }));

  const unheld = adopt([issue(4)], [slice([rows[0], row("#B")], { edges: [edge("#A", "#B")] })]);
  assert.equal(unheld.out.rows[0].action, "rewrite");
});

test("a bug is checked in bug mode, so one with no Platform source or Cause line is never keep", () => {
  const plain = adopt([issue(4, { labels: ["Bug"] })], [slice([row("#A", { sources: [4] })])]);
  assert.equal(plain.out.rows[0].action, "rewrite");
  const design = ["- Platform source: none needed here", "- Cause: a stale read"];
  const full = adopt([issue(4, { labels: ["bug"], body: body({ design }) })], [slice([row("#A", { sources: [4] })])]);
  assert.equal(full.out.rows[0].action, "keep");
});

test("a ui row and a row with an invariant are checked for both", () => {
  const ui = adopt([issue(4)], [slice([row("#A", { surface: "ui", sources: [4] })])]);
  assert.equal(ui.out.rows[0].action, "rewrite");
  const invariants = [{ key: "k", value: "exact value", citation: "c", applies_to: ["#A"] }];
  const res = adopt([issue(4)], [slice([row("#A", { sources: [4] })], { invariants })]);
  assert.equal(res.out.rows[0].action, "rewrite");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(res.dir, "invariants-4.json"), "utf8")), invariants);
});

test("the first row of an issue in milestone and tag order holds it as split, and the others are new", () => {
  const res = adopt(
    [issue(4)],
    [slice([row("#AA", { sources: [4] }), row("#B", { sources: [4] })]), slice([row("#A", { sources: [4] })])],
  );
  assert.deepEqual(facts(res.out), [
    [1, "#B", 4, "split", null],
    [1, "#AA", null, "new", 4],
    [2, "#A", null, "new", 4],
  ]);
  assert.deepEqual(res.out.rows[1], {
    milestone: 1,
    tag: "#AA",
    number: null,
    action: "new",
    of: 4,
    title: null,
    add: ["risk:light"],
    remove: [],
    digests: null,
  });
});

test("a row takes the lowest open number no earlier row holds", () => {
  const res = adopt([issue(4), issue(5)], [slice([row("#A", { sources: [5, 4] }), row("#B", { sources: [4, 5] })])]);
  assert.deepEqual(res.out.rows.map((r) => [r.tag, r.number, r.action]), [["#A", 4, "split"], ["#B", 5, "split"]]);
});

test("a row with no sources is new, and an outside or closed number is never held, named or missing", () => {
  const res = adopt(
    [issue(4)],
    [slice([row("#A"), row("#B", { sources: [] }), row("#C", { sources: [8, 9] }), row("#D", { sources: [4] })], { productGaps: [gap([8, 9])] })],
    { closed: [{ number: 8, title: "c", body: "c", neverWritten: true }], outside: [9] },
  );
  assert.equal(res.status, 0);
  assert.deepEqual(facts(res.out).slice(0, 3), [
    [1, "#A", null, "new", null],
    [1, "#B", null, "new", null],
    [1, "#C", null, "new", null],
  ]);
});

test("label changes cover only the three applied labels, against the original list without case", () => {
  const res = adopt(
    [issue(4, { labels: ["UI", "Risk:Light", "docs"] }), issue(5, { labels: ["risk:heavy"] })],
    [slice([row("#A", { risk: "heavy", sources: [4] }), row("#B", { surface: "ui", sources: [5] }), row("#C", { surface: "ui", risk: "heavy" })])],
  );
  assert.deepEqual(res.out.rows.map((r) => [r.add, r.remove]), [
    [["risk:heavy"], ["ui", "risk:light"]],
    [["ui", "risk:light"], ["risk:heavy"]],
    [["ui", "risk:heavy"], []],
  ]);
});

test("the label digest does not depend on the order of the labels", () => {
  assert.equal(labelDigest(["b", "a"]), labelDigest(["a", "b"]));
  assert.notEqual(labelDigest(["a"]), labelDigest(["a", "b"]));
});

test("an open issue in a question and in no row causes no stop", () => {
  const res = adopt([issue(4), issue(5)], [slice([], { productGaps: [gap([4, 5])] })]);
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '{"rows":[]}\n');
});

test("an open issue in no row and no question stops the run and writes nothing", () => {
  const res = adopt([issue(4), issue(5), issue(6)], [slice([row("#A", { sources: [5] })])]);
  assert.equal(res.status, 1);
  assert.equal(res.stdout, '{"stop":"No row holds and no question names #4, #6."}\n');
  assert.deepEqual(fs.readdirSync(res.dir).sort(), ["milestone.json", "rows.json"]);
});

test("the mapping check names each number two rows hold", () => {
  const rows = [{ number: 4 }, { number: 4 }, { number: null }, { number: 7 }, { number: 7 }];
  assert.equal(checkMapping(rows, [4, 7], []), "Two rows hold #4, #7.");
  assert.equal(checkMapping([{ number: 4 }], [4, 5], [5]), null);
});

test("a wrong argument count exits 2 with the usage", () => {
  for (const args of [[], ["a", "b"], ["a", "b", "c", "d"]]) {
    const res = run(args);
    assert.deepEqual([res.status, res.stdout], [2, USAGE]);
  }
});

test("an unreadable or unparseable file and a malformed field exit 2 naming it", () => {
  const good = files([issue(4)], [slice([row("#A", { sources: [4] })])]);
  const error = (res) => {
    assert.equal(res.status, 2);
    return JSON.parse(res.stdout).error;
  };
  assert.match(error(run([path.join(good.dir, "absent.json"), good.rows, good.root])), /^cannot read .*absent\.json$/);
  const broken = path.join(good.dir, "broken.json");
  fs.writeFileSync(broken, "{");
  assert.match(error(run([good.milestone, broken, good.root])), /^cannot parse .*broken\.json$/);

  const cases = [
    [[issue(4, { labels: null })], [slice([])], /issues\[0\]\.labels/],
    [[], [slice([row("A")])], /candidates\[0\]\.tag/],
    [[], [slice([row("#A"), row("#A")])], /candidates\[1\]\.tag repeats #A/],
    [[], [slice([row("#A", { surface: "web" })])], /surface/],
    [[], [slice([row("#A", { risk: undefined })])], /risk/],
    [[], [slice([row("#A", { sources: ["4"] })])], /sources/],
    [[], [slice([row("#A")], { edges: [edge("#A", "#B")] })], /edges\[0\]/],
    [[], [slice([row("#A"), row("#B")], { edges: ["#A depends_on #B"] })], /edges\[0\]/],
    [[], [slice([], { productGaps: [gap([1.5])] })], /productGaps/],
    [[], [slice([], { invariants: [{ value: 1, applies_to: [] }] })], /invariants/],
  ];
  for (const [issues, milestones, named] of cases) {
    const res = adopt(issues, milestones);
    assert.equal(res.status, 2);
    assert.match(res.out.error, named);
  }
});

test("a failed write exits 2 naming the file", () => {
  const at = files([issue(4)], [slice([row("#A", { sources: [4] })])]);
  fs.mkdirSync(path.join(at.dir, "original-4.md"));
  const res = run([at.milestone, at.rows, at.root]);
  assert.equal(res.status, 2);
  assert.match(JSON.parse(res.stdout).error, /^cannot write .*original-4\.md$/);
});

test("a passing body that the plan file cannot hold is rewrite", () => {
  const held = body({ design: ["```", "### #12 - notes", "```"] });
  for (const [text, action] of [
    [held, "keep"],
    [body({ design: ["### #12 - notes"] }), "rewrite"],
    [`${body()}\`\`\`\n`, "rewrite"],
    [body({ design: ["### Repo: o/a"] }), "rewrite"],
  ]) {
    const res = adopt([issue(4, { body: text })], [slice([row("#A", { sources: [4] })])]);
    assert.equal(res.out.rows[0].action, action, text);
  }
});
