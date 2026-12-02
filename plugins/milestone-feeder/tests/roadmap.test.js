"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");

const SCRIPT = path.resolve(__dirname, "..", "scripts", "roadmap.js");
const temp = tempPool();
const fold = (p) => p.replaceAll("\\", "/");
const ARROW = String.fromCharCode(0x2192);

const FOOTER =
  "This roadmap manifest is the cross-milestone build artifact. It records which milestones to plan and in what order, plus the full original brief, and not each milestone's issue bodies or Wave order, which `plan` writes into that milestone's own `.milestone-feeder/plan-<slug>.md`. `plan` wrote no GitHub state.";

const model = () => ({
  slug: "my-app",
  source: "file:docs/brief.md",
  brief: "# My app\n\n## Part one\nText.\n\n## Part two\nMore.\n",
  parentTitle: "Build my app",
  parentIntro: "This roadmap covers 3 milestones, built in the order shown.",
  milestones: [
    { name: "Core", title: "pending", position: 1, briefSlice: "Part one: the data model", planFile: "pending", rationale: "unchanged: maps to Part one" },
    { name: "Reports", title: "pending", position: 2, briefSlice: "Part two: the reports", planFile: "pending", rationale: "reordered: reports read the model Core adds" },
    { name: "Export", title: "pending", position: 3, briefSlice: "Part two: the export", planFile: "pending", rationale: "split from Part two: export is its own release" },
  ],
});

const block = (n, name, slice, file, why, title = "pending") => [
  `### ${n}. ${name}`,
  `- Title: ${title}`,
  `- Brief slice: ${slice}`,
  `- Build-order position: ${n}`,
  `- Plan file: ${file}`,
  `- Change-rationale: ${why}`,
  "",
];

const GOLDEN = [
  "# Milestone roadmap: Build my app",
  "",
  "Source brief: file:docs/brief.md",
  "Confirmed: yes",
  `Build order: Core ${ARROW} Reports ${ARROW} Export`,
  "Parent title: Build my app",
  "Parent intro: This roadmap covers 3 milestones, built in the order shown.",
  "",
  "## Original brief",
  "# My app",
  "",
  "## Part one",
  "Text.",
  "",
  "## Part two",
  "More.",
  "## End original brief",
  "",
  "## Milestones (in build order)",
  "",
  ...block(1, "Core", "Part one: the data model", "pending", "unchanged: maps to Part one"),
  ...block(2, "Reports", "Part two: the reports", "pending", "reordered: reports read the model Core adds"),
  ...block(3, "Export", "Part two: the export", "pending", "split from Part two: export is its own release"),
  "---",
  FOOTER,
  "",
].join("\n");

