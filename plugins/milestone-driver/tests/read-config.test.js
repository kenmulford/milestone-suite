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
    testDestinations: {
      Tablet: {
        cmd: "node tools/run-tests.js tablet",
        env: { SIZE: "large", RETRIES: 2, FAST: true },
        timeoutSeconds: 600,
      },
      Desktop: { cmd: "node tools/run-tests.js desktop", timeoutSeconds: 1200 },
    },
    preflightCmd: "github-ci",
    parallel: true,
    maxParallelWorkers: 8,
    domainSkills: ["plug:*", "plug:one"],
    nonNegotiables: ["Node 22"],
    integrations: {
      trello: {
        boardId: "b1",
        lists: { inProgress: "l0", inReview: "l1" },
        customField: { name: "Project", value: "Storefront" },
        labels: ["Storefront", "Web"],
      },
    },
    testsAtEnd: false,
    quickIssueGate: true,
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
const BOOLEAN_KEYS = ["parallel", "testsAtEnd", "quickIssueGate", "versioning"];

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

const TABLET = { cmd: "node tools/run-tests.js tablet" };
const NAME_LINE =
  "driver.json: testDestinations holds a name that is not 1 to 64 letters, digits, spaces, dots, underscores or hyphens";

function withDestinations(destinations) {
  return repoWithProfile({ ...REQUIRED, testDestinations: destinations });
}

function assertLine(res, line) {
  assertRejected(res, line);
  assert.equal(stderrLine(res), line);
}

test("an entry that sets cmd alone prints timeoutSeconds 1200 after e2eEnv and before preflightCmd", () => {
  const res = read(
    repoWithProfile({
      ...REQUIRED,
      preflightCmd: "npm run check",
      testDestinations: { Tablet: TABLET },
      e2eEnv: { a: "b" },
    }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.ok(
    res.stdout.includes(
      '"e2eEnv":{"a":"b"},"testDestinations":{"Tablet":{"cmd":"node tools/run-tests.js tablet","timeoutSeconds":1200}},"preflightCmd"',
    ),
    res.stdout,
  );
});

test("an entry prints cmd, env and timeoutSeconds in that order whatever order the file holds", () => {
  const text =
    '{"integrationBranch":"develop","protectedBranch":"main","sourceGlobs":["src/**"],"testDestinations":{"Tablet":{"timeoutSeconds":90,"env":{"A":"1"},"cmd":"c"}}}';
  const res = read(repoWith(text));
  assert.equal(res.status, 0, res.stderr);
  assert.ok(
    res.stdout.includes('"Tablet":{"cmd":"c","env":{"A":"1"},"timeoutSeconds":90}'),
    res.stdout,
  );
});

test("env keeps each entry whose key is not __proto__ and whose value is a string, number or boolean, as written", () => {
  const text =
    '{"integrationBranch":"develop","protectedBranch":"main","sourceGlobs":["src/**"],"testDestinations":{"Tablet":{"cmd":"c","env":{"S":"x","N":2,"B":false,"__proto__":"y","O":{"a":1},"A":[1],"Z":null}}}}';
  const res = read(repoWith(text));
  assert.equal(res.status, 0, res.stderr);
  const env = JSON.parse(res.stdout).testDestinations.Tablet.env;
  assert.deepEqual(Object.keys(env), ["S", "N", "B"]);
  assert.deepEqual(env, { S: "x", N: 2, B: false });
});

test("an env that is absent or keeps no entry prints no env", () => {
  for (const env of [undefined, {}, { O: { a: 1 }, A: [1], Z: null }]) {
    const res = read(withDestinations({ Tablet: { ...TABLET, env } }));
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).testDestinations, {
      Tablet: { cmd: TABLET.cmd, timeoutSeconds: 1200 },
    });
  }
  const proto = read(
    repoWith(
      '{"integrationBranch":"d","protectedBranch":"m","sourceGlobs":["s"],"testDestinations":{"Tablet":{"cmd":"c","env":{"__proto__":"y"}}}}',
    ),
  );
  assert.equal(proto.status, 0, proto.stderr);
  assert.ok(!("env" in JSON.parse(proto.stdout).testDestinations.Tablet));
});

