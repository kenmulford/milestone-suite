"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");

const PLUGIN = path.resolve(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "scripts", "check-issue-body.js");
const KEPT = path.join(__dirname, "fixtures", "check-issue-body");
const ADDED = path.join(__dirname, "fixtures", "check-issue-body-added");
const ADDED_NAMES = [
  "pass-vocabulary-skips",
  "fail-vocabulary-authored-beside-invariant",
  "fail-citation-dotdot",
  "fail-citation-absolute",
  "pass-citation-heading",
  "fail-citation-heading-missing",
  "fail-citation-heading-fenced",
  "fail-ui-platform-source",
  "pass-ui-platform-source-none-found",
  "fail-ui-controls-missing",
  "pass-ui-controls-none",
  "fail-ui-controls-not-in-criteria",
  "fail-ui-controls-not-in-set",
  "pass-ui-controls-in-set",
  "pass-ui-controls-no-control-column",
  "err-bad-surface",
  "fail-ui-platform-source-bare",
  "fail-ui-lines-in-fence",
  "pass-crlf-bom-body",
  "err-flag-repeated",
  "err-flag-before-positionals",
  "err-invariants-invalid-json",
  "fail-sites-subset-js",
  "pass-hand-checks-section",
];

const tmp = tempPool();

// On Windows a path in a message holds backslashes where the fixture holds slashes.
const fold = (s) => (process.platform === "win32" ? s.replace(/\\/g, "/") : s);

// Lines split on LF with each CR removed and no empty line after a final LF.
function fileLines(file) {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map((l) => l.replace(/\r/g, ""));
}

const expand = (lines, dir) =>
  lines
    .map((l) => `${dir === null ? l : l.split("{dir}").join(dir)}\n`)
    .join("");

function runFixture(dir) {
  const args = fileLines(path.join(dir, "args")).map((l) =>
    l.split("{dir}").join(dir),
  );
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
  });
  return {
    run,
    want: {
      status: Number(fileLines(path.join(dir, "expected.exit"))[0]),
      out: fold(expand(fileLines(path.join(dir, "expected.out")), null)),
      err: fold(expand(fileLines(path.join(dir, "expected.err")), dir)),
    },
  };
}

