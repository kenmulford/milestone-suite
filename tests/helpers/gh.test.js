'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createGhStub } = require('./gh.js');
const { createRepo } = require('./repo.js');

const skip = process.platform === 'win32' ? 'the gh stub is a POSIX executable' : false;

function runGh(stub, args) {
  return spawnSync('gh', args, { env: stub.env(), encoding: 'utf8' });
}

test('a gh call gets the table answer and argv() returns its argv', { skip }, () => {
  const stub = createGhStub([{ match: ['pr', 'list'], stdout: 'table-out\n', stderr: 'warn\n', status: 3 }]);
  try {
    const out = runGh(stub, ['pr', 'list', '--json', 'number']);
    assert.equal(out.stdout, 'table-out\n');
    assert.equal(out.stderr, 'warn\n');
    assert.equal(out.status, 3);
    assert.deepEqual(stub.argv(), [['pr', 'list', '--json', 'number']]);
  } finally {
    stub.dispose();
  }
});

test('argv() is empty when no child called gh', { skip }, () => {
  const stub = createGhStub([]);
  try {
    assert.deepEqual(stub.argv(), []);
  } finally {
    stub.dispose();
  }
});

test('an unmatched argv exits 99, names the argv on stderr and is recorded', { skip }, () => {
  const stub = createGhStub([{ match: ['pr', 'list'], stdout: 'x' }]);
  try {
    const out = runGh(stub, ['issue', 'view', '5']);
    assert.equal(out.status, 99);
    assert.match(out.stderr, /\["issue","view","5"\]/);
    assert.deepEqual(stub.argv(), [['issue', 'view', '5']]);
  } finally {
    stub.dispose();
  }
});

test('assertStubFirst throws when another gh precedes the stub on PATH', { skip }, () => {
  const stub = createGhStub([]);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-other-'));
  try {
    assert.doesNotThrow(() => stub.assertStubFirst(stub.env()));
    fs.writeFileSync(path.join(other, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
    const env = stub.env();
    env.PATH = [other, stub.dir].join(path.delimiter);
    assert.throws(() => stub.assertStubFirst(env), /first gh on PATH/);
  } finally {
    stub.dispose();
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test('env(base) layers the stub on a repo env and keeps its other variables', { skip }, () => {
  const stub = createGhStub([]);
  const repo = createRepo();
  try {
    const env = stub.env(repo.env);
    stub.assertStubFirst(env);
    assert.equal(env.GIT_AUTHOR_NAME, repo.env.GIT_AUTHOR_NAME);
    assert.equal(env.PATH, [stub.dir, repo.env.PATH].join(path.delimiter));
  } finally {
    repo.dispose();
    stub.dispose();
  }
});
