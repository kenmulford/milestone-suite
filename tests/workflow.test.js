'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compileWorkflow } = require('../scripts/workflow.js');

const MESSAGE = 'a workflow opens with "export const meta = {...}"';
const META = "export const meta = { name: 'w' };";
const call = (fn, ...args) => fn(null, null, null, null, null, ...args);

test('a declaration first compiles, with top-level await and return', async () => {
  const run = compileWorkflow(`${META}\nconst x = await Promise.resolve(meta.name);\nreturn x;\n`);
  assert.equal(await call(run), 'w');
});

test('blank space, a BOM, // comments and /* */ comments may come first', async () => {
  const text = `\uFEFF  \n// one\n/* two\nthree */\n\t${META}\nreturn meta.name;\n`;
  assert.equal(await call(compileWorkflow(text)), 'w');
});

test('any other first statement throws', () => {
  for (const text of [`const a = 1;\n${META}\n`, `;${META}\n`, 'return 1;\n']) {
    assert.throws(() => compileWorkflow(text), { message: MESSAGE });
  }
});

test('empty text throws', () => {
  assert.throws(() => compileWorkflow(''), { message: MESSAGE });
  assert.throws(() => compileWorkflow('  \n'), { message: MESSAGE });
});

test('export const metadata is not the declaration', () => {
  assert.throws(() => compileWorkflow('export const metadata = {};\n'), { message: MESSAGE });
});

test('export const meta only inside a template literal, a string or a comment throws', () => {
  for (const text of [
    'const s = `\nexport const meta = {};\n`;\n',
    "const s = 'export const meta = {}';\n",
    '// export const meta = {}\nreturn 1;\n',
    '/* export const meta = {} */\nreturn 1;\n',
    '/* export const meta = {}\n',
  ]) {
    assert.throws(() => compileWorkflow(text), { message: MESSAGE });
  }
});

test('a later export const meta line inside a template literal is left as it is', async () => {
  const text = `${META}\nreturn \`\nexport const meta = 1;\n\`;\n`;
  assert.equal(await call(compileWorkflow(text)), '\nexport const meta = 1;\n');
});

test('the compiled body runs in strict mode', async () => {
  const run = compileWorkflow(`${META}\nundeclaredName = 1;\n`);
  await assert.rejects(call(run), ReferenceError);
});

test('a failure line number is unchanged by leading comments', async () => {
  const run = compileWorkflow(`// a\n/* b\nc */\n${META}\nthrow new Error('here');\n`);
  const err = await call(run).catch((e) => e);
  assert.match(err.stack, /<anonymous>:(\d+):/);
  const withComments = Number(err.stack.match(/<anonymous>:(\d+):/)[1]);
  const plain = await call(compileWorkflow(`${META}\nthrow new Error('here');\n`)).catch((e) => e);
  const plainLine = Number(plain.stack.match(/<anonymous>:(\d+):/)[1]);
  assert.equal(withComments - plainLine, 3);
});

test('a long leading run does not backtrack', () => {
  for (const tail of ['x();', '/*', '//']) {
    const text = `${' '.repeat(20000)}${tail}\n/* unclosed`;
    const start = Date.now();
    assert.throws(() => compileWorkflow(text), { message: MESSAGE });
    assert.ok(Date.now() - start < 1000);
  }
  const start = Date.now();
  assert.throws(() => compileWorkflow(`${'// /'.repeat(5000)}\n/* unclosed`), { message: MESSAGE });
  assert.ok(Date.now() - start < 1000);
});