function folders(root) {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

for (const [label, root] of [
  ["kept", KEPT],
  ["added", ADDED],
]) {
  for (const name of folders(root)) {
    test(`fixture ${label}/${name}`, () => {
      const { run, want } = runFixture(path.join(root, name));
      assert.equal(run.error, undefined);
      assert.deepEqual(
        { status: run.status, out: fold(run.stdout), err: fold(run.stderr) },
        { status: want.status, out: want.out, err: want.err },
      );
    });
  }
}

test("a ui body whose Platform source and Controls lines use a * bullet fails both as missing", () => {
  const dir = tmp("cib-star-");
  fs.writeFileSync(
    path.join(dir, "body.md"),
    "## Acceptance criteria\n\n- [ ] Rows load.\n* Platform source: the framework list page\n* Controls: none\n",
  );
  fs.writeFileSync(path.join(dir, "sections.txt"), "");
  const run = spawnSync(
    process.execPath,
    [
      SCRIPT,
      path.join(dir, "body.md"),
      dir,
      "--sections",
      path.join(dir, "sections.txt"),
      "--surface",
      "ui",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.deepEqual(run.stdout.split("\n").filter(Boolean).sort(), [
    'controls: expected a "- " bullet, found "* " on line 5',
    'controls: expected a "Controls:" line, found none',
    'platform source: expected a "- " bullet, found "* " on line 4',
    'platform source: expected a "Platform source:" line, found none',
  ]);
});

test("a * bullet in front of an Edits line is a finding, not a skipped check", () => {
  const dir = tmp("cib-star-edits-");
  fs.writeFileSync(
    path.join(dir, "body.md"),
    "## Acceptance criteria\n\n- [ ] Rows load.\n\n## Design\n\n* Edits: none\n",
  );
  fs.writeFileSync(path.join(dir, "sections.txt"), "");
  const run = spawnSync(
    process.execPath,
    [
      SCRIPT,
      path.join(dir, "body.md"),
      dir,
      "--sections",
      path.join(dir, "sections.txt"),
    ],
    {
      encoding: "utf8",
    },
  );
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.deepEqual(run.stdout.split("\n").filter(Boolean), [
    'Edits: expected a "- " bullet, found "* " on line 7',
  ]);
});

test("a * bullet in front of a Depends on line is a finding with its line", () => {
  const dir = tmp("cib-star-depends-");
  fs.writeFileSync(
    path.join(dir, "body.md"),
    "## Acceptance criteria\n\n- [ ] Rows load.\n\n## Dependencies\n\n* Depends on #3\n",
  );
  fs.writeFileSync(path.join(dir, "sections.txt"), "");
  const run = spawnSync(
    process.execPath,
    [
      SCRIPT,
      path.join(dir, "body.md"),
      dir,
      "--sections",
      path.join(dir, "sections.txt"),
    ],
    {
      encoding: "utf8",
    },
  );
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.deepEqual(run.stdout.split("\n").filter(Boolean), [
    'edges: expected a "- " bullet, found "* " on line 7',
  ]);
});

test("the added folder holds every named fixture", () => {
  const have = folders(ADDED);
  assert.deepEqual(
    ADDED_NAMES.filter((n) => !have.includes(n)),
    [],
  );
});

test("the default sections file is the four headings of contracts/issue-body.json", () => {
  const { headings } = JSON.parse(
    fs.readFileSync(path.join(PLUGIN, "contracts", "issue-body.json"), "utf8"),
  );
  assert.equal(
    fs.readFileSync(
      path.join(PLUGIN, "scripts", "issue-body-sections.txt"),
      "utf8",
    ),
    `${headings.join("\n")}\n`,
  );
});

function runIn(root, body, extra = []) {
  const bodyFile = path.join(root, "body.md");
  fs.writeFileSync(bodyFile, body);
  const run = spawnSync(
    process.execPath,
    [
      SCRIPT,
      bodyFile,
      root,
      "--sections",
      path.join(root, "none.txt"),
      ...extra,
    ],
    {
      encoding: "utf8",
    },
  );
  return { status: run.status, out: run.stdout, err: run.stderr };
}

const NO_LINK = {
  skip:
    process.platform === "win32" &&
    "creating a symlink needs a privilege on Windows",
};

test("a cited file reached through a link is never read", NO_LINK, () => {
  const root = tmp("cib-link-");
  fs.writeFileSync(path.join(root, "none.txt"), "");
  const outside = tmp("cib-outside-");
  fs.writeFileSync(path.join(outside, "real.md"), "## Heading\nalpha\n");
  fs.symlinkSync(path.join(outside, "real.md"), path.join(root, "file.md"));
  fs.symlinkSync(outside, path.join(root, "dir"));
  const got = runIn(root, "`file.md#Heading` `dir/real.md (alpha)`\n");
  assert.deepEqual(got, {
    status: 1,
    out: [
      'citation: expected a heading "Heading" in file.md, found 0 (no readable file)',
      'citation: expected 1 line matching "alpha" in dir/real.md, found 0 (no readable file)',
      "",
    ].join("\n"),
    err: "",
  });
});

test(
  "the sites stage skips a link and finds a file in a nested folder by its relative path",
  NO_LINK,
  () => {
    const root = tmp("cib-sites-");
    fs.writeFileSync(path.join(root, "none.txt"), "");
    const outside = tmp("cib-outside-");
    fs.writeFileSync(path.join(outside, "x.txt"), "needle\n");
    fs.mkdirSync(path.join(root, "src", "deep"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "deep", "n.txt"), "a needle\n");
    fs.symlinkSync(
      path.join(outside, "x.txt"),
      path.join(root, "src", "link.txt"),
    );
    fs.symlinkSync(outside, path.join(root, "src", "linkdir"));
    const got = runIn(root, "- Sites searched: `grep -rnE 'needle' src`\n");
    assert.deepEqual(got, {
      status: 1,
      out: 'sites searched: expected "src/deep/n.txt" in the body, found none\n',
      err: "",
    });
  },
);

test("a bracket expression opening with a closing bracket reads it as a member", () => {
  const root = tmp("cib-bracket-");
  fs.writeFileSync(path.join(root, "none.txt"), "");
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "m.txt"), "a]b\n");
  const got = runIn(root, "- Sites searched: `grep -rnE 'a[]]b' src`\n");
  assert.equal(
    got.out,
    'sites searched: expected "src/m.txt" in the body, found none\n',
  );
});

test("a /documentation/ head is skipped in the heading and the anchor form and no other absolute head is", () => {
  const root = tmp("cib-docpath-");
  fs.writeFileSync(path.join(root, "none.txt"), "");
  const heading = "`/documentation/swiftui/view#Overview`";
  const anchor = "`/documentation/swiftui/view (Overview)`";
  const invariants = path.join(root, "invariants.json");
  fs.writeFileSync(
    invariants,
    JSON.stringify([
      { key: "k", value: heading, citation: "c", applies_to: [] },
    ]),
  );
  const body = (line) => `## Acceptance criteria\n\n- [ ] ${line}\n`;
  assert.deepEqual(
    runIn(root, body(`Cite ${heading} here.`), ["--invariants", invariants]),
    { status: 0, out: "", err: "" },
  );
  assert.deepEqual(runIn(root, body(`Cite ${anchor} here.`)), {
    status: 0,
    out: "",
    err: "",
  });
  const found = (line) => runIn(root, body(`Cite ${line} here.`)).out;
  const outside = (head) =>
    `citation: expected a path inside the repo root, found "${head}"\n`;
  assert.equal(
    found("`/documentationx/a.md#Heading`"),
    outside("/documentationx/a.md"),
  );
  assert.equal(
    found("`/documentation/../a.md#Heading`"),
    outside("/documentation/../a.md"),
  );
  assert.equal(found("`/other/a.md (Heading)`"), outside("/other/a.md"));
  assert.equal(
    found("`documentation/a.md#Heading`"),
    'citation: expected a heading "Heading" in documentation/a.md, found 0 (no readable file)\n',
  );
});

test("a Hand checks section after Dependencies passes with the edges stage, and the body without it passes the same", () => {
  const root = tmp("cib-hand-checks-");
  const without =
    "## Summary\n\nx\n\n## Acceptance criteria\n\n- [ ] x\n\n## Design (recorded, consistent)\n\n- Convention followed: the sibling export\n\n## Dependencies\n\n- Depends on #A - the shared file\n";
  const section =
    "\n## Hand checks\n\n- Open the export on a phone (staging)\n- Depends on #B - not an edge, and not a finding\n";
  const edges = path.join(root, "edges.txt");
  fs.writeFileSync(edges, "#A\n");
  const pass = { status: 0, out: "", err: "" };
  const defaults = (body) => {
    fs.writeFileSync(path.join(root, "body.md"), body);
    const run = spawnSync(
      process.execPath,
      [SCRIPT, path.join(root, "body.md"), root, "--edges", edges],
      { encoding: "utf8" },
    );
    return { status: run.status, out: run.stdout, err: run.stderr };
  };
  assert.deepEqual(defaults(without), pass);
  assert.deepEqual(defaults(without + section), pass);
});

test("an unreadable body, a bad --mode and a missing flag value exit 2 with one stderr line", () => {
  const root = tmp("cib-usage-");
  const bodyFile = path.join(root, "body.md");
  fs.writeFileSync(bodyFile, "x\n");
  for (const argv of [
    [bodyFile, root, "--surface"],
    [bodyFile, root, "--mode", "ui"],
    [path.join(root, "absent.md"), root],
  ]) {
    const run = spawnSync(process.execPath, [SCRIPT, ...argv], {
      encoding: "utf8",
    });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /^check-issue-body: [^\n]+\n$/);
  }
});
