'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DRIVER = path.join('plugins', 'milestone-driver');

// The epic stop lines report a stop and already name the epic and the unshipped milestone; their bytes are pinned by the driver's own tests, so the scan skips them.
const PINNED = ['no later milestone was driven', 'no later milestone is driven'];
const VAGUE = /\b(later|future) milestones?\b/i;
const NAMES_DESTINATION = /#(\d+|<n>|<tag>)|\b(later|future) milestones?\s+["`\u201c]/i;

function mdFiles(dir) {
  const abs = path.join(REPO_ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter((f) => f.endsWith('.md')).sort().map((f) => path.join(dir, f));
}

function promptFiles() {
  const files = [path.join('plugins', 'milestone-feeder', 'agents', 'issue-author.md')];
  files.push(...mdFiles(path.join(DRIVER, 'agents')));
  files.push(...mdFiles(path.join(DRIVER, 'references', 'implementer')));
  const skills = fs.readdirSync(path.join(REPO_ROOT, DRIVER, 'skills')).sort();
  for (const skill of skills) {
    const dir = path.join(DRIVER, 'skills', skill);
    files.push(path.join(dir, 'SKILL.md'));
    files.push(...mdFiles(path.join(dir, 'references')));
  }
  return files;
}

function vagueLines(text) {
  let rest = text;
  for (const phrase of PINNED) rest = rest.split(phrase).join('');
  return rest.split('\n').filter((line) => VAGUE.test(line) && !NAMES_DESTINATION.test(line));
}

test('a line that sends an item to later milestones with no number or title is rejected', () => {
  assert.equal(vagueLines('deferred to later milestones').length, 1);
  assert.equal(vagueLines('deferred to future milestone').length, 1);
  assert.equal(vagueLines('deferred to #12').length, 0);
  assert.equal(vagueLines('deferred to a later milestone, #12').length, 0);
});

test('the two pinned epic stop phrases pass', () => {
  assert.equal(vagueLines('so no later milestone was driven.').length, 0);
  assert.equal(vagueLines('so no later milestone is driven.').length, 0);
});

test('the author and driver prompts name no vague later or future milestone', () => {
  const files = promptFiles();
  assert.ok(files.length >= 10, `the scan found ${files.length} prompt files`);
  for (const name of ['destination.md', 'diagnose.md', 'fix.md']) {
    assert.ok(files.includes(path.join(DRIVER, 'references', 'implementer', name)), `the scan reads ${name}`);
  }
  for (const file of files) {
    const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    assert.deepEqual(vagueLines(text), [], `${file} names a later or future milestone with no #<n> or title`);
  }
});

test('the author and driver prompts state the destination rule', () => {
  const read = (...p) => fs.readFileSync(path.join(REPO_ROOT, ...p), 'utf8');
  const rule = /exact title/;
  for (const file of [
    path.join('plugins', 'milestone-feeder', 'agents', 'issue-author.md'),
    path.join(DRIVER, 'skills', 'solve-milestone', 'SKILL.md'),
    path.join(DRIVER, 'agents', 'reviewer.md'),
    path.join(DRIVER, 'agents', 'implementer.md'),
  ]) {
    assert.match(read(file), rule, `${file} states where an excluded item goes`);
  }
});
