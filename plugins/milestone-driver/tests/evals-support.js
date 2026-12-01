"use strict";

// Shared by the build, entry and triage eval layout tests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");

const readText = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");

// Every file under `dir` as a path relative to `base` with forward slashes, sorted; a folder that is not there holds none.
function walk(dir, base = dir) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, base));
    else found.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return found.sort();
}

// frontmatter.js reads a list as `[a, b]` text or as an array.
const listOf = (value) =>
  Array.isArray(value) ? value : String(value).replace(/^\[|\]$/g, "").split(/\s*,\s*/);

// The parsed grader file; `label` names it in a failure.
function graderDoc(file, label = file) {
  const doc = parseFrontmatter(readText(file));
  assert.deepEqual(doc.errors, [], label);
  return doc;
}

// Runs a case's scaffold.sh in `cwd` with exactly `env`, as the eval runner does.
function runScaffold(script, { cwd, env }) {
  return spawnSync("bash", [script], { cwd, env, encoding: "utf8" });
}

module.exports = { readText, walk, listOf, graderDoc, runScaffold };
