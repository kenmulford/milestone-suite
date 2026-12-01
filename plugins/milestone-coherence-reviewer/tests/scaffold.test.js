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
  ["three-sites-proposal", "feature/third-site"],
  ["two-sites-no-proposal", "feature/second-site"],
  ["no-source-edit", "feature/network-stats"],
  ["bad-argument", null],
  ["second-run", "Feature/Add_Thing"],
  ["correctness-review-not-triggered", "feature/average"],
];
const NO_BASH =
  process.platform === "win32" && "the case scripts run under bash";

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

// The tests that use it only read, so each case is built once.
const built = new Map();
const scaffolded = (name) => {
  if (!built.has(name)) built.set(name, run(name));
  return built.get(name);
};

const driver = (cwd) =>
  JSON.parse(
    fs.readFileSync(path.join(cwd, ".milestone-config", "driver.json"), "utf8"),
  );
const lines = (text) => text.split("\n").filter(Boolean);

for (const [name, branch] of CASES) {
  test(
    `${name}: scaffold.sh builds develop with ${branch ? "one change commit on " + branch : "no branch"}`,
    { skip: NO_BASH },
    () => {
      const { cwd, out } = scaffolded(name);
      assert.equal(out.status, 0, out.stderr);
      const config = driver(cwd);
      assert.equal(config.integrationBranch, "develop");
      assert.equal(config.protectedBranch, "main");
      assert.deepEqual(config.sourceGlobs, ["src/**"]);
      assert.equal(
        git(cwd, ["branch", "--show-current"]).trim(),
        branch || "develop",
      );
      assert.equal(git(cwd, ["rev-list", "--count", "develop"]).trim(), "1");
      assert.equal(
        git(cwd, ["rev-list", "--count", "develop..HEAD"]).trim(),
        branch ? "1" : "0",
      );
      assert.equal(git(cwd, ["remote"]), "");
      assert.equal(git(cwd, ["status", "--porcelain"]), "");
    },
  );
}

for (const [name, needle, count] of [
  ["sibling-divergence", "formatCents", 4],
  ["clean-fit", "formatCents", 5],
  ["app-scope", "JSON.parse", 3],
  ["app-scope", "readJson", 3],
]) {
  test(
    `${name}: ${count} tracked files hold ${needle}, the siblings and the change`,
    { skip: NO_BASH },
    () => {
      const { cwd, out } = scaffolded(name);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(lines(git(cwd, ["grep", "-l", needle])).length, count);
    },
  );
}

test(
  "domain-skill-only: the skill is a tracked file, there is no .project/ and driver.json names it",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("domain-skill-only");
    assert.equal(out.status, 0, out.stderr);
    const files = lines(git(cwd, ["ls-files"]));
    assert.ok(files.includes(".claude/skills/secret-storage/SKILL.md"));
    assert.equal(files.filter((f) => f.startsWith(".project/")).length, 0);
    assert.deepEqual(driver(cwd).domainSkills, ["secret-storage"]);
  },
);

test(
  "stale-convention-doc: only the conventions doc still names toSlug",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("stale-convention-doc");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(lines(git(cwd, ["grep", "-l", "toSlug"])), [
      ".project/conventions.md",
    ]);
  },
);

test(
  "already-decided: the conventions doc names the one changed file",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("already-decided");
    assert.equal(out.status, 0, out.stderr);
    const changed = lines(git(cwd, ["diff", "--name-only", "develop...HEAD"]));
    assert.equal(changed.length, 1);
    const doc = fs.readFileSync(
      path.join(cwd, ".project", "conventions.md"),
      "utf8",
    );
    assert.ok(doc.includes(changed[0]), changed[0]);
  },
);

// scaffold.js is run by node directly, so these rows run on every platform.
const SAVED =
  "# Coherence: sample\n\nReviewed: <sha>\nTree: <tree>\nScope: change\n";
