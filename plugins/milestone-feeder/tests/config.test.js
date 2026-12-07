"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");

const PLUGIN = path.join(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "scripts", "config.js");
const MISSING_FILE =
  "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.";
const REQUIRED = {
  integrationBranch: "develop",
  protectedBranch: "main",
  sourceGlobs: ["src/**"],
};

const temp = tempPool();

const schema = (name) =>
  JSON.parse(
    fs.readFileSync(path.join(PLUGIN, "contracts", `${name}.schema.json`), "utf8"),
  ).keys;

function repoWith(files) {
  const dir = temp("feeder-config-");
  fs.mkdirSync(path.join(dir, ".milestone-config"));
  for (const [name, value] of Object.entries(files)) {
    fs.writeFileSync(
      path.join(dir, ".milestone-config", `${name}.json`),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  }
  return dir;
}

function cli(args, opts) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    ...opts,
  });
}

const read = (repo) => cli(["--repo", repo]);

function assertRejected(res, line) {
  assert.equal(res.status, 3, res.stderr);
  assert.equal(res.stdout, "");
  assert.equal(res.stderr, `${line}\n`);
}

test("all three files present print the ten keys as the files set them", () => {
  const repo = repoWith({
    feeder: { versioning: "semver", autoHandoff: "off" },
    designer: { designDocsDir: "design/out" },
    driver: {
      ...REQUIRED,
      uiSurfaceGlobs: ["app/**"],
      nonNegotiables: ["Node 22"],
      domainSkills: ["a:b"],
      testDestinations: { Tablet: { cmd: "node tools/run-tests.js tablet" } },
      integrations: {
        trello: {
          boardId: "b1",
          lists: { inProgress: "Doing", inReview: "Review", queue: "Todo" },
          customField: { name: "Project", value: "Storefront" },
          labels: ["Storefront", "Web"],
        },
      },
    },
  });
  const res = read(repo);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.match(res.stdout, /^[^\n]+\n$/);
  assert.deepEqual(JSON.parse(res.stdout), {
    versioning: "semver",
    autoHandoff: "off",
    designDocsDir: "design/out",
    sourceGlobs: ["src/**"],
    uiSurfaceGlobs: ["app/**"],
    integrationBranch: "develop",
    nonNegotiables: ["Node 22"],
    domainSkills: ["a:b"],
    testDestinations: { Tablet: { cmd: "node tools/run-tests.js tablet" } },
    integrations: {
      trello: {
        boardId: "b1",
        lists: { inProgress: "Doing", inReview: "Review", queue: "Todo" },
        customField: { name: "Project", value: "Storefront" },
        labels: ["Storefront", "Web"],
      },
    },
  });
  assert.match(
    res.stdout,
    /"domainSkills":\["a:b"\],"testDestinations":\{"Tablet":\{"cmd":"node tools\/run-tests\.js tablet"\}\},"integrations":/,
  );
});

test("an absent feeder.json and designer.json print the schema defaults and create no file", () => {
  const repo = repoWith({ driver: REQUIRED });
  const res = read(repo);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  const feeder = schema("feeder");
  const trello = schema("driver");
  assert.equal(out.versioning, feeder.versioning.default);
  assert.equal(out.autoHandoff, feeder.autoHandoff.default);
  assert.equal(out.designDocsDir, "docs/designs");
  assert.equal(out.designDocsDir, schema("designer").designDocsDir.default);
  assert.deepEqual(
    [out.uiSurfaceGlobs, out.nonNegotiables, out.domainSkills],
    [[], [], []],
  );
  assert.match(res.stdout, /"uiSurfaceGlobs":\[\],"integrationBranch":"[^"]*","nonNegotiables":\[\],"domainSkills":\[\],"testDestinations":null,"integrations":/);
  assert.equal(out.testDestinations, schema("driver").testDestinations.default);
  assert.deepEqual(out.integrations, {
    trello: {
      boardId: null,
      lists: {
        inProgress: trello["integrations.trello.lists.inProgress"].default,
        inReview: trello["integrations.trello.lists.inReview"].default,
        queue: trello["integrations.trello.lists.queue"].default,
      },
      customField: { name: null, value: null },
      labels: [],
    },
  });
  assert.match(
    res.stdout,
    /"lists":\{"inProgress":"In Progress","inReview":"In Review","queue":"Queue"\},"customField":\{"name":null,"value":null\},"labels":\[\]/,
  );
  assert.deepEqual(fs.readdirSync(path.join(repo, ".milestone-config")), [
    "driver.json",
  ]);
});

