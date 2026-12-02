"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { runtimeDir } = require("../../contracts/runtime-dir.js");
const { lstatOrNull } = require("./files.js");
const { oneLine } = require("./text.js");

// The folder of a run branch under .milestone-config/.runtime/driver/.
const folderName = (branch) => branch.replaceAll("/", "-");

// Made under runtimeDir, which refuses a folder with a tracked file or a link in it. `fail(message)` returns the error the caller stops with.
function ensureRunFolder(repo, name, fail) {
  let driver;
  try {
    driver = runtimeDir("driver", repo);
  } catch (err) {
    throw fail(err.message);
  }
  const folder = path.join(driver, name);
  if (lstatOrNull(folder) === null) {
    try {
      fs.mkdirSync(folder);
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  const st = lstatOrNull(folder);
  if (st === null || st.isSymbolicLink() || !st.isDirectory()) throw fail(`${oneLine(folder)} is not a plain folder`);
  return folder;
}

module.exports = { folderName, ensureRunFolder };