test("entries print in the order the file holds them", () => {
  const res = read(
    withDestinations({ Zeta: TABLET, Alpha: TABLET, Mid: TABLET }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(Object.keys(JSON.parse(res.stdout).testDestinations), [
    "Zeta",
    "Alpha",
    "Mid",
  ]);
});

test("quickIssueGate true and false are kept and print after testsAtEnd and before versioning", () => {
  for (const value of [true, false]) {
    const res = read(
      repoWithProfile({
        ...REQUIRED,
        versioning: false,
        quickIssueGate: value,
        testsAtEnd: true,
      }),
    );
    assert.equal(res.status, 0, res.stderr);
    assert.ok(
      res.stdout.includes(
        `"testsAtEnd":true,"quickIssueGate":${value},"versioning":false`,
      ),
      res.stdout,
    );
  }
});

test("a profile without testDestinations or with {} prints none, and one without quickIssueGate prints none", () => {
  for (const extra of [{}, { testDestinations: {} }]) {
    const res = read(repoWithProfile({ ...REQUIRED, testsAtEnd: false, ...extra }));
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      res.stdout,
      `${JSON.stringify({ ...REQUIRED, testsAtEnd: false })}\n`,
    );
  }
});

test("a testDestinations that is not an object exits 3 with the one line and no stdout", () => {
  for (const bad of ["Tablet", 5, true, null, ["Tablet"]]) {
    assertLine(read(withDestinations(bad)), "driver.json: testDestinations must be an object");
  }
});

test("an entry that is not an object exits 3 naming its name", () => {
  for (const bad of ["node x", 5, true, null, [TABLET]]) {
    assertLine(
      read(withDestinations({ Tablet: bad })),
      "driver.json: testDestinations.Tablet must be an object",
    );
  }
});

test("a cmd that is missing, empty or not a string exits 3 naming the entry", () => {
  for (const entry of [{}, { cmd: "" }, { cmd: 5 }, { cmd: null }, { cmd: ["x"] }]) {
    assertLine(
      read(withDestinations({ "Tablet 2": entry })),
      "driver.json: testDestinations.Tablet 2.cmd must be a string",
    );
  }
});

test("an env that is not an object exits 3 naming the entry", () => {
  for (const bad of ["A=1", 5, true, null, ["A"]]) {
    assertLine(
      read(withDestinations({ Tablet: { ...TABLET, env: bad } })),
      "driver.json: testDestinations.Tablet.env must be an object",
    );
  }
});

test("a timeoutSeconds outside 60 to 7200 or not an integer exits 3 naming the entry", () => {
  for (const bad of [59, 7201, 90.5, "90", 0, -60, true, null, [90]]) {
    assertLine(
      read(withDestinations({ Tablet: { ...TABLET, timeoutSeconds: bad } })),
      "driver.json: testDestinations.Tablet.timeoutSeconds must be an integer from 60 to 7200",
    );
  }
});

test("a key inside an entry other than cmd, env and timeoutSeconds exits 3 naming it", () => {
  assertLine(
    read(withDestinations({ Tablet: { command: "x", cmd: "c" } })),
    "driver.json: testDestinations.Tablet.command is an unknown key",
  );
  assertLine(
    read(withDestinations({ Tablet: { cmd: "c", Cmd: "c" } })),
    "driver.json: testDestinations.Tablet.Cmd is an unknown key",
  );
});

test("an unknown key with a control character still fails on one stderr line", () => {
  const res = read(withDestinations({ Tablet: { cmd: "c", "a\nb": 1 } }));
  assert.equal(res.status, 3);
  assert.equal(res.stdout, "");
  assert.equal(
    stderrLine(res),
    "driver.json: testDestinations.Tablet.a\\u000ab is an unknown key",
  );
});

test("a name outside the pattern exits 3 with the name line", () => {
  const bad = [
    "",
    " Tablet",
    "Tablet ",
    "-Tablet",
    "Tablet_",
    "Tablet.",
    "a".repeat(65),
    "Tab/let",
    "Tablet\n",
    "Tablet$",
    "Tablé",
    "_x",
  ];
  for (const name of bad) {
    assertLine(read(withDestinations({ [name]: TABLET })), NAME_LINE);
  }
  const proto = read(
    repoWith(
      '{"integrationBranch":"d","protectedBranch":"m","sourceGlobs":["s"],"testDestinations":{"__proto__":{"cmd":"c"}}}',
    ),
  );
  assertLine(proto, NAME_LINE);
});

test("more than 8 entries exits 3 and exactly 8 read", () => {
  const nine = {};
  for (let i = 1; i <= 9; i++) nine[`D${i}`] = TABLET;
  assertLine(
    read(withDestinations(nine)),
    "driver.json: testDestinations holds more than 8 entries",
  );
  delete nine.D9;
  const res = read(withDestinations(nine));
  assert.equal(res.status, 0, res.stderr);
  assert.equal(Object.keys(JSON.parse(res.stdout).testDestinations).length, 8);
});

test("a value with several faults reports the first of the order", () => {
  const nine = {};
  for (let i = 1; i <= 9; i++) nine[`D${i}`] = 5;
  assertLine(read(withDestinations(nine)), "driver.json: testDestinations holds more than 8 entries");
  assertLine(read(withDestinations({ Tablet: 5, "-bad": TABLET })), NAME_LINE);
  assertLine(
    read(withDestinations({ Tablet: { cmd: "", env: 5, timeoutSeconds: 1, extra: 1 } })),
    "driver.json: testDestinations.Tablet.cmd must be a string",
  );
  assertLine(
    read(withDestinations({ Tablet: { cmd: "c", env: 5, timeoutSeconds: 1, extra: 1 } })),
    "driver.json: testDestinations.Tablet.env must be an object",
  );
  assertLine(
    read(withDestinations({ Tablet: { cmd: "c", timeoutSeconds: 1, extra: 1 } })),
    "driver.json: testDestinations.Tablet.timeoutSeconds must be an integer from 60 to 7200",
  );
  assertLine(
    read(withDestinations({ A: { cmd: "c", extra: 1 }, B: 5 })),
    "driver.json: testDestinations.A.extra is an unknown key",
  );
  assertLine(
    read(withDestinations({ A: 5, B: { cmd: "" } })),
    "driver.json: testDestinations.A must be an object",
  );
});

test("names of 1 and 64 characters, an inner space, the bounds of timeoutSeconds, constructor and toString read and print as written", () => {
  const long = `a${"b".repeat(62)}c`;
  const names = ["x", long, "Tablet 2", "a.b_c-d", "constructor", "toString"];
  const destinations = {};
  for (const name of names)
    destinations[name] = { cmd: `run ${name}`, timeoutSeconds: 60 };
  destinations.Tablet = { cmd: "c", timeoutSeconds: 7200 };
  const res = read(withDestinations(destinations));
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout).testDestinations;
  assert.deepEqual(Object.keys(out), [...names, "Tablet"]);
  assert.deepEqual(out, destinations);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(out.constructor.cmd, "run constructor");
  assert.equal(out.toString.cmd, "run toString");
  assert.equal(out.Tablet.timeoutSeconds, 7200);
});

