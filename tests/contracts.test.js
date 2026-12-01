'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const { table, copyContracts, findDrift } = require(path.join(repoRoot, 'scripts', 'contracts.js'));

const files = Object.keys(table);

function readContract(name) {
  return fs.readFileSync(path.join(repoRoot, 'contracts', name), 'utf8');
}

function scratchRoot(plugins) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contracts-test-'));
  fs.mkdirSync(path.join(root, 'contracts'));
  for (const name of files) {
    fs.copyFileSync(path.join(repoRoot, 'contracts', name), path.join(root, 'contracts', name));
  }
  for (const name of plugins) {
    fs.mkdirSync(path.join(root, 'plugins', name, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugins', name, '.claude-plugin', 'plugin.json'), '{}\n');
  }
  return root;
}

function withRoot(plugins, fn) {
  const root = scratchRoot(plugins);
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const allPlugins = [
  'milestone-bootstrapper',
  'milestone-driver',
  'milestone-feeder',
  'milestone-coherence-reviewer',
];

test('every contract file is two-space JSON with LF and a final newline', () => {
  for (const name of files) {
    const text = readContract(name);
    assert.equal(text, JSON.stringify(JSON.parse(text), null, 2) + '\n', name);
    assert.ok(!text.includes('\r'), name);
  }
});

test('labels.json holds the nine labels in order', () => {
  const labels = JSON.parse(readContract('labels.json'));
  assert.deepEqual(
    labels.map((l) => [l.name, l.color]),
    [
      ['blocked', 'B60205'],
      ['needs design', '5319E7'],
      ['needs decision', 'D93F0B'],
      ['needs review', '0E8A16'],
      ['judgment call', 'FBCA04'],
      ['ui', '5319E7'],
      ['risk:light', 'C2E0C6'],
      ['risk:heavy', 'B60205'],
      ['md-epic', 'FBCA04'],
    ],
  );
  for (const l of labels) {
    assert.deepEqual(Object.keys(l), ['name', 'color', 'description']);
    assert.ok(l.description.length > 0, l.name);
  }
  assert.equal(
    labels[0].description,
    "Can't proceed; waiting on something external (unmerged dependency, unverified E2E)",
  );
});

test('comments.json holds the five openers and three table headers', () => {
  assert.deepEqual(JSON.parse(readContract('comments.json')), {
    openers: {
      parked: '\u{1F534} Parked - ',
      blocked: '\u{1F534} Blocked - ',
      triage: '\u{1F534} Triage',
      resolved: '\u{1F7E2} Resolved',
      decisionLog: '\u{1F4CB} Decision Log',
    },
    tableHeaders: {
      triage: ['Lens / type', 'Blocker', 'Evidence', 'What clears it'],
      resolved: ['Original gap', 'Resolution', 'Evidence', 'The edit a builder applies'],
      parked: ['Reason', 'Evidence', 'What unblocks it'],
    },
  });
});

test('trello.json holds the back-link, checklist name and checklist item', () => {
  assert.deepEqual(JSON.parse(readContract('trello.json')), {
    backLink: '<!-- trello: <card-url> -->',
    checklistName: 'Issues',
    checklistItem: '#<n> - <issue title>',
  });
});

test('issue-body.json holds the headings, Design keys, Platform source and Controls', () => {
  assert.deepEqual(JSON.parse(readContract('issue-body.json')), {
    headings: [
      '## Summary',
      '## Acceptance criteria',
      '## Design (recorded, consistent)',
      '## Dependencies',
    ],
    designKeys: [
      'Convention followed:',
      'Layer:',
      'Edits:',
      'Edit points:',
      'Calls:',
      'Tests:',
      'Config pointers:',
      'Sites searched:',
    ],
    platformSource: 'Platform source:',
    controls: 'Controls:',
  });
});

test('a copier run writes each file into the plugins in its row and the test sees no drift', () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    for (const [name, plugins] of Object.entries(table)) {
      for (const plugin of plugins) {
        assert.deepEqual(
          fs.readFileSync(path.join(root, 'plugins', plugin, 'contracts', name)),
          fs.readFileSync(path.join(root, 'contracts', name)),
        );
      }
    }
    assert.deepEqual(findDrift(root), []);
  });
});

test('a deleted copy and a changed byte are each reported with the copy path', () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const gone = path.join(root, 'plugins', 'milestone-driver', 'contracts', 'labels.json');
    const changed = path.join(root, 'plugins', 'milestone-feeder', 'contracts', 'trello.json');
    fs.rmSync(gone);
    fs.appendFileSync(changed, ' ');
    assert.deepEqual(
      findDrift(root).sort((a, b) => a.path.localeCompare(b.path)),
      [
        { path: 'plugins/milestone-driver/contracts/labels.json', problem: 'missing' },
        { path: 'plugins/milestone-feeder/contracts/trello.json', problem: 'differs' },
      ],
    );
  });
});

test('with no plugin that has a plugin.json the copier writes nothing and no drift is expected', () => {
  withRoot([], (root) => {
    fs.mkdirSync(path.join(root, 'plugins'));
    copyContracts(root);
    assert.deepEqual(fs.readdirSync(path.join(root, 'plugins')), []);
    assert.deepEqual(findDrift(root), []);
  });
});

test('a missing source throws naming contracts/<file> and writes no copy', () => {
  withRoot(allPlugins, (root) => {
    fs.rmSync(path.join(root, 'contracts', 'trello.json'));
    assert.throws(() => copyContracts(root), /contracts\/trello\.json/);
    for (const plugin of allPlugins) {
      assert.ok(!fs.existsSync(path.join(root, 'plugins', plugin, 'contracts')), plugin);
    }
  });
});

test('a folder without plugin.json and a plugin outside a row receive no copy', () => {
  withRoot(['milestone-bootstrapper'], (root) => {
    fs.mkdirSync(path.join(root, 'plugins', 'not-a-plugin'));
    copyContracts(root);
    assert.deepEqual(fs.readdirSync(path.join(root, 'plugins', 'not-a-plugin')), []);
    assert.deepEqual(
      fs.readdirSync(path.join(root, 'plugins', 'milestone-bootstrapper', 'contracts')),
      ['labels.json'],
    );
    assert.deepEqual(findDrift(root), []);
  });
});

test('a second copier run leaves every copy byte-identical', () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const read = () =>
      Object.entries(table).flatMap(([name, plugins]) =>
        plugins.map((p) => fs.readFileSync(path.join(root, 'plugins', p, 'contracts', name), 'hex')),
      );
    const first = read();
    copyContracts(root);
    assert.deepEqual(read(), first);
  });
});

test('the repo has no drift', () => {
  const drift = findDrift(repoRoot);
  assert.deepEqual(drift, [], drift.map((d) => `${d.path}: ${d.problem}`).join('\n'));
});
