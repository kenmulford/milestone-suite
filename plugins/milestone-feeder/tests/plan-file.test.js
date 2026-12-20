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

const REPOS = [
  { repo: "acme/api", role: "Serves the data", waves: "- Wave 1: #A, #D\n" },
  { repo: "acme/app", role: "Shows the data", waves: "- Wave 1: #B\n- Wave 2: #C, #E\n" },
];

const GROUPED = {
  waves: "",
  milestoneNumber: 12,
  home: "acme/api",
  planningCard: "https://trello.com/c/abc123",
  repos: REPOS,
  issues: [
    { tag: "#B", title: "Second", labels: [], body: "Body B\n", repo: "acme/app" },
    { tag: "#A", title: "First", labels: ["ui"], body: "Body A\n", repo: "acme/api" },
    { tag: "#C", title: "Third", labels: ["risk:light"], body: "Body C\n", repo: "acme/app" },
    { tag: "#D", title: "Blocked", marker: "parked", repo: "acme/api" },
    { tag: "#E", title: "Waits", marker: "dropped - depends on parked #D", repo: "acme/app" },
  ],
};

const rendered = (extra) => {
  const { res } = renderInput(extra);
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
};

function parseText(text) {
  return cli(["parse", put(temp("plan-file-"), "plan.md", text)]);
}

// Render of the parse output must give the file back, so the grouping survives a plan round trip.
function planRoundTrip(text) {
  const dir = temp("plan-file-");
  const parsed = cli(["parse", put(dir, "plan.md", text)]);
  assert.equal(parsed.status, 0, parsed.stderr);
  const again = cli(["render", put(dir, "in.json", parsed.stdout)]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, text);
  return JSON.parse(parsed.stdout);
}

test("render groups the rows and the Wave lines under one heading per repo, in repos order", () => {
  const text = rendered(GROUPED);
  const head = text.slice(0, text.indexOf("## Project-docs grounding"));
  assert.equal(
    head,
    [
      "# Milestone plan: Ship the thing",
      "",
      "Milestone title (exact): v1.0.0 - Thing",
      "Version provenance: explicit",
      "Source brief: inline",
      "Milestone number (GitHub): 12",
      "Home repo: acme/api",
      "Planning card: https://trello.com/c/abc123",
      "",
      "## Original brief",
      "Brief text",
      "## End original brief",
      "",
      "## Milestone description (Wave order)",
      "### Repo: acme/api",
      "- Wave 1: #A, #D",
      "",
      "### Repo: acme/app",
      "- Wave 1: #B",
      "- Wave 2: #C, #E",
      "",
      "## Issues",
      "### Repo: acme/api",
      "Role: Serves the data",
      "",
      "### #A - First   [ui]",
      "Body A",
      "",
      "### #D - Blocked   [parked - needs product input]",
      "",
      "### Repo: acme/app",
      "Role: Shows the data",
      "",
      "### #B - Second   [logic]",
      "Body B",
      "",
      "### #C - Third   [logic, risk:light]",
      "Body C",
      "",
      "### #E - Waits   [dropped - depends on parked #D]",
      "",
      "",
    ].join("\n"),
  );
});

test("render writes the planning card line only when planningCard is given, after the receipt and home lines", () => {
  const text = rendered({ ...GROUPED, planningCard: undefined, milestoneNumber: undefined });
  assert.ok(text.includes("Source brief: inline\nHome repo: acme/api\n\n## Original brief\n"));
  assert.equal(text.includes("Planning card:"), false);
});

test("parse of a grouped plan returns the repos, the home, the card and a repo on every issue", () => {
  const parsed = planRoundTrip(rendered(GROUPED));
  assert.deepEqual(parsed.repos, REPOS);
  assert.equal(parsed.home, "acme/api");
  assert.equal(parsed.planningCard, "https://trello.com/c/abc123");
  assert.equal(parsed.waves, "");
  assert.deepEqual(
    parsed.issues.map((i) => [i.tag, i.repo, i.marker]),
    [
      ["#A", "acme/api", ""],
      ["#D", "acme/api", "parked"],
      ["#B", "acme/app", ""],
      ["#C", "acme/app", ""],
      ["#E", "acme/app", "dropped - depends on parked #D"],
    ],
  );
});

