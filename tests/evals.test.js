'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRepo } = require('./helpers/repo.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const PLUGINS_DIR = path.join(REPO_ROOT, 'plugins');
const FIXTURES = path.join(__dirname, 'fixtures', 'evals');

const PROMPT_KEYS = new Set([
  'schema_version', 'name', 'description', 'tags', 'plugins', 'runs', 'expected_outcome', 'model',
  'max_turns', 'timeout_seconds', 'allowed_tools', 'disallowed_tools', 'append_system_prompt', 'env',
]);
const CASE_KEYS = new Set([
  'schema_version', 'name', 'description', 'tags', 'plugins', 'runs', 'expected_outcome', 'execution',
  'context', 'graders',
]);
const GRADER_TYPES = new Set(['regex', 'tool_used', 'tool_order', 'file_exists', 'llm', 'baseline']);
// results holds run output and mocks holds mock files; neither is a case.
const SKIPPED_DIRS = new Set(['results', 'mocks']);

function isCase(dir) {
  return fs.existsSync(path.join(dir, 'prompt.md')) || fs.existsSync(path.join(dir, 'case.yaml'));
}

// A directory that is a case is not descended into.
function walk(dir, found) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name)) continue;
    const child = path.join(dir, entry.name);
    if (isCase(child)) found.push(child);
    else walk(child, found);
  }
  return found;
}

