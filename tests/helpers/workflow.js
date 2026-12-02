'use strict';

const fs = require('node:fs');
const { compileWorkflow } = require('../../scripts/workflow.js');

async function runWorkflow(scriptPath, { args, agent: responder } = {}) {
  const calls = [];
  const record = (fn, callArgs) => calls.push({ fn, args: callArgs });

  const agent = async (...callArgs) => {
    record('agent', callArgs);
    // The real runtime's validator knows no meta-schema, so a schema naming one throws this message before any agent runs.
    const schema = callArgs[1] && callArgs[1].schema;
    if (schema && typeof schema === 'object' && Object.hasOwn(schema, '$schema')) {
      throw new Error(`agent({schema}) received an invalid JSON Schema: no schema with key or ref "${schema.$schema}"`);
    }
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

  const run = compileWorkflow(fs.readFileSync(scriptPath, 'utf8'));
  const result = await run(agent, parallel, pipeline, log, phase, args);
  return { result, calls };
}

module.exports = { runWorkflow };
