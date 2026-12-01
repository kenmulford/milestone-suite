"use strict";

const fs = require("node:fs");
const path = require("node:path");

const table = {
  "labels.json": [
    "milestone-bootstrapper",
    "milestone-driver",
    "milestone-feeder",
  ],
  "comments.json": ["milestone-driver", "milestone-feeder"],
  "trello.json": ["milestone-driver", "milestone-feeder"],
  "issue-body.json": [
    "milestone-driver",
    "milestone-feeder",
    "milestone-coherence-reviewer",
  ],
  "driver.schema.json": [
    "milestone-bootstrapper",
    "milestone-driver",
    "milestone-feeder",
    "milestone-designer",
    "milestone-coherence-reviewer",
  ],
  "feeder.schema.json": ["milestone-bootstrapper", "milestone-feeder"],
  "designer.schema.json": [
    "milestone-bootstrapper",
    "milestone-designer",
    "milestone-feeder",
  ],
  "md-epic-order.js": ["milestone-driver", "milestone-feeder"],
  "slug.js": ["milestone-designer", "milestone-feeder"],
  "outside.js": ["milestone-driver", "milestone-feeder"],
  "runtime-dir.js": [
    "milestone-driver",
    "milestone-feeder",
    "milestone-designer",
    "milestone-coherence-reviewer",
  ],
  "coherence-result.json": ["milestone-driver", "milestone-coherence-reviewer"],
  "design-set.md": ["milestone-designer", "milestone-feeder"],
  "permission-rules.json": ["milestone-bootstrapper", "milestone-driver"],
  "standing-docs.json": [
    "milestone-bootstrapper",
    "milestone-driver",
    "milestone-feeder",
    "milestone-coherence-reviewer",
  ],
};

function expectedCopies(root) {
  const isPlugin = new Map();
  const copies = [];
  for (const [file, plugins] of Object.entries(table)) {
    for (const plugin of plugins) {
      if (!isPlugin.has(plugin)) {
        isPlugin.set(
          plugin,
          fs.existsSync(
            path.join(root, "plugins", plugin, ".claude-plugin", "plugin.json"),
          ),
        );
      }
      if (isPlugin.get(plugin)) {
        copies.push({
          rel: `plugins/${plugin}/contracts/${file}`,
          src: path.join(root, "contracts", file),
          dest: path.join(root, "plugins", plugin, "contracts", file),
        });
      }
    }
  }
  return copies;
}

function copyContracts(root) {
  for (const file of Object.keys(table)) {
    if (!fs.existsSync(path.join(root, "contracts", file))) {
      throw new Error(`missing source contracts/${file}`);
    }
  }
  for (const { src, dest } of expectedCopies(root)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function findDrift(root) {
  const drift = [];
  const expected = new Set();
  const noSource = new Set();
  for (const file of Object.keys(table)) {
    if (!fs.existsSync(path.join(root, "contracts", file))) {
      noSource.add(file);
      drift.push({ path: `contracts/${file}`, problem: "missing source" });
    }
  }
  for (const { rel, src, dest } of expectedCopies(root)) {
    expected.add(rel);
    if (noSource.has(path.basename(src))) continue;
    if (!fs.existsSync(dest)) {
      drift.push({ path: rel, problem: "missing" });
    } else if (!fs.readFileSync(dest).equals(fs.readFileSync(src))) {
      drift.push({ path: rel, problem: "differs" });
    }
  }
  const contractsDir = path.join(root, "contracts");
  if (fs.existsSync(contractsDir)) {
    const names = fs
      .readdirSync(contractsDir, { withFileTypes: true })
      .filter((e) => !e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort();
    for (const name of names) {
      if (!Object.hasOwn(table, name))
        drift.push({ path: `contracts/${name}`, problem: "no table row" });
    }
  }
  const pluginsDir = path.join(root, "plugins");
  const plugins = fs.existsSync(pluginsDir)
    ? fs.readdirSync(pluginsDir, { withFileTypes: true })
    : [];
  for (const plugin of plugins.filter((e) => e.isDirectory())) {
    const dir = path.join(pluginsDir, plugin.name, "contracts");
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir).sort()) {
      if (entry.startsWith(".")) continue;
      const rel = `plugins/${plugin.name}/contracts/${entry}`;
      if (!expected.has(rel)) drift.push({ path: rel, problem: "unexpected" });
    }
  }
  return drift;
}

module.exports = { table, copyContracts, findDrift };

if (require.main === module) {
  try {
    copyContracts(path.resolve(__dirname, ".."));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  }
}
