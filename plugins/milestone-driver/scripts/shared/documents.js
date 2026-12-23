"use strict";

// What gate.js and ready.js share to judge a rerun of the failed unit tests: whether only documents lie between two trees.

const { runGit } = require("../../hooks/guard/profile.js");

const TREE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Agents run on these, so a change to one can change what a test sees.
const AGENT_FOLDERS = ["agents", "references"];

function isDocument(file) {
  const folders = file.split("/");
  const name = folders.pop();
  if (name === "SKILL.md" || folders.some((f) => AGENT_FOLDERS.includes(f))) return false;
  return name === "README.md" || name === "CHANGELOG.md" || folders.includes("docs");
}

// False for equal trees, so a rerun never rests on a change nobody made, and false for anything git cannot compare, because the trees come from a file. --no-renames keeps a source file that moved into docs/ on the list.
function documentsOnly(repo, from, to) {
  if (![from, to].every((tree) => typeof tree === "string" && TREE.test(tree))) return false;
  const r = runGit(repo, ["-C", repo, "--no-optional-locks", "diff-tree", "-r", "-z", "--name-only", "--no-renames", "--ignore-submodules=none", from, to]);
  if (r.error || r.status !== 0) return false;
  const files = r.stdout.split("\0").filter((f) => f !== "");
  return files.length > 0 && files.every(isDocument);
}

module.exports = { documentsOnly };
