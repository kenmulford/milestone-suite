"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { readConfig } = require("../scripts/read-config.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "read-config.js");
const MISSING_FILE =
  "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.";
const REQUIRED = {
  integrationBranch: "develop",
  protectedBranch: "main",
  sourceGlobs: ["src/**"],
};

const temp = tempPool();

function repoWith(text) {
  const dir = temp("read-config-");
  if (text !== undefined) {
    fs.mkdirSync(path.join(dir, ".milestone-config"));
    fs.writeFileSync(path.join(dir, ".milestone-config", "driver.json"), text);
  }
  return dir;
}

function repoWithProfile(profile) {
  return repoWith(JSON.stringify(profile));
}

function cli(args, opts) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    ...opts,
  });
}

function read(repo) {
  return cli(["--repo", repo]);
}

function stderrLine(res) {
  assert.match(res.stderr, /^[^\n]+\n$/, "stderr is exactly one line");
  return res.stderr.trimEnd();
}

function assertRejected(res, needle) {
  assert.equal(res.status, 3, res.stderr);
  assert.equal(res.stdout, "");
  assert.ok(
    stderrLine(res).includes(needle),
    `stderr names ${needle}: ${res.stderr}`,
  );
}

test("a valid profile exits 0 and prints one JSON line of the keys read", () => {
  const profile = {
    integrationBranch: "develop",
    protectedBranch: "main",
    protectedBranches: ["release/*"],
    sourceGlobs: ["src/**", "lib/**"],
    uiSurfaceGlobs: ["ui/**"],
    unitTestCmd: "npm test",
    e2eTestCmd: "npm run e2e",
    e2eEnv: { endpoint: "http://localhost", device: "sim" },
    preflightCmd: "github-ci",
    parallel: true,
    maxParallelWorkers: 8,
    domainSkills: ["plug:*", "plug:one"],
    nonNegotiables: ["Node 22"],
    integrations: {
      trello: {
        boardId: "b1",
        lists: { inProgress: "l0", inReview: "l1" },
      },
    },
    testsAtEnd: false,
    versioning: true,
    permissionRules: "declined",
  };
  const res = read(repoWithProfile(profile));
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.match(res.stdout, /^[^\n]+\n$/);
  assert.deepEqual(JSON.parse(res.stdout), profile);
});

test("a profile of the three required keys prints those three and no optional key", () => {
  const res = read(repoWithProfile(REQUIRED));
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), REQUIRED);
});

test("without --repo the current directory is read", () => {
  const repo = repoWithProfile(REQUIRED);
  const res = cli([], { cwd: repo });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), REQUIRED);
});

test("a missing driver.json exits 3 with the exact line and no stdout", () => {
  const res = read(repoWith(undefined));
  assert.equal(res.status, 3);
  assert.equal(res.stdout, "");
  assert.equal(res.stderr, `${MISSING_FILE}\n`);
});

for (const key of Object.keys(REQUIRED)) {
  test(`a profile missing ${key} exits 3 and names it`, () => {
    const profile = { ...REQUIRED };
    delete profile[key];
    assertRejected(read(repoWithProfile(profile)), key);
  });
}

const NOT_JSON = [
  ["invalid JSON", "{ not json"],
  ["an empty file", ""],
  ["a top-level array", "[]"],
  ["a top-level null", "null"],
  ["a top-level number", "7"],
  ["a top-level string", '"develop"'],
];
for (const [name, text] of NOT_JSON) {
  test(`${name} exits 3 and names driver.json`, () => {
    assertRejected(read(repoWith(text)), "driver.json");
  });
}

test("a folder at driver.json exits 3 and names driver.json", () => {
  const dir = temp("read-config-dir-");
  fs.mkdirSync(path.join(dir, ".milestone-config", "driver.json"), {
    recursive: true,
  });
  assertRejected(read(dir), "driver.json");
});

const STRING_KEYS = ["integrationBranch", "protectedBranch", "unitTestCmd", "e2eTestCmd", "preflightCmd"];
const ARRAY_KEYS = ["protectedBranches", "sourceGlobs", "uiSurfaceGlobs", "domainSkills", "nonNegotiables"];
const BOOLEAN_KEYS = ["parallel", "testsAtEnd", "versioning"];

