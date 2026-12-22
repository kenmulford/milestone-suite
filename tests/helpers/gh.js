"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, beforeEach } = require("node:test");
const { makeTemp } = require("./temp.js");

const STUB_SOURCE = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const table = JSON.parse(fs.readFileSync(path.join(__dirname, 'table.json'), 'utf8'));
const argv = process.argv.slice(2);
const at = argv.indexOf('--input');
let stdin = '';
if (at >= 0 && argv[at + 1] === '-') {
  try {
    stdin = fs.readFileSync(0, 'utf8');
  } catch {
    stdin = '';
  }
}
fs.appendFileSync(path.join(__dirname, 'calls.log'), JSON.stringify({ argv, stdin }) + '\\n');
const stateFile = path.join(__dirname, 'once.json');
const spent = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : [];
const hostAt = argv.findIndex((a) => a === '--hostname' || a.startsWith('--hostname='));
const host = hostAt < 0 ? '' : argv[hostAt] === '--hostname' ? argv[hostAt + 1] ?? '' : argv[hostAt].slice('--hostname='.length);
const badHost = hostAt >= 0 && !/^[A-Za-z0-9.-]+$/.test(host);
const index = badHost ? -1 : table.findIndex(
  (r, i) => r.match.length <= argv.length && r.match.every((a, j) => a === argv[j]) && !(r.once && spent.includes(i)),
);
const row = table[index];
if (badHost) {
  process.stderr.write('gh stub: invalid hostname ' + host + '\\n');
  process.exitCode = 1;
} else if (!row) {
  process.stderr.write('gh stub: no table row matches argv ' + JSON.stringify(argv) + '\\n');
  process.exitCode = 99;
} else {
  if (row.once) fs.writeFileSync(stateFile, JSON.stringify([...spent, index]));
  process.stdout.write(row.stdout || '');
  process.stderr.write(row.stderr || '');
  process.exitCode = row.status || 0;
}
`;

// Under the variable this process reads win32, so a test skipped by its own platform condition skips here as it does on the Windows shards; child processes keep the real platform.
const simulated = process.env.MILESTONE_SUITE_TEST_PLATFORM === "win32";
if (simulated) Object.defineProperty(process, "platform", { value: "win32" });

// A caller that captures the stub's stderr shows the check nothing, so each call is also recorded in the file this variable names, with its test file and test.
const record = simulated ? process.env.MILESTONE_SUITE_TEST_GH_RECORD : undefined;
// The stub is a child process and cannot know which test runs, so each test leaves its name here.
let running;
if (record) {
  const dir = makeTemp("gh-stub-running-");
  running = path.join(dir, "name");
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  beforeEach((t) => fs.writeFileSync(running, t.name));
}

// The simulated stub answers nothing and calls no real gh, so a check run never reaches GitHub with a developer's token.
const reachedSource = () => `#!/usr/bin/env node
const fs = require('node:fs');
process.stderr.write('gh stub: reached under win32 without skip\\n');
process.exitCode = 97;
${
  record
    ? `const running = ${JSON.stringify(running)};
const name = fs.existsSync(running) ? fs.readFileSync(running, 'utf8') : 'outside a test';
fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ file: ${JSON.stringify(process.argv[1])}, name }) + '\\n');`
    : ""
}
`;

const skip =
  process.platform === "win32" ? "the gh stub is a POSIX executable" : false;

// A failing script prints one stderr line that starts with the red marker and names the cause.
function assertOneFailure(out, pattern) {
  assert.equal(out.status, 1, out.stdout + out.stderr);
  const lines = out.stderr.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, out.stderr);
  assert.ok(lines[0].startsWith("🔴 "), lines[0]);
  assert.match(lines[0], pattern);
}

// The program is written once per process and linked into each stub folder, where it reads its own table.json; a refused link falls back to a copy.
let program;
function installProgram(target) {
  if (program === undefined) {
    const dir = makeTemp("gh-stub-program-");
    program = path.join(dir, "gh");
    fs.writeFileSync(program, simulated ? reachedSource() : STUB_SOURCE, { mode: 0o755 });
    process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  }
  try {
    fs.linkSync(program, target);
  } catch {
    fs.copyFileSync(program, target);
    fs.chmodSync(target, 0o755);
  }
}

function createGhStub(table) {
  const dir = makeTemp("gh-stub-");
  fs.writeFileSync(path.join(dir, "table.json"), JSON.stringify(table));
  installProgram(path.join(dir, "gh"));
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
    // One { argv, stdin } record per call; stdin is read only for a call with --input -.
    calls() {
      if (!fs.existsSync(log)) return [];
      return fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    argv() {
      return stub.calls().map((call) => call.argv);
    },
    assertNoForce() {
      for (const argv of stub.argv())
        assert.ok(!argv.includes("--force"), JSON.stringify(argv));
    },
    dispose() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return stub;
}

// One pool per test file: the returned function makes a stub, and one `after` hook disposes them all once the file's last test ends.
function stubPool() {
  const stubs = [];
  after(() => {
    for (const stub of stubs) stub.dispose();
  });
  return (table) => {
    const stub = createGhStub(table);
    stubs.push(stub);
    return stub;
  };
}

module.exports = { createGhStub, stubPool, skip, assertOneFailure };