test("a quickIssueGate that is not a boolean exits 3 with the one line", () => {
  for (const bad of ["yes", "true", 1, 0, null, [], {}]) {
    assertLine(
      read(repoWithProfile({ ...REQUIRED, quickIssueGate: bad })),
      "driver.json: quickIssueGate must be a boolean",
    );
  }
});

const VF = "driver.json: versionFiles";
const VF_PATH = "must be a relative path with no .. segment";
const VF_CHARS = "must hold only letters, digits, spaces and . _ - / @ +";
const VF_ONE_OF ="must be an object with exactly one of json and pattern";
const VF_JSON =
  "must be an object whose json is a non-empty array of strings starting with /";
const VF_PATTERN =
  "must be an object whose pattern compiles with flags gm and has exactly one capturing group";
const REQUIRED_TEXT =
  '"integrationBranch":"develop","protectedBranch":"main","sourceGlobs":["src/**"]';

function withVersionFiles(versionFiles) {
  return repoWithProfile({ ...REQUIRED, versionFiles });
}

function withVersionFilesText(entries) {
  return repoWith(`{${REQUIRED_TEXT},"versionFiles":${entries}}`);
}

test("a valid versionFiles prints after versioning and before permissionRules, in file order, whatever order the file holds its keys in", () => {
  const entries =
    '{"package.json":{"json":["/version","/other"]},"Sample/Info.plist":{"pattern":"<string>([^<]*)</string>"},"a/b.json":{"json":["/v"]}}';
  const printed =
    '"versioning":true,"versionFiles":{"package.json":{"json":["/version","/other"]},"Sample/Info.plist":{"pattern":"<string>([^<]*)</string>"},"a/b.json":{"json":["/v"]}},"permissionRules":"declined"}';
  const first = read(
    repoWith(
      `{${REQUIRED_TEXT},"versioning":true,"versionFiles":${entries},"permissionRules":"declined"}`,
    ),
  );
  const second = read(
    repoWith(
      `{"permissionRules":"declined","versionFiles":${entries},"versioning":true,${REQUIRED_TEXT}}`,
    ),
  );
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stderr, "");
  assert.ok(first.stdout.endsWith(`${printed}\n`), first.stdout);
  assert.equal(second.stdout, first.stdout);
});

