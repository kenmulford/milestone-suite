'use strict';

const OPEN_FENCE = '```md-epic-order';
const CLOSE_FENCE = '```';
const ENTRY = /^number: (0|[1-9][0-9]*)$/;
const BLANK = /^[ \t\n\v\f\r]*$/;

function parse(body) {
  if (typeof body !== 'string') throw new TypeError('body must be a string');
  const lines = body.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const open = lines.indexOf(OPEN_FENCE);
  if (open === -1) throw new Error('no md-epic-order block found');

  const numbers = [];
  const seen = new Set();
  for (let i = open + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === CLOSE_FENCE) {
      if (numbers.length === 0) throw new Error('empty md-epic-order block');
      return numbers;
    }
    if (BLANK.test(line)) continue;
    const match = ENTRY.exec(line);
    const value = match && Number(match[1]);
    if (!match || !Number.isSafeInteger(value)) {
      throw new Error(`malformed line at position ${i - open}: '${line}'`);
    }
    if (seen.has(value)) throw new Error(`repeated number ${value} at position ${i - open}`);
    seen.add(value);
    numbers.push(value);
  }
  throw new Error(`unterminated md-epic-order fence opened at line ${open + 1}`);
}

function render(list) {
  if (!Array.isArray(list)) throw new TypeError('list must be an array');
  if (list.length === 0) throw new Error('list must not be empty');
  for (const n of list) {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new Error(`entry must be a non-negative safe integer: ${String(n)}`);
    }
  }
  const seen = new Set();
  for (const n of list) {
    if (seen.has(n)) throw new Error(`repeated entry: ${n}`);
    seen.add(n);
  }
  return [OPEN_FENCE, ...list.map((n) => `number: ${n}`), CLOSE_FENCE, ''].join('\n');
}

module.exports = { parse, render };
