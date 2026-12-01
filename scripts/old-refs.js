#!/usr/bin/env node
"use strict";

// Fetches the pinned old plugin commits and this repo's PR heads into refs/old/*
// so agents read old code with `git show` and `git grep` without a copy in the tree.
const { execFileSync } = require("node:child_process");

const DEFAULT_BASE = "https://github.com/kenmulford";
const DEFAULT_SUITE_REMOTE =
  "https://github.com/kenmulford/milestone-suite.git";

const PLUGIN_COMMITS = {
  "milestone-bootstrapper": "849716174a9b829ea0d28af939e589223fd04a89",
  "milestone-coherence-reviewer": "595882b5b2ccdc5a7f2e2ffc4115af402b125f62",
  "milestone-designer": "198d3bc0ff15675c1cb950cc6dda067f530b0322",
  "milestone-driver": "8e8b2ead046bdf888a2d0331817d6c23b3ba5607",
  "milestone-feeder": "da20a4cd6908cf09670ac03607fee6205f821d6c",
};

const SUITE_PULLS = [63, 53];

// An entry with `plugin` fetches <base>/<plugin>.git; an entry without it fetches the suite remote.
const DEFAULT_ENTRIES = [
  ...Object.entries(PLUGIN_COMMITS).map(([plugin, source]) => ({
    name: plugin,
    plugin,
    source,
  })),
  ...SUITE_PULLS.map((n) => ({
    name: `suite-pr-${n}`,
    source: `refs/pull/${n}/head`,
  })),
];

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function refExists(cwd, ref) {
  try {
    git(cwd, ["show-ref", "--verify", "--quiet", ref]);
    return true;
  } catch {
    return false;
  }
}

// null when the ref does not peel to a commit, so the caller fetches it again.
function refCommit(cwd, ref) {
  try {
    return git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  } catch {
    return null;
  }
}

function firstErrorLine(err) {
  const text = String((err && err.stderr) || (err && err.message) || "");
  return (
    text
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) || "git fetch failed"
  );
}

function fetchOldRefs({
  cwd,
  base = DEFAULT_BASE,
  suiteRemote = DEFAULT_SUITE_REMOTE,
  entries = DEFAULT_ENTRIES,
} = {}) {
  const root =
    cwd || git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  const result = { fetched: [], skipped: [], failed: [], errors: {} };

  for (const entry of entries) {
    const ref = `refs/old/${entry.name}`;
    const exists = refExists(root, ref);
    // A pull head has no pin, so any commit of a suite ref stands; a plugin ref is skipped only at its pin.
    if (exists && (!entry.plugin || refCommit(root, ref) === entry.source)) {
      result.skipped.push(ref);
      continue;
    }
    const remote = entry.plugin ? `${base}/${entry.plugin}.git` : suiteRemote;
    try {
      // A plugin entry pins one commit, so a depth-1 fetch suffices; a suite PR head needs its parents for diffs.
      const depth = entry.plugin ? ["--depth", "1"] : [];
      git(root, [
        "fetch",
        ...depth,
        "--no-tags",
        remote,
        // The + moves a ref that sits at another commit; a failed fetch leaves it in place.
        `${exists ? "+" : ""}${entry.source}:${ref}`,
      ]);
      result.fetched.push(ref);
    } catch (err) {
      result.failed.push(ref);
      result.errors[ref] = firstErrorLine(err);
    }
  }
  return result;
}

function main() {
  const result = fetchOldRefs();
  const lines = [
    ...result.fetched.map((r) => `fetched ${r}`),
    ...result.skipped.map((r) => `skipped ${r}`),
    ...result.failed.map((r) => `failed ${r}: ${result.errors[r]}`),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exitCode = result.failed.length > 0 ? 1 : 0;
}

if (require.main === module) main();

module.exports = { fetchOldRefs };