// Cases under an eval root, labelled by their path relative to the label base.
function findCases(evalRoot, labelBase) {
  if (!fs.existsSync(evalRoot)) return [];
  const root = isCase(evalRoot) ? [evalRoot] : walk(evalRoot, []);
  return root
    .map((dir) => ({ dir, label: path.relative(labelBase, dir).split(path.sep).join('/') }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function findRealCases() {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  const cases = [];
  for (const plugin of fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
    if (!plugin.isDirectory()) continue;
    const evalRoot = path.join(PLUGINS_DIR, plugin.name, 'evals');
    for (const found of findCases(evalRoot, evalRoot)) {
      cases.push({ dir: found.dir, label: `${plugin.name}/${found.label}` });
    }
  }
  return cases;
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
}

// Node 22 built-ins have no YAML parser: the frontmatter is the text between the first two fences.
function frontmatter(text) {
  const lines = text.split('\n');
  if (lines[0].trim() !== '---') return [];
  const end = lines.indexOf('---', 1);
  return end === -1 ? lines.slice(1) : lines.slice(1, end);
}

function topLevelKeys(lines) {
  const keys = [];
  for (const line of lines) {
    const m = /^([A-Za-z_][\w-]*):/.exec(line);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function typeLines(lines) {
  const types = [];
  for (const line of lines) {
    const m = /^\s*(?:-\s+)?type:\s*["']?([^"'\s#]+)/.exec(line);
    if (m) types.push(m[1]);
  }
  return types;
}

function graderTypes(dir, caseYamlLines) {
  const types = [];
  const gradersDir = path.join(dir, 'graders');
  if (fs.existsSync(gradersDir)) {
    for (const file of fs.readdirSync(gradersDir).filter((f) => f.endsWith('.md')).sort()) {
      types.push(...typeLines(frontmatter(readText(path.join(gradersDir, file)))));
    }
  }
  const start = caseYamlLines.findIndex((line) => /^graders:/.test(line));
  if (start !== -1) {
    const rest = caseYamlLines.slice(start + 1);
    const next = rest.findIndex((line) => /^[A-Za-z_][\w-]*:/.test(line));
    types.push(...typeLines(next === -1 ? rest : rest.slice(0, next)));
  }
  return types;
}

function scaffoldPath(dir, caseYamlLines) {
  for (const line of caseYamlLines) {
    const m = /^\s+scaffold_script:\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$/.exec(line);
    if (m) return path.resolve(dir, m[1]);
  }
  return null;
}

// Static rules: returns the failure messages for a case, each starting with its label.
function checkStatic(dir, label) {
  const failures = [];
  const promptFile = path.join(dir, 'prompt.md');
  const caseFile = path.join(dir, 'case.yaml');
  const caseYamlLines = fs.existsSync(caseFile) ? readText(caseFile).split('\n') : [];

  if (fs.existsSync(promptFile)) {
    for (const key of topLevelKeys(frontmatter(readText(promptFile)))) {
      if (!PROMPT_KEYS.has(key)) failures.push(`${label}: unknown frontmatter key ${key}`);
    }
  }
  for (const key of topLevelKeys(caseYamlLines)) {
    if (!CASE_KEYS.has(key)) failures.push(`${label}: unknown frontmatter key ${key}`);
  }
  if (!graderTypes(dir, caseYamlLines).some((type) => GRADER_TYPES.has(type))) {
    failures.push(`${label}: no grader of a known type (${[...GRADER_TYPES].join(', ')})`);
  }
  return { failures, scaffold: scaffoldPath(dir, caseYamlLines) };
}

function runScaffold(script, label) {
  const repo = createRepo();
  try {
    const base = path.dirname(repo.root);
    const cwd = fs.mkdtempSync(path.join(base, 'scaffold-'));
    const home = fs.mkdtempSync(path.join(base, 'home-'));
    const out = spawnSync('bash', [script], {
      cwd,
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: base, TERM: 'dumb' },
      encoding: 'utf8',
      timeout: 120000,
    });
    if (out.error) return [`${label}: scaffold did not run: ${out.error.message}`];
    if (out.status !== 0) return [`${label}: scaffold exited ${out.status} (${path.basename(script)})`];
    return [];
  } finally {
    repo.dispose();
  }
}

function checkCase(dir, label) {
  const { failures, scaffold } = checkStatic(dir, label);
  if (scaffold && process.platform !== 'win32') failures.push(...runScaffold(scaffold, label));
  return failures;
}

function writeCase(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-case-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

for (const { dir, label } of findRealCases()) {
  test(`eval case ${label}`, { skip: false }, () => {
    assert.deepEqual(checkCase(dir, label), []);
  });
}

test('the fixture walk finds the ok case and the three bad cases', () => {
  const labels = findCases(FIXTURES, FIXTURES).map((c) => c.label);
  assert.deepEqual(labels, ['no-grader', 'ok', 'scaffold-exit-1', 'unknown-key']);
});

test('the walk skips results and mocks folders', () => {
  const root = writeCase({
    'case-a/prompt.md': '---\nname: a\n---\n',
    'results/run-1/prompt.md': '---\nname: r\n---\n',
    'mocks/m/case.yaml': 'name: m\n',
  });
  try {
    assert.deepEqual(findCases(root, root).map((c) => c.label), ['case-a']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a missing evals folder yields no case', () => {
  assert.deepEqual(findCases(path.join(os.tmpdir(), 'no-such-evals-folder'), os.tmpdir()), []);
});

test('the ok fixture passes', { skip: process.platform === 'win32' }, () => {
  assert.deepEqual(checkCase(path.join(FIXTURES, 'ok'), 'ok'), []);
});

test('an unknown frontmatter key fails naming the case and the key', () => {
  const failures = checkCase(path.join(FIXTURES, 'unknown-key'), 'unknown-key');
  assert.deepEqual(failures, ['unknown-key: unknown frontmatter key bogus_key']);
});

test('a case with no grader fails naming the case', () => {
  const failures = checkCase(path.join(FIXTURES, 'no-grader'), 'no-grader');
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^no-grader: no grader of a known type/);
});

test('a scaffold that exits 1 fails naming the case and the exit code', { skip: process.platform === 'win32' }, () => {
  const failures = checkCase(path.join(FIXTURES, 'scaffold-exit-1'), 'scaffold-exit-1');
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^scaffold-exit-1: scaffold exited 1\b/);
});

test('a grader with an unknown type does not count as a grader', () => {
  const dir = writeCase({
    'prompt.md': '---\nname: odd\n---\n',
    'graders/odd.md': '---\ntype: vibes\n---\n',
  });
  try {
    const failures = checkCase(dir, 'odd');
    assert.equal(failures.length, 1);
    assert.match(failures[0], /^odd: no grader of a known type/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a case.yaml grader of a known type counts and a case with no scaffold runs none', () => {
  const dir = writeCase({
    'case.yaml': 'name: yaml\ngraders:\n  - type: regex\n    pattern: ok\n',
  });
  try {
    assert.deepEqual(checkCase(dir, 'yaml'), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
