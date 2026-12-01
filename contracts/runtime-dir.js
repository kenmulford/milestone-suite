"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// Lower case only: Designer and designer. name the designer folder on some file systems, and the prune skip compares the exact name.
const NAME = /^[a-z][a-z0-9-]*$/;
const USAGE = `usage: node runtime-dir.js <name>, where name matches ${NAME}`;

function validName(name) {
  return typeof name === "string" && NAME.test(name);
}

// A worktree has .git as a file, so any entry of that name marks the root.
function repoRoot(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (lstatOrNull(path.join(dir, ".git")) !== null) return dir;
    if (path.dirname(dir) === dir) return start;
  }
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

// A folder's own mtime ignores rewritten files below it, so age is the newest mtime in the tree; a link counts as itself.
// An entry that is gone counts as no entry.
function newestMtime(p) {
  try {
    const st = fs.lstatSync(p);
    let newest = st.mtimeMs;
    if (st.isDirectory()) {
      for (const child of fs.readdirSync(p)) {
        newest = Math.max(newest, newestMtime(path.join(p, child)));
      }
    }
    return newest;
  } catch (err) {
    if (err.code === "ENOENT") return -Infinity;
    throw err;
  }
}

// A link on the path would let a write or removal land outside the repo, so each part is checked before and after it is created.
function ensureDir(p) {
  let st = lstatOrNull(p);
  if (st === null) {
    try {
      fs.mkdirSync(p);
    } catch (err) {
      // Another run may create the part first; the check below still rejects a link or a file.
      if (err.code !== "EEXIST") throw err;
    }
    st = lstatOrNull(p);
  }
  if (st === null || st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`${p} must be a real folder, not a link or a file`);
  }
}

function runtimeDir(name, root = process.cwd(), now = Date.now()) {
  if (!validName(name)) throw new Error(USAGE);
  const realRoot = fs.realpathSync(root);
  const parts = [".milestone-config", ".runtime", name];
  let dir = realRoot;
  for (const part of parts) {
    dir = path.join(dir, part);
    ensureDir(dir);
  }
  if (fs.realpathSync(dir) !== dir)
    throw new Error(`${dir} resolves elsewhere`);

  const ignore = path.join(path.dirname(dir), ".gitignore");
  const ignoreStat = lstatOrNull(ignore);
  if (
    ignoreStat !== null &&
    (ignoreStat.isSymbolicLink() || !ignoreStat.isFile())
  ) {
    throw new Error(`${ignore} must be a regular file, not a link`);
  }
  if (ignoreStat === null || fs.readFileSync(ignore, "utf8") !== "*\n")
    fs.writeFileSync(ignore, "*\n");

  // A design set under designer/ waits for review, so it is never pruned.
  if (name !== "designer") {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      try {
        // rmSync removes a link itself and never the folder it points to.
        if (now - newestMtime(full) > MAX_AGE_MS) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch (err) {
        process.stderr.write(`could not remove ${full}: ${err.message}\n`);
      }
    }
  }
  return dir;
}

module.exports = { runtimeDir };

if (require.main === module) {
  const name = process.argv[2];
  if (!validName(name)) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
  } else {
    try {
      process.stdout.write(`${runtimeDir(name, repoRoot(process.cwd()))}\n`);
    } catch (err) {
      process.stderr.write(`${err.message}\n`);
      process.exitCode = 1;
    }
  }
}
