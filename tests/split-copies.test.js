'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');

// The bootstrapper's test may not import the driver, so it holds a copy of SPLIT, and this repo-level test is the one place that reads both files.
const COPIES = [
  'plugins/milestone-driver/scripts/version.js',
  'plugins/milestone-bootstrapper/tests/entries.test.js',
];

function splitSource(file) {
  const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
  const lines = text.split('\n').filter((l) => l.startsWith('const SPLIT = '));
  assert.equal(lines.length, 1, `${file} holds one const SPLIT line`);
  return lines[0];
}

test('the SPLIT copy of the bootstrapper entries test equals SPLIT of the driver version.js', () => {
  const [driver, copy] = COPIES.map(splitSource);
  assert.equal(copy, driver);
});
