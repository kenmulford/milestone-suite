'use strict';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// Leading blank space, a BOM and comments may precede the declaration. Each comment sits in a lookahead
// plus backreference so it matches atomically and a long unmatched prefix cannot backtrack quadratically.
const META_FIRST =
  /^((?:\s|(?=(\/\/[^\n]*))\2|(?=(\/\*[\s\S]*?\*\/))\3)*)export(\s+const\s+meta\s*=)/;

// `export` is a syntax error inside a function body, so only the first statement loses it, and the
// `use strict` directive shares the first line so error line numbers stay true.
function compileWorkflow(text) {
  if (!META_FIRST.test(text)) {
    throw new Error('a workflow opens with "export const meta = {...}"');
  }
  const source = `"use strict";${text.replace(META_FIRST, '$1$4')}`;
  return new AsyncFunction('agent', 'parallel', 'pipeline', 'log', 'phase', 'args', source);
}

module.exports = { compileWorkflow };
