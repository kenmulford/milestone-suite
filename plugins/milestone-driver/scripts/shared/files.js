"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { oneLine } = require("./text.js");

// Windows has no O_NOFOLLOW; there the lstat before each open is the only check.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

// {bytes, mode} of a regular file, or null when it is missing. The file is never followed when it is a link, and any other failure is a `Fail` that names `what`.
function readPlain(file, what, Fail) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
  if (!st.isFile()) throw new Fail(`${what} is not a regular file`);
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
    try {
      return { bytes: fs.readFileSync(fd), mode: st.mode & 0o777 };
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
}

// True when every part of folder below repo is a real folder and none is a link.
function plainFolder(repo, folder) {
  let at = repo;
  for (const part of path.relative(repo, folder).split(path.sep)) {
    at = path.join(at, part);
    const st = lstatOrNull(at);
    if (st === null || st.isSymbolicLink() || !st.isDirectory()) return false;
  }
  return true;
}

module.exports = { NOFOLLOW, lstatOrNull, readPlain, plainFolder };
