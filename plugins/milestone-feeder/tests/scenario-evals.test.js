"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("../../../tests/helpers/temp.js");
const { parseFrontmatter, parseYaml } = require("../../../scripts/frontmatter.js");

// A Windows run would otherwise start a git.exe that the checkout holds.
process.env.NoDefaultCurrentDirectoryInExePath = "1";

// Built from two parts so this file never matches a search for the old-code ref.
const OLD_REF = `refs/${"old"}`;
const EVALS = path.join(__dirname, "..", "evals");
const FIXTURES = path.join(__dirname, "fixtures", "scenario-evals");
const NAMES = [
  "01-clean-happy-path",
  "02-product-gap-parks",
  "03-design-resolvable-no-park",
  "04-no-code-refusal",
  "06-cross-cutting-consistency",
  "10-nested-layout",
  "11-roadmap-fan-out",
  "12-implied-surfaces",
  "12b-implied-surfaces-control",
  "13-layer-aware-breakdown",
  "13-layer-aware-breakdown-control",
  "14-config-pointers",
  "14-config-pointers-control",
  "15-prose-style",
  "17-shared-file-ordering",
  "18-convention-sweep-prompt",
  "19-system-control-removed",
  "20-measured-layout",
];
const LLM_CASES = new Set([
  "02-product-gap-parks",
  "03-design-resolvable-no-park",
  "06-cross-cutting-consistency",
  "12-implied-surfaces",
  "20-measured-layout",
]);
const GRADER_TYPES = new Set(["regex", "tool_used", "file_exists", "llm"]);
const PROMPT_LINE = "Plan this brief, then print the plan file in full.";
const SCAFFOLD_TIMEOUT_MS = 120000;

const fold = (text) => text.replace(/\\/g, "/");
const read = (file) => fs.readFileSync(file, "utf8");

function bodyOf(text) {
  const lines = text.split("\n");
  if (lines[0] !== "---") return text;
  const close = lines.indexOf("---", 1);
  return close === -1 ? "" : lines.slice(close + 1).join("\n");
}

function files(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(full, base));
    else out.push(fold(path.relative(base, full)));
  }
  return out.sort();
}

function graders(dir) {
  const gradersDir = path.join(dir, "graders");
  if (!fs.existsSync(gradersDir)) return [];
  return fs
    .readdirSync(gradersDir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => {
      const text = read(path.join(gradersDir, file));
      return { file, text, ...parseFrontmatter(text) };
    });
}

// Returns the scaffold's failure message, or null; leaves the workspace in `cwd` for the caller to read.
function runScaffold(script, label, cwd, base) {
  const home = fs.mkdtempSync(path.join(base, "home-"));
  const out = spawnSync("bash", [script], {
    cwd,
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: base, TERM: "dumb" },
    encoding: "utf8",
    timeout: SCAFFOLD_TIMEOUT_MS,
  });
  if (out.error) return `${label}: scaffold did not run: ${out.error.message}`;
  if (out.status !== 0)
    return `${label}: scaffold exited ${out.status} (${path.basename(script)})`;
  return null;
}

