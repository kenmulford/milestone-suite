"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { git } = require("../../../tests/helpers/repo.js");

const FIXTURES = path.join(__dirname, "fixtures", "live-check");
const SCAFFOLD = path.join(FIXTURES, "scaffold.js");
const CASES = fs
  .readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const tmp = tempPool();

test("the live-check fixtures hold the five seeded cases", () => {
  assert.deepEqual(CASES, [
    "built-in-named",
    "mid-fi-default",
    "no-approval-no-move",
    "user-words",
    "whole-run-order",
  ]);
});

// A live-check folder holds no git identity and no home, so the seed script must pass its own.
for (const name of CASES) {
  test(`${name}: scaffold.js seeds the case into a clean repo with one commit on develop`, () => {
    const base = tmp("designer-scaffold-");
    const cwd = fs.mkdtempSync(path.join(base, "work-"));
    const out = spawnSync(
      process.execPath,
      [SCAFFOLD, path.join(FIXTURES, name)],
      {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: fs.mkdtempSync(path.join(base, "home-")),
          TMPDIR: base,
          TERM: "dumb",
        },
        encoding: "utf8",
      },
    );
    assert.equal(out.status, 0, out.stderr);
    assert.equal(git(cwd, ["status", "--porcelain"]), "");
    assert.equal(git(cwd, ["branch", "--show-current"]).trim(), "develop");
    assert.equal(git(cwd, ["rev-list", "--count", "HEAD"]).trim(), "1");
  });
}