test("an absent driver.json exits 3 with the driver's one line and no stdout", () => {
  const dir = temp("feeder-config-");
  assertRejected(read(dir), MISSING_FILE);
  fs.mkdirSync(path.join(dir, ".milestone-config"));
  fs.writeFileSync(
    path.join(dir, ".milestone-config", "feeder.json"),
    '{"autoHandoff":"off"}',
  );
  assertRejected(read(dir), MISSING_FILE);
});

test("invalid JSON in any of the three files exits 3 and names the file", () => {
  for (const name of ["feeder", "designer", "driver"]) {
    const files = { driver: REQUIRED, [name]: "{not json" };
    assertRejected(read(repoWith(files)), `${name}.json: invalid JSON`);
  }
  assertRejected(
    read(repoWith({ driver: REQUIRED, feeder: "[]" })),
    "feeder.json: must be a JSON object",
  );
});

test("a value of the wrong type exits 3 and names the file and the key", () => {
  const cases = [
    [{ feeder: { autoHandoff: true } }, "feeder.json: autoHandoff must be a string"],
    [{ feeder: { versioning: null } }, "feeder.json: versioning must be a string"],
    [
      { designer: { designDocsDir: ["x"] } },
      "designer.json: designDocsDir must be a string",
    ],
    [
      { driver: { ...REQUIRED, sourceGlobs: "src" } },
      "driver.json: sourceGlobs must be an array of strings",
    ],
    [
      { driver: { ...REQUIRED, domainSkills: [1] } },
      "driver.json: domainSkills must be an array of strings",
    ],
    [
      { driver: { ...REQUIRED, integrations: [] } },
      "driver.json: integrations must be an object",
    ],
    ...[null, [], "Tablet", 7, true].map((value) => [
      { driver: { ...REQUIRED, testDestinations: value } },
      "driver.json: testDestinations must be an object",
    ]),
    [
      { driver: { ...REQUIRED, integrations: { trello: { boardId: 7 } } } },
      "driver.json: integrations.trello.boardId must be a string",
    ],
    [
      {
        driver: {
          ...REQUIRED,
          integrations: { trello: { lists: { inReview: false } } },
        },
      },
      "driver.json: integrations.trello.lists.inReview must be a string",
    ],
    [
      {
        driver: {
          ...REQUIRED,
          integrations: { trello: { labels: "Storefront" } },
        },
      },
      "driver.json: integrations.trello.labels must be an array of strings",
    ],
    [
      {
        driver: {
          ...REQUIRED,
          integrations: { trello: { customField: "Project" } },
        },
      },
      "driver.json: integrations.trello.customField must be an object",
    ],
    [
      {
        driver: {
          ...REQUIRED,
          integrations: { trello: { customField: { name: 7 } } },
        },
      },
      "driver.json: integrations.trello.customField.name must be a string",
    ],
    [
      {
        driver: {
          ...REQUIRED,
          integrations: { trello: { customField: { value: ["Storefront"] } } },
        },
      },
      "driver.json: integrations.trello.customField.value must be a string",
    ],
  ];
  for (const [files, line] of cases) {
    assertRejected(read(repoWith({ driver: REQUIRED, ...files })), line);
  }
});

test("a key the schema marks required and the file lacks exits 3", () => {
  for (const key of ["integrationBranch", "protectedBranch", "sourceGlobs"]) {
    const driver = { ...REQUIRED };
    delete driver[key];
    assertRejected(read(repoWith({ driver })), `driver.json: missing ${key}`);
  }
});

