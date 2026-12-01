"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("./temp.js");

test("makeTemp returns the native real path of a new folder that starts with the prefix", () => {
  const dir = makeTemp("temp-helper-");
  try {
    assert.equal(dir, fs.realpathSync.native(dir));
    assert.ok(fs.statSync(dir).isDirectory());
    assert.ok(path.basename(dir).startsWith("temp-helper-"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("makeTemp makes a new folder on each call", () => {
  const first = makeTemp("temp-helper-");
  const second = makeTemp("temp-helper-");
  try {
    assert.notEqual(first, second);
  } finally {
    fs.rmSync(first, { recursive: true, force: true });
    fs.rmSync(second, { recursive: true, force: true });
  }
});

test("tempPool makes folders that exist during the file's tests and removes them all after its last test", () => {
  const work = makeTemp("temp-pool-");
  try {
    const out = path.join(work, "dirs.json");
    const file = path.join(work, "pool.test.js");
    fs.writeFileSync(
      file,
      `"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tempPool } = require("./temp.js");
const temp = tempPool();
const dirs = [];
test("one", () => {
  dirs.push(temp("pool-a-"), temp("pool-b-"));
  for (const dir of dirs) assert.ok(fs.statSync(dir).isDirectory());
});
test("two", () => {
  dirs.push(temp("pool-c-"));
  for (const dir of dirs) assert.ok(fs.statSync(dir).isDirectory());
  fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify(dirs));
});
`,
    );
    fs.copyFileSync(
      path.join(__dirname, "temp.js"),
      path.join(work, "temp.js"),
    );
    // NODE_TEST_CONTEXT makes a child of a test run report to its parent instead of running its own tests.
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const r = spawnSync(process.execPath, [file], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const dirs = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(dirs.length, 3);
    for (const dir of dirs) assert.ok(!fs.existsSync(dir), dir);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test("makeTemp throws a TypeError on an empty, non-string or missing prefix", () => {
  for (const bad of ["", 7, null, {}, ["x"], undefined]) {
    assert.throws(() => makeTemp(bad), TypeError);
  }
  assert.throws(() => makeTemp(), TypeError);
});
