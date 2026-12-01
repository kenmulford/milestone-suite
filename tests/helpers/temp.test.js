"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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

test("makeTemp throws a TypeError on an empty, non-string or missing prefix", () => {
  for (const bad of ["", 7, null, {}, ["x"], undefined]) {
    assert.throws(() => makeTemp(bad), TypeError);
  }
  assert.throws(() => makeTemp(), TypeError);
});
