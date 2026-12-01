'use strict';

const fs = require('node:fs');
const path = require('node:path');

const table = {
  'labels.json': ['milestone-bootstrapper', 'milestone-driver', 'milestone-feeder'],
  'comments.json': ['milestone-driver', 'milestone-feeder'],
  'trello.json': ['milestone-driver', 'milestone-feeder'],
  'issue-body.json': ['milestone-driver', 'milestone-feeder', 'milestone-coherence-reviewer'],
  'driver.schema.json': ['milestone-bootstrapper', 'milestone-driver', 'milestone-feeder', 'milestone-designer', 'milestone-coherence-reviewer'],
  'feeder.schema.json': ['milestone-bootstrapper', 'milestone-feeder'],
  'designer.schema.json': ['milestone-bootstrapper', 'milestone-designer', 'milestone-feeder'],
  'md-epic-order.js': ['milestone-driver', 'milestone-feeder'],
  'slug.js': ['milestone-designer', 'milestone-feeder'],
  'outside.js': ['milestone-driver', 'milestone-feeder'],
  'runtime-dir.js': ['milestone-driver', 'milestone-feeder', 'milestone-designer', 'milestone-coherence-reviewer'],
  'coherence-result.json': ['milestone-driver', 'milestone-coherence-reviewer'],
  'design-set.md': ['milestone-designer', 'milestone-feeder'],
  'permission-rules.json': ['milestone-bootstrapper', 'milestone-driver'],
  'standing-docs.json': [
    'milestone-bootstrapper',
    'milestone-driver',
    'milestone-feeder',
    'milestone-coherence-reviewer',
  ],
};

function isPlugin(root, name) {
  return fs.existsSync(path.join(root, 'plugins', name, '.claude-plugin', 'plugin.json'));
}

function expectedCopies(root) {
  const copies = [];
  for (const [file, plugins] of Object.entries(table)) {
    for (const plugin of plugins) {
      if (isPlugin(root, plugin)) {
        copies.push({ file, plugin, rel: `plugins/${plugin}/contracts/${file}` });
      }
    }
  }
  return copies;
}

function copyContracts(root) {
  for (const file of Object.keys(table)) {
    if (!fs.existsSync(path.join(root, 'contracts', file))) {
      throw new Error(`missing source contracts/${file}`);
    }
  }
  for (const { file, rel } of expectedCopies(root)) {
    const dest = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, 'contracts', file), dest);
  }
}

function findDrift(root) {
  const drift = [];
  for (const { file, rel } of expectedCopies(root)) {
    const dest = path.join(root, ...rel.split('/'));
    if (!fs.existsSync(dest)) {
      drift.push({ path: rel, problem: 'missing' });
    } else if (!fs.readFileSync(dest).equals(fs.readFileSync(path.join(root, 'contracts', file)))) {
      drift.push({ path: rel, problem: 'differs' });
    }
  }
  return drift;
}

module.exports = { table, copyContracts, findDrift };

if (require.main === module) {
  try {
    copyContracts(path.resolve(__dirname, '..'));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
