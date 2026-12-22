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
  "estimate.js": ["milestone-driver", "milestone-feeder"],
  "cost.js": ["milestone-driver", "milestone-feeder"],
  "prices.json": ["milestone-driver", "milestone-feeder"],
  "wave-summary.js": ["milestone-driver", "milestone-feeder"],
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

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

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
  for (const { rel, dest } of expectedCopies(root)) {
    const st = lstatOrNull(dest);
    if (st !== null && st.isDirectory()) throw new Error(`${rel} is a folder`);
  }
  // Stale files go before the copies, because on a case-insensitive disk a stale Labels.json is the same file as the fresh labels.json.
  // A folder or link stays for findDrift to report, and nothing is deleted through a linked contracts folder.
  for (const { path: rel, problem } of findDrift(root)) {
    if (problem !== "unexpected") continue;
    const file = path.join(root, rel);
    const parent = lstatOrNull(path.dirname(file));
    const st = lstatOrNull(file);
    if (parent !== null && parent.isDirectory() && st !== null && st.isFile())
      fs.unlinkSync(file);
  }
  for (const { src, dest } of expectedCopies(root)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // A link at the copy's path would take the write to its target, so it goes first, unless a linked folder holds it.
    const parent = lstatOrNull(path.dirname(dest));
    const st = lstatOrNull(dest);
    if (
      parent !== null &&
      parent.isDirectory() &&
      st !== null &&
      st.isSymbolicLink()
    )
      fs.unlinkSync(dest);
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
    const st = lstatOrNull(dest);
    if (st === null) {
      drift.push({ path: rel, problem: "missing" });
    } else if (!st.isFile()) {
      drift.push({ path: rel, problem: "not a file" });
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
