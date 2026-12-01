'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const profile = JSON.parse(fs.readFileSync(path.join(root, '.milestone-config', 'driver.json'), 'utf8'));

test('driver.json sourceGlobs keep the five existing globs and add the four new ones', () => {
  const want = ['.claude-plugin/**', '.github/**', 'README.md', 'CHANGELOG.md', 'LICENSE', 'plugins/**', 'contracts/**', 'scripts/**', 'tests/**'];
  for (const glob of want) {
    assert.ok(profile.sourceGlobs.includes(glob), `driver.json sourceGlobs is missing ${glob}`);
  }
});

test('driver.json carries the commands and parallel settings', () => {
  const want = {
    unitTestCmd: 'node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"',
    preflightCmd: 'node scripts/preflight.js',
    parallel: true,
    maxParallelWorkers: 8,
  };
  for (const [key, value] of Object.entries(want)) {
    assert.deepStrictEqual(profile[key], value, `driver.json key ${key} is missing or wrong: ${JSON.stringify(profile[key])}`);
  }
});

test('driver.json keeps versioning and branch values', () => {
  assert.strictEqual(profile.versioning, false, 'driver.json key versioning must be false');
  assert.strictEqual(profile.integrationBranch, 'develop', 'driver.json key integrationBranch must be develop');
  assert.strictEqual(profile.protectedBranch, 'main', 'driver.json key protectedBranch must be main');
});

test('CLAUDE.md is under 80 lines', () => {
  const lines = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8').replace(/\n$/, '').split('\n').length;
  assert.ok(lines < 80, `CLAUDE.md has ${lines} lines, the limit is under 80`);
});