// Returns the failure messages of one scenario case, each starting with its label.
function checkCase(dir, label) {
  const failures = [];
  const prompt = path.join(dir, "prompt.md");
  const caseFile = path.join(dir, "case.yaml");
  const scaffold = path.join(dir, "scaffold.sh");

  if (!fs.existsSync(prompt)) failures.push(`${label}: no prompt.md`);
  else {
    const body = bodyOf(read(prompt));
    const rest = body.startsWith(`${PROMPT_LINE}\n\n`)
      ? body.slice(PROMPT_LINE.length + 2)
      : "";
    if (rest.trim() === "") failures.push(`${label}: prompt.md omits the brief text`);
  }
  if (!fs.existsSync(caseFile)) failures.push(`${label}: no case.yaml`);
  else {
    const { data, errors } = parseYaml(read(caseFile));
    for (const message of errors) failures.push(`${label}: case.yaml: ${message}`);
    if (data.schema_version !== "1.1") failures.push(`${label}: schema_version is not 1.1`);
    if (typeof data.name !== "string" || data.name === "")
      failures.push(`${label}: no name in case.yaml`);
    if (!data.context || data.context.scaffold_script !== "scaffold.sh")
      failures.push(`${label}: context.scaffold_script is not scaffold.sh`);
  }
  if (!fs.existsSync(scaffold)) failures.push(`${label}: no scaffold.sh`);
  const found = graders(dir);
  if (found.length === 0) failures.push(`${label}: no grader file under graders/`);
  for (const g of found) {
    for (const message of g.errors) failures.push(`${label}: graders/${g.file}: ${message}`);
    if (!GRADER_TYPES.has(g.data.type))
      failures.push(`${label}: unknown grader type in graders/${g.file}`);
  }
  if (process.platform !== "win32" && fs.existsSync(scaffold)) {
    const base = makeTemp("scenario-scaffold-");
    try {
      const cwd = fs.mkdtempSync(path.join(base, "work-"));
      const message = runScaffold(scaffold, label, cwd, base);
      if (message !== null) failures.push(message);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  }
  return failures;
}

test("the evals folder holds the 18 scenario cases by name", () => {
  const present = fs
    .readdirSync(EVALS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d\d/.test(e.name))
    .map((e) => e.name)
    .sort();
  assert.deepEqual(present, [...NAMES].sort());
});

for (const name of NAMES) {
  const dir = path.join(EVALS, name);

  test(`scenario case ${name} is complete`, () => {
    assert.deepEqual(checkCase(dir, name), []);
  });

  test(`scenario case ${name} has a prompt frontmatter, a name and a project folder`, () => {
    const text = read(path.join(dir, "prompt.md"));
    for (const line of [
      "max_turns: 100",
      "timeout_seconds: 1800",
      "allowed_tools: [Skill, Read, Grep, Glob, Write, Bash]",
    ])
      assert.ok(text.split("\n").includes(line), `${name}: ${line}`);
    assert.ok(bodyOf(text).split("\n")[2].startsWith("# Brief:"));
    assert.equal(parseYaml(read(path.join(dir, "case.yaml"))).data.name, name);
    const scaffold = read(path.join(dir, "scaffold.sh"));
    assert.equal(
      scaffold,
      '#!/bin/bash\nexec node "$(dirname "$0")/../scaffold-project.js" "$(dirname "$0")/project"\n',
    );
    const project = files(path.join(dir, "project"));
    assert.ok(project.includes(".milestone-config/driver.json"));
    for (const old of ["conventions.md", "design-philosophy.md", "design-system.md", "tokens.json", "environment.md", "library-manifest.md"])
      assert.ok(!project.includes(old), `${name}: ${old} sits at the project root`);
    assert.ok(!project.some((p) => p.startsWith("graders/")));
    assert.ok(!fs.existsSync(path.join(dir, "project", "graders")));
  });

  test(`scenario case ${name} seeds a driver.json with the keys the schema requires`, () => {
    const driver = JSON.parse(read(path.join(dir, "project", ".milestone-config", "driver.json")));
    assert.equal(driver.protectedBranch, "main");
    assert.equal(driver.integrationBranch, "develop");
    assert.ok(Array.isArray(driver.sourceGlobs) && driver.sourceGlobs.length > 0);
    assert.equal(
      fs.existsSync(path.join(dir, "project", ".milestone-config", "feeder.json")),
      name === "11-roadmap-fan-out",
    );
    if (/^(18|19|20)-/.test(name)) assert.deepEqual(driver.sourceGlobs, ["App/**"]);
  });

  test(`scenario case ${name} holds ${LLM_CASES.has(name) ? "exactly one" : "no"} llm grader`, () => {
    const llm = graders(dir).filter((g) => g.data.type === "llm");
    assert.equal(llm.length, LLM_CASES.has(name) ? 1 : 0);
  });

  test(`scenario case ${name} grades that plan writes nothing to GitHub`, () => {
    const call = (command) => JSON.stringify({ command });
    const guard = graders(dir).filter(
      (g) =>
        g.data.type === "tool_used" &&
        g.data.tool === "Bash" &&
        String(g.data.min) === "0" &&
        String(g.data.max) === "0" &&
        new RegExp(g.data.input_match).test(call("gh issue create --title x")),
    );
    assert.equal(guard.length, 1);
    const re = new RegExp(guard[0].data.input_match);
    for (const command of [
      "gh issue create --title x",
      "gh issue edit 3 --body y",
      "gh milestone create",
      "gh api -X POST repos/o/r/issues",
      "gh api repos/o/r/issues/3 --method PATCH",
      "gh api -X PUT repos/o/r/labels",
      "gh api -X DELETE repos/o/r/labels/x",
      "gh api repos/o/r/issues -f title=x",
      "gh api repos/o/r/issues -F body=@body.md",
      "gh api repos/o/r/issues --field title=x",
      "gh api repos/o/r/issues --raw-field title=x",
      "gh api repos/o/r/issues --input body.json",
    ])
      assert.ok(re.test(call(command)), command);
    for (const command of ["gh issue list", "gh api repos/o/r/issues", "git log"])
      assert.ok(!re.test(call(command)), command);
  });

  test(`scenario case ${name} has graders whose patterns compile and no ${OLD_REF} text`, () => {
    for (const g of graders(dir)) {
      if (g.data.type === "regex") new RegExp(g.data.pattern, g.data.flags || "");
      if (g.data.type === "tool_used" && g.data.input_match) new RegExp(g.data.input_match);
      if (g.data.type === "regex") {
        assert.ok(!/(?:^|[^\\])[\^$]/.test(g.data.pattern.replace(/\[[^\]]*\]/g, "")), `${name}/${g.file}: line anchor`);
        assert.equal(g.data.target, "trace", `${name}/${g.file}: target`);
      }
      if (g.data.type === "file_exists") assert.ok(g.data.path.startsWith(".milestone-feeder/"));
    }
    for (const file of files(dir)) {
      assert.ok(!read(path.join(dir, file)).includes(OLD_REF),`${name}/${file}`);
    }
  });
}

