'use strict';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// Workflow files declare `export const meta`, which is a syntax error inside a function body.
function compileWorkflow(text) {
  const source = text.replace(/^(\s*)export\s+const\s+meta\b/m, '$1const meta');
  return new AsyncFunction('agent', 'parallel', 'pipeline', 'log', 'phase', 'args', source);
}

module.exports = { compileWorkflow };
