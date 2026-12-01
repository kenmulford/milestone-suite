'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRepo } = require('./repo.js');

test('createRepo returns a repo with an origin and a worktree that can push', () => {
  const repo = createRepo();
  try {
    assert.equal(repo.git(['rev-list', '--count', 'main']).trim(), '1');
    assert.equal(repo.git(['rev-parse', 'main', 'origin/main']).trim().split('\n').length, 2);
    assert.ok(fs.existsSync(repo.remote));
    assert.ok(fs.existsSync(path.join(repo.worktree, '.git')));
    repo.git(['commit', '--allow-empty', '-m', 'work'], repo.worktree);
    repo.git(['push', 'origin', 'HEAD'], repo.worktree);
  } finally {
    repo.dispose();
  }
});

test('the returned env drops GIT_CONFIG_* and hooks/shim PATH entries', () => {
  const saved = { PATH: process.env.PATH, COUNT: process.env.GIT_CONFIG_COUNT, KEY: process.env.GIT_CONFIG_KEY_0 };
  const shim = path.join('some', 'plugin', 'hooks', 'shim');
  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = 'core.hooksPath';
  process.env.PATH = [shim, process.env.PATH].join(path.delimiter);
  let repo;
  try {
    repo = createRepo();
    assert.deepEqual(Object.keys(repo.env).filter((k) => k.startsWith('GIT_CONFIG_')), []);
    const entries = repo.env.PATH.split(path.delimiter);
    assert.ok(!entries.some((e) => e.split(/[\\/]/).slice(-2).join('/') === 'hooks/shim'));
  } finally {
    if (repo) repo.dispose();
    for (const [name, value] of [['PATH', saved.PATH], ['GIT_CONFIG_COUNT', saved.COUNT], ['GIT_CONFIG_KEY_0', saved.KEY]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('a failing git call throws with git stderr and dispose removes the folder', () => {
  const repo = createRepo();
  const base = path.dirname(repo.root);
  assert.throws(() => repo.git(['checkout', 'no-such-ref']), (err) => {
    assert.match(err.message, /no-such-ref/);
    assert.match(err.stderr, /no-such-ref/);
    return true;
  });
  repo.dispose();
  assert.equal(fs.existsSync(base), false);
});