function roadmap(args, opts = {}) {
  const out = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", ...opts });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

function setup(data) {
  const dir = temp("roadmap-");
  const input = path.join(dir, "input.json");
  fs.writeFileSync(input, typeof data === "string" ? data : JSON.stringify(data));
  return { dir, input };
}

function renderTo(data, name = "roadmap-my-app.md") {
  const { dir, input } = setup(data);
  const out = path.join(dir, ".milestone-feeder", name);
  const run = roadmap(["render", input, "--out", out]);
  return { dir, input, out, run };
}

test("render prints the manifest in the 1.2.2 shape with the added Title line, and nothing is written", () => {
  const { dir, input } = setup(model());
  const run = roadmap(["render", input]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, GOLDEN);
  assert.deepEqual(fs.readdirSync(dir), ["input.json"]);
});

test("parse prints the JSON keys in order, with every path folded to a slash, and the slug of the file name", () => {
  const { out, run } = renderTo(model());
  assert.equal(run.status, 0, run.stderr);
  const parsed = roadmap(["parse", out]);
  assert.equal(parsed.status, 0, parsed.stderr);
  const json = JSON.parse(parsed.stdout);
  assert.deepEqual(Object.keys(json), ["slug", "source", "brief", "parentTitle", "parentIntro", "milestones"]);
  assert.deepEqual(json, model());
  assert.deepEqual(Object.keys(json.milestones[0]), ["name", "title", "position", "briefSlice", "planFile", "rationale"]);
  assert.ok(parsed.stdout.endsWith("\n"));
});

test("parse then render is byte-equal, and a Parent issue line survives it", () => {
  const withParent = { ...model(), parentIssue: 17 };
  withParent.milestones[0].title = "Core v1.3.0";
  withParent.milestones[0].planFile = ".milestone-feeder/plan-core-v1-3-0.md";
  const { dir, out, run } = renderTo(withParent);
  assert.equal(run.status, 0, run.stderr);
  const first = fs.readFileSync(out, "utf8");
  assert.ok(first.split("\n").includes("Parent issue (GitHub): #17"));
  const parsed = roadmap(["parse", out]);
  assert.equal(JSON.parse(parsed.stdout).parentIssue, 17);
  const again = path.join(dir, "again.json");
  fs.writeFileSync(again, parsed.stdout);
  const second = path.join(dir, "second.md");
  const rendered = roadmap(["render", again, "--out", second]);
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.ok(fs.readFileSync(second).equals(fs.readFileSync(out)));
});

test("a line of the brief that starts a heading inside the brief does not end it, and a CRLF brief is read as LF", () => {
  const data = model();
  data.brief = "## Milestones (in build order)\r\n### 1. Not a block\r\ntext";
  const { out, run } = renderTo(data);
  assert.equal(run.status, 0, run.stderr);
  const json = JSON.parse(roadmap(["parse", out]).stdout);
  assert.equal(json.brief, "## Milestones (in build order)\n### 1. Not a block\ntext\n");
  assert.equal(json.milestones.length, 3);
});

test("a brief that holds the end marker line is refused, because parse would cut the brief there", () => {
  const data = model();
  data.brief = "a\n## End original brief\nb\n";
  const { out, run } = renderTo(data);
  assert.equal(run.status, 2);
  assert.ok(run.stderr.includes("## End original brief"), run.stderr);
  assert.ok(!fs.existsSync(out));
});

const DEFECTS = {
  "a position gap": [(d) => { d.milestones[2].position = 4; }, "position"],
  "a repeated position": [(d) => { d.milestones[2].position = 2; }, "position"],
  "positions that start at 0": [(d) => { d.milestones.forEach((m, i) => { m.position = i; }); }, "position"],
  "a position that is no integer": [(d) => { d.milestones[0].position = "1"; }, "position"],
  "a repeated milestone name": [(d) => { d.milestones[1].name = "Core"; }, "name"],
  "an empty brief slice": [(d) => { d.milestones[1].briefSlice = "  "; }, "briefSlice"],
  "a missing brief slice": [(d) => { delete d.milestones[1].briefSlice; }, "briefSlice"],
  "a line break in a brief slice": [(d) => { d.milestones[0].briefSlice = "a\nb"; }, "briefSlice"],
  "a line break in a rationale": [(d) => { d.milestones[0].rationale = "a\nb"; }, "rationale"],
  "an empty rationale": [(d) => { d.milestones[0].rationale = ""; }, "rationale"],
  "a line break in the parent title": [(d) => { d.parentTitle = "a\r\nb"; }, "parentTitle"],
  "a line break in the parent intro": [(d) => { d.parentIntro = "a\nb"; }, "parentIntro"],
  "a missing parent title with three milestones": [(d) => { delete d.parentTitle; }, "parentTitle"],
  "an empty parent intro with three milestones": [(d) => { d.parentIntro = ""; }, "parentIntro"],
  "a missing parent intro with three milestones": [(d) => { delete d.parentIntro; }, "parentIntro"],
  "a line break in a name": [(d) => { d.milestones[0].name = "a\nb"; }, "name"],
  "a line break in a title": [(d) => { d.milestones[0].title = "a\nb"; }, "title"],
  "a line break in a plan file": [(d) => { d.milestones[0].planFile = "a\nb"; }, "planFile"],
  "a line break in the source": [(d) => { d.source = "a\nb"; }, "source"],
  "no milestones": [(d) => { d.milestones = []; }, "milestones"],
  "a parent issue that is no positive integer": [(d) => { d.parentIssue = 0; }, "parentIssue"],
  "an empty brief": [(d) => { d.brief = " \n"; }, "brief"],
};

test("render exits 2 with the defect named, writes no file and creates no folder, for every damaged input", () => {
  for (const [name, [spoil, key]] of Object.entries(DEFECTS)) {
    const data = model();
    spoil(data);
    const { dir, out, run } = renderTo(data);
    assert.equal(run.status, 2, name);
    assert.equal(run.stdout, "", name);
    assert.ok(run.stderr.startsWith("roadmap: "), `${name}: ${run.stderr}`);
    assert.ok(run.stderr.includes(key), `${name}: ${run.stderr}`);
    assert.ok(!fs.existsSync(out), name);
    assert.ok(!fs.existsSync(path.join(dir, ".milestone-feeder")), name);
  }
});

test("render exits 2 on input that is no JSON or no object, and names the file", () => {
  for (const text of ["{", "[]", "null", ""]) {
    const { input } = setup(text);
    const run = roadmap(["render", input]);
    assert.equal(run.status, 2, text);
    assert.ok(run.stderr.startsWith("roadmap: "), text);
  }
  const missing = roadmap(["render", path.join(temp("roadmap-"), "none.json")]);
  assert.equal(missing.status, 2);
  assert.ok(fold(missing.stderr).includes("none.json"));
});

test("one milestone needs no parent fields, writes no Parent lines and takes the milestone name as its goal", () => {
  const data = model();
  data.milestones = [data.milestones[0]];
  delete data.parentTitle;
  delete data.parentIntro;
  const { dir, input } = setup(data);
  const run = roadmap(["render", input]);
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.split("\n");
  assert.equal(lines[0], "# Milestone roadmap: Core");
  assert.ok(!lines.some((l) => l.startsWith("Parent title:") || l.startsWith("Parent intro:")));
  assert.ok(lines.includes("Build order: Core"));
  const manifest = path.join(dir, "roadmap-one.md");
  fs.writeFileSync(manifest, run.stdout);
  const back = JSON.parse(roadmap(["parse", manifest]).stdout);
  assert.equal(back.parentTitle, undefined);
  assert.equal(back.milestones.length, 1);
});

test("milestones come out in position order whatever the order of the input", () => {
  const data = model();
  data.milestones.reverse();
  const { input } = setup(data);
  const run = roadmap(["render", input]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, GOLDEN);
});

test("parse exits 2 and names the missing heading, with nothing printed, for each of the three", () => {
  const dir = temp("roadmap-");
  for (const heading of ["## Original brief", "## End original brief", "## Milestones (in build order)"]) {
    const text = GOLDEN.split("\n").filter((l) => l !== heading).join("\n");
    const file = path.join(dir, "roadmap-x.md");
    fs.writeFileSync(file, text);
    const run = roadmap(["parse", file]);
    assert.equal(run.status, 2, heading);
    assert.equal(run.stdout, "", heading);
    assert.ok(run.stderr.includes(`missing heading ${heading}`), `${heading}: ${run.stderr}`);
  }
});

test("parse exits 2 for a missing header line and for a block with a missing or damaged field", () => {
  const dir = temp("roadmap-");
  const file = path.join(dir, "roadmap-x.md");
  const cases = {
    "missing header line # Milestone roadmap:": (t) => t.replace("# Milestone roadmap: Build my app\n", ""),
    "missing header line Source brief:": (t) => t.replace("Source brief: file:docs/brief.md\n", ""),
    "missing header line Confirmed: yes": (t) => t.replace("Confirmed: yes\n", "Confirmed: no\n"),
    "malformed header line Parent issue (GitHub):": (t) => t.replace("Parent intro:", "Parent issue (GitHub): 17\nParent intro:"),
    "missing field - Brief slice:": (t) => t.replace("- Brief slice: Part two: the reports\n", ""),
    "missing field - Change-rationale:": (t) => t.replace(/- Change-rationale: unchanged[^\n]*\n/, ""),
    "missing field - Plan file:": (t) => t.replace("- Plan file: pending\n", ""),
    "the position of ### 2. Reports": (t) => t.replace("- Build-order position: 2", "- Build-order position: 5"),
    "unexpected line": (t) => t.replace("- Title: pending\n", "- Title: pending\n- Colour: red\n"),
    "malformed milestone heading": (t) => t.replace("### 3. Export", "### Export"),
    "position": (t) => t.replace("### 3. Export", "### 4. Export").replace("- Build-order position: 3", "- Build-order position: 4"),
  };
  for (const [expected, change] of Object.entries(cases)) {
    fs.writeFileSync(file, change(GOLDEN));
    const run = roadmap(["parse", file]);
    assert.equal(run.status, 2, expected);
    assert.equal(run.stdout, "", expected);
    assert.ok(run.stderr.startsWith("roadmap: "), expected);
    assert.ok(run.stderr.includes(expected), `${expected}: ${run.stderr}`);
  }
  const none = roadmap(["parse", path.join(dir, "none.md")]);
  assert.equal(none.status, 2);
});

test("parse reads a block with no Title line, as a 1.2.2 manifest has, as pending, and render then adds the line", () => {
  const dir = temp("roadmap-");
  const old = GOLDEN.split("\n").filter((l) => l !== "- Title: pending").join("\n");
  const file = path.join(dir, "roadmap-my-app.md");
  fs.writeFileSync(file, old);
  const parsed = roadmap(["parse", file]);
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout).milestones.map((m) => m.title), ["pending", "pending", "pending"]);
  fs.writeFileSync(path.join(dir, "in.json"), parsed.stdout);
  const run = roadmap(["render", path.join(dir, "in.json")]);
  assert.equal(run.stdout, GOLDEN);
});

