'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const STUB_SOURCE = (table) => `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const table = ${JSON.stringify(table)};
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, 'calls.log'), JSON.stringify(argv) + '\\n');
const row = table.find((r) => r.match.length <= argv.length && r.match.every((a, i) => a === argv[i]));
if (!row) {
  process.stderr.write('gh stub: no table row matches argv ' + JSON.stringify(argv) + '\\n');
  process.exit(99);
}
process.stdout.write(row.stdout || '');
process.stderr.write(row.stderr || '');
process.exit(row.status || 0);
`;

function createGhStub(table) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-stub-')));
  fs.writeFileSync(path.join(dir, 'gh'), STUB_SOURCE(table), { mode: 0o755 });
  const log = path.join(dir, 'calls.log');
  return {
    dir,
    env() {
      return { ...process.env, PATH: [dir, process.env.PATH].join(path.delimiter), GH_STUB_DIR: dir };
    },
    argv() {
      if (!fs.existsSync(log)) return [];
      return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    },
    dispose() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// The stub's dir travels in env.GH_STUB_DIR, which env() sets, so the check needs only the env.
function assertStubFirst(env) {
  const first = (env.PATH || '')
    .split(path.delimiter)
    .find((entry) => entry && fs.existsSync(path.join(entry, 'gh')));
  if (first !== env.GH_STUB_DIR) {
    throw new Error(`first gh on PATH is in ${first}, not the stub dir ${env.GH_STUB_DIR}`);
  }
}

module.exports = { createGhStub, assertStubFirst };
