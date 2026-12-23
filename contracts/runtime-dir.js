"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// Lower case only: Designer and designer. name the designer folder on some file systems, and the prune skip compares the exact name.
const NAME = /^[a-z][a-z0-9-]*$/;
const USAGE = `usage: node runtime-dir.js <name>, where name matches ${NAME}`;

function validName(name) {
  return typeof name === "string" && NAME.test(name);
}

// A worktree has .git as a file, so any entry of that name marks the root.
function gitDirOf(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (lstatOrNull(path.join(dir, ".git")) !== null) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

function repoRoot(start) {
  return gitDirOf(start) ?? start;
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

// Device and inode name a file whatever its spelling; a part that is missing has no id.
function idOf(p) {
  try {
    const st = fs.lstatSync(p, { bigint: true });
    return `${st.dev}:${st.ino}`;
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return null;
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

// A committed link would take a write outside the repo and a committed file would pass for an earlier run's output, so a tracked entry stops the run. Only a folder with no .git at or above it, or no git program, has nothing to list; any other failure stops the run, because a check that fails open can be forced to.
function assertNothingTracked(root) {
  if (gitDirOf(root) === null) return;
  // GIT_DIR, GIT_INDEX_FILE and GIT_LITERAL_PATHSPECS change what git lists, so the child gets none of them.
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Windows names are case-insensitive, so git_dir is GIT_DIR there.
    if (!key.toUpperCase().startsWith("GIT_")) env[key] = value;
  }
  // Windows starts a git.exe found in the current folder, and a checkout can hold one, so the child gets the variable that stops the search there. It is set in the parent too, because the search reads the parent's value, and the parent's own value goes back after the spawn.
  env[NO_CWD_EXE] = "1";
  const had = Object.hasOwn(process.env, NO_CWD_EXE);
  const saved = process.env[NO_CWD_EXE];
  process.env[NO_CWD_EXE] = "1";
  let out;
  try {
    out = spawnSync("git", ["-C", root, "ls-files", "-z"], {
      encoding: "utf8",
      maxBuffer: Infinity,
      env,
    });
  } finally {
    if (had) process.env[NO_CWD_EXE] = saved;
    else delete process.env[NO_CWD_EXE];
  }
  if (out.error && out.error.code === "ENOENT") return;
  if (out.error || out.status !== 0) {
    const detail = out.error
      ? out.error.message
      : out.stderr.split("\n")[0] ||
        `git exited with ${out.status ?? out.signal}`;
    throw new Error(`cannot list tracked files in ${root}: ${detail}`);
  }
  // A file system can fold a name beyond ASCII case, so a spelling is also the folder when it is the same file.
  const config = idOf(path.join(root, ".milestone-config"));
  const runtime = idOf(path.join(root, ".milestone-config", ".runtime"));
  const firstSeen = new Map();
  const pairSeen = new Map();
  const same = (seen, key, rel, id) => {
    if (!seen.has(key)) {
      seen.set(key, id !== null && idOf(path.join(root, ...rel)) === id);
    }
    return seen.get(key);
  };
  for (const entry of out.stdout.split("\0")) {
    if (entry === "") continue;
    const lower = entry.toLowerCase();
    let tracked =
      lower === ".milestone-config" ||
      lower === ".milestone-config/.runtime" ||
      lower.startsWith(".milestone-config/.runtime/");
    if (!tracked) {
      const [first, second] = entry.split("/");
      tracked =
        same(firstSeen, first, [first], config) &&
        (second === undefined ||
          same(pairSeen, `${first}/${second}`, [first, second], runtime));
    }
    if (tracked) {
      throw new Error(
        `${entry} is tracked by git; a runtime folder holds no tracked file`,
      );
    }
  }
}

// A link anywhere in the folder would be followed by the next write, and the prune leaves a link in designer and a link below the first level, so the whole tree is walked and no link is entered. `skips` names a folder that the walk stays out of.
function assertNoLinks(dir, skips) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    // An entry that vanished is skipped; a folder that cannot be listed is unchecked, and a link in it would be followed.
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return;
    throw new Error(`cannot check ${dir} for links: ${err.message}`);
  }
  for (const entry of names) {
    const full = path.join(dir, entry);
    const st = lstatOrNull(full);
    if (st === null) continue;
    if (st.isSymbolicLink()) throw new Error(`${full} must not be a link`);
    if (st.isDirectory() && !skips(full)) assertNoLinks(full, skips);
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
  // driver/<run>/check-tree is the worktree of a mid-build check. It holds the links that the repo tracks and that its commands make, and no script writes through it. A link at that name is still refused.
  assertNoLinks(dir, (full) => name === "driver" && path.basename(full) === "check-tree" && path.dirname(path.dirname(full)) === dir);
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
