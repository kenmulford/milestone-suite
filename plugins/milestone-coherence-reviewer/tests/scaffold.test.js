"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { git } = require("../../../tests/helpers/repo.js");

const EVALS = path.resolve(__dirname, "..", "evals");
const SCAFFOLD = path.join(EVALS, "scaffold.js");
const CASES = [
  ["sibling-divergence", "feature/refunds-report"],
  ["stale-convention-doc", "feature/link-handles"],
  ["clean-fit", "feature/refunds-report"],
  ["domain-skill-only", "feature/session-save"],
  ["already-decided", "feature/audit-report"],
  ["app-scope", null],
];
const NO_BASH = process.platform === "win32" && "the case scripts run under bash";

const tmp = tempPool();

// A run holds no git identity and no home, so the scaffold must pass its own.
function run(name) {
  const base = tmp("coherence-scaffold-");
  const cwd = fs.mkdtempSync(path.join(base, "work-"));
  const out = spawnSync("bash", [path.join(EVALS, name, "scaffold.sh")], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: fs.mkdtempSync(path.join(base, "home-")),
      TMPDIR: base,
      TERM: "dumb",
    },
    encoding: "utf8",
  });
  return { cwd, out };
}

const driver = (cwd) =>
  JSON.parse(
    fs.readFileSync(path.join(cwd, ".milestone-config", "driver.json"), "utf8"),
  );
const lines = (text) => text.split("\n").filter(Boolean);

for (const [name, branch] of CASES) {
  test(`${name}: scaffold.sh builds develop with ${branch ? "one change commit on " + branch : "no branch"}`, { skip: NO_BASH }, () => {
    const { cwd, out } = run(name);
    assert.equal(out.status, 0, out.stderr);
    const config = driver(cwd);
    assert.equal(config.integrationBranch, "develop");
    assert.equal(config.protectedBranch, "main");
    assert.deepEqual(config.sourceGlobs, ["src/**"]);
    assert.equal(git(cwd, ["branch", "--show-current"]).trim(), branch || "develop");
    assert.equal(git(cwd, ["rev-list", "--count", "develop"]).trim(), "1");
    assert.equal(
      git(cwd, ["rev-list", "--count", "develop..HEAD"]).trim(),
      branch ? "1" : "0",
    );
    assert.equal(git(cwd, ["remote"]), "");
    assert.equal(git(cwd, ["status", "--porcelain"]), "");
  });
}

test("domain-skill-only: the skill is a tracked file, there is no .project/ and driver.json names it", { skip: NO_BASH }, () => {
  const { cwd, out } = run("domain-skill-only");
  assert.equal(out.status, 0, out.stderr);
  const files = lines(git(cwd, ["ls-files"]));
  assert.ok(files.includes(".claude/skills/secret-storage/SKILL.md"));
  assert.equal(files.filter((f) => f.startsWith(".project/")).length, 0);
  assert.deepEqual(driver(cwd).domainSkills, ["secret-storage"]);
});

test("stale-convention-doc: only the conventions doc still names toSlug", { skip: NO_BASH }, () => {
  const { cwd, out } = run("stale-convention-doc");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(lines(git(cwd, ["grep", "-l", "toSlug"])), [
    ".project/conventions.md",
  ]);
});

test("already-decided: the conventions doc names the one changed file", { skip: NO_BASH }, () => {
  const { cwd, out } = run("already-decided");
  assert.equal(out.status, 0, out.stderr);
  const changed = lines(git(cwd, ["diff", "--name-only", "develop...HEAD"]));
  assert.equal(changed.length, 1);
  const doc = fs.readFileSync(path.join(cwd, ".project", "conventions.md"), "utf8");
  assert.ok(doc.includes(changed[0]), changed[0]);
});

// scaffold.js is run by node directly, so these rows run on every platform.
function makeCase({ project = true, change = null } = {}) {
  const base = tmp("coherence-case-");
  const caseDir = path.join(base, "case");
  if (project) {
    fs.mkdirSync(path.join(caseDir, "project"), { recursive: true });
    fs.writeFileSync(path.join(caseDir, "project", "README.md"), "# sample\n");
  } else fs.mkdirSync(caseDir);
  if (change) {
    fs.mkdirSync(path.join(caseDir, "change"));
    fs.writeFileSync(path.join(caseDir, "change", "added.txt"), change);
  }
  return { caseDir, cwd: fs.mkdtempSync(path.join(base, "work-")) };
}
const node = (args, cwd, env = process.env) =>
  spawnSync(process.execPath, [SCAFFOLD, ...args], { cwd, env, encoding: "utf8" });

for (const [label, build, args] of [
  ["no argument", () => makeCase(), () => []],
  ["a missing project/", () => makeCase({ project: false }), (c) => [c.caseDir]],
  ["a change/ with no branch", () => makeCase({ change: "x\n" }), (c) => [c.caseDir]],
  ["a branch with no change/", () => makeCase(), (c) => [c.caseDir, "feature/x"]],
]) {
  test(`scaffold.js refuses ${label} with one scaffold: line and writes nothing`, () => {
    const c = build();
    const out = node(args(c), c.cwd);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /^scaffold: [^\n]+\n$/);
    assert.deepEqual(fs.readdirSync(c.cwd), []);
  });
}

test("scaffold.js ignores GIT_ variables, commits in the working folder and keeps the branch case", () => {
  const c = makeCase({ change: "added\n" });
  const env = { ...process.env, GIT_DIR: path.join(c.cwd, "no-such-dir") };
  const out = node([c.caseDir, "Feature/Add_Thing"], c.cwd, env);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(git(c.cwd, ["branch", "--show-current"]).trim(), "Feature/Add_Thing");
  assert.equal(git(c.cwd, ["rev-list", "--count", "HEAD"]).trim(), "2");
  assert.equal(git(c.cwd, ["show", "HEAD:added.txt"]), "added\n");
  assert.equal(git(c.cwd, ["remote"]), "");
});