test("a repo heading starts no issue, so grouped rows parse to the tags, titles, labels, markers and bodies of ungrouped rows", () => {
  const order = ["#A", "#D", "#B", "#C", "#E"];
  const plain = order.map((tag) => {
    const { repo, ...rest } = GROUPED.issues.find((i) => i.tag === tag);
    return rest;
  });
  const ungrouped = JSON.parse(parseText(rendered({ issues: plain })).stdout).issues;
  const grouped = JSON.parse(parseText(rendered(GROUPED)).stdout).issues.map(({ repo, ...rest }) => rest);
  assert.deepEqual(grouped, ungrouped);
});

test("a repo with no issue and an empty waves renders its headings with no row and parses back", () => {
  const empty = { repo: "acme/docs", role: "Writes the docs", waves: "" };
  const last = rendered({ ...GROUPED, repos: [...REPOS, empty] });
  assert.ok(last.includes("- Wave 2: #C, #E\n\n### Repo: acme/docs\n\n## Issues\n"));
  assert.ok(last.includes("### Repo: acme/docs\nRole: Writes the docs\n\n## Project-docs grounding\n"));
  const parsedLast = planRoundTrip(last);
  assert.deepEqual(parsedLast.repos[2], empty);
  assert.equal(parsedLast.issues.some((i) => i.repo === "acme/docs"), false);

  const first = rendered({ ...GROUPED, repos: [empty, ...REPOS] });
  assert.ok(first.includes("### Repo: acme/docs\nRole: Writes the docs\n\n### Repo: acme/api\n"));
  assert.deepEqual(planRoundTrip(first).repos[0], empty);
});

test("a repo heading inside a code fence of an issue body or of a Wave text starts no group", () => {
  const fence = "```\n### Repo: not valid\n### Repo: acme/other\n```\n";
  const issues = GROUPED.issues.map((i) => (i.tag === "#A" ? { ...i, body: `Body A\n${fence}` } : i));
  const repos = [{ ...REPOS[0], waves: `- Wave 1: #A, #D\n${fence}` }, REPOS[1]];
  const parsed = planRoundTrip(rendered({ ...GROUPED, issues, repos }));
  assert.deepEqual(parsed.repos.map((r) => r.repo), ["acme/api", "acme/app"]);
  assert.equal(parsed.issues.find((i) => i.tag === "#A").body, `Body A\n${fence}`);
  assert.equal(parsed.repos[0].waves, `- Wave 1: #A, #D\n${fence}`);
});

test("a render input with no repos, or an empty repos, writes the plan file it always wrote", () => {
  const plain = rendered({});
  assert.equal(rendered({ repos: [] }), plain);
  assert.equal(rendered({ repos: null }), plain);
  assert.equal(plain.includes("### Repo:"), false);
  assert.equal(plain.includes("Home repo:"), false);
  for (const name of ["full.md", "minimal.md"]) {
    const { parsed, text } = roundTrip(name);
    assert.equal(text, fixture(name));
    for (const key of ["repos", "home", "planningCard"]) assert.equal(key in parsed, false, `${name} ${key}`);
    assert.equal(parsed.issues.some((i) => "repo" in i), false, name);
  }
});

