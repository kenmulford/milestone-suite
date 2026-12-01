"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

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
function newestMtime(p) {
  const st = fs.lstatSync(p);
  let newest = st.mtimeMs;
  if (st.isDirectory()) {
    for (const child of fs.readdirSync(p)) {
      newest = Math.max(newest, newestMtime(path.join(p, child)));
    }
  }
  return newest;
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

// A committed link would take a write outside the repo and a committed file would pass for an earlier run's output, so a tracked entry stops the run. A folder outside a repo, or no git, has nothing tracked.
function assertNothingTracked(root) {
  const out = spawnSync(
    "git",
    ["-C", root, "ls-files", "-z", "--", ":(icase).milestone-config"],
    { encoding: "utf8" },
  );
  if (out.error || out.status !== 0) return;
  for (const entry of out.stdout.split("\0")) {
    const lower = entry.toLowerCase();
    if (
      lower === ".milestone-config" ||
      lower === ".milestone-config/.runtime" ||
      lower.startsWith(".milestone-config/.runtime/")
    ) {
      throw new Error(
        `${entry} is tracked by git; a runtime folder holds no tracked file`,
      );
    }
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
  assertNothingTracked(realRoot);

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
        // An entry that changed during the scan is kept for the next run.
        if (err.code === "ENOENT") continue;
        process.stderr.write(`could not remove ${full}: ${err.message}\n`);
      }
    }
  }
  // A link left after the prune is younger than the age limit, and designer is never pruned, so a link in either would be followed by the next write.
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = lstatOrNull(full);
    if (
      st !== null &&
      st.isSymbolicLink() &&
      now - st.mtimeMs <= MAX_AGE_MS
    ) {
      throw new Error(`${full} must not be a link`);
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
