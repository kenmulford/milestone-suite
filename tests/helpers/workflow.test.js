'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeTemp } = require('./temp.js');
const { runWorkflow } = require('./workflow.js');

function withScript(source, fn) {
  const dir = makeTemp('wf-test-');
  const file = path.join(dir, 'script.js');
  fs.writeFileSync(file, source);
  return Promise.resolve(fn(file)).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('runs a script that calls every hook and records the calls in order', () => {
  const source = `export const meta = { name: 'fixture' };
phase('scan');
log('started', args.label);
const one = await agent('say hi', { tag: 'a' });
const many = await parallel([() => agent('p1'), () => 'plain']);
const piped = await pipeline([1, 2], (prev, item, i) => prev + item + i, (prev) => prev * 10);
return { meta: meta.name, one, many, piped };
`;
  return withScript(source, async (file) => {
    const { result, calls } = await runWorkflow(file, {
      args: { label: 'x' },
      agent: (prompt) => `re:${prompt}`,
    });
    assert.deepEqual(result, {
      meta: 'fixture',
      one: 're:say hi',
      many: ['re:p1', 'plain'],
      piped: [20, 50],
    });
    assert.deepEqual(
      calls.map((c) => c.fn),
      ['phase', 'log', 'agent', 'parallel', 'agent', 'pipeline'],
    );
    assert.deepEqual(calls[0].args, ['scan']);
    assert.deepEqual(calls[1].args, ['started', 'x']);
    assert.deepEqual(calls[2].args, ['say hi', { tag: 'a' }]);
    assert.equal(calls[3].args[0].length, 2);
    assert.deepEqual(calls[5].args[0], [1, 2]);
    assert.equal(calls[5].args.length, 3);
  });
});

test('agent() throws the real runtime message for a schema that carries $schema', () =>
  withScript(
    "export const meta = { name: 'fixture' };\nreturn agent('p', { schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' } });\n",
    async (file) => {
      await assert.rejects(runWorkflow(file, { agent: () => ({}) }), {
        message: 'agent({schema}) received an invalid JSON Schema: no schema with key or ref "https://json-schema.org/draft/2020-12/schema"',
      });
    },
  ));

test('a script with no agent, parallel or pipeline call has empty calls and undefined args', () =>
  withScript("export const meta = { name: 'fixture' };\nreturn args;\n", async (file) => {
    const { result, calls } = await runWorkflow(file);
    assert.equal(result, undefined);
    assert.deepEqual(calls, []);
  }));

test('a throwing parallel thunk and pipeline stage each resolve to null', () => {
  const source = `export const meta = { name: 'fixture' };
const par = await parallel([() => { throw new Error('boom'); }, () => 7]);
const pipe = await pipeline([1, 2], (prev) => { if (prev === 1) throw new Error('stage'); return prev; }, (prev) => prev + 1);
return { par, pipe };
`;
  return withScript(source, async (file) => {
    const { result } = await runWorkflow(file);
    assert.deepEqual(result, { par: [null, 7], pipe: [null, 3] });
  });
});

test('a script that throws makes runWorkflow reject with that error', () =>
  withScript("export const meta = { name: 'fixture' };\nthrow new Error('script failed');\n", async (file) => {
    await assert.rejects(runWorkflow(file), { message: 'script failed' });
  }));

test('an agent call with no responder returns null', () =>
  withScript("export const meta = { name: 'fixture' };\nreturn await agent('anything');\n", async (file) => {
    const { result, calls } = await runWorkflow(file);
    assert.equal(result, null);
    assert.equal(calls.length, 1);
  }));
