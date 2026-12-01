"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// The native realpath resolves a macOS /var symlink and a Windows 8.3 short name, so a path a child process reports equals this one.
function makeTemp(prefix) {
  if (typeof prefix !== "string" || prefix === "") {
    throw new TypeError("makeTemp needs a non-empty string prefix");
  }
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

module.exports = { makeTemp };