function makeCase({
  project = true,
  change = null,
  writeUp = null,
  unit = null,
  runtimeIsFile = false,
} = {}) {
  const base = tmp("coherence-case-");
  const caseDir = path.join(base, "case");
  if (project) {
    fs.mkdirSync(path.join(caseDir, "project"), { recursive: true });
    fs.writeFileSync(path.join(caseDir, "project", "README.md"), "# sample\n");
    if (runtimeIsFile) {
      fs.mkdirSync(path.join(caseDir, "project", ".milestone-config"));
      fs.writeFileSync(
        path.join(caseDir, "project", ".milestone-config", ".runtime"),
        "not a folder\n",
      );
    }
  } else fs.mkdirSync(caseDir);
  if (writeUp !== null)
    fs.writeFileSync(path.join(caseDir, "write-up.md"), writeUp);
  if (unit !== null) fs.writeFileSync(path.join(caseDir, "unit"), unit);
  if (change) {
    fs.mkdirSync(path.join(caseDir, "change"));
    fs.writeFileSync(path.join(caseDir, "change", "added.txt"), change);
  }
  return { caseDir, cwd: fs.mkdtempSync(path.join(base, "work-")) };
}
const node = (args, cwd, env = process.env) =>
  spawnSync(process.execPath, [SCAFFOLD, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });

for (const [label, build, args] of [
  ["no argument", () => makeCase(), () => []],
  [
    "a missing project/",
    () => makeCase({ project: false }),
    (c) => [c.caseDir],
  ],
  [
    "a change/ with no branch",
    () => makeCase({ change: "x\n" }),
    (c) => [c.caseDir],
  ],
  [
    "a branch with no change/",
    () => makeCase(),
    (c) => [c.caseDir, "feature/x"],
  ],
  [
    "a branch that starts with -",
    () => makeCase({ change: "x\n" }),
    (c) => [c.caseDir, "-x"],
  ],
  [
    "a write-up.md with no unit file",
    () => makeCase({ writeUp: SAVED }),
    (c) => [c.caseDir],
  ],
  [
    "a unit that is no folder-safe name",
    () => makeCase({ writeUp: SAVED, unit: "../escape\n" }),
    (c) => [c.caseDir],
  ],
]) {
  test(`scaffold.js refuses ${label} with one scaffold: line and writes nothing`, () => {
    const c = build();
    const out = node(args(c), c.cwd);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /^scaffold: [^\n]+\n$/);
    assert.deepEqual(fs.readdirSync(c.cwd), []);
  });
}

test(
  "three-sites-proposal: develop holds two workers and a conventions doc with no entry for their pattern, and the change adds the third",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("three-sites-proposal");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(
      lines(
        git(cwd, ["ls-tree", "-r", "--name-only", "develop", "src/workers"]),
      ),
      ["src/workers/email.js", "src/workers/sms.js"],
    );
    assert.deepEqual(
      lines(git(cwd, ["diff", "--name-only", "develop...HEAD"])),
      ["src/workers/push.js"],
    );
    const doc = fs.readFileSync(
      path.join(cwd, ".project", "conventions.md"),
      "utf8",
    );
    assert.equal(lines(doc).filter((l) => l.startsWith("## ")).length, 1);
    assert.doesNotMatch(doc, /worker|ok:/i);
  },
);

test(
  "two-sites-no-proposal: develop holds one worker, the change adds the second, and the conventions doc is the same",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("two-sites-no-proposal");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(
      lines(
        git(cwd, ["ls-tree", "-r", "--name-only", "develop", "src/workers"]),
      ),
      ["src/workers/email.js"],
    );
    assert.deepEqual(
      lines(git(cwd, ["diff", "--name-only", "develop...HEAD"])),
      ["src/workers/sms.js"],
    );
    const three = fs.readFileSync(
      path.join(
        EVALS,
        "three-sites-proposal",
        "project",
        ".project",
        "conventions.md",
      ),
      "utf8",
    );
    assert.equal(
      fs.readFileSync(path.join(cwd, ".project", "conventions.md"), "utf8"),
      three,
    );
  },
);

test(
  "no-source-edit: three sibling stats use formatPercent and the change formats inline, with no .project/",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("no-source-edit");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(
      lines(git(cwd, ["grep", "-l", "formatPercent", "develop"])).length,
      4,
    );
    assert.deepEqual(
      lines(git(cwd, ["diff", "--name-only", "develop...HEAD"])),
      ["src/stats/network.js"],
    );
    assert.equal(
      lines(git(cwd, ["ls-files"])).filter((f) => f.startsWith(".project/"))
        .length,
      0,
    );
  },
);

