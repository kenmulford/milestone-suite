"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { skip } = require("./helpers/gh.js");
const { tempPool } = require("./helpers/temp.js");

const ROOT = path.join(__dirname, "..");
const HELPER = path.join(__dirname, "helpers", "gh.js");
const MARKER = "gh stub: reached under win32 without skip";
const newTemp = tempPool();

// One JSON line per test event, because the TAP and spec reports name no file for what a test process prints.
const REPORTER = `import { inspect } from "node:util";
export default async function* (events) {
  const whole = { depth: Infinity, maxStringLength: Infinity, maxArrayLength: Infinity };
  for await (const { type, data } of events) {
    const text = data.message ?? inspect(data.details?.error, whole);
    yield JSON.stringify({ type, file: data.file, name: data.name, text }) + "\\n";
  }
}`;

function simulatedWindows(args, extra = {}) {
  // A test run started inside a test run reports to its parent while NODE_TEST_CONTEXT is set.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: { ...env, ...extra, MILESTONE_SUITE_TEST_PLATFORM: "win32" },
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

// A test file reaches the helper through its own require or through a support module it requires.
function reachesHelper(file, seen = new Set()) {
  if (file === HELPER) return true;
  if (seen.has(file)) return false;
  seen.add(file);
  const requires = fs.readFileSync(file, "utf8").matchAll(/require\(["'](\.[^"']+\.js)["']\)/g);
  return [...requires].some(([, spec]) => {
    const target = path.resolve(path.dirname(file), spec);
    return fs.existsSync(target) && reachesHelper(target, seen);
  });
}

test("under the variable the helper reads win32, skips and its stub answers no call", { skip }, () => {
  const out = simulatedWindows([
    "-e",
    `const { createGhStub, skip } = require(${JSON.stringify(HELPER)});
    const stub = createGhStub([{ match: ["pr"], stdout: "table" }]);
    const { status, stdout, stderr } = stub.run("gh", ["pr"]);
    stub.dispose();
    process.stdout.write(JSON.stringify({ platform: process.platform, skip, status, stdout, stderr }));`,
  ]);
  assert.equal(out.status, 0, out.stderr);
  const { skip: simulatedSkip, ...rest } = JSON.parse(out.stdout);
  assert.ok(simulatedSkip);
  assert.deepEqual(rest, { platform: "win32", status: 97, stdout: "", stderr: `${MARKER}\n` });
});

test("every test that reaches the gh stub takes a skip on win32", { skip }, () => {
  const files = fs
    .globSync(["tests/**/*.test.js", "plugins/*/tests/**/*.test.js"], { cwd: ROOT })
    .map((file) => path.join(ROOT, file))
    .filter((file) => file !== __filename && reachesHelper(file));
  // With no file named, node --test runs the whole tree, this file included.
  assert.ok(files.length > 0, "no test file requires tests/helpers/gh.js");

  assert.deepEqual(reachedIn(files), [], "these reach the gh stub with no skip on win32");
});

// Each "file: test" of a simulated run of `files` that reached the stub.
function reachedIn(files) {
  const record = path.join(newTemp("gh-stub-record-"), "reached.jsonl");
  const out = simulatedWindows(["--test", `--test-reporter=data:text/javascript,${encodeURIComponent(REPORTER)}`, ...files], {
    MILESTONE_SUITE_TEST_GH_RECORD: record,
  });
  assert.equal(out.error, undefined);
  const events = out.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(events.some((event) => event.type === "test:pass"), `no test ran:\n${out.stderr}`);

  // The status of the run is not read: a test can fail on the simulated platform for a reason the Windows shards do not have.
  const printed = events
    .filter((event) => event.text.includes(MARKER))
    .map((event) => `${path.relative(ROOT, event.file)}: ${event.name ?? "output of the test process"}`);
  // Most callers capture the stub's stderr, so it never reaches an output line and only the stub's record shows the call.
  const recorded = fs.existsSync(record) ? fs.readFileSync(record, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  return [...new Set([...printed, ...recorded.map(({ file, name }) => `${path.relative(ROOT, file)}: ${name}`)])];
}

test("a test that swallows the stderr of gh and reads only its status is still named", { skip }, () => {
  const file = path.join(newTemp("gh-stub-swallow-"), "swallow.test.js");
  fs.writeFileSync(
    file,
    `"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createGhStub } = require(${JSON.stringify(HELPER)});
test("expects gh to fail", () => {
  const stub = createGhStub([]);
  assert.notEqual(stub.run("gh", ["pr"]).status, 0);
  stub.dispose();
});
`,
  );
  assert.deepEqual(reachedIn([file]), [`${path.relative(ROOT, file)}: expects gh to fail`]);
});
