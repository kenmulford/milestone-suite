"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("../../../tests/helpers/temp.js");
const { createGhStub } = require("../../../tests/helpers/gh.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "provision-labels.js");
const LABELS = JSON.parse(
  fs
    .readFileSync(
      path.join(__dirname, "..", "contracts", "labels.json"),
      "utf8",
    )
    .replace(/^\uFEFF/, ""),
);
const skip =
  process.platform === "win32" ? "the gh stub is a POSIX executable" : false;

const AUTH_OK = { match: ["auth", "status"] };
const CREATE_OK = { match: ["label", "create"] };
const listRow = (names) => ({
  match: ["label", "list"],
  stdout: JSON.stringify(names.map((name) => ({ name }))),
});

function setup(t, table) {
  const stub = createGhStub(table);
  const repo = makeTemp("prov-labels-repo-");
  t.after(() => {
    stub.dispose();
    fs.rmSync(repo, { recursive: true, force: true });
  });
  return { stub, repo };
}

function run(stub, args, opts) {
  return stub.run(process.execPath, [SCRIPT, ...args], opts);
}

function creates(stub) {
  return stub.argv().filter((a) => a[0] === "label" && a[1] === "create");
}

function assertCreateOnly(stub) {
  const calls = stub.argv();
  for (const call of calls) {
    assert.ok(!call.includes("--default-branch"), JSON.stringify(call));
    assert.ok(!call.includes("--force"), JSON.stringify(call));
    assert.ok(!call.includes("DELETE"), JSON.stringify(call));
    if (call[0] === "label") assert.ok(!call.includes("-f"), JSON.stringify(call));
  }
  assert.equal(calls.filter((a) => a[0] === "label" && a[1] === "edit").length, 0);
}

function createArgv(label) {
  return [
    "label",
    "create",
    label.name,
    "--color",
    label.color,
    "--description",
    label.description,
  ];
}

function failureLines(out) {
  return out.stderr.split("\n").filter(Boolean);
}

test("3 of 9 labels present under other descriptions: 6 creates, 0 edits", { skip }, (t) => {
  const present = ["blocked", "ui", "md-epic"];
  const { stub, repo } = setup(t, [AUTH_OK, listRow(present), CREATE_OK]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(creates(stub).length, 6);
  const absent = LABELS.filter((l) => !present.includes(l.name));
  assert.deepEqual(creates(stub), absent.map(createArgv));
  assert.equal(
    out.stdout,
    absent.map((l) => `created label ${l.name}\n`).join("") +
      "labels: 6 created, 3 present\n",
  );
  assertCreateOnly(stub);
});

test("no label present: every label is created with name, color and description unchanged", { skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(creates(stub), LABELS.map(createArgv));
  assert.match(out.stdout, /^labels: 9 created, 0 present$/m);
  assertCreateOnly(stub);
});

test("a second run after the first makes 0 writes", { skip }, (t) => {
  const first = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
  assert.equal(run(first.stub, ["--repo", first.repo]).status, 0);
  const created = creates(first.stub).map((a) => a[2]);
  const second = setup(t, [AUTH_OK, listRow(created), CREATE_OK]);
  const out = run(second.stub, ["--repo", second.repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(creates(second.stub).length, 0);
  assert.equal(out.stdout, "labels: 0 created, 9 present\n");
  assertCreateOnly(second.stub);
});

test("--repo defaults to the working folder",{ skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
  const out = run(stub, [], { cwd: repo });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(creates(stub).length, 9);
});

test("a name differing only in case counts as present", { skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, listRow(["Blocked"]), CREATE_OK]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(creates(stub).length, 8);
  assert.ok(!creates(stub).some((a) => a[2] === "blocked"));
  assertCreateOnly(stub);
});

test("a create failing on the third label stops with one line listing the two created", { skip }, (t) => {
  const third = LABELS[2].name;
  const { stub, repo } = setup(t, [
    AUTH_OK,
    listRow([]),
    { match: ["label", "create", third], status: 1, stderr: "gh: Validation Failed (HTTP 422)\n" },
    CREATE_OK,
  ]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 1);
  const lines = failureLines(out);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith("🔴 "), lines[0]);
  assert.ok(lines[0].includes(third), lines[0]);
  assert.ok(lines[0].includes(`${LABELS[0].name}, ${LABELS[1].name}`), lines[0]);
  assert.equal(creates(stub).length, 3);
  assert.ok(!out.stdout.includes("labels:"));
  assertCreateOnly(stub);
});

test("a first-label create failure lists none created", { skip }, (t) => {
  const { stub, repo } = setup(t, [
    AUTH_OK,
    listRow([]),
    { match: ["label", "create"], status: 1, stderr: "gh: Forbidden (HTTP 403)\n" },
  ]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 1);
  assert.match(failureLines(out)[0], /created this run: none/);
});

for (const [name, stdout] of [
  ["invalid JSON", "not json"],
  ["an object", '{"name":"blocked"}'],
  ["an entry with no name", '[{"label":"blocked"}]'],
]) {
  test(`gh label list printing ${name} exits 1 with 0 creates`, { skip }, (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      { match: ["label", "list"], stdout },
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 1);
    const lines = failureLines(out);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^🔴 .*gh label list/);
    assert.equal(creates(stub).length, 0);
    assertCreateOnly(stub);
  });
}

