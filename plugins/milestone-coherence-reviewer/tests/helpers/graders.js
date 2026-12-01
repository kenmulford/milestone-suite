"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parseFrontmatter } = require("../../../../scripts/frontmatter.js");

const EVALS = path.resolve(__dirname, "..", "..", "evals");

// Reads evals/<evalCase>/graders/<name>.md and asserts its frontmatter parses clean; <name> may carry the .md.
function grader(evalCase, name) {
  const file = name.endsWith(".md") ? name : `${name}.md`;
  const doc = parseFrontmatter(
    fs.readFileSync(path.join(EVALS, evalCase, "graders", file), "utf8"),
  );
  assert.deepEqual(doc.errors, [], `${evalCase}/${file}`);
  return doc;
}

const regexOf = ({ data }) => new RegExp(data.pattern, data.flags);

function satisfies(doc, text) {
  const found = regexOf(doc).test(text);
  return doc.data.match === "not_contains" ? !found : found;
}

module.exports = { grader, regexOf, satisfies };