test("a string key of the wrong type exits 3 and names the key", () => {
  for (const key of STRING_KEYS) {
    for (const bad of [5, true, ["x"], { a: 1 }, null]) {
      assertRejected(read(repoWithProfile({ ...REQUIRED, [key]: bad })), key);
    }
  }
  assertRejected(
    read(repoWithProfile({ ...REQUIRED, integrations: { trello: { boardId: 5 } } })),
    "integrations.trello.boardId",
  );
  assertRejected(
    read(
      repoWithProfile({
        ...REQUIRED,
        integrations: { trello: { lists: { inReview: ["x"] } } },
      }),
    ),
    "integrations.trello.lists.inReview",
  );
});

test("a number at lists.inProgress exits 3 with the one line naming the key and no stdout", () => {
  const res = read(
    repoWithProfile({
      ...REQUIRED,
      integrations: { trello: { lists: { inProgress: 5 } } },
    }),
  );
  assertRejected(
    res,
    "driver.json: integrations.trello.lists.inProgress must be a string",
  );
  assert.equal(
    stderrLine(res),
    "driver.json: integrations.trello.lists.inProgress must be a string",
  );
});

test("lists.inProgress alone is kept, and a profile that does not set it prints no inProgress and no lists", () => {
  const set = read(
    repoWithProfile({
      ...REQUIRED,
      integrations: { trello: { lists: { inProgress: "l0" } } },
    }),
  );
  assert.equal(set.status, 0, set.stderr);
  assert.deepEqual(JSON.parse(set.stdout).integrations, {
    trello: { lists: { inProgress: "l0" } },
  });
  const unset = read(
    repoWithProfile({
      ...REQUIRED,
      integrations: { trello: { boardId: "b1", lists: { queue: "Queue" } } },
    }),
  );
  assert.equal(unset.status, 0, unset.stderr);
  assert.deepEqual(JSON.parse(unset.stdout).integrations, {
    trello: { boardId: "b1" },
  });
});

test("an array-of-strings key of the wrong type exits 3 and names the key", () => {
  for (const key of ARRAY_KEYS) {
    for (const bad of ["x", 5, { a: 1 }, [1], ["a", null], null]) {
      assertRejected(read(repoWithProfile({ ...REQUIRED, [key]: bad })), key);
    }
  }
});

test("a boolean key of the wrong type exits 3 and names the key", () => {
  for (const key of BOOLEAN_KEYS) {
    for (const bad of ["true", 1, 0, null, []]) {
      assertRejected(read(repoWithProfile({ ...REQUIRED, [key]: bad })), key);
    }
  }
});

test("versioning true and false are kept and print after testsAtEnd", () => {
  for (const value of [true, false]) {
    const res = read(
      repoWithProfile({
        ...REQUIRED,
        versioning: value,
        permissionRules: "declined",
        testsAtEnd: true,
      }),
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, "");
    const out = JSON.parse(res.stdout);
    assert.equal(out.versioning, value);
    const keys = Object.keys(out);
    assert.equal(keys.indexOf("versioning"), keys.indexOf("testsAtEnd") + 1);
    assert.ok(res.stdout.includes(`"versioning":${value}`), res.stdout);
  }
});

test("a profile without versioning prints no versioning key", () => {
  const res = read(repoWithProfile({ ...REQUIRED, testsAtEnd: false }));
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!("versioning" in JSON.parse(res.stdout)));
});

test("versioning that is not a boolean exits 3 with the one line naming the key and the type", () => {
  for (const bad of ["semver", 1, { file: "package.json" }, ["a"], null]) {
    const res = read(repoWithProfile({ ...REQUIRED, versioning: bad }));
    assertRejected(res, "driver.json: versioning must be a boolean");
    assert.equal(stderrLine(res), "driver.json: versioning must be a boolean");
  }
});

test("maxParallelWorkers that is not an integer exits 3 and names the key", () => {
  for (const bad of ["4", 2.5, true, null, [4]]) {
    assertRejected(
      read(repoWithProfile({ ...REQUIRED, maxParallelWorkers: bad })),
      "maxParallelWorkers",
    );
  }
});

test("maxParallelWorkers is not range checked here", () => {
  for (const n of [0, 99, -3]) {
    const res = read(repoWithProfile({ ...REQUIRED, maxParallelWorkers: n }));
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).maxParallelWorkers, n);
  }
});

test("e2eEnv that is not an object exits 3 and names the key", () => {
  for (const bad of ["x", 5, true, [], ["a"], null]) {
    assertRejected(read(repoWithProfile({ ...REQUIRED, e2eEnv: bad })), "e2eEnv");
  }
});

