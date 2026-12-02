"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { repoPool } = require("../../../../tests/helpers/repo.js");
const { fold } = require("../../../../tests/helpers/skill-lines.js");

const SCRIPT = path.resolve(__dirname, "..", "..", "scripts", "design-set.js");
const RUNTIME = ".milestone-config/.runtime/designer";

const repoOf = repoPool();

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

// A swap that finds nothing would leave the fixture whole and make its test pass for the wrong reason.
function swap(text, from, to) {
  assert.ok(text.includes(from), `fixture lacks ${JSON.stringify(from)}`);
  return text.replace(from, to);
}

const stagingPath = (repo, name) => path.join(repo.root, ...RUNTIME.split("/"), name);

// One repo is made on first use and shared by every stage() call that names none, each under a fresh slug.
let shared = null;
let count = 0;
const sharedRepo = () => (shared ??= repoOf());

// Stages the files of a set, a map of a path in the set to its content, and returns the repo, the slug and the staging folder.
function stage(files, { repo = sharedRepo(), name = `set-${++count}` } = {}) {
  const dir = stagingPath(repo, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) write(dir, rel, content);
  return { repo, name, dir };
}

// The script as a child process, for the cases that read its exit code, its bytes, its working folder or its PATH.
function cli(repo, sub, args, { cwd = repo.root, env = repo.env } = {}) {
  const out = spawnSync(process.execPath, [SCRIPT, sub, ...args], { cwd, env, encoding: "utf8" });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

// A refusal is one stderr line, an empty stdout and the status asked for; the line is returned.
function refused(out, status) {
  assert.equal(out.status, status, out.stderr + out.stdout);
  assert.equal(out.stdout, "");
  const parts = out.stderr.split("\n");
  assert.equal(parts.length, 2, out.stderr);
  assert.equal(parts[1], "");
  return parts[0];
}

// One row for every entry below dir, with a file's mtime and bytes, so a refusal or a rewrite shows. skip(rel) leaves an entry and what is below it out.
function tree(dir, { skip = () => false } = {}) {
  const rows = [];
  const walk = (cur) => {
    for (const e of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(cur, e.name);
      const rel = fold(path.relative(dir, full));
      if (skip(rel)) continue;
      const st = fs.lstatSync(full);
      const what = st.isDirectory() ? "dir" : st.isSymbolicLink() ? `link ${fold(fs.readlinkSync(full))}` : `${st.mtimeMs}:${fs.readFileSync(full).toString("base64")}`;
      rows.push(`${rel} ${what}`);
      if (st.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return rows.join("\n");
}

function commitSet(repo, name, files) {
  for (const [rel, content] of Object.entries(files)) write(repo.root, `docs/designs/${name}/${rel}`, content);
  repo.git(["add", "--", `docs/designs/${name}`]);
  repo.git(["commit", "-m", `add ${name}`]);
}

module.exports = { SCRIPT, RUNTIME, write, swap, stagingPath, sharedRepo, stage, cli, refused, tree, commitSet };
