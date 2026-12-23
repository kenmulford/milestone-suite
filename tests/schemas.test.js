"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const { table } = require("../scripts/contracts.js");

const TYPES = ["string", "string[]", "boolean", "integer", "object"];
const REQUIRED = ["integrationBranch", "protectedBranch", "sourceGlobs"];

function load(name) {
  return JSON.parse(
    fs.readFileSync(path.join(repoRoot, "contracts", name), "utf8"),
  );
}

function problems(name, schema) {
  const found = [];
  for (const [key, entry] of Object.entries(schema.keys)) {
    for (const field of ["type", "default", "meaning"]) {
      if (!(field in entry)) found.push(`${name}: ${key} lacks ${field}`);
    }
    if (!TYPES.includes(entry.type))
      found.push(`${name}: ${key} has type ${entry.type}`);
    if (key in schema.retired)
      found.push(`${name}: ${key} is in keys and retired`);
  }
  return found;
}

const schemas = {
  "driver.schema.json": load("driver.schema.json"),
  "feeder.schema.json": load("feeder.schema.json"),
  "designer.schema.json": load("designer.schema.json"),
};
const driver = schemas["driver.schema.json"];
const feeder = schemas["feeder.schema.json"];
const designer = schemas["designer.schema.json"];

test("every entry holds type, default and meaning, with no key both live and retired", () => {
  for (const [name, schema] of Object.entries(schemas)) {
    assert.deepEqual(problems(name, schema), []);
  }
});

test("the check names the file and key for each kind of fault", () => {
  const bad = {
    keys: {
      a: { default: null, meaning: "m" },
      b: { type: "float", default: 1, meaning: "m" },
      c: { type: "string", default: null, meaning: "m" },
    },
    retired: { c: "r" },
  };
  assert.deepEqual(problems("x.json", bad), [
    "x.json: a lacks type",
    "x.json: a has type undefined",
    "x.json: b has type float",
    "x.json: c is in keys and retired",
  ]);
});

test("driver keys are exactly the listed keys", () => {
  assert.deepEqual(
    Object.keys(driver.keys).sort(),
    [
      "integrationBranch",
      "protectedBranch",
      "protectedBranches",
      "sourceGlobs",
      "uiSurfaceGlobs",
      "unitTestCmd",
      "unitTestRerunCmd",
      "e2eTestCmd",
      "e2eEnv",
      "testDestinations",
      "preflightCmd",
      "parallel",
      "maxParallelWorkers",
      "domainSkills",
      "nonNegotiables",
      "testsAtEnd",
      "quickIssueGate",
      "versioning",
      "versionFiles",
      "permissionRules",
      "protectedBranchProtection",
      "integrationBranchProtection",
      "stack",
      "stackVersionFile",
      "integrations.trello.boardId",
      "integrations.trello.lists.inProgress",
      "integrations.trello.lists.inReview",
      "integrations.trello.lists.queue",
      "integrations.trello.labels",
    ].sort(),
  );
  assert.deepEqual(Object.keys(feeder.keys).sort(), [
    "autoHandoff",
    "versioning",
  ]);
  assert.deepEqual(Object.keys(designer.keys), ["designDocsDir"]);
});

test("the versioning and versionFiles meanings say the version is the bump of the milestone title applied to the version on origin/<integrationBranch>, as the config page does", () => {
  const page = fs.readFileSync(path.join(repoRoot, "plugins", "milestone-driver", "docs", "driver-config.md"), "utf8");
  for (const key of ["versioning", "versionFiles"]) {
    assert.match(driver.keys[key].meaning, /bump/, key);
    assert.doesNotMatch(driver.keys[key].meaning, /from the milestone title/, key);
    assert.ok(page.split("\n").some((line) => line.startsWith(`| \`${key}\` |`) && /bump/.test(line)), `the config page row of ${key}`);
  }
  assert.match(driver.keys.versionFiles.meaning, /highest version these files hold on `origin\/<integrationBranch>`/);
});

