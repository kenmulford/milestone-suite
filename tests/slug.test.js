'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { slug, rows } = require(path.join(__dirname, '..', 'contracts', 'slug.js'));

for (const [input, expected] of rows) {
  test(`slug(${JSON.stringify(input.length > 20 ? `${input.slice(0, 12)}... (${input.length} chars)` : input)}) is ${JSON.stringify(expected.length > 20 ? `${expected.length} chars` : expected)}`, () => {
    assert.equal(slug(input), expected);
  });
}

test('rows holds the rule rows from the issue', () => {
  const byInput = new Map(rows);
  assert.equal(byInput.get('Hello, World!'), 'hello-world');
  assert.equal(byInput.get('  --Add the #12 Feature--  '), 'add-the-12-feature');
  assert.equal(byInput.get('Café Menu'), 'caf-menu');
  assert.equal(byInput.get('a'.repeat(100)), 'a'.repeat(80));
  assert.equal(byInput.get(`${'a'.repeat(79)} b`), 'a'.repeat(79));
});

test('slug throws TypeError on a non-string argument', () => {
  for (const bad of [undefined, null, 5, {}, ['a']]) {
    assert.throws(() => slug(bad), TypeError);
  }
});

test('slug throws when the text has no ASCII letter or digit', () => {
  for (const bad of ['', '!!!', '予約画面']) {
    assert.throws(
      () => slug(bad),
      { message: 'the text has no ASCII letter or digit, so its slug is empty' },
    );
  }
});