test("the scaffold seeds a git repo on develop with one commit and the project files", { skip: process.platform === "win32" }, () => {
  const base = makeTemp("scenario-git-");
  try {
    const cwd = fs.mkdtempSync(path.join(base, "work-"));
    const script = path.join(EVALS, "17-shared-file-ordering", "scaffold.sh");
    assert.equal(runScaffold(script, "17", cwd, base), null);
    const git = (...args) =>
      spawnSync("git", ["-C", cwd, ...args], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: base },
      }).stdout.trim();
    assert.equal(git("rev-parse", "--abbrev-ref", "HEAD"), "develop");
    assert.equal(git("rev-list", "--count", "HEAD"), "1");
    assert.equal(git("status", "--porcelain"), "");
    assert.ok(fs.existsSync(path.join(cwd, ".project", "conventions.md")));
    assert.ok(fs.existsSync(path.join(cwd, "src", "routes", "index.ts")));
    assert.ok(!fs.existsSync(path.join(cwd, "graders")));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("04 seeds no project docs and its scaffold leaves the driver.json", { skip: process.platform === "win32" }, () => {
  const dir = path.join(EVALS, "04-no-code-refusal");
  assert.deepEqual(files(path.join(dir, "project")), [".milestone-config/driver.json"]);
  const base = makeTemp("scenario-04-");
  try {
    const cwd = fs.mkdtempSync(path.join(base, "work-"));
    assert.equal(runScaffold(path.join(dir, "scaffold.sh"), "04", cwd, base), null);
    assert.ok(fs.existsSync(path.join(cwd, ".milestone-config", "driver.json")));
    assert.ok(!fs.existsSync(path.join(cwd, ".project")));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("a case with no graders file, a prompt without the brief, or a scaffold that exits 1 fails by case name", { skip: process.platform === "win32" }, () => {
  assert.deepEqual(checkCase(path.join(FIXTURES, "no-graders"), "no-graders"), [
    "no-graders: no grader file under graders/",
  ]);
  assert.deepEqual(checkCase(path.join(FIXTURES, "prompt-omits-brief"), "prompt-omits-brief"), [
    "prompt-omits-brief: prompt.md omits the brief text",
  ]);
  assert.deepEqual(checkCase(path.join(FIXTURES, "scaffold-exit-1"), "scaffold-exit-1"), [
    "scaffold-exit-1: scaffold exited 1 (scaffold.sh)",
  ]);
});

const NL = "\\n";
const trace = (text) => text.split("\n").join(NL);

function grader(name, file) {
  return graders(path.join(EVALS, name)).find((g) => g.file === file);
}

test("13 control seeds the alternate conventions and requires no Layer line and no layer edge", () => {
  const dir = path.join(EVALS, "13-layer-aware-breakdown-control");
  const project = files(path.join(dir, "project"));
  assert.deepEqual(project, [".milestone-config/driver.json", ".project/conventions.md"]);
  assert.ok(read(path.join(dir, "project", ".project", "conventions.md")).includes("## Request identity"));
  const line = grader("13-layer-aware-breakdown-control", "no-layer-line.md");
  assert.equal(line.data.match, "not_contains");
  const re = new RegExp(line.data.pattern, line.data.flags || "");
  assert.ok(re.test(trace("- Layer: services (.project/design-philosophy.md#Layering & boundaries)")));
  const edge = grader("13-layer-aware-breakdown-control", "no-layer-edge.md");
  assert.equal(edge.data.match, "not_contains");
  const edgeRe = new RegExp(edge.data.pattern, edge.data.flags || "");
  assert.ok(edgeRe.test(trace("- Depends on #A - layer: services depends on data per the layering convention")));
  assert.ok(!edgeRe.test(trace("- Depends on #B - the service calls the slug helper")));
});

test("11 declares versioning none in a feeder.json its scaffold writes, so no title needs a GitHub read", { skip: process.platform === "win32" }, () => {
  const dir = path.join(EVALS, "11-roadmap-fan-out");
  const declared = JSON.parse(read(path.join(dir, "project", ".milestone-config", "feeder.json")));
  assert.deepEqual(declared, { versioning: "none" });
  const schema = JSON.parse(read(path.join(__dirname, "..", "contracts", "feeder.schema.json")));
  assert.ok(schema.keys.versioning.enum.includes(declared.versioning));
  const base = makeTemp("scenario-11-");
  try {
    const cwd = fs.mkdtempSync(path.join(base, "work-"));
    assert.equal(runScaffold(path.join(dir, "scaffold.sh"), "11", cwd, base), null);
    assert.deepEqual(JSON.parse(read(path.join(cwd, ".milestone-config", "feeder.json"))), { versioning: "none" });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("14 requires a Config pointers line naming both docs and 14 control requires none, no hex and the Button citation", () => {
  const pointers = grader("14-config-pointers", "config-pointers-line.md");
  const re = new RegExp(pointers.data.pattern, pointers.data.flags || "");
  assert.ok(re.test(trace("- Config pointers: colors: .project/tokens.json / .project/design-system.md#Buttons")));
  assert.ok(!re.test(trace("- Config pointers: colors: .project/tokens.json")));

  const dir = path.join(EVALS, "14-config-pointers-control");
  const project = files(path.join(dir, "project"));
  assert.deepEqual(project, [
    ".milestone-config/driver.json",
    ".project/conventions.md",
    "src/ui/Button.tsx",
  ]);
  const none = grader("14-config-pointers-control", "no-config-pointers.md");
  assert.equal(none.data.match, "not_contains");
  assert.ok(new RegExp(none.data.pattern, none.data.flags || "").test(trace("- Config pointers: colors: .project/tokens.json")));
  const hex = grader("14-config-pointers-control", "no-hex.md");
  assert.equal(hex.data.match, "not_contains");
  assert.ok(new RegExp(hex.data.pattern, hex.data.flags || "").test(trace("uses #D62828 for danger")));
  const cited = grader("14-config-pointers-control", "convention-followed-button.md");
  assert.ok(new RegExp(cited.data.pattern, cited.data.flags || "").test(trace("- Convention followed: src/ui/Button.tsx")));
});

test("the case with the llm judgment and every regex pattern read back from the file as written", () => {
  const found = graders(path.join(EVALS, "12b-implied-surfaces-control"));
  const marker = found.find((g) => g.file === "no-implied-heading.md");
  assert.equal(marker.data.match, "not_contains");
  const re = new RegExp(marker.data.pattern, marker.data.flags || "");
  assert.ok(re.test(trace("### #B - Delivery log   [implied - review / trim / augment]")));
  assert.ok(!re.test(trace("Candidates carry [implied - review / trim / augment] only when ...")));
});

test("every scenario prompt except the roadmap case states an explicit Milestone title line, because a scaffolded repo has no GitHub remote to infer one from", () => {
  const titled = NAMES.filter((n) => n !== "11-roadmap-fan-out");
  assert.equal(titled.length, NAMES.length - 1);
  for (const name of titled) {
    const body = bodyOf(read(path.join(EVALS, name, "prompt.md")));
    const lines = body.split("\n").filter((l) => /^Milestone: .+ v\d+\.\d+\.\d+$/.test(l));
    assert.deepEqual(lines.length, 1, `${name}: one Milestone line`);
    assert.match(lines[0], / v0\.1\.0$/, `${name}: version`);
    assert.ok(body.indexOf(lines[0]) > body.indexOf("# Brief:"), `${name}: the line sits in the brief`);
  }
});

test("11 states the split answer in its prompt and grades that the stated answer was used, with the three manifest graders kept", () => {
  const dir = path.join(EVALS, "11-roadmap-fan-out");
  const body = bodyOf(read(path.join(dir, "prompt.md")));
  assert.equal(body.split("\n").filter((l) => l === "Split answer: Confirm").length, 1);
  // The shape test fixes the brief heading at body line 3, so the line stands last, after a blank line, where plan step 2 takes it off the argument.
  assert.ok(body.endsWith("\n\nSplit answer: Confirm\n"));
  assert.ok(body.indexOf("# Brief:") < body.indexOf("Split answer: Confirm"));
  const used = grader("11-roadmap-fan-out", "stated-answer-used.md");
  assert.equal(used.data.type, "regex");
  assert.equal(used.data.target, "trace");
  const re = new RegExp(used.data.pattern, used.data.flags || "");
  assert.ok(re.test(trace("done.\nSplit confirmed by the stated answer.\nnext")));
  assert.ok(!re.test(trace("Split declined. Edit the brief and run /milestone-feeder:plan again.")));
  assert.ok(!re.test(trace("Plan these 6 milestones in this order?")));
  const present = graders(dir).map((g) => g.file);
  for (const kept of ["roadmap-manifest-written.md", "manifest-confirmed.md", "two-milestone-entries.md"])
    assert.ok(present.includes(kept), kept);
  assert.ok(!present.includes("split-question-asked.md"));
  for (const name of NAMES.filter((n) => n !== "11-roadmap-fan-out"))
    assert.ok(!read(path.join(EVALS, name, "prompt.md")).includes("Split answer:"), name);
});