test("a profile with versioning false and a valid versionFiles prints both keys", () => {
  const res = read(
    repoWithProfile({
      ...REQUIRED,
      versioning: false,
      versionFiles: { "package.json": { json: ["/version"] } },
    }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.ok(
    res.stdout.includes(
      '"versioning":false,"versionFiles":{"package.json":{"json":["/version"]}}',
    ),
    res.stdout,
  );
});

test("a versionFiles of {} prints no key, and a profile without the key prints the bytes it printed before", () => {
  const without = read(repoWithProfile({ ...REQUIRED, versioning: true }));
  const empty = read(
    repoWithProfile({ ...REQUIRED, versioning: true, versionFiles: {} }),
  );
  assert.equal(without.status, 0, without.stderr);
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(
    without.stdout,
    `${JSON.stringify({ ...REQUIRED, versioning: true })}\n`,
  );
  assert.equal(empty.stdout, without.stdout);
});

test("capturing groups are counted as the regular expression engine counts them", () => {
  for (const pattern of ["(?:a)(b)", "(?<v>a)", "[(](a)", "\\((a)\\)"]) {
    const res = read(withVersionFiles({ "v.txt": { pattern } }));
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).versionFiles, {
      "v.txt": { pattern },
    });
  }
  for (const pattern of ["(a)(b)", "(?:a)", "", "(", "(?<v>a)(b)"]) {
    assertLine(
      read(withVersionFiles({ "v.txt": { pattern } })),
      `${VF}.v.txt ${VF_PATTERN}`,
    );
  }
});

test("a versionFiles that is not an object exits 3 with the one line and no stdout", () => {
  for (const bad of [[], null, "package.json", 5, true]) {
    assertLine(
      read(withVersionFiles(bad)),
      "driver.json: versionFiles must be an object",
    );
  }
});