test("a failing gh label list exits 1 naming the call with 0 creates", { skip }, (t) => {
  const { stub, repo } = setup(t, [
    AUTH_OK,
    { match: ["label", "list"], status: 1, stderr: "gh: Not Found (HTTP 404)\n" },
    CREATE_OK,
  ]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 1);
  assert.match(failureLines(out)[0], /^🔴 gh label list failed/);
  assert.equal(creates(stub).length, 0);
});

test("labels.json with a BOM and CRLF is read", { skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
  const plugin = makeTemp("prov-labels-plugin-");
  t.after(() => fs.rmSync(plugin, { recursive: true, force: true }));
  fs.mkdirSync(path.join(plugin, "scripts"));
  fs.mkdirSync(path.join(plugin, "contracts"));
  const copy = path.join(plugin, "scripts", "provision-labels.js");
  fs.copyFileSync(SCRIPT, copy);
  fs.copyFileSync(path.join(path.dirname(SCRIPT), "consumer.js"), path.join(plugin, "scripts", "consumer.js"));
  const text = JSON.stringify(LABELS, null, 2).replace(/\n/g, "\r\n");
  fs.writeFileSync(path.join(plugin, "contracts", "labels.json"), `\uFEFF${text}`);
  const out = stub.run(process.execPath, [copy, "--repo", repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(creates(stub), LABELS.map(createArgv));
});

for (const [name, content] of [
  ["a missing labels.json", null],
  ["invalid JSON", "{"],
  ["a null entry", "[null]"],
  ["an entry with no color", '[{"name":"a","description":"d"}]'],
]) {
  test(`${name} exits 1 naming labels.json with 0 gh calls`, { skip }, (t) => {
    const { stub, repo } = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
    const plugin = makeTemp("prov-labels-plugin-");
    t.after(() => fs.rmSync(plugin, { recursive: true, force: true }));
    fs.mkdirSync(path.join(plugin, "scripts"));
    fs.mkdirSync(path.join(plugin, "contracts"));
    const copy = path.join(plugin, "scripts", "provision-labels.js");
    fs.copyFileSync(SCRIPT, copy);
    fs.copyFileSync(path.join(path.dirname(SCRIPT), "consumer.js"), path.join(plugin, "scripts", "consumer.js"));
    if (content !== null)
      fs.writeFileSync(path.join(plugin, "contracts", "labels.json"), content);
    const out = stub.run(process.execPath, [copy, "--repo", repo]);
    assert.equal(out.status, 1);
    const lines = failureLines(out);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^🔴 .*labels\.json/);
    assert.deepEqual(stub.argv(), []);
  });
}

for (const args of [["--bogus"], ["--repo"], ["extra"], ["--repo", "a", "--bogus"]]) {
  test(`arguments ${JSON.stringify(args)} exit 1 with 0 gh calls`, { skip }, (t) => {
    const { stub } = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
    const out = run(stub, args);
    assert.equal(out.status, 1);
    assert.equal(failureLines(out).length, 1);
    assert.ok(failureLines(out)[0].startsWith("🔴 "));
    assert.deepEqual(stub.argv(), []);
  });
}

test("a --repo that is not a folder exits 1 with 0 gh calls", { skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, listRow([]), CREATE_OK]);
  const out = run(stub, ["--repo", path.join(repo, "nope")]);
  assert.equal(out.status, 1);
  assert.match(failureLines(out)[0], /^🔴 .*not a folder/);
  assert.deepEqual(stub.argv(), []);
});

test("a signed-out gh prints one gh auth login line, writes nothing and exits 0", { skip }, (t) => {
  const { stub, repo } = setup(t, [
    { match: ["auth", "status"], status: 1, stderr: "You are not logged in\n" },
    listRow([]),
    CREATE_OK,
  ]);
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 0);
  const lines = out.stdout.split("\n").filter(Boolean);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith("🔴 ") && lines[0].includes("gh auth login"));
  assert.equal(out.stderr, "");
  assert.deepEqual(stub.argv(), [["auth", "status"]]);
});

test("a PATH with no gh prints one gh auth login line and exits 0", { skip }, (t) => {
  const empty = makeTemp("prov-labels-nopath-");
  const repo = makeTemp("prov-labels-repo-");
  t.after(() => {
    fs.rmSync(empty, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  });
  const out = spawnSync(process.execPath, [SCRIPT, "--repo", repo], {
    encoding: "utf8",
    env: { PATH: empty },
  });
  assert.equal(out.status, 0, out.stderr);
  const lines = out.stdout.split("\n").filter(Boolean);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith("🔴 ") && lines[0].includes("gh auth login"));
  assert.equal(out.stderr, "");
});

test("a spawn error other than ENOENT is a failure", { skip }, (t) => {
  const dir = makeTemp("prov-labels-noexec-");
  const repo = makeTemp("prov-labels-repo-");
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(dir, "gh"), "#!/bin/sh\n", { mode: 0o644 });
  const out = spawnSync(process.execPath, [SCRIPT, "--repo", repo], {
    encoding: "utf8",
    env: { PATH: dir },
  });
  assert.equal(out.status, 1);
  assert.match(failureLines(out)[0], /^🔴 gh auth status could not start/);
  assert.equal(out.stdout, "");
});