test("parse reads an empty Title or Plan file value as pending", () => {
  const dir = temp("roadmap-");
  const file = path.join(dir, "roadmap-my-app.md");
  fs.writeFileSync(file, GOLDEN.replace("- Title: pending\n", "- Title:\n").replace("- Plan file: pending\n", "- Plan file:\n"));
  const json = JSON.parse(roadmap(["parse", file]).stdout);
  assert.equal(json.milestones[0].title, "pending");
  assert.equal(json.milestones[0].planFile, "pending");
});

test("a plan file path with a backslash is written and read with a slash", () => {
  const data = model();
  data.milestones[0].planFile = ".milestone-feeder\\plan-core.md";
  const { out, run } = renderTo(data);
  assert.equal(run.status, 0, run.stderr);
  assert.ok(fs.readFileSync(out, "utf8").includes("- Plan file: .milestone-feeder/plan-core.md\n"));
  assert.equal(JSON.parse(roadmap(["parse", out]).stdout).milestones[0].planFile, ".milestone-feeder/plan-core.md");
});

test("render creates the folder and a .gitignore holding * before the first write, and leaves an existing .gitignore as it is", () => {
  const { dir, out, run } = renderTo(model());
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.readFileSync(path.join(dir, ".milestone-feeder", ".gitignore"), "utf8"), "*\n");
  assert.deepEqual(fs.readdirSync(path.join(dir, ".milestone-feeder")).sort(), [".gitignore", "roadmap-my-app.md"]);

  const second = setup(model());
  const folder = path.join(second.dir, ".milestone-feeder");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, ".gitignore"), "custom\n");
  const again = roadmap(["render", second.input, "--out", path.join(folder, "roadmap-my-app.md")]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(fs.readFileSync(path.join(folder, ".gitignore"), "utf8"), "custom\n");
  assert.ok(fs.existsSync(out));
});