test("a path that is empty, absolute or holds a .. segment exits 3 with the path line", () => {
  const bad = [
    "",
    "/etc/package.json",
    "C:\\Sample\\package.json",
    "C:/Sample/package.json",
    "\\\\server\\share\\package.json",
    "\\package.json",
    "..",
    "../package.json",
    "a/../package.json",
    "a\\..\\package.json",
    "a/b/..",
  ];
  for (const path of bad) {
    assertLine(
      read(withVersionFiles({ [path]: { json: ["/version"] } })),
      `${VF}.${path} ${VF_PATH}`,
    );
  }
  for (const path of ["a..b/package.json", "...", ".hidden/x", "a/./b.json"]) {
    const res = read(withVersionFiles({ [path]: { json: ["/version"] } }));
    assert.equal(res.status, 0, res.stderr);
  }
});

test("a path with a character a double-quoted shell line would read exits 3 with the character line", () => {
  for (const path of ['a".json', "a$b.json", "a`b.json", "a$(x).json", "a'b.json", "a\\b.json", "a\nb.json", "a;b.json", "a&b.json", "a!b.json", "a*.json", "a|b.json", "a<b.json"]) {
    assertLine(
      read(withVersionFiles({ [path]: { json: ["/version"] } })),
      `${VF}.${path.replace(/[\u0000-\u001f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)} ${VF_CHARS}`,
    );
  }
  for (const path of ["My App/Info.plist", "Sample@2x/package.json", "a+b/c-d_e.json", "Ünïcode/x.json", "-lead.json"]) {
    const res = read(withVersionFiles({ [path]: { json: ["/version"] } }));
    assert.equal(res.status, 0, res.stderr);
  }
});

test("a value that is not an object exits 3 naming its path", () => {
  for (const bad of ["/version", 5, true, null, [{ json: ["/version"] }]]) {
    assertLine(
      read(withVersionFiles({ "package.json": bad })),
      `${VF}.package.json must be an object`,
    );
  }
});

test("a value holding both json and pattern, or neither, exits 3 with the one-of line", () => {
  for (const bad of [
    { json: ["/version"], pattern: "(a)" },
    {},
    { note: "x" },
    { json: null, pattern: null },
  ]) {
    assertLine(
      read(withVersionFiles({ "package.json": bad })),
      `${VF}.package.json ${VF_ONE_OF}`,
    );
  }
});

test("a json value that is not a non-empty array of strings starting with / exits 3 with the json line", () => {
  for (const json of [
    [],
    [""],
    ["version"],
    "/version",
    null,
    5,
    {},
    [1],
    ["/a", "b"],
    ["/a", 5],
  ]) {
    assertLine(
      read(withVersionFiles({ "package.json": { json } })),
      `${VF}.package.json ${VF_JSON}`,
    );
  }
});

test("a pattern that is not a string, does not compile with gm or holds no or several groups exits 3 with the pattern line", () => {
  for (const pattern of [5, null, ["(a)"], {}, "(", "[", "*", "(a", "(a)(b)", "(?:a)", ""]) {
    assertLine(
      read(withVersionFiles({ "v.txt": { pattern } })),
      `${VF}.v.txt ${VF_PATTERN}`,
    );
  }
});

test("a versionFiles with several faults reports the first of the order", () => {
  assertLine(
    read(withVersionFiles({ "/abs": 5 })),
    `${VF}./abs ${VF_PATH}`,
  );
  assertLine(
    read(withVersionFiles({ "a.json": { json: [], pattern: "(" } })),
    `${VF}.a.json ${VF_ONE_OF}`,
  );
  assertLine(
    read(withVersionFiles({ "a.json": { json: [""] }, "../b": 5 })),
    `${VF}.a.json ${VF_JSON}`,
  );
  assertLine(
    read(withVersionFiles({ "a.json": 5, "b.json": {} })),
    `${VF}.a.json must be an object`,
  );
  assertLine(
    read(withVersionFiles({ "a.json": {}, "../b": 5 })),
    `${VF}.a.json ${VF_ONE_OF}`,
  );
  assertLine(
    read(withVersionFiles({ "a.txt": { pattern: "(a)" }, "b.txt": { pattern: "(" }, "../c": 1 })),
    `${VF}.b.txt ${VF_PATTERN}`,
  );
});