test("plan-file.js requires Node built-ins and its own modules only", () => {
  const source = fs.readFileSync(SCRIPT, "utf8");
  const required = [...source.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(required.length > 0);
  for (const name of required) assert.match(name, /^(node:|\.\.?\/)/, name);
});

test("render of a bad repos, home, planningCard or top-level waves exits 2 naming the field and writes no file", () => {
  const cases = [
    [{ repos: "acme/api" }, "repos must be an array"],
    [{ repos: [REPOS[0], "x"] }, "repos[1] must be an object"],
    ...["acme", "-acme/api", "acme/a pi", "acme/api/x", "ac_me/api", "acme/", "/api"].map((repo) => [
      { repos: [{ ...REPOS[0], repo }], home: repo, issues: [] },
      "repos[0].repo",
    ]),
    [{ repos: [{ ...REPOS[0], repo: 3 }] }, "repos[0].repo"],
    [{ repos: [REPOS[0], REPOS[1], { ...REPOS[1], role: "again" }] }, "repos[2].repo"],
    [{ repos: [{ ...REPOS[0], role: "" }, REPOS[1]] }, "repos[0].role"],
    [{ repos: [REPOS[0], { ...REPOS[1], role: "two\nlines" }] }, "repos[1].role"],
    [{ repos: [{ ...REPOS[0], role: undefined }, REPOS[1]] }, "repos[0].role"],
    [{ repos: [{ ...REPOS[0], waves: 3 }, REPOS[1]] }, "repos[0].waves"],
    [{ repos: [REPOS[0], { repo: "acme/app", role: "Shows" }] }, "repos[1].waves"],
    [{ waves: "- Wave 1: #A\n" }, "waves must be empty"],
    [{ waves: 3 }, "waves"],
    [{ home: undefined }, "home"],
    [{ home: "acme/other" }, "home"],
    [{ home: 3 }, "home"],
    [{ planningCard: "" }, "planningCard"],
    [{ planningCard: "https://a\nhttps://b" }, "planningCard"],
    [{ planningCard: 3 }, "planningCard"],
  ];
  const outDir = path.join(temp("plan-file-"), "out");
  for (const [extra, needle] of cases) {
    const { res } = renderInput({ ...GROUPED, ...extra }, ["--out-dir", outDir]);
    assertExit2(res, needle);
    assert.equal(fs.existsSync(outDir), false, needle);
  }
});

test("render exits 2 naming issues[<i>].repo for an issue with no repo or a repo outside repos", () => {
  const outDir = path.join(temp("plan-file-"), "out");
  const [first, ...rest] = GROUPED.issues;
  const cases = [
    [{ issues: [{ ...first, repo: undefined }, ...rest] }, "issues[0].repo"],
    [{ issues: [first, { ...rest[0], repo: "acme/other" }, ...rest.slice(1)] }, "issues[1].repo"],
    [{ issues: [first, { ...rest[0], repo: 3 }, ...rest.slice(1)] }, "issues[1].repo"],
  ];
  for (const [extra, needle] of cases) {
    const { res } = renderInput({ ...GROUPED, ...extra }, ["--out-dir", outDir]);
    assertExit2(res, needle);
    assert.equal(fs.existsSync(outDir), false, needle);
  }
});

test("render exits 2 for an issue repo, a home or a planning card when repos is absent or empty", () => {
  const outDir = path.join(temp("plan-file-"), "out");
  const withRepo = [{ ...BASE.issues[0], repo: "acme/api" }];
  const cases = [
    [{ issues: withRepo }, "issues[0].repo"],
    [{ issues: withRepo, repos: [] }, "issues[0].repo"],
    [{ home: "acme/api" }, "home"],
    [{ home: "acme/api", repos: [] }, "home"],
    [{ planningCard: "https://trello.com/c/abc123" }, "planningCard"],
    [{ planningCard: "https://trello.com/c/abc123", repos: [] }, "planningCard"],
  ];
  for (const [extra, needle] of cases) {
    const { res } = renderInput(extra, ["--out-dir", outDir]);
    assertExit2(res, needle);
    assert.equal(fs.existsSync(outDir), false, needle);
  }
});

test("parse of a malformed grouped plan exits 2 naming the line or the heading", () => {
  const text = rendered(GROUPED);
  const at = text.indexOf("\n## Issues\n") + 1;
  const wavesAt = text.indexOf("## Milestone description (Wave order)\n");
  const inIssues = (from, to) => {
    assert.ok(text.slice(at).includes(from), from);
    return text.slice(0, at) + text.slice(at).replace(from, to);
  };
  const inWaves = (from, to) => {
    assert.ok(text.slice(wavesAt, at).includes(from), from);
    return text.slice(0, wavesAt) + text.slice(wavesAt, at).replace(from, to) + text.slice(at);
  };
  const app = "### Repo: acme/app\n";
  const role = "Role: Shows the data\n";
  const header = "Source brief: inline\n";
  const cases = [
    [inIssues(app, "### Repo: acme app\n"), "### Repo: acme app"],
    [inWaves(app, "### Repo: acme app\n"), "### Repo: acme app"],
    [inIssues(role, ""), "### Repo: acme/app"],
    [inIssues(`${app}${role}`, `${app}${role}\n${app}${role}`), "repeated repo heading"],
    [inWaves(app, `${app}\n${app}`), "repeated repo heading"],
    [inWaves(app, "### Repo: acme/other\n"), "repo groups"],
    [inIssues(app, "### Repo: acme/other\n"), "repo groups"],
    [text.replace(/### Repo: acme\/app\n- Wave 1[\s\S]*?\n\n(?=## Issues)/, ""), "repo groups"],
    [text.replace("## Issues\n", "## Issues\nstray\n"), "before the first repo heading"],
    [text.replace("(Wave order)\n", "(Wave order)\nstray\n"), "before the first repo heading"],
    [inIssues(role, `${role}stray\n`), "before its first issue"],
    [text.replace("Home repo: acme/api\n", ""), "Home repo:"],
    [text.replace("Home repo: acme/api\n", "Home repo: acme/other\n"), "Home repo"],
  ];
  for (const [damaged, needle] of cases) {
    assert.notEqual(damaged, text, needle);
    assertExit2(parseText(damaged), needle);
  }
  const plain = rendered({});
  assert.ok(plain.includes(header));
  for (const line of ["Home repo: acme/api", "Planning card: https://trello.com/c/abc123"]) {
    assertExit2(parseText(plain.replace(header, `${header}${line}\n`)), line.split(":")[0]);
  }
});

const WAVES_HEAD = "## Milestone description (Wave order)\n";
const sectionOf = (text) => text.slice(text.indexOf(WAVES_HEAD), text.indexOf("\n## Issues\n") + 1);

const SUMMARY = {
  goal: "Add a CSV export",
  added: ["export.js", "csv-writer.js"],
  changed: ["cli.js"],
  removed: ["legacy-export.js"],
  waves: ["Writer", "Wire it up"],
};
const TWO_WAVES = "- Wave 1: #A\n- Wave 2: #B\n";

test("render writes the summary block above the Wave lines, one blank line between, the Wave lines as given", () => {
  const text = rendered({ summary: SUMMARY, waves: TWO_WAVES });
  assert.equal(
    sectionOf(text),
    [
      "## Milestone description (Wave order)",
      "Goal: Add a CSV export",
      "Added: export.js, csv-writer.js",
      "Changed: cli.js",
      "Removed: legacy-export.js",
      "Wave 1: Writer",
      "Wave 2: Wire it up",
      "",
      "- Wave 1: #A",
      "- Wave 2: #B",
      "",
      "",
    ].join("\n"),
  );
});

test("render writes each summary line prefix in the order Goal, Added, Changed, Removed, Wave <k>", () => {
  const lines = sectionOf(rendered({ summary: SUMMARY, waves: TWO_WAVES })).split("\n").slice(1, 7);
  assert.deepEqual(
    lines.map((l) => l.split(":")[0]),
    ["Goal", "Added", "Changed", "Removed", "Wave 1", "Wave 2"],
  );
});

test("render writes each repo's summary under its repo heading before that repo's Wave lines", () => {
  const second = { goal: "Show it", waves: ["Screen", "Polish"] };
  const first = { ...REPOS[0], summary: { ...SUMMARY, waves: ["Only"] } };
  const text = rendered({ ...GROUPED, repos: [first, { ...REPOS[1], summary: second }] });
  assert.equal(
    sectionOf(text),
    [
      "## Milestone description (Wave order)",
      "### Repo: acme/api",
      "Goal: Add a CSV export",
      "Added: export.js, csv-writer.js",
      "Changed: cli.js",
      "Removed: legacy-export.js",
      "Wave 1: Only",
      "",
      "- Wave 1: #A, #D",
      "",
      "### Repo: acme/app",
      "Goal: Show it",
      "Wave 1: Screen",
      "Wave 2: Polish",
      "",
      "- Wave 1: #B",
      "- Wave 2: #C, #E",
      "",
      "",
    ].join("\n"),
  );
  const oneOnly = rendered({ ...GROUPED, repos: [{ ...first, summary: { goal: "x", waves: ["a"] } }, REPOS[1]] });
  assert.ok(oneOnly.includes("### Repo: acme/app\n- Wave 1: #B\n"), "a repo with no summary renders as today");
});

test("an empty or absent added, changed, removed or waves prints no line, and a goal-only summary with empty waves text writes the Goal line and the usual blank", () => {
  const partial = sectionOf(rendered({ summary: { goal: "Just this", added: [], changed: ["a.js"] }, waves: "" }));
  assert.equal(partial, "## Milestone description (Wave order)\nGoal: Just this\nChanged: a.js\n\n");
  const only = sectionOf(rendered({ summary: { goal: "Just this", waves: [] }, waves: "" }));
  assert.equal(only, "## Milestone description (Wave order)\nGoal: Just this\n\n");
  const nulls = sectionOf(
    rendered({ summary: { goal: "Just this", added: null, changed: null, removed: null, waves: null }, waves: "" }),
  );
  assert.equal(nulls, only);
  const grouped = rendered({
    ...GROUPED,
    repos: [{ repo: "acme/api", role: "Serves", waves: "", summary: { goal: "Just this" } }, { ...REPOS[1] }],
    issues: [],
  });
  assert.ok(grouped.includes("### Repo: acme/api\nGoal: Just this\n\n### Repo: acme/app\n- Wave 1: #B\n"));
});

test("a render input with no summary, at the top level or in any repos entry, renders as it did and the fixtures round-trip", () => {
  const plain = rendered({});
  assert.equal(rendered({ summary: null }), plain);
  assert.equal(rendered({ summary: undefined }), plain);
  assert.equal(plain.includes("Goal:"), false);
  const grouped = rendered(GROUPED);
  assert.equal(rendered({ ...GROUPED, summary: null }), grouped);
  assert.equal(rendered({ ...GROUPED, repos: REPOS.map((r) => ({ ...r, summary: null })) }), grouped);
  for (const name of ["full.md", "minimal.md"]) assert.equal(roundTrip(name).text, fixture(name), name);
});

test("render exits 2 naming the field and writes no file for a waves count, a limit, a line break or a # the summary refuses", () => {
  const outDir = path.join(temp("plan-file-"), "out");
  const s = (extra) => ({ summary: { ...SUMMARY, waves: ["Writer", "Wire it up"], ...extra }, waves: TWO_WAVES });
  const cases = [
    [s({ waves: ["Only"] }), "summary.waves"],
    [s({ waves: ["a", "b", "c"] }), "summary.waves"],
    [{ summary: { goal: "x", waves: ["a"] }, waves: "" }, "summary.waves"],
    [{ ...GROUPED, repos: [{ ...REPOS[0], summary: { goal: "x", waves: ["a", "b"] } }, REPOS[1]] }, "repos[0].summary.waves"],
    [{ ...GROUPED, repos: [{ ...REPOS[0], summary: { goal: "x" } }, REPOS[1]] }, "repos[0].summary.waves"],
    [{ ...GROUPED, repos: [REPOS[0], { ...REPOS[1], summary: { goal: "x", waves: ["a"] } }] }, "repos[1].summary.waves"],
    [s({ goal: "g".repeat(241) }), "summary.goal"],
    [s({ added: ["a".repeat(61)] }), "summary.added[0]"],
    [s({ changed: ["ok", "c".repeat(61)] }), "summary.changed[1]"],
    [s({ removed: ["r".repeat(61)] }), "summary.removed[0]"],
    [s({ waves: ["w".repeat(81), "ok"] }), "summary.waves[0]"],
    [s({ goal: "two\nlines" }), "summary.goal"],
    [s({ goal: "two\rlines" }), "summary.goal"],
    [s({ goal: "see #12" }), "summary.goal"],
    [s({ added: ["a\nb"] }), "summary.added[0]"],
    [s({ changed: ["#tag"] }), "summary.changed[0]"],
    [s({ removed: ["a#b"] }), "summary.removed[0]"],
    [s({ waves: ["Writer", "Wire\nit"] }), "summary.waves[1]"],
    [s({ waves: ["Writer", "Wire #1"] }), "summary.waves[1]"],
    [{ ...GROUPED, repos: [{ ...REPOS[0], summary: { goal: "g".repeat(241) } }, REPOS[1]] }, "repos[0].summary.goal"],
    [{ ...GROUPED, repos: [REPOS[0], { ...REPOS[1], summary: { goal: "x", added: ["a#"], waves: ["a", "b"] } }] }, "repos[1].summary.added[0]"],
  ];
  for (const [extra, needle] of cases) {
    const { res } = renderInput(extra, ["--out-dir", outDir]);
    assertExit2(res, needle);
    assert.equal(fs.existsSync(outDir), false, needle);
  }
});

test("render exits 2 naming the field for a summary of the wrong shape and for a top-level summary beside repos", () => {
  const outDir = path.join(temp("plan-file-"), "out");
  const ok = { goal: "x", waves: ["a"] };
  const cases = [
    [{ summary: "text" }, "summary"],
    [{ summary: 3 }, "summary"],
    [{ summary: [] }, "summary"],
    [{ summary: { waves: ["a"] } }, "summary.goal"],
    [{ summary: { ...ok, goal: "" } }, "summary.goal"],
    [{ summary: { ...ok, goal: 3 } }, "summary.goal"],
    [{ summary: { ...ok, added: "a.js" } }, "summary.added"],
    [{ summary: { ...ok, changed: {} } }, "summary.changed"],
    [{ summary: { ...ok, removed: 3 } }, "summary.removed"],
    [{ summary: { ...ok, waves: "a" } }, "summary.waves"],
    [{ summary: { ...ok, added: [""] } }, "summary.added[0]"],
    [{ summary: { ...ok, changed: ["a", 3] } }, "summary.changed[1]"],
    [{ summary: { ...ok, removed: [null] } }, "summary.removed[0]"],
    [{ summary: { ...ok, waves: [""] } }, "summary.waves[0]"],
    [{ summary: { ...ok, waves: [["a"]] } }, "summary.waves[0]"],
    [{ ...GROUPED, summary: { goal: "x" } }, "summary"],
    [{ ...GROUPED, repos: [{ ...REPOS[0], summary: "text" }, REPOS[1]] }, "repos[0].summary"],
    [{ ...GROUPED, repos: [REPOS[0], { ...REPOS[1], summary: { waves: ["a", "b"] } }] }, "repos[1].summary.goal"],
    [{ ...GROUPED, repos: [REPOS[0], { ...REPOS[1], summary: { goal: "x", added: "a", waves: ["a", "b"] } }] }, "repos[1].summary.added"],
  ];
  for (const [extra, needle] of cases) {
    const { res } = renderInput(extra, ["--out-dir", outDir]);
    assertExit2(res, needle);
    assert.equal(fs.existsSync(outDir), false, needle);
  }
});

test("a goal of 240 characters, an entry of 60 and a label of 80 are accepted", () => {
  const goal = "g".repeat(240);
  const entry = "e".repeat(60);
  const label = "l".repeat(80);
  const text = rendered({ summary: { goal, added: [entry], changed: [entry], removed: [entry], waves: [label] } });
  const lines = sectionOf(text).split("\n");
  assert.deepEqual(lines.slice(1, 6), [
    `Goal: ${goal}`,
    `Added: ${entry}`,
    `Changed: ${entry}`,
    `Removed: ${entry}`,
    `Wave 1: ${label}`,
  ]);
  // The limits count characters, so an emoji is one.
  assert.equal(renderInput({ summary: { goal: "😀".repeat(240), waves: ["a"] } }).res.status, 0);
  assert.equal(renderInput({ summary: { goal: "😀".repeat(241), waves: ["a"] } }).res.status, 2);
});

test("parse returns the summary block inside waves, and parse then render is byte-equal for an ungrouped and a grouped plan", () => {
  const text = rendered({ summary: SUMMARY, waves: TWO_WAVES });
  const parsed = planRoundTrip(text);
  assert.equal(
    parsed.waves,
    "Goal: Add a CSV export\nAdded: export.js, csv-writer.js\nChanged: cli.js\nRemoved: legacy-export.js\nWave 1: Writer\nWave 2: Wire it up\n\n- Wave 1: #A\n- Wave 2: #B\n",
  );
  const goalOnly = planRoundTrip(rendered({ summary: { goal: "Just this" }, waves: "" }));
  assert.equal(goalOnly.waves, "Goal: Just this\n");

  const second = { goal: "Show it", waves: ["Screen", "Polish"] };
  const repos = [{ ...REPOS[0], summary: { ...SUMMARY, waves: ["Only"] } }, { ...REPOS[1], summary: second }];
  const groupedParsed = planRoundTrip(rendered({ ...GROUPED, repos }));
  assert.equal(groupedParsed.waves, "");
  assert.equal(
    groupedParsed.repos[1].waves,
    "Goal: Show it\nWave 1: Screen\nWave 2: Polish\n\n- Wave 1: #B\n- Wave 2: #C, #E\n",
  );
  assert.equal(groupedParsed.repos[0].waves.startsWith("Goal: Add a CSV export\n"), true);
});