test("a failed write leaves no new manifest file and no temporary file", () => {
  const { dir, input } = setup(model());
  const target = path.join(dir, "taken");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "keep.txt"), "kept");
  const run = roadmap(["render", input, "--out", target]);
  assert.equal(run.status, 2);
  assert.ok(run.stderr.startsWith("roadmap: cannot write "), run.stderr);
  assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), [".gitignore", "input.json", "taken"]);
});

test("a failed write leaves the previous manifest unchanged", { skip: (process.platform === "win32" && "a folder mode bit does not stop a write on Windows") || (typeof process.getuid === "function" && process.getuid() === 0 && "root writes into a read-only folder") }, () => {
  const { dir, input } = setup(model());
  const folder = path.join(dir, ".milestone-feeder");
  fs.mkdirSync(folder);
  const previous = path.join(folder, "roadmap-my-app.md");
  fs.writeFileSync(previous, "previous manifest\n");
  fs.writeFileSync(path.join(folder, ".gitignore"), "*\n");
  fs.chmodSync(folder, 0o555);
  try {
    const run = roadmap(["render", input, "--out", previous]);
    assert.equal(run.status, 2);
    assert.ok(run.stderr.includes("cannot write"), run.stderr);
  } finally {
    fs.chmodSync(folder, 0o755);
  }
  assert.equal(fs.readFileSync(previous, "utf8"), "previous manifest\n");
  assert.deepEqual(fs.readdirSync(folder).sort(), [".gitignore", "roadmap-my-app.md"]);
});