test("a control character in a path is printed as \\u and four hex digits on one stderr line", () => {
  assertLine(
    read(withVersionFiles({ "a\nb": 5 })),
    `${VF}.a\\u000ab must be an object`,
  );
  assertLine(
    read(withVersionFiles({ "a\u0007/../b\u007f": { json: ["/v"] } })),
    `${VF}.a\\u0007/../b\\u007f ${VF_PATH}`,
  );
  assertLine(
    read(withVersionFiles({ "a\rb": {} })),
    `${VF}.a\\u000db ${VF_ONE_OF}`,
  );
});

test("a value that holds json or pattern beside another key prints only the held edit key", () => {
  const res = read(
    withVersionFiles({
      "package.json": { note: "x", json: ["/version"], extra: [1] },
      "v.txt": { pattern: "(a)", note: "y" },
    }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.ok(
    res.stdout.includes(
      '"versionFiles":{"package.json":{"json":["/version"]},"v.txt":{"pattern":"(a)"}}',
    ),
    res.stdout,
  );
});

test("the paths __proto__ and constructor read and print as written in file order", () => {
  const res = read(
    withVersionFilesText(
      '{"zeta.json":{"json":["/z"]},"__proto__":{"json":["/p"]},"constructor":{"pattern":"(c)"},"toString":{"json":["/t"]}}',
    ),
  );
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout).versionFiles;
  assert.deepEqual(Object.keys(out), [
    "zeta.json",
    "__proto__",
    "constructor",
    "toString",
  ]);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.ok(
    res.stdout.includes(
      '"versionFiles":{"zeta.json":{"json":["/z"]},"__proto__":{"json":["/p"]},"constructor":{"pattern":"(c)"},"toString":{"json":["/t"]}}',
    ),
    res.stdout,
  );
});

test("a node of integrations that is not an object exits 3 and names that node", () => {
  const cases = [
    [{ integrations: "x" }, "integrations"],
    [{ integrations: [] }, "integrations"],
    [{ integrations: { trello: 5 } }, "integrations.trello"],
    [{ integrations: { trello: [] } }, "integrations.trello"],
    [{ integrations: { trello: { lists: "x" } } }, "integrations.trello.lists"],
    [{ integrations: { trello: { lists: null } } }, "integrations.trello.lists"],
    [
      { integrations: { trello: { customField: "Project" } } },
      "integrations.trello.customField",
    ],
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

test("only the six trello leaves are kept next to dropped ones", () => {
  const res = read(
    repoWithProfile({
      ...REQUIRED,
      integrations: {
        slack: { hook: "h" },
        trello: {
          boardId: "b1",
          apiKey: "k",
          lists: { inProgress: "l0", inReview: "l1", queue: "l2" },
          customField: { name: "Project", value: "Storefront", type: "list" },
          labels: ["Storefront", "Web"],
        },
      },
    }),
  );
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).integrations, {
    trello: {
      boardId: "b1",
      lists: { inProgress: "l0", inReview: "l1" },
      customField: { name: "Project", value: "Storefront" },
      labels: ["Storefront", "Web"],
    },
  });
});

const trelloProfile = (trello) => ({ ...REQUIRED, integrations: { trello } });

test("a profile that leaves out customField and labels prints neither", () => {
  const res = read(repoWithProfile(trelloProfile({ boardId: "b1" })));
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.deepEqual(JSON.parse(res.stdout).integrations, {
    trello: { boardId: "b1" },
  });
  assert.ok(!res.stdout.includes("customField"), res.stdout);
  assert.ok(!res.stdout.includes("labels"), res.stdout);
});

test("a customField of {} prints no customField and no trello node when nothing else is held", () => {
  const withBoard = read(
    repoWithProfile(trelloProfile({ boardId: "b1", customField: {} })),
  );
  assert.equal(withBoard.status, 0, withBoard.stderr);
  assert.deepEqual(JSON.parse(withBoard.stdout).integrations, {
    trello: { boardId: "b1" },
  });
  const alone = read(repoWithProfile(trelloProfile({ customField: {} })));
  assert.equal(alone.status, 0, alone.stderr);
  assert.ok(!("integrations" in JSON.parse(alone.stdout)));
});

test("a labels of [] is held and prints as \"labels\":[]", () => {
  const res = read(repoWithProfile(trelloProfile({ labels: [] })));
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.deepEqual(JSON.parse(res.stdout).integrations, {
    trello: { labels: [] },
  });
  assert.ok(res.stdout.includes('"labels":[]'), res.stdout);
});

test("customField.name alone, customField.value alone and labels alone are each kept alone", () => {
  const cases = [
    [{ customField: { name: "Project" } }, { customField: { name: "Project" } }],
    [
      { customField: { value: "Storefront" } },
      { customField: { value: "Storefront" } },
    ],
    [{ labels: ["Storefront"] }, { labels: ["Storefront"] }],
  ];
  for (const [trello, expected] of cases) {
    const res = read(repoWithProfile(trelloProfile(trello)));
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, "");
    assert.deepEqual(JSON.parse(res.stdout).integrations, { trello: expected });
  }
});

test("trello prints boardId, lists, customField, labels and customField prints name then value, whatever order the file holds", () => {
  const forward =
    '{"integrationBranch":"develop","protectedBranch":"main","sourceGlobs":["src/**"],' +
    '"integrations":{"trello":{"boardId":"b1","lists":{"inProgress":"l0","inReview":"l1"},' +
    '"customField":{"name":"Project","value":"Storefront"},"labels":["Storefront","Web"]}}}';
  const reversed =
    '{"sourceGlobs":["src/**"],"protectedBranch":"main","integrationBranch":"develop",' +
    '"integrations":{"trello":{"labels":["Storefront","Web"],' +
    '"customField":{"value":"Storefront","name":"Project"},' +
    '"lists":{"inReview":"l1","inProgress":"l0"},"boardId":"b1"}}}';
  const a = read(repoWith(forward));
  const b = read(repoWith(reversed));
  assert.equal(a.status, 0, a.stderr);
  assert.equal(b.stdout, a.stdout);
  assert.ok(
    a.stdout.includes(
      '"trello":{"boardId":"b1","lists":{"inProgress":"l0","inReview":"l1"},' +
        '"customField":{"name":"Project","value":"Storefront"},' +
        '"labels":["Storefront","Web"]}',
    ),
    a.stdout,
  );
});

test("a labels that is not an array of strings exits 3 with the one line and no stdout", () => {
  const line = "driver.json: integrations.trello.labels must be an array of strings";
  for (const bad of ["Storefront", null, 5, { a: 1 }, [1], ["Web", null]]) {
    const res = read(repoWithProfile(trelloProfile({ labels: bad })));
    assertRejected(res, line);
    assert.equal(stderrLine(res), line);
  }
});

test("a customField that is not an object exits 3 with the one line and no stdout", () => {
  const line = "driver.json: integrations.trello.customField must be an object";
  for (const bad of ["Project", null, 5, ["name"]]) {
    const res = read(repoWithProfile(trelloProfile({ customField: bad })));
    assertRejected(res, line);
    assert.equal(stderrLine(res), line);
  }
});

test("a customField.name or customField.value that is not a string exits 3 naming the key", () => {
  for (const leaf of ["name", "value"]) {
    const line = `driver.json: integrations.trello.customField.${leaf} must be a string`;
    for (const bad of [5, true, null, ["x"], { a: 1 }]) {
      const res = read(
        repoWithProfile(trelloProfile({ customField: { [leaf]: bad } })),
      );
      assertRejected(res, line);
      assert.equal(stderrLine(res), line);
    }
  }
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