test("a node of integrations that is not an object exits 3 and names that node", () => {
  const cases = [
    [{ integrations: "x" }, "integrations"],
    [{ integrations: [] }, "integrations"],
    [{ integrations: { trello: 5 } }, "integrations.trello"],
    [{ integrations: { trello: [] } }, "integrations.trello"],
    [{ integrations: { trello: { lists: "x" } } }, "integrations.trello.lists"],
    [{ integrations: { trello: { lists: null } } }, "integrations.trello.lists"],
  ];
  for (const [extra, node] of cases) {
    assertRejected(read(repoWithProfile({ ...REQUIRED, ...extra })), node);
  }
});

test("permissionRules other than declined exits 3 and names permissionRules", () => {
  for (const bad of ["accepted", "", "Declined", true, ["declined"], null]) {
    assertRejected(
      read(repoWithProfile({ ...REQUIRED, permissionRules: bad })),
      "permissionRules",
    );
  }
});

test("an unknown key exits 0 and is absent from the output", () => {
  const res = read(
    repoWithProfile({ ...REQUIRED, stack: "node", somethingNew: { a: 1 } }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), REQUIRED);
});

test("an old-driver profile exits 0 and prints none of its dropped keys", () => {
  const res = read(
    repoWithProfile({
      ...REQUIRED,
      integrationGranularity: "milestone",
      visualCapture: { enabled: true },
      ciWorkflow: ".github/workflows/ci.yml",
      projectDocs: [".project/a.md"],
      standingDocs: [".project/b.md"],
      integrations: { trello: { lists: { inProgress: "l0" } } },
    }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), {
    ...REQUIRED,
    integrations: { trello: { lists: { inProgress: "l0" } } },
  });
});

test("only the three trello leaves are kept next to dropped ones", () => {
  const res = read(
    repoWithProfile({
      ...REQUIRED,
      integrations: {
        slack: { hook: "h" },
        trello: {
          boardId: "b1",
          apiKey: "k",
          lists: { inProgress: "l0", inReview: "l1" },
        },
      },
    }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).integrations, {
    trello: { boardId: "b1", lists: { inProgress: "l0", inReview: "l1" } },
  });
});

test("equal branch names exit 0 and print both unchanged", () => {
  const res = read(
    repoWithProfile({ ...REQUIRED, integrationBranch: "main", protectedBranch: "main" }),
  );
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.integrationBranch, "main");
  assert.equal(out.protectedBranch, "main");
});

test("LF, CRLF and BOM with CRLF print byte-identical output", () => {
  const text = JSON.stringify(
    { ...REQUIRED, unitTestCmd: "npm test", domainSkills: ["a:b"] },
    null,
    2,
  );
  const lf = read(repoWith(`${text}\n`));
  const crlf = read(repoWith(`${text.replace(/\n/g, "\r\n")}\r\n`));
  const bom = read(repoWith(`﻿${text.replace(/\n/g, "\r\n")}\r\n`));
  assert.equal(lf.status, 0, lf.stderr);
  assert.ok(lf.stdout.length > 0);
  assert.equal(crlf.stdout, lf.stdout);
  assert.equal(bom.stdout, lf.stdout);
  assert.equal(crlf.status, 0);
  assert.equal(bom.status, 0);
});

test("the output does not depend on the key order of the file", () => {
  const a = read(repoWith('{"sourceGlobs":["s"],"protectedBranch":"m","integrationBranch":"d"}'));
  const b = read(repoWith('{"integrationBranch":"d","protectedBranch":"m","sourceGlobs":["s"]}'));
  assert.equal(a.stdout, b.stdout);
});

test("a second BOM is not removed and the file is rejected", () => {
  assertRejected(read(repoWith(`﻿﻿${JSON.stringify(REQUIRED)}`)), "driver.json");
});

test("readConfig returns the profile object", () => {
  assert.deepEqual(readConfig(repoWithProfile(REQUIRED)), REQUIRED);
});

test("readConfig throws an Error with exitCode 3", () => {
  for (const repo of [
    repoWith(undefined),
    repoWith("{"),
    repoWithProfile({ integrationBranch: "d", protectedBranch: "m" }),
  ]) {
    assert.throws(
      () => readConfig(repo),
      (err) => err instanceof Error && err.exitCode === 3,
    );
  }
  assert.throws(
    () => readConfig(repoWith(undefined)),
    (err) => err.message === MISSING_FILE,
  );
});

test("a bad command line exits 2 with one usage line and no stdout", () => {
  for (const args of [["--bogus"], ["--repo"], ["--repo", "a", "--repo", "b"], ["extra"]]) {
    const res = cli(args);
    assert.equal(res.status, 2, res.stderr);
    assert.equal(res.stdout, "");
    assert.match(stderrLine(res), /usage: node read-config\.js/);
  }
});
