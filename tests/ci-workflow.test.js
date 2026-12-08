"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ci = fs.readFileSync(
  path.join(root, ".github", "workflows", "ci.yml"),
  "utf8",
);
const attributes = fs.readFileSync(path.join(root, ".gitattributes"), "utf8");
const profile = JSON.parse(
  fs.readFileSync(path.join(root, ".milestone-config", "driver.json"), "utf8"),
);

function job(name) {
  const lines = ci.split("\n");
  const start = lines.findIndex((l) => l === `  ${name}:`);
  assert.ok(start >= 0, `job ${name} is missing`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(
    (l) => /^ {0,2}\S/.test(l) && !l.startsWith("  #"),
  );
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

function runLines(block) {
  return [...block.matchAll(/^\s*run: (.+)$/gm)].map((m) => m[1]);
}

test("the trigger is pull_request to develop and main with no filter and no push", () => {
  const on = ci.slice(ci.indexOf("\non:"), ci.indexOf("\npermissions:"));
  assert.match(on, /^ {2}pull_request:\n {4}branches: \[develop, main\]\n?$/m);
  assert.doesNotMatch(ci, /^\s*paths(-ignore)?:/m);
  assert.doesNotMatch(ci, /^\s*push:/m);
});

test("job tests runs unitTestCmd in four shards on Linux and Windows on Node 26", () => {
  const block = job("tests");
  const sharded = profile.unitTestCmd.replace(
    /^node --test /,
    "node --test --test-shard=${{ matrix.shard }}/4 ",
  );
  assert.notEqual(sharded, profile.unitTestCmd);
  assert.ok(runLines(block).includes(sharded));
  assert.match(block, /os: \[ubuntu-latest, windows-latest\]$/m);
  assert.match(block, /shard: \[1, 2, 3, 4\]$/m);
  assert.match(block, /fail-fast: false/);
  assert.match(block, /node-version: 26/);
  assert.match(block, /shell: bash/);
});

test("job unit-tests needs tests, runs always and reads needs.tests.result", () => {
  const block = job("unit-tests");
  assert.match(block, /^ {4}needs: tests$/m);
  assert.match(block, /^ {4}if: always\(\)$/m);
  assert.match(block, /\$\{\{ needs\.tests\.result \}\}/);
  assert.deepEqual(runLines(block), ['test "$TESTS_RESULT" = success']);
});

test("job preflight installs Claude Code 2.1.332 and runs preflightCmd verbatim", () => {
  const lines = runLines(job("preflight"));
  const install = lines.indexOf(
    "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.332",
  );
  assert.ok(install >= 0);
  assert.ok(lines.indexOf(profile.preflightCmd) > install);
  assert.ok(
    lines.some(
      (l) => l.includes("$HOME/.local/bin") && l.includes("$GITHUB_PATH"),
    ),
  );
});

test("the Install Claude Code step runs in bash, so the pipe fails when the download fails", () => {
  const block = job("preflight");
  const start = block.indexOf("- name: Install Claude Code");
  assert.ok(start >= 0);
  const next = block.indexOf("\n      - ", start);
  const step = block.slice(start, next < 0 ? undefined : next);
  assert.match(step, /^ {8}shell: bash$/m);
});

test("the workflow keeps read-only permissions and checks out in every job", () => {
  assert.match(ci, /^permissions:\n {2}contents: read$/m);
  for (const name of ["tests", "preflight"])
    assert.match(job(name), /uses: actions\/checkout@v4/);
});

test(".gitattributes holds the single rule * text=auto eol=lf", () => {
  assert.equal(attributes, "* text=auto eol=lf\n");
});