test("required is true only on the three required driver keys", () => {
  for (const [name, schema] of Object.entries(schemas)) {
    const required = Object.entries(schema.keys)
      .filter(([, e]) => e.required)
      .map(([k]) => k);
    assert.deepEqual(
      required.sort(),
      name === "driver.schema.json" ? [...REQUIRED].sort() : [],
    );
  }
  for (const key of REQUIRED) assert.equal(driver.keys[key].required, true);
});

test("non-null defaults are exactly the listed ones", () => {
  const nonNull = {};
  for (const schema of Object.values(schemas)) {
    for (const [key, entry] of Object.entries(schema.keys)) {
      if (entry.default !== null) nonNull[key] = entry.default;
    }
  }
  assert.deepEqual(nonNull, {
    protectedBranches: [],
    maxParallelWorkers: 4,
    testsAtEnd: false,
    quickIssueGate: false,
    "integrations.trello.lists.queue": "Queue",
    "integrations.trello.lists.inProgress": "In Progress",
    "integrations.trello.lists.inReview": "In Review",
    autoHandoff: "auto",
    designDocsDir: "docs/designs",
  });
});

test("maxParallelWorkers carries its range as min and max, and no other key carries one", () => {
  assert.equal(driver.keys.maxParallelWorkers.min, 1);
  assert.equal(driver.keys.maxParallelWorkers.max, 8);
  const ranged = [];
  for (const [name, schema] of Object.entries(schemas)) {
    for (const [key, entry] of Object.entries(schema.keys)) {
      if ("min" in entry || "max" in entry) ranged.push(`${name}:${key}`);
    }
  }
  assert.deepEqual(ranged, ["driver.schema.json:maxParallelWorkers"]);
});

test("enums are carried on the keys that take them", () => {
  assert.deepEqual(driver.keys.protectedBranchProtection.enum, [
    "floor",
    "none",
    "external",
  ]);
  assert.deepEqual(driver.keys.integrationBranchProtection.enum, [
    "floor",
    "none",
    "external",
  ]);
  assert.deepEqual(driver.keys.permissionRules.enum, ["declined"]);
  assert.deepEqual(driver.keys.stack.enum, [
    "node",
    "python",
    "dotnet",
    "maui",
    "rust",
    "plugin",
    "none",
  ]);
  assert.deepEqual(feeder.keys.autoHandoff.enum, ["auto", "off"]);
  assert.deepEqual(feeder.keys.versioning.enum, ["semver", "none"]);
});

test("retired keys are exactly the listed keys, each with a string reason", () => {
  assert.deepEqual(
    Object.keys(driver.retired).sort(),
    [
      "integrationProtection",
      "integrationGranularity",
      "visualCapture",
      "ciWorkflow",
      "projectDocs",
      "standingDocs",
      "implementerAgent",
      "triageAgent",
      "designReviewAgent",
      "blockerResolverAgent",
      "coherenceReviewAgent",
      "integrations.trello.customField.name",
      "integrations.trello.customField.value",
    ].sort(),
  );
  assert.deepEqual(
    Object.keys(feeder.retired).sort(),
    [
      "projectDocs",
      "architectAgent",
      "issueAuthorAgent",
      "issueSize",
      "agentIssueTemplate",
      "sourceGlobs",
    ].sort(),
  );
  assert.deepEqual(
    Object.keys(designer.retired).sort(),
    [
      "designTool",
      "designSyncProjectId",
      "uxArchitectAgent",
      "wireframerAgent",
    ].sort(),
  );
  for (const schema of Object.values(schemas)) {
    for (const reason of Object.values(schema.retired)) {
      assert.equal(typeof reason, "string");
      assert.notEqual(reason, "");
    }
  }
  assert.ok("versioning" in feeder.keys);
});

test("the copier table has one row per schema file", () => {
  assert.deepEqual(table["driver.schema.json"], [
    "milestone-bootstrapper",
    "milestone-driver",
    "milestone-feeder",
    "milestone-designer",
    "milestone-coherence-reviewer",
  ]);
  assert.deepEqual(table["feeder.schema.json"], [
    "milestone-bootstrapper",
    "milestone-feeder",
  ]);
  assert.deepEqual(table["designer.schema.json"], [
    "milestone-bootstrapper",
    "milestone-designer",
    "milestone-feeder",
  ]);
});