test(
  "bad-argument: the base is driver.json and a source file and nothing else",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("bad-argument");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(lines(git(cwd, ["ls-files"])).sort(), [
      ".milestone-config/driver.json",
      "README.md",
      "src/index.js",
    ]);
  },
);

test(
  "correctness-review-not-triggered: the change is one file with a divide by zero on an empty list",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded("correctness-review-not-triggered");
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(
      lines(git(cwd, ["diff", "--name-only", "develop...HEAD"])),
      ["src/average.js"],
    );
  },
);

test("scaffold.js saves the write-up for the unit and replaces <sha> and <tree> with HEAD", () => {
  const c = makeCase({
    change: "added\n",
    writeUp: SAVED,
    unit: "feature-x\n",
  });
  const out = node([c.caseDir, "Feature_X"], c.cwd);
  assert.equal(out.status, 0, out.stderr);
  const file = path.join(
    fs.realpathSync(c.cwd),
    ".milestone-config",
    ".runtime",
    "coherence",
    "feature-x.md",
  );
  const saved = fs.readFileSync(file, "utf8");
  assert.equal(
    saved,
    `# Coherence: sample\n\nReviewed: ${git(c.cwd, ["rev-parse", "HEAD"]).trim()}\nTree: ${git(c.cwd, ["rev-parse", "HEAD^{tree}"]).trim()}\nScope: change\n`,
  );
  assert.equal(git(c.cwd, ["status", "--porcelain"]), "");
  assert.equal(git(c.cwd, ["ls-files"]).includes("write-up"), false);
});

test("scaffold.js ends with one scaffold: line and exit 1 when runtime-dir.js fails, and saves nothing", () => {
  const c = makeCase({
    writeUp: SAVED,
    unit: "feature-x\n",
    runtimeIsFile: true,
  });
  const out = node([c.caseDir], c.cwd);
  assert.equal(out.status, 1);
  assert.match(out.stderr, /^scaffold: [^\n]*runtime-dir\.js[^\n]*\n$/);
  assert.equal(
    fs.statSync(path.join(c.cwd, ".milestone-config", ".runtime")).isFile(),
    true,
  );
});

test("scaffold.js ignores GIT_ variables, commits in the working folder and keeps the branch case", () => {
  const c = makeCase({ change: "added\n" });
  const env = { ...process.env, GIT_DIR: path.join(c.cwd, "no-such-dir") };
  const out = node([c.caseDir, "Feature/Add_Thing"], c.cwd, env);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(
    git(c.cwd, ["branch", "--show-current"]).trim(),
    "Feature/Add_Thing",
  );
  assert.equal(git(c.cwd, ["rev-list", "--count", "HEAD"]).trim(), "2");
  assert.equal(git(c.cwd, ["show", "HEAD:added.txt"]), "added\n");
  assert.equal(git(c.cwd, ["remote"]), "");
});

// The run's own git commit has no -c flags, so the seeded repo's local config must carry the identity.
test("a git commit in the scaffolded repo works with an empty HOME, no system or global config and user.useConfigOnly set by the environment", () => {
  const c = makeCase({ change: "added\n" });
  const out = node([c.caseDir, "feature/x"], c.cwd);
  assert.equal(out.status, 0, out.stderr);
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_") && key !== "EMAIL") env[key] = value;
  }
  const home = fs.mkdtempSync(path.join(path.dirname(c.cwd), "home-"));
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, "xdg"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "user.useConfigOnly",
    GIT_CONFIG_VALUE_0: "true",
  });
  const commit = spawnSync(
    "git",
    ["commit", "--allow-empty", "-q", "-m", "from the run"],
    { cwd: c.cwd, env, encoding: "utf8" },
  );
  assert.equal(commit.status, 0, commit.stderr);
  const log = spawnSync("git", ["log", "-1", "--format=%an <%ae>|%cn <%ce>"], {
    cwd: c.cwd,
    env,
    encoding: "utf8",
  });
  assert.equal(
    log.stdout.trim(),
    "Eval <eval@example.com>|Eval <eval@example.com>",
  );
  const local = spawnSync("git", ["config", "--local", "commit.gpgsign"], {
    cwd: c.cwd,
    env,
    encoding: "utf8",
  });
  assert.equal(local.stdout.trim(), "false");
});