test("an unknown key is ignored and a value outside an enum prints as written", () => {
  const repo = repoWith({
    feeder: { autoHandoff: "sometimes", versioning: "calver", extra: 1 },
    designer: { designTool: "x" },
    driver: { ...REQUIRED, stack: "cobol", whatever: { a: 1 } },
  });
  const res = read(repo);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.autoHandoff, "sometimes");
  assert.equal(out.versioning, "calver");
  assert.deepEqual(Object.keys(out), [
    "versioning",
    "autoHandoff",
    "designDocsDir",
    "sourceGlobs",
    "uiSurfaceGlobs",
    "integrationBranch",
    "nonNegotiables",
    "domainSkills",
    "testDestinations",
    "integrations",
  ]);
});

test("testDestinations prints as the file sets it, null when the key is absent and {} when the file sets {}", () => {
  const printed = (testDestinations) => {
    const driver = { ...REQUIRED };
    if (testDestinations !== undefined) driver.testDestinations = testDestinations;
    const res = read(repoWith({ driver }));
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, "");
    return res.stdout;
  };
  const entries = {
    Tablet: { cmd: "node tools/run-tests.js tablet" },
    Desktop: { cmd: "node tools/run-tests.js desktop", env: { A: "1" }, timeoutSeconds: 60 },
  };
  assert.deepEqual(JSON.parse(printed(entries)).testDestinations, entries);
  assert.deepEqual(Object.keys(JSON.parse(printed(entries)).testDestinations), ["Tablet", "Desktop"]);
  assert.match(printed(undefined), /"testDestinations":null,/);
  assert.match(printed({}), /"testDestinations":\{\},/);
});

test("an entry of testDestinations is printed unchecked, because the driver's read-config.js owns that check", () => {
  const res = read(repoWith({ driver: { ...REQUIRED, testDestinations: { "bad name": 5, Tablet: [] } } }));
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).testDestinations, { "bad name": 5, Tablet: [] });
});

test("a trello block holds the keys the file sets and the default of each list name", () => {
  const set = (trello) => {
    const res = read(repoWith({ driver: { ...REQUIRED, integrations: { trello } } }));
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout).integrations;
  };
  assert.deepEqual(set({ boardId: "b" }).trello, {
    boardId: "b",
    lists: { inProgress: "In Progress", inReview: "In Review", queue: "Queue" },
    customField: { name: null, value: null },
    labels: [],
  });
  assert.deepEqual(set({ lists: { queue: "Q", inProgress: "x" } }).trello, {
    boardId: null,
    lists: { inProgress: "x", inReview: "In Review", queue: "Q" },
    customField: { name: null, value: null },
    labels: [],
  });
  assert.deepEqual(
    set({
      boardId: "b1",
      customField: { name: "Project", value: "Storefront" },
      labels: ["Storefront", "Web"],
    }).trello,
    {
      boardId: "b1",
      lists: { inProgress: "In Progress", inReview: "In Review", queue: "Queue" },
      customField: { name: "Project", value: "Storefront" },
      labels: ["Storefront", "Web"],
    },
  );
  assert.deepEqual(set({ customField: { name: "Project" } }).trello.customField, {
    name: "Project",
    value: null,
  });
});

test("--repo reads that folder and the working directory is the default", () => {
  const repo = repoWith({ driver: { ...REQUIRED, integrationBranch: "dev2" } });
  const viaFlag = cli(["--repo", repo], { cwd: temp("feeder-cwd-") });
  assert.equal(JSON.parse(viaFlag.stdout).integrationBranch, "dev2");
  const viaCwd = cli([], { cwd: repo });
  assert.equal(JSON.parse(viaCwd.stdout).integrationBranch, "dev2");
});

test("a leading BOM in each file is dropped before parsing", () => {
  const bom = "﻿";
  const repo = repoWith({
    feeder: `${bom}{"autoHandoff":"off"}`,
    designer: `${bom}{"designDocsDir":"d"}`,
    driver: `${bom}${JSON.stringify(REQUIRED)}`,
  });
  const res = read(repo);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.deepEqual([out.autoHandoff, out.designDocsDir], ["off", "d"]);
});

test("a bad argument exits 2 with one stderr line", () => {
  for (const args of [["--bogus"], ["--repo"], ["--repo", "a", "--repo", "b"]]) {
    const res = cli(args);
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /^[^\n]+\n$/);
  }
});
