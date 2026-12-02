"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("./schema.js");

// One row per keyword validate reads: [keyword, schema, a value that passes, a value that fails, the error of the failing one].
const ROWS = [
  ["type object", { type: "object" }, {}, [], "$: not an object"],
  ["type object, null", { type: "object" }, {}, null, "$: not an object"],
  ["type array", { type: "array" }, [], {}, "$: not an array"],
  ["type string", { type: "string" }, "x", 1, "$: not a string"],
  [
    "required",
    { type: "object", required: ["a"] },
    { a: 1 },
    {},
    "$: missing a",
  ],
  [
    "properties",
    { type: "object", properties: { a: { type: "string" } } },
    { a: "x" },
    { a: 1 },
    "$.a: not a string",
  ],
  [
    "additionalProperties false",
    { type: "object", properties: { a: {} }, additionalProperties: false },
    { a: 1 },
    { a: 1, b: 2 },
    "$: unknown key b",
  ],
  [
    "minItems",
    { type: "array", minItems: 2 },
    [1, 2],
    [1],
    "$: fewer than 2 items",
  ],
  [
    "items",
    { type: "array", items: { type: "string" } },
    ["a", "b"],
    ["a", 2],
    "$[1]: not a string",
  ],
  ["enum", { enum: ["a", "b"] }, "a", "c", "$: not in enum"],
  ["minLength", { type: "string", minLength: 2 }, "ab", "a", "$: too short"],
  ["pattern", { type: "string", pattern: "^a+$" }, "aa", "ab", "$: pattern"],
  [
    "anyOf",
    { anyOf: [{ type: "string" }, { type: "array" }] },
    [],
    1,
    "$: matches no anyOf",
  ],
];

for (const [keyword, schema, pass, fail, error] of ROWS) {
  test(`${keyword}: a value that holds it passes and one that breaks it fails with its error`, () => {
    assert.deepEqual(validate(schema, pass), []);
    assert.deepEqual(validate(schema, fail), [error]);
  });
}

test("a key the properties do not list passes unless additionalProperties is false", () => {
  assert.deepEqual(
    validate({ type: "object", properties: { a: {} } }, { a: 1, b: 2 }),
    [],
  );
});

test("errors name the path of a nested value and collect one per fault", () => {
  const schema = {
    type: "object",
    required: ["list", "name"],
    properties: {
      list: {
        type: "array",
        items: { type: "object", required: ["id"] },
      },
    },
  };
  assert.deepEqual(validate(schema, { list: [{ id: 1 }, {}] }), [
    "$: missing name",
    "$.list[1]: missing id",
  ]);
});
