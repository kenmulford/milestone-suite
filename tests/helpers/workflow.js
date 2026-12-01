'use strict';

const fs = require('node:fs');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runWorkflow(scriptPath, { args, agent: responder } = {}) {
  const source = fs
    .readFileSync(scriptPath, 'utf8')
    .replace(/^(\s*)export const meta\b/, '$1const meta');
  const calls = [];
  const record = (fn, callArgs) => calls.push({ fn, args: callArgs });

  const agent = async (...callArgs) => {
    record('agent', callArgs);
    return responder ? responder(...callArgs) : null;
  };
  const parallel = async (...callArgs) => {
    record('parallel', callArgs);
    return Promise.all(
      callArgs[0].map(async (thunk) => {
        try {
          return await thunk();
        } catch {
          return null;
        }
      }),
    );
  };
  const pipeline = async (...callArgs) => {
    record('pipeline', callArgs);
    const [items, ...stages] = callArgs;
    return Promise.all(
      items.map(async (item, index) => {
        try {
          let prev = item;
          for (const stage of stages) prev = await stage(prev, item, index);
          return prev;
        } catch {
          return null;
        }
      }),
    );
  };
  const log = (...callArgs) => record('log', callArgs);
  const phase = (...callArgs) => record('phase', callArgs);

  const run = new AsyncFunction('agent', 'parallel', 'pipeline', 'log', 'phase', 'args', source);
  const result = await run(agent, parallel, pipeline, log, phase, args);
  return { result, calls };
}

module.exports = { runWorkflow };
