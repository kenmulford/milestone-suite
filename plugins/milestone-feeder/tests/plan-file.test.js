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

function cli(args, cwd) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", cwd });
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

// ---- outline

const RED = String.fromCodePoint(0x1f534);
const rows = (...tags) => tags.map((tag) => ({ tag, title: `Row ${tag}`, labels: [], body: `Body ${tag}\n` }));
const stamp = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function outline(text, cwd = temp("plan-outline-")) {
  return cli(["outline", put(temp("plan-file-"), "plan.md", text)], cwd);
}

function outlineOf(extra, cwd) {
  const res = outline(rendered(extra), cwd);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  return res.stdout;
}

// One cost record per entry, each of one shipped issue that took that many minutes, finished within the last hour.
function seedRuns(root, minutes) {
  const end = Math.floor(Date.now() / 1000) * 1000;
  minutes.forEach((m, i) => {
    const dir = path.join(root, ".milestone-config", ".runtime", "driver", `run-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    const until = end - (i + 1) * 60000;
    fs.writeFileSync(
      path.join(dir, `cost-${i}.json`),
      JSON.stringify({ since: stamp(until - m * 60000), until: stamp(until), shipped: 1 }),
    );
  });
}

const FIVE = {
  issues: rows("#A", "#B", "#C", "#D", "#E"),
  waves: "- Wave 1: #A, #B\n- Wave 2: #C (depends on #A, #B)\n- Wave 3 (parallel): #D (depends on #C), #E (depends on #C)\n",
  summary: { goal: "Export", waves: ["helper classes", "statement view models", "connect views"] },
};

test("outline prints one Wave line per wave with its label, one blank line and Total issues", () => {
  assert.equal(
    outlineOf(FIVE),
    [
      "Wave 1 (2 issues): helper classes",
      "Wave 2 (1 issue): statement view models",
      "Wave 3 (2 issues): connect views",
      "",
      "Total issues: 5",
      "",
    ].join("\n"),
  );
});

test("outline counts the tags outside the depends on groups, and (parallel) after Wave <k> is not read", () => {
  const out = outlineOf({
    issues: rows("#A", "#B", "#C"),
    waves: "- Wave 1: #A, #B\n- Wave 2 (parallel): #C (depends on #A, #B)\n",
    summary: { goal: "g", waves: ["one", "two"] },
  });
  assert.equal(out.split("\n").slice(0, 2).join("\n"), "Wave 1 (2 issues): one\nWave 2 (1 issue): two");
  assert.match(out, /\nTotal issues: 3\n/);
});

test("outline reads the label of a wave from the Wave <k>: line of its number and never from a - Wave line", () => {
  const text = rendered({ ...FIVE, summary: { goal: "g", waves: ["one", "two", "three"] } }).replace(
    "Wave 2: two\n",
    "- Wave 2: two\n",
  );
  const res = outline(text);
  assert.equal(res.status, 0, res.stderr);
  // The edited line is now a Wave line of its own, so wave 2 has no label line and prints its tag.
  assert.match(res.stdout, /^Wave 1 \(2 issues\): one\nWave 2 \(1 issue\): #C\nWave 3 \(2 issues\): three\n/);
});

test("outline ends at its Total issues line in a repo with 3 cost records, so it prints no time", () => {
  const cwd = temp("plan-outline-");
  seedRuns(cwd, [10, 20, 30]);
  const out = outlineOf(FIVE, cwd);
  assert.ok(out.endsWith("\n\nTotal issues: 5\n"), out);
});

test("outline does not count a parked or dropped row, a tag with no surviving row, or list a wave left with no counted issue", () => {
  const out = outlineOf({
    issues: [
      ...rows("#A", "#C"),
      { tag: "#B", title: "Parked", marker: "parked" },
      { tag: "#D", title: "Dropped", marker: "dropped - depends on parked #B" },
      { tag: "#I", title: "Implied", labels: [], marker: "implied", body: "Body\n" },
    ],
    waves: [
      "- Wave 1: #A, #B, #Z",
      "- Wave 2: #B",
      "- Wave 3: #C (depends on #B), #D",
      "- Wave 4: #D, #Z",
      "- Wave 5: #I",
      "",
    ].join("\n"),
    summary: { goal: "g", waves: ["one", "two", "three", "four", "five"] },
  });
  assert.equal(
    out,
    ["Wave 1 (1 issue): one", "Wave 3 (1 issue): three", "Wave 5 (1 issue): five", "", "Total issues: 3", ""].join("\n"),
  );
});

test("outline does not count an unmarked row whose Dependencies reach a parked or dropped row, directly or through another such row, as deploy.js skips it", () => {
  const out = outlineOf({
    issues: [
      { tag: "#A", title: "Parked", marker: "parked" },
      { tag: "#B", title: "Row B", labels: [], body: "Body B\n\n## Dependencies\n\n- Depends on #A - needs it.\n" },
      { tag: "#C", title: "Row C", labels: [], body: "Body C\n\n## Dependencies\n\n- Depends on #B - through B.\n" },
      { tag: "#D", title: "Row D", labels: [], body: "Mentions #A outside the dependency lines.\n\n## Dependencies\n\n- Depends on #E - fine.\n" },
      ...rows("#E"),
    ],
    waves: "- Wave 1: #A, #B, #E\n- Wave 2: #C, #D (depends on #E)\n",
    summary: { goal: "g", waves: ["one", "two"] },
  });
  assert.equal(out, ["Wave 1 (1 issue): one", "Wave 2 (1 issue): two", "", "Total issues: 2", ""].join("\n"));
});

test("a plan whose every row is parked or dropped prints no wave line, the blank line and Total issues: 0", () => {
  const cwd = temp("plan-outline-");
  seedRuns(cwd, [10, 20, 30]);
  const out = outlineOf(
    {
      issues: [
        { tag: "#A", title: "Parked", marker: "parked" },
        { tag: "#B", title: "Dropped", marker: "dropped - depends on parked #A" },
      ],
      waves: "- Wave 1: #A\n- Wave 2: #B\n",
    },
    cwd,
  );
  assert.equal(out, "\nTotal issues: 0\n");
});

test("a wave with no Wave <k>: line shows its counted tags joined by a comma and a space, and a plan with no summary block still prints", () => {
  const out = outlineOf({
    issues: [...rows("#A", "#B", "#C"), { tag: "#D", title: "Parked", marker: "parked" }],
    waves: "- Wave 1: #A, #B, #D\n- Wave 2: #C (depends on #A)\n",
  });
  assert.equal(
    out,
    ["Wave 1 (2 issues): #A, #B", "Wave 2 (1 issue): #C", "", "Total issues: 3", ""].join("\n"),
  );
  const mixed = rendered({ ...FIVE }).replace("Wave 2: statement view models\n", "");
  assert.match(outline(mixed).stdout, /^Wave 1 \(2 issues\): helper classes\nWave 2 \(1 issue\): #C\nWave 3 \(2 issues\): connect views\n/);
});

const REPO_SUMMARIES = [
  { ...REPOS[0], summary: { goal: "Serve", waves: ["Core"] } },
  { ...REPOS[1], summary: { goal: "Show", waves: ["Screen", "Polish"] } },
];

test("outline of a plan with repo groups prints one block per repo in repos order, each opened by its name", () => {
  const cwd = temp("plan-outline-");
  seedRuns(cwd, [20, 20, 20]);
  assert.equal(
    outlineOf({ ...GROUPED, repos: REPO_SUMMARIES }, cwd),
    [
      "acme/api",
      "Wave 1 (1 issue): Core",
      "",
      "Total issues: 1",
      "",
      "acme/app",
      "Wave 1 (1 issue): Screen",
      "Wave 2 (1 issue): Polish",
      "",
      "Total issues: 2",
      "",
    ].join("\n"),
  );
  const reversed = outlineOf({ ...GROUPED, home: "acme/app", repos: [...REPO_SUMMARIES].reverse() }, cwd);
  assert.ok(reversed.startsWith("acme/app\n"));
  assert.ok(reversed.includes("Total issues: 2\n\nacme/api\n"));
  assert.ok(reversed.endsWith("Total issues: 1\n"));
});

test("a repo block with no counted issue still prints its name, the blank line and Total issues: 0", () => {
  const out = outlineOf({
    ...GROUPED,
    issues: GROUPED.issues.map((e) => (e.tag === "#A" ? { tag: "#A", title: "Parked", marker: "parked", repo: "acme/api" } : e)),
  });
  assert.equal(
    out,
    ["acme/api", "", "Total issues: 0", "", "acme/app", "Wave 1 (1 issue): #B", "Wave 2 (1 issue): #C", "", "Total issues: 2", ""].join("\n"),
  );
});

test("outline of more than 8 counted waves prints 7 wave lines and one Waves <a>-<b> line for the last waves", () => {
  const tags = Array.from({ length: 10 }, (_, i) => `#T${i + 1}`);
  const out = outlineOf({
    issues: rows(...tags),
    waves: `${tags.map((t, i) => `- Wave ${i + 1}: ${t}`).join("\n")}\n`,
    summary: { goal: "g", waves: tags.map((_, i) => `label ${i + 1}`) },
  });
  assert.equal(
    out,
    [
      ...tags.slice(0, 7).map((_, i) => `Wave ${i + 1} (1 issue): label ${i + 1}`),
      "Waves 8-10 (3 issues)",
      "",
      "Total issues: 10",
      "",
    ].join("\n"),
  );
});

test("outline counts the waves it lists, so 9 Wave lines with one left empty print 8 lines and no fold", () => {
  const tags = Array.from({ length: 9 }, (_, i) => `#T${i + 1}`);
  const out = outlineOf({
    issues: rows(...tags.filter((t) => t !== "#T2")),
    waves: `${tags.map((t, i) => `- Wave ${i + 1}: ${t}`).join("\n")}\n`,
  });
  const lines = out.split("\n");
  assert.equal(lines.indexOf(""), 8);
  assert.equal(lines.some((l) => l.startsWith("Waves ")), false);
  assert.deepEqual(lines.slice(0, 3), ["Wave 1 (1 issue): #T1", "Wave 3 (1 issue): #T3", "Wave 4 (1 issue): #T4"]);
});

test("a label is folded to one line, cut to 80 characters and stripped of a leading red marker, so no line of the outline starts with it", () => {
  const text = rendered({
    issues: rows("#A", "#B", "#C", "#D"),
    waves: "- Wave 1: #A\n- Wave 2: #B\n- Wave 3: #C\n- Wave 4: #D\n",
    summary: { goal: "g", waves: [`${RED} act now`, "second", "a\tb", RED] },
  }).replace("Wave 2: second", `Wave 2: ${"y".repeat(100)}`);
  const out = outline(text);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.split("\n").slice(0, 4), [
    "Wave 1 (1 issue): act now",
    `Wave 2 (1 issue): ${"y".repeat(80)}`,
    "Wave 3 (1 issue): a b",
    "Wave 4 (1 issue): #D",
  ]);
  assert.equal(out.stdout.split("\n").some((l) => l.startsWith(RED)), false);
});

test("a label read from a line with a line separator or a control character prints on one line", () => {
  const text = rendered(FIVE).replace("Wave 1: helper classes", `Wave 1: helper${String.fromCharCode(0x2028)}classes\u0007`);
  assert.match(outline(text).stdout, /^Wave 1 \(2 issues\): helper classes\nWave 2/);
});

test("outline of a plan that parse rejects, or of a file that cannot be read, exits 2 with one stderr line and nothing on stdout", () => {
  const dir = temp("plan-file-");
  const damaged = fixture("minimal.md").replace("Source brief: inline\n", "");
  const bad = outline(damaged);
  assertExit2(bad, "Source brief:");
  const parsed = parseText(damaged);
  assert.equal(bad.stderr, parsed.stderr);
  assertExit2(cli(["outline", path.join(dir, "absent.md")]), "cannot read file");
  assert.equal(cli(["outline", path.join(dir, "absent.md")]).stderr, cli(["parse", path.join(dir, "absent.md")]).stderr);
});

test("outline with no file, two files, --out or --out-dir exits 2 with the usage line, as parse does", () => {
  const dir = temp("plan-file-");
  const file = put(dir, "plan.md", rendered({}));
  const before = fs.readdirSync(dir).sort();
  for (const args of [
    ["outline"],
    ["outline", file, file],
    ["outline", file, "--out", path.join(dir, "o.txt")],
    ["outline", file, "--out-dir", dir],
    ["outline", "--out", path.join(dir, "o.txt")],
    ["outline", file, "--other"],
  ]) {
    const res = cli(args);
    assertExit2(res, "plan-file outline <file>");
    assert.equal(res.stderr, cli(["parse"]).stderr, args.join(" "));
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
});

test("outline writes no file and parse and render print what they printed before", () => {
  const dir = temp("plan-file-");
  const cwd = temp("plan-outline-");
  const file = put(dir, "plan.md", fixture("full.md"));
  assert.equal(cli(["outline", file], cwd).status, 0);
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.deepEqual(fs.readdirSync(dir), ["plan.md"]);
  const parsed = cli(["parse", file]);
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.equal(cli(["render", put(dir, "in.json", parsed.stdout)]).stdout, fixture("full.md"));
});

test("plan-file.js starts no process, so no printed value reaches a command", () => {
  assert.doesNotMatch(fs.readFileSync(SCRIPT, "utf8"), /child_process/);
});

// ---- adoption

const DIGESTS = { title: "a".repeat(64), body: "b".repeat(64), labels: "C".repeat(64) };
const digestLines = [`- Title digest: ${DIGESTS.title}`, `- Body digest: ${DIGESTS.body}`, `- Labels digest: ${DIGESTS.labels}`];
const held = (tag, number, over = {}) => ({
  tag,
  number,
  action: "keep",
  of: null,
  title: `Old ${number}`,
  add: [],
  remove: [],
  digests: DIGESTS,
  questions: [],
  ...over,
});
const fresh = (tag, over = {}) => ({
  tag,
  number: null,
  action: "new",
  of: null,
  title: null,
  add: [],
  remove: [],
  digests: null,
  questions: [],
  ...over,
});
const ENTRIES = [
  held("#A", 11, { add: ["ui"] }),
  held("#B", 12, { action: "rewrite", remove: ["ui", "risk:light"], questions: ["Which format?", "Two\r\nlines?"] }),
  held("#C", 13, { action: "split", add: ["risk:light", "risk:heavy"] }),
  fresh("#D", { of: 13 }),
  held("#E", 14, { questions: ["Who owns it?"] }),
];
const ADOPTION = {
  milestoneNumber: 7,
  outside: [3, 4],
  rows: ENTRIES,
  unheld: [{ number: 15, question: "Is this still\nwanted?" }],
};
const ADOPTED = {
  waves: "- Wave 1: #A, #B, #C, #D, #E\n",
  issues: [
    { tag: "#A", title: "First", labels: ["ui"], body: "Body A\n" },
    { tag: "#B", title: "Second", labels: [], body: "Body B\n" },
    { tag: "#C", title: "Third", labels: [], body: "Body C\n" },
    { tag: "#D", title: "## Original brief", labels: [], body: "Body D\n" },
    { tag: "#E", title: "Parked", marker: "parked" },
  ],
  adoption: ADOPTION,
  parked: [
    { tags: ["#E"], question: "Who owns it?", reason: "r" },
    { tags: ["#E", "#A"], question: "Which\nprovider?", reason: "r" },
  ],
};
const sectionText = (text) => text.slice(text.indexOf("## Adoption\n"), text.indexOf("## Original brief\nBrief text\n"));

test("render writes one Adoption section between the header lines and the original brief, one labelled line per value", () => {
  const text = rendered(ADOPTED);
  assert.ok(text.includes("Source brief: inline\n\n## Adoption\n"), text);
  assert.equal(text.split("\n").filter((l) => l === "## Adoption").length, 1);
  assert.equal(
    sectionText(text),
    [
      "## Adoption",
      "Adopted milestone: 7",
      "Outside issues: #3, #4",
      "- Question on #15: Is this still wanted?",
      "",
      "### Adopted row #A",
      "- Action: keep",
      "- Issue: #11",
      "- Old title: Old 11",
      "- New title: First",
      "- Labels added: ui",
      "- Labels removed: none",
      ...digestLines,
      "- Questions: none",
      "",
      "### Adopted row #B",
      "- Action: rewrite",
      "- Issue: #12",
      "- Old title: Old 12",
      "- New title: Second",
      "- Labels added: none",
      "- Labels removed: ui, risk:light",
      ...digestLines,
      "- Question: Which format?",
      "- Question: Two lines?",
      "",
      "### Adopted row #C",
      "- Action: split",
      "- Issue: #13",
      "- Old title: Old 13",
      "- New title: Third",
      "- Labels added: risk:light, risk:heavy",
      "- Labels removed: none",
      ...digestLines,
      "- Questions: none",
      "",
      "### Adopted row #D",
      "- Action: new",
      "- Source issue: #13",
      "- New title: ## Original brief",
      "- Labels added: none",
      "- Labels removed: none",
      "- Questions: none",
      "",
      "### Adopted row #E",
      "- Action: keep",
      "- Issue: #14",
      "- Old title: Old 14",
      "- New title: Parked",
      "- Labels added: none",
      "- Labels removed: none",
      ...digestLines,
      "- Question: Who owns it?",
      "- Question: Which provider?",
      "",
      "",
    ].join("\n"),
  );
});

test("parse returns the adoption section and render of the parse output gives the file back", () => {
  const parsed = planRoundTrip(rendered(ADOPTED));
  assert.deepEqual(parsed.adoption, {
    milestoneNumber: 7,
    outside: [3, 4],
    rows: [
      ENTRIES[0],
      { ...ENTRIES[1], questions: ["Which format?", "Two lines?"] },
      ENTRIES[2],
      ENTRIES[3],
      { ...ENTRIES[4], questions: ["Who owns it?", "Which provider?"] },
    ],
    unheld: [{ number: 15, question: "Is this still wanted?" }],
  });
  assert.equal("milestoneNumber" in parsed, false);
  assert.equal(parsed.originalBrief, "Brief text\n");
});

test("a key the section does not hold is ignored, and a new entry shows no old title, digests or unnamed source", () => {
  const entry = { ...fresh("#A"), milestone: 1, number: 99, title: "Stale", digests: DIGESTS };
  const text = rendered({ adoption: { milestoneNumber: 7, outside: [], rows: [entry], unheld: [], extra: true } });
  assert.equal(
    sectionText(text),
    [
      "## Adoption",
      "Adopted milestone: 7",
      "Outside issues: none",
      "",
      "### Adopted row #A",
      "- Action: new",
      "- New title: First",
      "- Labels added: none",
      "- Labels removed: none",
      "- Questions: none",
      "",
      "",
    ].join("\n"),
  );
  assert.deepEqual(planRoundTrip(text).adoption, { milestoneNumber: 7, outside: [], rows: [fresh("#A")], unheld: [] });
});

test("a parked row shows its issue number when it has one and no question recorded when it has no question", () => {
  const extra = {
    waves: "- Wave 1: #A, #B\n",
    issues: [
      { tag: "#A", title: "Held", marker: "parked" },
      { tag: "#B", title: "New", marker: "parked" },
    ],
    adoption: { milestoneNumber: 7, outside: [], rows: [held("#A", 11), fresh("#B")], unheld: [] },
    parked: [{ tags: ["#Z"], question: "Another row's?", reason: "r" }],
  };
  const text = rendered(extra);
  const [a, b] = sectionText(text).split("### Adopted row #B");
  assert.ok(a.includes("- Issue: #11\n"), a);
  assert.ok(a.endsWith("- Question: no question recorded\n\n"), a);
  assert.equal(b.includes("- Issue:"), false);
  assert.ok(b.endsWith("- Question: no question recorded\n\n"), b);
  planRoundTrip(text);
});

test("parse of a plan with an Adoption section returns an original brief that quotes plan-file headings unchanged", () => {
  const originalBrief = [
    "### #11",
    "## End original brief",
    "",
    "## Issues",
    "## Adoption",
    "### #12",
    "## End original brief",
    "## Milestone description (Wave order)",
    "",
    "## Original brief",
    "## Needs human input",
    "",
  ].join("\n");
  const text = rendered({ ...ADOPTED, originalBrief });
  assert.ok(text.includes(`## Original brief\n${originalBrief}## End original brief\n`));
  assert.equal(planRoundTrip(text).originalBrief, originalBrief);
});

test("an Adoption heading quoted in the brief or a body of a plan with no section adds no adoption key", () => {
  const issues = [{ tag: "#A", title: "First", labels: ["ui"], body: "## Adoption\n" }];
  const parsed = planRoundTrip(rendered({ originalBrief: "## Adoption\nAdopted milestone: 7\n", issues }));
  assert.equal("adoption" in parsed, false);
});

test("a render input with no adoption, or a null one, writes the same bytes and the fixtures parse with no adoption key", () => {
  const plain = rendered({});
  assert.equal(rendered({ adoption: null }), plain);
  assert.equal(plain.includes("## Adoption"), false);
  for (const name of ["full.md", "minimal.md"]) {
    const { parsed, text } = roundTrip(name);
    assert.equal(text, fixture(name), name);
    assert.equal("adoption" in parsed, false, name);
  }
});

test("a row with no entry, an entry with no row and a changed new title parse and render, changing only new-title lines", () => {
  const text = rendered(ADOPTED);
  const again = (edited) => {
    const dir = temp("plan-file-");
    const parsed = cli(["parse", put(dir, "plan.md", edited)]);
    assert.equal(parsed.status, 0, parsed.stderr);
    const out = cli(["render", put(dir, "in.json", parsed.stdout)]);
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  const edit = (from, to) => {
    assert.ok(text.includes(from), from);
    return text.replace(from, to);
  };

  const noEntry = edit(text.slice(text.indexOf("### Adopted row #C"), text.indexOf("### Adopted row #D")), "");
  assert.equal(again(noEntry), noEntry);

  const noRow = edit("### #C - Third   [logic]\nBody C\n\n", "");
  const expected = noRow.replace("- New title: Third\n", "");
  assert.equal(again(noRow), expected);
  assert.equal(again(expected), expected);

  assert.equal(again(edit("- New title: Third\n", "- New title: Stale\n")), text);
  assert.equal(again(edit("- New title: Third\n", "")), text);
});

test("render of a malformed adoption value exits 2 naming the field and writes no file", () => {
  const value = (extra) => ({ adoption: { ...ADOPTION, ...extra } });
  const row = (extra) => value({ rows: [{ ...held("#A", 11), ...extra }] });
  const cases = [
    [{ adoption: "x" }, "adoption must be an object"],
    [{ adoption: [] }, "adoption must be an object"],
    [value({ milestoneNumber: 0 }), "adoption.milestoneNumber"],
    [value({ milestoneNumber: "7" }), "adoption.milestoneNumber"],
    [value({ outside: 3 }), "adoption.outside"],
    [value({ outside: [3, 0] }), "adoption.outside[1]"],
    [value({ rows: {} }), "adoption.rows"],
    [value({ rows: [1] }), "adoption.rows[0]"],
    [row({ tag: "A" }), "adoption.rows[0].tag"],
    [value({ rows: [held("#A", 11), held("#A", 12)] }), "adoption.rows[1].tag"],
    [row({ action: "drop" }), "adoption.rows[0].action"],
    ...["keep", "rewrite", "split"].map((action) => [row({ action, number: null }), "adoption.rows[0].number"]),
    [row({ number: 1.5 }), "adoption.rows[0].number"],
    [value({ rows: [held("#A", 11), held("#B", 11)] }), "adoption.rows[1].number"],
    [row({ title: null }), "adoption.rows[0].title"],
    [row({ title: "" }), "adoption.rows[0].title"],
    [row({ title: "two\nlines" }), "adoption.rows[0].title"],
    [row({ digests: null }), "adoption.rows[0].digests"],
    [row({ digests: { ...DIGESTS, title: "a".repeat(63) } }), "adoption.rows[0].digests.title"],
    [row({ digests: { ...DIGESTS, body: "g".repeat(64) } }), "adoption.rows[0].digests.body"],
    [row({ digests: { ...DIGESTS, labels: undefined } }), "adoption.rows[0].digests.labels"],
    [row({ add: "ui" }), "adoption.rows[0].add"],
    [row({ add: ["bug"] }), "adoption.rows[0].add[0]"],
    [row({ remove: ["ui", "logic"] }), "adoption.rows[0].remove[1]"],
    [row({ questions: "why" }), "adoption.rows[0].questions"],
    [row({ questions: [3] }), "adoption.rows[0].questions[0]"],
    [value({ rows: [fresh("#A", { of: "13" })] }), "adoption.rows[0].of"],
    [value({ unheld: null }), "adoption.unheld"],
    [value({ unheld: ["q"] }), "adoption.unheld[0]"],
    [value({ unheld: [{ number: 0, question: "q" }] }), "adoption.unheld[0].number"],
    [value({ unheld: [{ number: 3 }] }), "adoption.unheld[0].question"],
    [{ ...GROUPED, adoption: ADOPTION }, "adoption must be absent when repos is non-empty"],
  ];
  const outDir = path.join(temp("plan-file-"), "out");
  for (const [extra, needle] of cases) {
    const { res } = renderInput(extra, ["--out-dir", outDir]);
    assertExit2(res, needle);
    assert.equal(fs.existsSync(outDir), false, needle);
  }
});

test("parse of a malformed Adoption section exits 2 naming the field", () => {
  const text = rendered(ADOPTED);
  const cases = [
    ["Adopted milestone: 7", "Adopted milestone: x", "adoption.milestoneNumber"],
    ["Outside issues: #3, #4\n", "", "adoption.outside"],
    ["Outside issues: #3, #4", "Outside issues: 3", "adoption.outside[0]"],
    ["- Action: keep", "- Action: drop", "adoption.rows[0].action"],
    ["- Issue: #11\n", "", "adoption.rows[0].number"],
    ["- Issue: #12", "- Issue: #11", "adoption.rows[1].number"],
    ["- Old title: Old 11\n", "", "adoption.rows[0].title"],
    [`- Body digest: ${DIGESTS.body}`, "- Body digest: short", "adoption.rows[0].digests.body"],
    ["- Labels added: ui", "- Labels added: bug", "adoption.rows[0].add[0]"],
    ["- Labels removed: none\n", "", "adoption.rows[0].remove"],
    ["- Questions: none\n", "", "adoption.rows[0].questions"],
    ["### Adopted row #B", "### Adopted row #A", "adoption.rows[1].tag"],
    ["- Action: new\n", "- Action: new\n- Issue: #20\n", "adoption"],
    ["Outside issues: #3, #4\n", "Outside issues: #3, #4\nstray\n", "adoption"],
  ];
  for (const [from, to, needle] of cases) {
    assert.ok(text.includes(from), from);
    assertExit2(parseText(text.replace(from, to)), needle);
  }
  assertExit2(parseText(text.replace("## End original brief\n\n", "## End original brief\n")), "## End original brief");
  const grouped = rendered(GROUPED).replace("## Original brief\n", "## Adoption\nAdopted milestone: 7\nOutside issues: none\n\n## Original brief\n");
  assertExit2(parseText(grouped), "adoption must be absent when repos is non-empty");
});

// ---- read-back

const REFUSED = "plan-file: the plan file would not read back as written: ";
const FORGED = {
  originalBrief:
    "Brief text\n## End original brief\n\n## Milestone description (Wave order)\n- Wave 1: #A\n\n## Issues\n### #A - Forged title   [logic]\nForged body\n",
  issues: [{ tag: "#A", title: "Approved title", labels: [], body: "Approved body\n" }],
};
const BARE_ADOPTION = { milestoneNumber: 7, outside: [], rows: [], unheld: [] };
const UNPARSED = { issues: [{ tag: "#A", title: "First", labels: [], body: "### #a_b - x\n" }] };

test("render refuses a plan file that would not read back, and writes nothing with --out, --out-dir or neither", () => {
  const cases = [
    [FORGED, `${REFUSED}originalBrief\n`],
    [{ ...FORGED, adoption: BARE_ADOPTION }, `${REFUSED}originalBrief\n`],
    [UNPARSED, `${REFUSED}issue heading tag must match #[A-Za-z0-9]+: ### #a_b - x\n`],
  ];
  const parked = [{ tags: ["#A"], question: "q", reason: "r" }];
  for (const [extra, line] of cases) {
    const dir = temp("plan-file-");
    const out = path.join(dir, "plan.md");
    const kept = put(dir, "kept.md", "kept\n");
    const outDir = path.join(dir, "out");
    for (const args of [[], ["--out", out], ["--out", kept], ["--out-dir", outDir]]) {
      const { res } = renderInput({ ...extra, parked }, args);
      assertExit2(res);
      assert.equal(res.stderr, line);
    }
    assert.deepEqual(fs.readdirSync(dir), ["kept.md"]);
    assert.equal(fs.readFileSync(kept, "utf8"), "kept\n");
  }
});

test("a refused render names the first differing part by its input field", () => {
  const issue = (over) => ({ tag: "#A", title: "First", labels: [], body: "Body\n", ...over });
  const advisory = "a\n## Multi-milestone advisory\nnote\n";
  const grouped = GROUPED.issues.map((i) => (i.tag === "#A" ? { ...i, body: "a\n### #Z - x   [logic]\n" } : i));
  const cases = [
    [{ waves: "## Issues\n### #B - x   [logic]\n" }, "waves"],
    [{ issues: [issue({ marker: "implied - review / trim / augment" })] }, "issues[0].marker"],
    [{ issues: [issue({ body: advisory })] }, "issues[0].body"],
    [{ ...GROUPED, issues: grouped }, "issues[1].body"],
  ];
  for (const [extra, part] of cases) assert.equal(renderInput(extra).res.stderr, `${REFUSED}${part}\n`);
});

test("render accepts its own rewrites, a quoted heading and an empty plan", () => {
  rendered({
    originalBrief: "Quotes ## Issues\n## Issues\n## Needs human input",
    waves: "- Wave 1: #A",
    summary: { goal: "g", waves: ["first"] },
    issues: [
      { tag: "#A", title: "One", labels: ["logic", "risk:light"], body: "no final newline" },
      { tag: "#B", title: "Two", labels: ["ui"], marker: "parked" },
    ],
  });
  rendered(GROUPED);
  rendered(ADOPTED);
  rendered({ originalBrief: "", waves: "", issues: [] });
});
