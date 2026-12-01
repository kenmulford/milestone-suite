"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("./temp.js");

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
  process.exitCode = 99;
} else {
  process.stdout.write(row.stdout || '');
  process.stderr.write(row.stderr || '');
  process.exitCode = row.status || 0;
}
`;

function createGhStub(table) {
  const dir = makeTemp("gh-stub-");
  fs.writeFileSync(path.join(dir, "gh"), STUB_SOURCE(table), { mode: 0o755 });
  const log = path.join(dir, "calls.log");
  const stub = {
    dir,
    env(base = process.env) {
      return {
        ...base,
        PATH: [dir, base.PATH].filter(Boolean).join(path.delimiter),
      };
    },
    // An empty or relative PATH entry is read from the child's working directory, so a gh there precedes the stub.
    assertStubFirst(env, cwd = process.cwd()) {
      const first = (env.PATH || "")
        .split(path.delimiter)
        .map((entry) => path.resolve(cwd, entry))
        .find((entry) => fs.existsSync(path.join(entry, "gh")));
      if (first !== dir)
        throw new Error(
          `first gh on PATH is in ${first}, not the stub dir ${dir}`,
        );
    },
    // The guard runs on the env the child gets, so no test reaches the real gh by skipping it.
    run(file, args, opts = {}) {
      const env = opts.env || stub.env();
      stub.assertStubFirst(env, opts.cwd);
      return spawnSync(file, args, { encoding: "utf8", ...opts, env });
    },
    argv() {
      if (!fs.existsSync(log)) return [];
      return fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    dispose() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return stub;
}

module.exports = { createGhStub };