test("render --out-dir takes the slug from slugSource, else from the JSON, and prints the path with slashes", () => {
  const data = { ...model(), slugSource: "Another Goal!" };
  const { dir, input } = setup(data);
  const folder = path.join(dir, ".milestone-feeder");
  const run = roadmap(["render", input, "--out-dir", folder]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, `${fold(path.join(folder, "roadmap-another-goal.md"))}\n`);
  assert.ok(fs.existsSync(path.join(folder, "roadmap-another-goal.md")));

  const plain = setup(model());
  const second = roadmap(["render", plain.input, "--out-dir", path.join(plain.dir, "f")]);
  assert.equal(second.stdout, `${fold(path.join(plain.dir, "f", "roadmap-my-app.md"))}\n`);

  const none = model();
  delete none.slug;
  const bare = setup(none);
  const third = roadmap(["render", bare.input, "--out-dir", path.join(bare.dir, "f")]);
  assert.equal(third.status, 2);
  assert.ok(third.stderr.includes("slugSource"), third.stderr);
  assert.ok(!fs.existsSync(path.join(bare.dir, "f")));
});

test("render --out and --out-dir together, a repeated option and a missing value exit 2", () => {
  const { dir, input } = setup(model());
  const together = roadmap(["render", input, "--out", path.join(dir, "a.md"), "--out-dir", dir]);
  assert.equal(together.status, 2);
  assert.ok(together.stderr.includes("--out and --out-dir cannot be used together"));
  assert.ok(!fs.existsSync(path.join(dir, "a.md")));
  for (const args of [["render", input, "--out"], ["render", input, "--out", "a", "--out", "b"], ["render"], ["render", input, "--bogus"], ["parse", input, "--out", "x"], ["nothing"], []]) {
    const run = roadmap(args);
    assert.equal(run.status, 2, args.join(" "));
    assert.ok(run.stderr.includes("usage: roadmap"), args.join(" "));
  }
});

test("path prints the manifest path with the slug of the goal line, and exits 2 with no ASCII letter or digit", () => {
  const run = roadmap(["path", "Build my app!"]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, ".milestone-feeder/roadmap-build-my-app.md\n");
  assert.equal(roadmap(["path", "  --A  b "]).stdout, ".milestone-feeder/roadmap-a-b.md\n");
  for (const goal of ["", "   ", "!!!", "café".replace(/[a-z]/g, "")]) {
    const bad = roadmap(["path", goal]);
    assert.equal(bad.status, 2, JSON.stringify(goal));
    assert.equal(bad.stdout, "");
    assert.ok(bad.stderr.startsWith("roadmap: "), bad.stderr);
  }
  for (const args of [["path"], ["path", "a", "b"], ["path", "a", "--out", "x"]]) {
    assert.equal(roadmap(args).status, 2, args.join(" "));
  }
});

test("the script is CommonJS with strict mode, Node built-ins and the slug contract only, and exports its functions", () => {
  const text = fs.readFileSync(SCRIPT, "utf8");
  assert.ok(text.startsWith('"use strict";\n'));
  assert.ok(!text.includes("\r") && text.endsWith("\n") && !text.endsWith("\n\n"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  const mods = [...text.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  for (const m of mods) assert.ok(m.startsWith("node:") || m === "../contracts/slug.js" || m === "./lib/text.js", m);
  assert.ok(text.includes("require.main === module"));
  assert.ok(!/[–—]/.test(text));
  const api = require(SCRIPT);
  assert.equal(typeof api.parseManifest, "function");
  assert.equal(typeof api.renderManifest, "function");
});
