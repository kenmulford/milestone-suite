"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { repoPool, commitFile, git } = require("./helpers/repo.js");

const REPO_ROOT = path.resolve(__dirname, "..");
const newRepo = repoPool();

// Each term and the script name are built from two parts so this file never matches its own search.
const FETCH_SCRIPT = `scripts/${"old"}-${"refs"}.js`;
const TERMS = [`refs/${"old"}`, `${"old"}-${"refs"}`, `--${"old"}`];
const BRIEF = "docs/briefs/2026-11-30-suite-rewrite.md";
const ALLOWED_NAMES = new Set(["CHANGELOG.md", "RESULTS.md"]);

const isAllowed = (file) =>
  file === BRIEF || ALLOWED_NAMES.has(file.split("/").pop());

// Returns one line per leftover of the rewrite scaffolding in the tracked files of the repo at root.
function findScaffolding(root) {
  const found = [];
  if (fs.existsSync(path.join(root, ...FETCH_SCRIPT.split("/"))))
    found.push(`${FETCH_SCRIPT} exists`);
  for (const file of git(root, ["ls-files", "-z"]).split("\0").filter(Boolean)) {
    if (isAllowed(file)) continue;
    const full = path.join(root, ...file.split("/"));
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const text = fs.readFileSync(full, "utf8");
    for (const term of TERMS) {
      if (text.includes(term)) found.push(`${file} names ${term}`);
    }
  }
  return found;
}

test("the real tree holds none of the rewrite scaffolding", () => {
  assert.deepEqual(findScaffolding(REPO_ROOT), []);
});

test("a repo with the old-code fetch script is reported by name", () => {
  const repo = newRepo();
  commitFile(repo, FETCH_SCRIPT, "// fetch\n");
  assert.deepEqual(findScaffolding(repo.root), [`${FETCH_SCRIPT} exists`]);
});

test("a repo whose scripts/evals.js names the old-code option is reported by name", () => {
  const repo = newRepo();
  commitFile(repo, "scripts/evals.js", `if (arg === "--${"old"}") opts.old = true;\n`);
  assert.deepEqual(findScaffolding(repo.root), [
    `scripts/evals.js names --${"old"}`,
  ]);
});

test("a tracked file outside the allowed set that names the old-code ref is reported by name", () => {
  const repo = newRepo();
  commitFile(repo, "docs/notes.md", `read it with git show refs/${"old"}/x:y\n`);
  commitFile(repo, "plugins/p/skills/s/SKILL.md", `run ${"old"}-${"refs"}\n`);
  assert.deepEqual(findScaffolding(repo.root).sort(), [
    `docs/notes.md names refs/${"old"}`,
    `plugins/p/skills/s/SKILL.md names ${"old"}-${"refs"}`,
  ]);
});

test("the brief, a CHANGELOG.md and a RESULTS.md at any depth may name the old-code ref", () => {
  const text = `refs/${"old"} ${"old"}-${"refs"} --${"old"}\n`;
  const repo = newRepo();
  for (const rel of [
    BRIEF,
    "CHANGELOG.md",
    "plugins/p/CHANGELOG.md",
    "plugins/p/evals/RESULTS.md",
  ])
    commitFile(repo, rel, text);
  assert.deepEqual(findScaffolding(repo.root), []);
});

test("a file that is not tracked is not searched", () => {
  const repo = newRepo();
  fs.writeFileSync(path.join(repo.root, "loose.md"), `refs/${"old"}\n`);
  assert.deepEqual(findScaffolding(repo.root), []);
});

module.exports = { findScaffolding };
