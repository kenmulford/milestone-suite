"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { readText, fold } = require("../../../tests/helpers/skill-lines.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "plan-file.js");
const FIXTURES = path.join(__dirname, "fixtures", "plan-file");
const fixture = (name) => readText(path.join(FIXTURES, name));

const temp = tempPool();

function cli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}

function put(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

function assertExit2(res, needle) {
  assert.equal(res.status, 2, res.stderr);
  assert.equal(res.stdout, "");
  assert.match(res.stderr, /^[^\n]+\n$/, "one stderr line");
  if (needle) assert.ok(res.stderr.includes(needle), res.stderr);
}

function roundTrip(name) {
  const dir = temp("plan-file-");
  const parsed = cli(["parse", path.join(FIXTURES, name)]);
  assert.equal(parsed.status, 0, parsed.stderr);
  const rendered = cli(["render", put(dir, "in.json", parsed.stdout)]);
  assert.equal(rendered.status, 0, rendered.stderr);
  return { parsed: JSON.parse(parsed.stdout), text: rendered.stdout };
}

const BASE = {
  goal: "Ship the thing",
  milestoneTitle: "v1.0.0 - Thing",
  versionProvenance: "explicit",
  sourceBrief: "inline",
  originalBrief: "Brief text\n",
  waves: "- Wave 1: #A\n",
  issues: [{ tag: "#A", title: "First", labels: ["ui"], body: "Body A\n" }],
};

function renderInput(extra, extraArgs = []) {
  const dir = temp("plan-file-");
  const file = put(dir, "in.json", JSON.stringify({ ...BASE, ...extra }));
  return { dir, res: cli(["render", file, ...extraArgs]) };
}

test("parse then render of a plan file holding every section is byte-equal", () => {
  const { parsed, text } = roundTrip("full.md");
  assert.equal(text, fixture("full.md"));
  assert.equal(parsed.goal, "Add a CSV export to the sample app");
  assert.equal(parsed.milestoneNumber, 7);
  assert.equal(parsed.versionProvenance, "inferred from v1.1.0");
  assert.match(parsed.advisory, /^🔴 This brief looks like ~2 milestones/);
  assert.match(parsed.originalBrief, /^# Export brief\n[\s\S]*## Non-goals\n/);
  assert.deepEqual(
    parsed.issues.map((i) => [i.tag, i.labels, i.marker]),
    [
      ["#A", ["risk:light"], ""],
      ["#B", ["ui", "risk:heavy"], ""],
      ["#C", [], "implied"],
      ["#D", [], "parked"],
      ["#E", [], "dropped - depends on parked #D"],
    ],
  );
  assert.equal(parsed.issues[0].title, "Add the export helper");
  assert.match(parsed.issues[0].body, /## Project-docs grounding\n- This line sits/);
  assert.match(parsed.issues[1].body, /### #Z - this line is in a code fence/);
  assert.equal(parsed.issues[3].body, "");
  assert.match(parsed.grounding, /^- Rows are plain strings/);
  assert.match(parsed.needsHumanInput, /^see \.milestone-feeder\/needs-product-input-/);
});

test("parse then render of a plan file holding only the required parts is byte-equal", () => {
  const { parsed, text } = roundTrip("minimal.md");
  assert.equal(text, fixture("minimal.md"));
  assert.equal("milestoneNumber" in parsed, false);
  assert.equal("advisory" in parsed, false);
  assert.equal(parsed.needsHumanInput, "none\n");
});

test("render omits the risk slot, the implied marker, the receipt line and the advisory by default", () => {
  const { res } = renderInput({
    issues: [
      { tag: "#A", title: "One", labels: ["ui"], body: "a\n" },
      { tag: "#B", title: "Two", labels: [], body: "b\n" },
      { tag: "#C", title: "Three", labels: ["logic", "risk:light"], body: "c\n" },
      {
        tag: "#D",
        title: "Four",
        labels: ["risk:heavy"],
        marker: "implied",
        body: "d\n",
      },
    ],
  });
  assert.equal(res.status, 0, res.stderr);
  const headings = res.stdout.split("\n").filter((l) => l.startsWith("### "));
  assert.deepEqual(headings, [
    "### #A - One   [ui]",
    "### #B - Two   [logic]",
    "### #C - Three   [logic, risk:light]",
    "### #D - Four   [logic, risk:heavy]   [implied - review / trim / augment]",
  ]);
  assert.equal(res.stdout.includes("Milestone number (GitHub)"), false);
  assert.equal(res.stdout.includes("## Multi-milestone advisory"), false);
  assert.equal(res.stdout.includes("\r"), false);
  const withBoth = renderInput({ milestoneNumber: 12, advisory: "note\n" }).res;
  assert.ok(withBoth.stdout.includes("\nMilestone number (GitHub): 12\n"));
  assert.ok(withBoth.stdout.includes("\n## Multi-milestone advisory\nnote\n\n## Project-docs grounding\n"));
});

test("parse of a file missing a required heading or header line exits 2 naming it", () => {
  const text = fixture("minimal.md");
  const required = [
    "Milestone title (exact): v0.1.0 - Small thing",
    "Version provenance: explicit",
    "Source brief: inline",
    "## Original brief",
    "## End original brief",
    "## Milestone description (Wave order)",
    "## Issues",
    "## Project-docs grounding",
    "## Needs human input",
  ];
  const dir = temp("plan-file-");
  for (const line of required) {
    const damaged = text.replace(`${line}\n`, "");
    assert.notEqual(damaged, text, line);
    const file = put(dir, "damaged.md", damaged);
    const before = fs.readdirSync(dir).sort();
    const res = cli(["parse", file]);
    assertExit2(res, line.split(":")[0]);
    assert.deepEqual(fs.readdirSync(dir).sort(), before, "no file written");
  }
});

test("parse of an unreadable file or a malformed issue heading exits 2", () => {
  const dir = temp("plan-file-");
  assertExit2(cli(["parse", path.join(dir, "absent.md")]));
  const bad = fixture("minimal.md").replace("   [logic]", "");
  assertExit2(cli(["parse", put(dir, "bad.md", bad)]), "### #A - Do the small thing");
});

test("plan-file with no subcommand, an unknown one or no file argument exits 2", () => {
  for (const args of [[], ["bogus", "x"], ["parse"], ["render"], ["parse", "a", "b"]]) {
    assertExit2(cli(args));
  }
  assertExit2(cli(["render", "in.json", "--out"]));
});

test("render --out writes the file through a rename and prints nothing", () => {
  const dir = temp("plan-file-");
  const input = put(dir, "in.json", JSON.stringify(BASE));
  const out = path.join(dir, "plan.md");
  const res = cli(["render", input, "--out", out]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "");
  assert.equal(fs.readFileSync(out, "utf8"), cli(["render", input]).stdout);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["in.json", "plan.md"]);
});

test("render --out together with --out-dir exits 2 before any write", () => {
  const dir = temp("plan-file-");
  const input = put(dir, "in.json", JSON.stringify(BASE));
  const res = cli(["render", input, "--out", path.join(dir, "a.md"), "--out-dir", dir]);
  assertExit2(res);
  assert.deepEqual(fs.readdirSync(dir), ["in.json"]);
});

test("render --out-dir writes plan-<slug>.md and prints the path with / only", () => {
  const dir = temp("plan-file-");
  const input = put(dir, "in.json", JSON.stringify(BASE));
  const outDir = path.join(dir, ".milestone-feeder");
  const res = cli(["render", input, "--out-dir", outDir]);
  assert.equal(res.status, 0, res.stderr);
  const expected = path.join(outDir, "plan-ship-the-thing.md");
  assert.equal(res.stdout, `${fold(expected)}\n`);
  assert.equal(res.stdout.includes("\\"), false);
  assert.equal(
    fs.readFileSync(expected, "utf8"),
    cli(["render", input]).stdout,
  );
  assert.deepEqual(fs.readdirSync(outDir), ["plan-ship-the-thing.md"]);
});

test("slugSource wins over goal and an empty slug exits 2 before any write", () => {
  const dir = temp("plan-file-");
  const outDir = path.join(dir, "out");
  const a = renderInput({ slugSource: "Other Name!" }, ["--out-dir", outDir]);
  assert.equal(a.res.stdout, `${fold(path.join(outDir, "plan-other-name.md"))}\n`);

  for (const extra of [{ goal: "日本語" }, { slugSource: "!!!" }]) {
    const emptyDir = path.join(dir, "empty");
    const { res } = renderInput(extra, ["--out-dir", emptyDir]);
    assertExit2(res);
    assert.equal(
      res.stderr,
      "the text has no ASCII letter or digit, so its slug is empty\n",
    );
    assert.equal(fs.existsSync(emptyDir), false);
  }
});

test("a parked list writes the needs-product-input report first and points at it", () => {
  const dir = temp("plan-file-");
  const outDir = path.join(dir, "out");
  const { res } = renderInput(
    {
      needsHumanInput: "ignored\n",
      parked: [
        { tags: ["#B", "#C"], question: "Which | format?", reason: "No default\nexists" },
        { tags: ["#D"], question: "Who owns it?", reason: "Unknown" },
      ],
    },
    ["--out-dir", outDir],
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, `${fold(path.join(outDir, "plan-ship-the-thing.md"))}\n`);
  const report = fs.readFileSync(
    path.join(outDir, "needs-product-input-ship-the-thing.md"),
    "utf8",
  );
  assert.equal(
    report,
    [
      "🔴 Needs human input: Ship the thing",
      "",
      "These items blocked the milestone and were NOT guessed. Resolve each, then re-run plan.",
      "",
      "| # | Item | Why blocked | Blocks |",
      "|---|---|---|---|",
      "| 1 | Which   format? | No default exists | #B, #C |",
      "| 2 | Who owns it? | Unknown | #D |",
      "",
    ].join("\n"),
  );
  const plan = fs.readFileSync(path.join(outDir, "plan-ship-the-thing.md"), "utf8");
  assert.ok(
    plan.includes(
      "## Needs human input\nsee .milestone-feeder/needs-product-input-ship-the-thing.md\n\n---\n",
    ),
  );
});

test("an empty or absent parked list writes no report", () => {
  for (const extra of [{}, { parked: [] }]) {
    const outDir = path.join(temp("plan-file-"), "out");
    renderInput(extra, ["--out-dir", outDir]);
    assert.deepEqual(fs.readdirSync(outDir), ["plan-ship-the-thing.md"]);
  }
});

test("an issue body comes from body or bodyFile and any other shape exits 2 before a write", () => {
  const dir = temp("plan-file-");
  const bodyFile = put(dir, "body.md", "line one\r\nline two\r\n");
  const ok = renderInput({
    issues: [{ tag: "#A", title: "T", labels: ["ui"], bodyFile }],
  }).res;
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes("### #A - T   [ui]\nline one\nline two\n\n"));
  assert.equal(ok.stdout.includes("\r"), false);

  const outDir = path.join(dir, "out");
  const bad = [
    { tag: "#A", title: "T", labels: ["ui"], body: "x", bodyFile },
    { tag: "#A", title: "T", labels: ["ui"] },
    { tag: "#A", title: "T", labels: ["ui"], bodyFile: path.join(dir, "absent.md") },
  ];
  for (const entry of bad) {
    const { res } = renderInput({ issues: [entry] }, ["--out-dir", outDir]);
    assertExit2(res);
    assert.equal(fs.existsSync(outDir), false);
  }
});

test("a parked entry holds no body and renders its heading as the old template does", () => {
  const { res } = renderInput({
    issues: [
      { tag: "#A", title: "Ok", labels: ["ui"], body: "a\n" },
      { tag: "#B", title: "Blocked", marker: "parked" },
    ],
  });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("### #B - Blocked   [parked - needs product input]\n\n## Project-docs grounding\n"));
  const withBody = renderInput({
    issues: [{ tag: "#B", title: "Blocked", marker: "parked", body: "text\n" }],
  }).res;
  assertExit2(withBody);
});

test("a tag with _ or - is refused at parse and at render, the pattern deploy.js applies", () => {
  const rendered = renderInput({}).res;
  assert.equal(rendered.status, 0, rendered.stderr);
  const dir = temp("plan-file-");
  for (const tag of ["#login-form", "#a_b"]) {
    assertExit2(cli(["parse", put(dir, "plan.md", rendered.stdout.split("#A").join(tag))]));
    assertExit2(renderInput({ waves: `- Wave 1: ${tag}\n`, issues: [{ tag, title: "T", labels: [], body: "x\n" }] }).res, "tag");
  }
});

test("render input with a missing or mistyped field exits 2 naming it", () => {
  const cases = [
    [{ goal: undefined }, "goal"],
    [{ milestoneTitle: "two\nlines" }, "milestoneTitle"],
    [{ originalBrief: 3 }, "originalBrief"],
    [{ waves: undefined }, "waves"],
    [{ issues: "x" }, "issues"],
    [{ issues: [{ tag: "A", title: "T", body: "x" }] }, "tag"],
    [{ issues: [{ tag: "#A", title: "T", labels: ["a, b"], body: "x" }] }, "labels"],
    [{ issues: [{ tag: "#A", title: "T", marker: "weird", body: "x" }] }, "marker"],
    [
      {
        issues: [
          { tag: "#A", title: "T", body: "x" },
          { tag: "#A", title: "U", body: "y" },
        ],
      },
      "#A",
    ],
    [{ milestoneNumber: "x" }, "milestoneNumber"],
  ];
  for (const [extra, needle] of cases) {
    assertExit2(renderInput(extra).res, needle);
  }
  const dir = temp("plan-file-");
  assertExit2(cli(["render", put(dir, "bad.json", "{")]));
  assertExit2(cli(["render", put(dir, "arr.json", "[]")]));
  assertExit2(cli(["render", path.join(dir, "absent.json")]));
});
