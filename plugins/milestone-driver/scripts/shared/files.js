"use strict";

const fs = require("node:fs");
const path = require("node:path");

// The contract's reader, so the cost record and the driver's run files are read by one rule.
const { readPlain } = require("../../contracts/cost.js");

// Windows has no O_NOFOLLOW; there the lstat before each open is the only check.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

const REFUSAL_TRIES = 40;
const REFUSAL_WAIT_MS = 25;

// Windows refuses a rename onto a file that another process has open at that moment, such as a caller that polls the worker's word, and a create or a read of a file that is being deleted. Both refusals pass in milliseconds. POSIX has neither, so there a refusal is final.
function pastRefusal(fn, codeOf = (err) => err.code) {
  for (let tried = 1; ; tried++) {
    try {
      return fn();
    } catch (err) {
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(codeOf(err)) || tried >= REFUSAL_TRIES) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, REFUSAL_WAIT_MS);
    }
  }
}

const renameOver = (from, to) => pastRefusal(() => fs.renameSync(from, to));

// Written beside and renamed, so a reader never sees half a file and a link at the name is replaced, never written through.
function writeAtomic(file, text, Fail) {
  const beside = `${file}.${process.pid}.tmp`;
  try {
    fs.rmSync(beside, { force: true });
    fs.writeFileSync(beside, text, { flag: "wx" });
    renameOver(beside, file);
  } catch (err) {
    fs.rmSync(beside, { force: true });
    throw new Fail(`${file} cannot be written (${err.code || "error"})`);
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

module.exports = { NOFOLLOW, lstatOrNull, pastRefusal, readPlain, writeAtomic, plainFolder };
