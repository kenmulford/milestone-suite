"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createRepo } = require("./helpers/repo.js");

const REPO_ROOT = path.resolve(__dirname, "..");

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
  const listed = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  if (listed.status !== 0)
    throw new Error(`git ls-files failed: ${listed.stderr || listed.error}`);
  for (const file of listed.stdout.split("\0").filter(Boolean)) {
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

function inTempRepo(t, files) {
  const repo = createRepo();
  t.after(() => repo.dispose());
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(repo.root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    repo.git(["add", rel]);
  }
  return repo;
}

test("the real tree holds none of the rewrite scaffolding", () => {
  assert.deepEqual(findScaffolding(REPO_ROOT), []);
});

test("a repo with the old-code fetch script is reported by name", (t) => {
  const repo = inTempRepo(t, { [FETCH_SCRIPT]: "// fetch\n" });
  assert.deepEqual(findScaffolding(repo.root), [`${FETCH_SCRIPT} exists`]);
});

test("a repo whose scripts/evals.js names the old-code option is reported by name", (t) => {
  const repo = inTempRepo(t, {
    "scripts/evals.js": `if (arg === "--${"old"}") opts.old = true;\n`,
  });
  assert.deepEqual(findScaffolding(repo.root), [
    `scripts/evals.js names --${"old"}`,
  ]);
});

test("a tracked file outside the allowed set that names the old-code ref is reported by name", (t) => {
  const repo = inTempRepo(t, {
    "docs/notes.md": `read it with git show refs/${"old"}/x:y\n`,
    "plugins/p/skills/s/SKILL.md": `run ${"old"}-${"refs"}\n`,
  });
  assert.deepEqual(findScaffolding(repo.root).sort(), [
    `docs/notes.md names refs/${"old"}`,
    `plugins/p/skills/s/SKILL.md names ${"old"}-${"refs"}`,
  ]);
});

test("the brief, a CHANGELOG.md and a RESULTS.md at any depth may name the old-code ref", (t) => {
  const text = `refs/${"old"} ${"old"}-${"refs"} --${"old"}\n`;
  const repo = inTempRepo(t, {
    [BRIEF]: text,
    "CHANGELOG.md": text,
    "plugins/p/CHANGELOG.md": text,
    "plugins/p/evals/RESULTS.md": text,
  });
  assert.deepEqual(findScaffolding(repo.root), []);
});

test("a file that is not tracked is not searched", (t) => {
  const repo = inTempRepo(t, {});
  fs.writeFileSync(path.join(repo.root, "loose.md"), `refs/${"old"}\n`);
  assert.deepEqual(findScaffolding(repo.root), []);
});

module.exports = { findScaffolding };
