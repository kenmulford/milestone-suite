"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "build-order.js");
const FIXTURES = path.join(__dirname, "fixtures", "build-order");
const fold = (text) => text.replace(/\\/g, "/");

const temp = tempPool();

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}

function runInput(value) {
  const dir = temp("build-order-");
  const file = path.join(dir, "input.json");
  fs.writeFileSync(
    file,
    typeof value === "string" ? value : JSON.stringify(value),
  );
  return run([file]);
}

function assertMalformed(res, message) {
  assert.equal(res.status, 2, res.stderr);
  assert.equal(res.stdout, "");
  assert.equal(res.stderr, `build-order: ${message}\n`);
}

for (const name of fs.readdirSync(FIXTURES).sort()) {
  test(`kept fixture ${name} matches its expected files byte for byte`, () => {
    const dir = path.join(FIXTURES, name);
    const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
    const res = run([path.join(dir, "input.json")]);
    assert.equal(res.stdout, read("expected.stdout"));
    assert.equal(res.stderr, read("expected.stderr"));
    assert.equal(res.status, Number(read("expected.exit").trim()));
  });
}

test("an empty candidates list prints nothing and exits 0", () => {
  const res = runInput({ candidates: [], edges: [] });
  assert.deepEqual([res.status, res.stdout, res.stderr], [0, "", ""]);
});

test("a cycle exits 1, names its tags on stderr and leaves stdout empty", () => {
  const res = runInput({
    candidates: [{ tag: "#A" }, { tag: "#B" }],
    edges: ["#A depends_on #B - x", "#B depends_on #A - y"],
  });
  assert.equal(res.status, 1);
  assert.equal(res.stdout, "");
  assert.equal(res.stderr, "build-order: cycle: #A, #B\n");
});

test("tags order by length, then ordinal compare", () => {
  const res = runInput({
    candidates: ["#100", "#AA", "#99", "#Z"].map((tag) => ({ tag })),
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "- Wave 1 (parallel): #Z, #99, #AA, #100\n");
});

test("an absent or null edits and edges read as empty lists", () => {
  const res = runInput({
    candidates: [{ tag: "#A", edits: null }, { tag: "#B" }],
    edges: null,
  });
  assert.equal(res.stdout, "- Wave 1 (parallel): #A, #B\n");
  assert.equal(res.status, 0);
});

test("candidates that share a file and have no edge land in one wave with no after line", () => {
  const res = runInput({
    candidates: [
      { tag: "#A", edits: ["x.js", "y.js", "x.js"] },
      { tag: "#B", edits: ["y.js", "x.js"] },
      { tag: "#C", edits: ["x.js"] },
    ],
    edges: [],
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "- Wave 1 (parallel): #A, #B, #C\n");
});

test("an edge orders the build whether or not its two candidates share a file", () => {
  for (const edits of [["x.js"], ["y.js"]]) {
    const res = runInput({
      candidates: [{ tag: "#A", edits: ["x.js"] }, { tag: "#B", edits }],
      edges: ["#A depends_on #B - helper"],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, "- Wave 1: #B\n- Wave 2: #A (depends on #B)\n");
  }
});

test("an edge reason is optional", () => {
  const res = runInput({
    candidates: [{ tag: "#a1" }, { tag: "#b2" }],
    edges: ["#b2 depends_on #a1"],
  });
  assert.equal(res.stdout, "- Wave 1: #a1\n- Wave 2: #b2 (depends on #a1)\n");
});

test("a tag with _ or - is refused, the tag pattern deploy.js applies", () => {
  for (const tag of ["#a_b", "#a-b"])
    assertMalformed(runInput({ candidates: [{ tag }] }), "malformed input: candidate tag must match #[A-Za-z0-9]+");
  assertMalformed(
    runInput({ candidates: [{ tag: "#a" }, { tag: "#b" }], edges: ["#a depends_on #a_b"] }),
    "malformed input: edge is not a depends_on edge: #a depends_on #a_b",
  );
});

test("malformed input exits 2 with one stderr line naming the problem", () => {
  assertMalformed(runInput("[]"), "malformed input: not a JSON object");
  assertMalformed(runInput(""), "malformed input: not a JSON object");
  assertMalformed(
    runInput({ edges: [] }),
    "malformed input: candidates must be an array",
  );
  assertMalformed(
    runInput({ candidates: [{ tag: "A" }] }),
    "malformed input: candidate tag must match #[A-Za-z0-9]+",
  );
  assertMalformed(
    runInput({ candidates: ["#A"] }),
    "malformed input: candidate tag must match #[A-Za-z0-9]+",
  );
  assertMalformed(
    runInput({ candidates: [{ tag: "#A", edits: "x" }] }),
    "malformed input: edits of #A must be an array of strings",
  );
  assertMalformed(
    runInput({ candidates: [{ tag: "#A" }, { tag: "#A" }] }),
    "malformed input: duplicate tag #A",
  );
  assertMalformed(
    runInput({ candidates: [{ tag: "#A" }], edges: "x" }),
    "malformed input: edges must be an array of strings",
  );
  assertMalformed(
    runInput({ candidates: [{ tag: "#A" }], edges: [1] }),
    "malformed input: edges must be an array of strings",
  );
});

test("an unreadable file exits 2 and names the path", () => {
  const dir = temp("build-order-");
  const absent = path.join(dir, "absent.json");
  const res = run([absent]);
  assert.equal(res.status, 2);
  assert.equal(res.stdout, "");
  assert.equal(
    fold(res.stderr),
    `build-order: cannot read input file: ${fold(absent)}\n`,
  );
  const dirRes = run([dir]);
  assert.equal(dirRes.status, 2);
  assert.match(dirRes.stderr, /^build-order: cannot read input file: .+\n$/);
});

test("a missing or extra argument exits 2 with one usage line", () => {
  for (const args of [[], ["a.json", "b.json"]]) {
    const res = run(args);
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.equal(res.stderr, "usage: build-order <input.json>\n");
  }
});
