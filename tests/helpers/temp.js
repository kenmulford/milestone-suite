"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

// The native realpath resolves a macOS /var symlink and a Windows 8.3 short name, so a path a child process reports equals this one.
function makeTemp(prefix) {
  if (typeof prefix !== "string" || prefix === "") {
    throw new TypeError("makeTemp needs a non-empty string prefix");
  }
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

// One pool per test file: the returned function makes a folder, and one `after` hook removes them all once the file's last test ends.
function tempPool() {
  const dirs = [];
  after(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });
  return (prefix) => {
    const dir = makeTemp(prefix);
    dirs.push(dir);
    return dir;
  };
}

// Runs `fn` with `dir` as the temporary folder of this process, so what a call leaves there can be read.
function withTmp(dir, fn) {
  const saved = ["TMPDIR", "TEMP", "TMP"].map((key) => [key, process.env[key]]);
  for (const [key] of saved) process.env[key] = dir;
  try {
    return fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

module.exports = { makeTemp, tempPool, withTmp };
