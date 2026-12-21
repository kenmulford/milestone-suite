"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("../../../tests/helpers/temp.js");
const { copyPlugin } = require("./helpers/plugin.js");

const script = path.resolve(__dirname, "..", "scripts", "write-config.js");
const contracts = path.resolve(__dirname, "..", "contracts");
const { run: runInProcess } = require("../scripts/write-config.js");
const KINDS = ["driver", "feeder", "designer"];

function withRoot(fn) {
  const root = makeTemp("write-config-test-");
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The tests call the exported run in process; the spawned cases below prove the exit code and the stream of each outcome.
function run(cwd, ...args) {
  const r = runInProcess(args, cwd);
  return { status: r.code, stdout: r.out, stderr: r.err };
}

function runSpawned(cwd, ...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
  });
}

test("the script run as a process exits 0 on a write and an unchanged file, and 1 on a refusal", () => {
  withRoot((root) => {
    const wrote = runSpawned(root, "driver", "--set", 'unitTestCmd="x"');
    assert.equal(wrote.status, 0, wrote.stderr);
    assert.equal(wrote.stdout, `wrote ${file(root)}\n`);
    assert.equal(wrote.stderr, "");
    const same = runSpawned(root, "driver", "--set", 'unitTestCmd="x"');
    assert.equal(same.status, 0, same.stderr);
    assert.equal(same.stdout, `unchanged ${file(root)}\n`);
    const refused = runSpawned(root, "driver", "--bogus");
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, "");
    assert.equal(refused.stderr.split("\n").filter(Boolean).length, 1);
  });
});

function canon(obj) {
  return `${JSON.stringify(obj, null, 2)}\n`;
}

function file(root, name = "driver.json") {
  return path.join(root, ".milestone-config", name);
}

function seed(root, content, name = "driver.json") {
  const target = file(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function readJson(target) {
  return JSON.parse(fs.readFileSync(target, "utf8"));
}

function names(dir) {
  return fs.readdirSync(dir).sort();
}

function assertSameBytes(target, before) {
  assert.ok(fs.readFileSync(target).equals(before), `${target} changed`);
}

function assertRefused(r, needle) {
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, needle);
  assert.equal(r.stdout, "");
}

function sample(spec) {
  if (spec.enum) return spec.enum[0];
  return {
    string: "x",
    "string[]": ["x"],
    boolean: true,
    integer: 3,
    object: { a: 1 },
  }[spec.type];
}

function nest(key, value) {
  return key
    .split(".")
    .reverse()
    .reduce((inner, part) => ({ [part]: inner }), value);
}

test("a --set keeps parallel, e2eTestCmd, integrations and a key the schema does not name, and writes 2-space LF JSON", () => {
  withRoot((root) => {
    const before = {
      parallel: true,
      e2eTestCmd: "npm run e2e",
      integrations: { trello: { boardId: "b1" } },
      customKey: { x: [1, 2] },
    };
    seed(root, JSON.stringify(before));
    const r = run(root, "driver", "--set", 'unitTestCmd="npm test"');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
      fs.readFileSync(file(root), "utf8"),
      canon({ ...before, unitTestCmd: "npm test" }),
    );
    assert.deepEqual(names(path.join(root, ".milestone-config")), [
      "driver.json",
    ]);
  });
});

test("--set parses the text after the first = as JSON and replaces the value at that key", () => {
  withRoot((root) => {
    seed(root, canon({ unitTestCmd: "old", e2eEnv: { keep: 1 } }));
    const r = run(
      root,
      "driver",
      "--set",
      "unitTestCmd=make test A=1",
      "--set",
      'e2eEnv={"url":"http://h/?a=b"}',
    );
    assertRefused(r, /unitTestCmd/);

    const ok = run(
      root,
      "driver",
      "--set",
      'unitTestCmd="make test A=1"',
      "--set",
      'e2eEnv={"url":"http://h/?a=b"}',
    );
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(readJson(file(root)), {
      unitTestCmd: "make test A=1",
      e2eEnv: { url: "http://h/?a=b" },
    });
  });
});

test("a --set of every key in each schema succeeds for its kind", () => {
  for (const kind of KINDS) {
    const schema = readJson(path.join(contracts, `${kind}.schema.json`));
    for (const [key, spec] of Object.entries(schema.keys)) {
      withRoot((root) => {
        const value = sample(spec);
        const r = run(root, kind, "--set", `${key}=${JSON.stringify(value)}`);
        assert.equal(r.status, 0, `${kind} ${key}: ${r.stderr}`);
        assert.deepEqual(
          readJson(file(root, `${kind}.json`)),
          nest(key, value),
        );
      });
    }
  }
});

test("a --set writes quickIssueGate true and a testDestinations object holding a Tablet entry", () => {
  const tablet = {
    Tablet: { cmd: "node tools/run-tests.js tablet", timeoutSeconds: 1200 },
  };
  withRoot((root) => {
    const r = run(
      root,
      "driver",
      "--set",
      "quickIssueGate=true",
      "--set",
      `testDestinations=${JSON.stringify(tablet)}`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(root, "driver.json")), {
      quickIssueGate: true,
      testDestinations: tablet,
    });
  });
});

test("an absent feeder.json or designer.json plus one valid --set creates the folder and a file holding only that key", () => {
  for (const [kind, arg] of [
    ["feeder", 'autoHandoff="off"'],
    ["designer", 'designDocsDir="docs/d"'],
  ]) {
    withRoot((root) => {
      const r = run(root, kind, "--set", arg);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(names(path.join(root, ".milestone-config")), [
        `${kind}.json`,
      ]);
      const [key, json] = [arg.split("=")[0], JSON.parse(arg.split("=")[1])];
      assert.equal(
        fs.readFileSync(file(root, `${kind}.json`), "utf8"),
        canon({ [key]: json }),
      );
    });
  }
});

test("an absent file with no --set, or with a result of {}, is not created and exits 0", () => {
  withRoot((root) => {
    const r = run(root, "feeder");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(names(root), []);
  });
  withRoot((root) => {
    const r = run(root, "driver", "--unset", "integrationGranularity");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(names(root), []);
  });
  withRoot((root) => {
    fs.mkdirSync(path.join(root, ".milestone-config"));
    const r = run(root, "designer");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(names(path.join(root, ".milestone-config")), []);
  });
});

const BAD = [
  ["an unknown key", "nope=1", /nope/],
  ["a wrong type", "unitTestCmd=1", /unitTestCmd/],
  ["a value that is not JSON", "unitTestCmd=npm test", /unitTestCmd/],
  ["an integer given as 1.5", "maxParallelWorkers=1.5", /maxParallelWorkers/],
  ["a string[] holding a number", 'sourceGlobs=["a",1]', /sourceGlobs/],
  ["null", "unitTestCmd=null", /unitTestCmd/],
  ["a flag with no =", "unitTestCmd", /unitTestCmd/],
  ["a value outside the enum", 'stack="cobol"', /stack/],
  ["a retired key", "visualCapture=true", /visualCapture/],
  ["versioning given a string", 'versioning="semver"', /versioning/],
  ["testDestinations given a number", "testDestinations=1", /testDestinations/],
  ["quickIssueGate given a string", 'quickIssueGate="yes"', /quickIssueGate/],
];

test("an unknown key, wrong type, non-JSON value, out-of-enum value or retired key exits 1 naming the key and leaves the file unchanged or uncreated", () => {
  for (const [label, arg, needle] of BAD) {
    withRoot((root) => {
      const target = seed(root, JSON.stringify({ parallel: true }));
      const before = fs.readFileSync(target);
      assertRefused(run(root, "driver", "--set", arg), needle);
      assertSameBytes(target, before);
      assert.deepEqual(names(path.dirname(target)), ["driver.json"], label);
    });
    withRoot((root) => {
      assertRefused(run(root, "driver", "--set", arg), needle);
      assert.deepEqual(names(root), [], label);
    });
  }
});

test("with several --set flags and one invalid, nothing is written", () => {
  withRoot((root) => {
    const target = seed(root, '{ "parallel": true }');
    const before = fs.readFileSync(target);
    const r = run(
      root,
      "driver",
      "--set",
      'unitTestCmd="ok"',
      "--set",
      "maxParallelWorkers=1.5",
    );
    assertRefused(r, /maxParallelWorkers/);
    assertSameBytes(target, before);
    assert.deepEqual(names(path.dirname(target)), ["driver.json"]);
  });
});

test("__proto__, constructor and toString, alone or inside a dotted key, are unknown keys for --set and --unset", () => {
  const keys = [
    "__proto__",
    "constructor",
    "toString",
    "integrations.__proto__",
    "integrations.trello.constructor.x",
    "toString.integrations",
  ];
  for (const key of keys) {
    for (const flag of ["--set", "--unset"]) {
      withRoot((root) => {
        const target = seed(root, canon({ parallel: true }));
        const before = fs.readFileSync(target);
        const arg = flag === "--set" ? `${key}={}` : key;
        assertRefused(run(root, "driver", flag, arg), /unknown key/);
        assertSameBytes(target, before);
      });
    }
  }
});

test("a dotted --set creates absent parents, keeps siblings, and exits 1 naming the key when an existing parent is not a plain object", () => {
  withRoot((root) => {
    seed(root, canon({ integrations: { trello: { boardId: "b" } } }));
    const r = run(
      root,
      "driver",
      "--set",
      'integrations.trello.lists.queue="Todo"',
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(root)), {
      integrations: { trello: { boardId: "b", lists: { queue: "Todo" } } },
    });
  });
  for (const parent of ['"x"', "null", "[]", '{ "trello": 5 }']) {
    withRoot((root) => {
      const target = seed(root, `{ "integrations": ${parent} }`);
      const before = fs.readFileSync(target);
      const r = run(
        root,
        "driver",
        "--set",
        'integrations.trello.lists.queue="Todo"',
      );
      assertRefused(r, /integrations\.trello\.lists\.queue/);
      assertSameBytes(target, before);
    });
  }
});

test("a dotted --set of lists.inProgress writes the key and keeps boardId", () => {
  withRoot((root) => {
    seed(root, canon({ integrations: { trello: { boardId: "b1" } } }));
    const r = run(
      root,
      "driver",
      "--set",
      'integrations.trello.lists.inProgress="Doing"',
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(root)), {
      integrations: {
        trello: { boardId: "b1", lists: { inProgress: "Doing" } },
      },
    });
  });
});

test("a dotted --set of the shared-board key writes the key and keeps boardId and lists.queue", () => {
  const cases = [
    [
      'integrations.trello.labels=["Storefront","Web"]',
      { labels: ["Storefront", "Web"] },
    ],
  ];
  for (const [edit, written] of cases) {
    withRoot((root) => {
      seed(
        root,
        canon({
          integrations: { trello: { boardId: "b1", lists: { queue: "Queue" } } },
        }),
      );
      const r = run(root, "driver", "--set", edit);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(readJson(file(root)), {
        integrations: {
          trello: { boardId: "b1", lists: { queue: "Queue" }, ...written },
        },
      });
    });
  }
});

// The dotted --unset cases below run a copy of the script beside a fixture schema that retires a made-up key, so they hold whatever the real schema retires; the real dotted retired keys have their own case after them.
const DOTTED_KEY = "integrations.trello.lists.sample";

function runDottedUnset(root, content) {
  const copy = copyPlugin(path.join(root, "plugin"), "write-config.js", {
    "driver.schema.json": JSON.stringify({
      keys: {},
      retired: { [DOTTED_KEY]: "sample" },
    }),
  });
  const target = seed(root, content);
  const r = spawnSync(process.execPath, [copy, "driver", "--unset", DOTTED_KEY], {
    cwd: root,
    encoding: "utf8",
  });
  return { r, target };
}

test("a dotted --unset removes the leaf and keeps its parents, and exits 0 with no write when a parent is missing or not an object", () => {
  withRoot((root) => {
    const { r } = runDottedUnset(
      root,
      canon({
        integrations: { trello: { lists: { sample: "Doing", queue: "Queue" } } },
      }),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(root)), {
      integrations: { trello: { lists: { queue: "Queue" } } },
    });
  });
  withRoot((root) => {
    const { r } = runDottedUnset(
      root,
      canon({ integrations: { trello: { lists: { sample: "x" } } } }),
    );
    assert.deepEqual(readJson(file(root)), {
      integrations: { trello: { lists: {} } },
    });
    assert.equal(r.status, 0, r.stderr);
  });
  for (const content of [
    '{ "parallel": true }',
    '{ "integrations": "x" }',
    '{ "integrations": { "trello": [] } }',
  ]) {
    withRoot((root) => {
      const { r, target } = runDottedUnset(root, content);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(fs.readFileSync(target, "utf8"), content);
    });
  }
});

test("--unset of a dotted retired key of the real schema removes the leaf and keeps boardId and lists.queue, and --set of it exits 1 with is retired", () => {
  for (const leaf of ["name", "value"]) {
    const key = `integrations.trello.customField.${leaf}`;
    withRoot((root) => {
      seed(
        root,
        canon({
          integrations: {
            trello: {
              boardId: "b1",
              lists: { queue: "Queue" },
              customField: { name: "Project", value: "Storefront" },
            },
          },
        }),
      );
      const r = run(root, "driver", "--unset", key);
      assert.equal(r.status, 0, r.stderr);
      const kept = { name: "Project", value: "Storefront" };
      delete kept[leaf];
      assert.deepEqual(readJson(file(root)), {
        integrations: {
          trello: {
            boardId: "b1",
            lists: { queue: "Queue" },
            customField: kept,
          },
        },
      });
    });
    withRoot((root) => {
      const target = seed(root, canon({ parallel: true }));
      const before = fs.readFileSync(target);
      const r = run(root, "driver", "--set", `${key}="x"`);
      assertRefused(r, /is retired/);
      assert.match(r.stderr, new RegExp(key.replaceAll(".", "\\.")));
      assertSameBytes(target, before);
    });
  }
});

test("--unset removes a retired key and keeps every other key", () => {
  withRoot((root) => {
    seed(
      root,
      canon({
        visualCapture: false,
        integrationGranularity: "milestone",
        parallel: true,
        extra: 1,
      }),
    );
    const r = run(root, "driver", "--unset", "visualCapture");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(root)), {
      integrationGranularity: "milestone",
      parallel: true,
      extra: 1,
    });
    assert.deepEqual(names(path.join(root, ".milestone-config")), [
      "driver.json",
    ]);
  });
});

test("--unset of a key not on the retired list exits 1 with the file unchanged, and of an absent retired key exits 0 with no write", () => {
  for (const key of ["parallel", "notAKey", "versioning"]) {
    withRoot((root) => {
      const target = seed(root, '{"parallel":true}');
      const before = fs.readFileSync(target);
      assertRefused(run(root, "driver", "--unset", key), new RegExp(key));
      assertSameBytes(target, before);
    });
  }
  withRoot((root) => {
    const target = seed(root, '{ "parallel": true }');
    const before = fs.readFileSync(target);
    const r = run(root, "driver", "--unset", "visualCapture");
    assert.equal(r.status, 0, r.stderr);
    assertSameBytes(target, before);
  });
});

test("an --unset that reduces an existing file to {} writes {}", () => {
  withRoot((root) => {
    seed(root, canon({ visualCapture: true }));
    const r = run(root, "driver", "--unset", "visualCapture");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(file(root), "utf8"), "{}\n");
  });
});

test("--unset versioning exits 1 naming it as not retired, and --set versioning=true keeps every other key", () => {
  withRoot((root) => {
    const target = seed(root, canon({ versioning: true, parallel: true }));
    const before = fs.readFileSync(target);
    assertRefused(run(root, "driver", "--unset", "versioning"), /versioning/);
    assertSameBytes(target, before);
  });
  withRoot((root) => {
    seed(root, canon({ parallel: true, extra: 1 }));
    const r = run(root, "driver", "--set", "versioning=true");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(root)), {
      parallel: true,
      extra: 1,
      versioning: true,
    });
  });
});

test("a result equal to the parsed file writes nothing: bytes stay and no temp file remains", () => {
  withRoot((root) => {
    const target = seed(root, '{\t"parallel":true,"unitTestCmd":"x" }');
    const before = fs.readFileSync(target);
    const r = run(
      root,
      "driver",
      "--set",
      "parallel=true",
      "--set",
      'unitTestCmd="x"',
    );
    assert.equal(r.status, 0, r.stderr);
    assertSameBytes(target, before);
    assert.deepEqual(names(path.dirname(target)), ["driver.json"]);
  });
});

test("a file with a BOM and CRLF is read, an identical result leaves its bytes, and a changed result is written as LF without a BOM", () => {
  withRoot((root) => {
    const text = '\uFEFF{\r\n  "parallel": true\r\n}\r\n';
    const target = seed(root, text);
    const before = fs.readFileSync(target);
    const same = run(root, "driver", "--set", "parallel=true");
    assert.equal(same.status, 0, same.stderr);
    assertSameBytes(target, before);

    const changed = run(root, "driver", "--set", 'unitTestCmd="x"');
    assert.equal(changed.status, 0, changed.stderr);
    assert.equal(
      fs.readFileSync(target, "utf8"),
      canon({ parallel: true, unitTestCmd: "x" }),
    );
  });
});

test("a file that is not valid JSON or not a JSON object exits 1 and is left unchanged", () => {
  for (const content of [
    "{ not json",
    "",
    "null",
    "[]",
    '"text"',
    "7",
    "\uFEFFnull\r\n",
  ]) {
    withRoot((root) => {
      const target = seed(root, content);
      const before = fs.readFileSync(target);
      const r = run(root, "driver", "--set", 'unitTestCmd="x"');
      assertRefused(r, /driver\.json/);
      assertSameBytes(target, before);
      assert.deepEqual(names(path.dirname(target)), ["driver.json"]);
    });
  }
});

test("an unknown kind exits 1 naming it, and a missing schema copy exits 1 naming the file", () => {
  withRoot((root) => {
    assertRefused(run(root, "../x", "--set", "a=1"), /\.\.\/x/);
    assertRefused(run(root, "trello"), /trello/);
    assert.deepEqual(names(root), []);
  });
  withRoot((root) => {
    const copy = copyPlugin(path.join(root, "plugin"), "write-config.js");
    const repo = path.join(root, "repo");
    fs.mkdirSync(repo);
    const r = spawnSync(
      process.execPath,
      [copy, "driver", "--set", "parallel=true"],
      {
        cwd: repo,
        encoding: "utf8",
      },
    );
    assertRefused(r, /driver\.schema\.json/);
    assert.deepEqual(names(repo), []);
  });
});

test("an unknown argument, a flag with no value and a missing kind each print one usage line and exit 1", () => {
  const cases = [
    ["driver", "--bogus"],
    ["driver", "extra"],
    ["driver", "--set"],
    ["driver", "--unset"],
    ["driver", "--repo"],
    ["driver", "--set", "--unset", "visualCapture"],
    ["driver", "--repo", "a", "--repo", "b"],
    ["driver", "--repo", ""],
    ["driver", "--repo", "--x"],
    ["driver", "--set", ""],
    ["driver", "--unset", ""],
    [],
    ["--set", "parallel=true"],
  ];
  for (const args of cases) {
    withRoot((root) => {
      const r = run(root, ...args);
      assertRefused(r, /usage: /);
      assert.equal(r.stderr.trimEnd().split("\n").length, 1, args.join(" "));
      assert.deepEqual(names(root), []);
    });
  }
});

test("a key named by two flags is a refusal and nothing is written", () => {
  for (const flags of [
    ["--set", "parallel=true", "--set", "parallel=false"],
    ["--set", "parallel=true", "--set", "parallel=true"],
    ["--set", "visualCapture=1", "--unset", "visualCapture"],
    ["--unset", "visualCapture", "--unset", "visualCapture"],
  ]) {
    withRoot((root) => {
      const target = seed(root, canon({ visualCapture: true }));
      const before = fs.readFileSync(target);
      const key = flags[1].split("=")[0];
      assertRefused(run(root, "driver", ...flags), new RegExp(key));
      assertSameBytes(target, before);
    });
  }
});

test("--repo targets that folder and the current folder is the default", () => {
  withRoot((root) => {
    const elsewhere = path.join(root, "elsewhere");
    const target = path.join(root, "target");
    fs.mkdirSync(elsewhere);
    fs.mkdirSync(target);
    const r = run(
      elsewhere,
      "driver",
      "--repo",
      target,
      "--set",
      "parallel=true",
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file(target)), { parallel: true });
    assert.deepEqual(names(elsewhere), []);

    const d = run(elsewhere, "driver", "--set", "parallel=false");
    assert.equal(d.status, 0, d.stderr);
    assert.deepEqual(readJson(file(elsewhere)), { parallel: false });

    const rel = run(
      root,
      "driver",
      "--repo",
      "target",
      "--set",
      "parallel=false",
    );
    assert.equal(rel.status, 0, rel.stderr);
    assert.deepEqual(readJson(file(target)), { parallel: false });
  });
});

test("--repo naming a folder that does not exist, or a file, exits 1 and creates nothing", () => {
  withRoot((root) => {
    const missing = path.join(root, "missing");
    assertRefused(
      run(root, "driver", "--repo", missing, "--set", "parallel=true"),
      /missing/,
    );
    assert.deepEqual(names(root), []);

    const plain = path.join(root, "plain");
    fs.writeFileSync(plain, "x");
    assertRefused(
      run(root, "driver", "--repo", plain, "--set", "parallel=true"),
      /plain/,
    );
    assert.deepEqual(names(root), ["plain"]);
    assert.equal(fs.readFileSync(plain, "utf8"), "x");
  });
});

test(".milestone-config existing as a file exits 1 with one line and no temp file", () => {
  withRoot((root) => {
    const blocker = path.join(root, ".milestone-config");
    fs.writeFileSync(blocker, "not a folder");
    const r = run(root, "driver", "--set", "parallel=true");
    assertRefused(r, /\.milestone-config/);
    assert.equal(r.stderr.trimEnd().split("\n").length, 1);
    assert.deepEqual(names(root), [".milestone-config"]);
    assert.equal(fs.readFileSync(blocker, "utf8"), "not a folder");
  });
});

test(
  "a .milestone-config/<kind>.json that is a link is read through and written at its real path, so the link survives",
  { skip: process.platform === "win32" },
  () => {
    withRoot((root) => {
      const real = path.join(root, "real");
      fs.mkdirSync(real);
      fs.writeFileSync(
        path.join(real, "driver.json"),
        canon({ parallel: true }),
      );
      fs.mkdirSync(path.join(root, ".milestone-config"));
      const link = file(root);
      fs.symlinkSync(path.join("..", "real", "driver.json"), link);

      const r = run(root, "driver", "--set", 'unitTestCmd="x"');
      assert.equal(r.status, 0, r.stderr);
      assert.ok(fs.lstatSync(link).isSymbolicLink());
      assert.equal(
        fs.readlinkSync(link),
        path.join("..", "real", "driver.json"),
      );
      assert.deepEqual(readJson(path.join(real, "driver.json")), {
        parallel: true,
        unitTestCmd: "x",
      });
      assert.deepEqual(names(real), ["driver.json"]);
      assert.deepEqual(names(path.join(root, ".milestone-config")), [
        "driver.json",
      ]);
    });
  },
);

const NO_LINKS = { skip: process.platform === "win32" };

function oneLine(r) {
  assert.equal(r.stderr.trimEnd().split("\n").length, 1, r.stderr);
}

function twoFolders(root) {
  const repo = path.join(root, "repo");
  const out = path.join(root, "out");
  fs.mkdirSync(repo);
  fs.mkdirSync(out);
  return { repo, out };
}

test(
  "a <kind>.json link to a file outside the repo exits 1 with one line and changes nothing",
  NO_LINKS,
  () => {
    withRoot((root) => {
      const { repo, out } = twoFolders(root);
      const real = path.join(out, "driver.json");
      fs.writeFileSync(real, canon({ parallel: true }));
      fs.mkdirSync(path.join(repo, ".milestone-config"));
      fs.symlinkSync(real, file(repo));
      const before = fs.readFileSync(real);
      const r = run(repo, "driver", "--set", 'unitTestCmd="x"');
      assertRefused(r, /driver\.json/);
      oneLine(r);
      assertSameBytes(real, before);
      assert.deepEqual(names(out), ["driver.json"]);
      assert.ok(fs.lstatSync(file(repo)).isSymbolicLink());
    });
  },
);

for (const withFile of [true, false]) {
  test(
    `a .milestone-config link leading outside the repo exits 1 and writes nothing outside (file ${withFile ? "present" : "absent"})`,
    NO_LINKS,
    () => {
      withRoot((root) => {
        const { repo, out } = twoFolders(root);
        const real = path.join(out, "driver.json");
        if (withFile) fs.writeFileSync(real, canon({ parallel: true }));
        fs.symlinkSync(out, path.join(repo, ".milestone-config"), "dir");
        const r = run(repo, "driver", "--set", 'unitTestCmd="x"');
        assertRefused(r, /driver\.json/);
        oneLine(r);
        assert.deepEqual(names(out), withFile ? ["driver.json"] : []);
        if (withFile) assert.deepEqual(readJson(real), { parallel: true });
      });
    },
  );
}

test(
  "a dangling <kind>.json link exits 1 with one line and creates nothing",
  NO_LINKS,
  () => {
    withRoot((root) => {
      fs.mkdirSync(path.join(root, ".milestone-config"));
      fs.symlinkSync(path.join(root, "nowhere"), file(root));
      const r = run(root, "driver", "--set", 'unitTestCmd="x"');
      assertRefused(r, /driver\.json/);
      oneLine(r);
      assert.ok(!fs.existsSync(path.join(root, "nowhere")));
      assert.ok(fs.lstatSync(file(root)).isSymbolicLink());
    });
  },
);

for (const bits of [0o600, 0o664]) {
  test(
    `mode ${bits.toString(8)} of an existing file is kept on rewrite`,
    NO_LINKS,
    () => {
      withRoot((root) => {
        const target = seed(root, canon({ parallel: true }));
        fs.chmodSync(target, bits);
        const r = run(root, "driver", "--set", 'unitTestCmd="x"');
        assert.equal(r.status, 0, r.stderr);
        assert.equal(fs.statSync(target).mode & 0o777, bits);
        assert.deepEqual(readJson(target), {
          parallel: true,
          unitTestCmd: "x",
        });
      });
    },
  );
}

const BIG = "9007199254740993";

test("a file holding an integer outside the safe range exits 1 naming the file and the number, and stays unchanged", () => {
  for (const [label, text] of [
    ["top level", `{"a": ${BIG}}`],
    ["nested", `{"a": {"b": {"c": ${BIG}}}}`],
    ["array element", `{"a": [1, ${BIG}]}`],
    ["negative", '{"a": -9007199254740993}'],
    ["a safe key beside it", `{"parallel": true, "z": ${BIG}}`],
  ]) {
    withRoot((root) => {
      const target = seed(root, text);
      const before = fs.readFileSync(target);
      const r = run(root, "driver", "--set", 'unitTestCmd="x"');
      assert.equal(r.status, 1, label);
      assert.equal(r.stderr.trimEnd().split("\n").length, 1, label);
      assert.ok(r.stderr.includes(target), `${label}: ${r.stderr}`);
      assert.match(
        r.stderr,
        /holds a number JavaScript cannot hold exactly: -?9007199254740993/,
        label,
      );
      assertSameBytes(target, before);
      assert.deepEqual(names(path.dirname(target)), ["driver.json"]);
    });
  }
});

test("1e3, 1.0, -0 and the safe limits are no unsafe integer literal and pass", () => {
  withRoot((root) => {
    const target = seed(
      root,
      '{"a": 1e3, "b": 1.0, "c": -0, "d": 9007199254740991, "e": -9007199254740991, "f": [1.5e300]}',
    );
    const r = run(root, "driver", "--set", 'unitTestCmd="x"');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readJson(target).d, 9007199254740991);
    assert.equal(readJson(target).a, 1000);
  });
});

test("a --set value holding an integer outside the safe range exits 1 naming the key and writes nothing", () => {
  for (const value of [BIG, `[1, ${BIG}]`, `{"x": ${BIG}}`]) {
    withRoot((root) => {
      const r = run(root, "driver", "--set", `maxParallelWorkers=${value}`);
      assert.equal(r.status, 1, value);
      assert.match(r.stderr, /maxParallelWorkers/);
      assert.match(r.stderr, /cannot hold exactly: 9007199254740993/);
      assert.deepEqual(names(root), []);
    });
  }
});

test("a file that is not UTF-8 exits 1 naming the file and stays unchanged", () => {
  withRoot((root) => {
    const bytes = Buffer.from([
      0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3, 0x28, 0x22, 0x7d,
    ]);
    const target = seed(root, bytes);
    const r = run(root, "driver", "--set", 'unitTestCmd="x"');
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(target) && r.stderr.includes("not UTF-8"));
    assertSameBytes(target, bytes);
  });
});

test("an integer key outside the min and max of its schema entry exits 1 naming the key and the range", () => {
  for (const bad of ["0", "9", "-1", "100"]) {
    withRoot((root) => {
      const target = seed(root, canon({ parallel: true }));
      const before = fs.readFileSync(target);
      const r = run(root, "driver", "--set", `maxParallelWorkers=${bad}`);
      assert.equal(r.status, 1, bad);
      assert.match(
        r.stderr,
        /value for key "maxParallelWorkers" is not between 1 and 8$/m,
      );
      assertSameBytes(target, before);
    });
  }
  for (const good of ["1", "4", "8"]) {
    withRoot((root) => {
      const r = run(root, "driver", "--set", `maxParallelWorkers=${good}`);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(readJson(file(root)).maxParallelWorkers, Number(good));
    });
  }
});

test("an integer key with one bound names only that bound", () => {
  const schema = JSON.stringify({
    keys: {
      low: { type: "integer", min: 3 },
      high: { type: "integer", max: 5 },
    },
    retired: {},
  });
  for (const [flag, pattern] of [
    ["low=2", /^write-config: value for key "low" is below 3\n$/],
    ["high=6", /^write-config: value for key "high" is above 5\n$/],
  ]) {
    withRoot((root) => {
      const copy = copyPlugin(path.join(root, "plugin"), "write-config.js", {
        "driver.schema.json": schema,
      });
      const repo = path.join(root, "repo");
      fs.mkdirSync(repo);
      const r = spawnSync(process.execPath, [copy, "driver", "--set", flag], {
        cwd: repo,
        encoding: "utf8",
      });
      assert.equal(r.status, 1);
      assert.match(r.stderr, pattern);
      assert.deepEqual(names(repo), []);
    });
  }
  withRoot((root) => {
    const copy = copyPlugin(path.join(root, "plugin"), "write-config.js", {
      "driver.schema.json": schema,
    });
    const repo = path.join(root, "repo");
    fs.mkdirSync(repo);
    for (const flag of ["low=3", "high=5", "low=99", "high=-4"]) {
      const r = spawnSync(process.execPath, [copy, "driver", "--set", flag], {
        cwd: repo,
        encoding: "utf8",
      });
      assert.equal(r.status, 0, `${flag}: ${r.stderr}`);
    }
  });
});

test("a schema copy that is unreadable or not UTF-8 reads as `cannot read <file>: <reason>` on one line", () => {
  for (const bytes of [null, Buffer.from([0x7b, 0xff, 0x7d])]) {
    withRoot((root) => {
      const copy = copyPlugin(path.join(root, "plugin"), "write-config.js", {});
      if (bytes !== null) {
        fs.mkdirSync(path.join(root, "plugin", "contracts"), {
          recursive: true,
        });
        fs.writeFileSync(
          path.join(root, "plugin", "contracts", "driver.schema.json"),
          bytes,
        );
      }
      const repo = path.join(root, "repo");
      fs.mkdirSync(repo);
      const r = spawnSync(
        process.execPath,
        [copy, "driver", "--set", "parallel=true"],
        {
          cwd: repo,
          encoding: "utf8",
        },
      );
      assert.equal(r.status, 1);
      assert.match(
        r.stderr,
        /^write-config: cannot read (?:\/|[A-Za-z]:)[^\n]*driver\.schema\.json: [^\n]+\n$/,
      );
      assert.deepEqual(names(repo), []);
    });
  }
});

test(
  "an error line prints on one line even when the repo path holds a newline",
  { skip: process.platform === "win32" },
  () => {
    withRoot((root) => {
      const repo = path.join(root, "re\npo");
      fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
      fs.writeFileSync(
        path.join(repo, ".milestone-config", "driver.json"),
        "{nope",
      );
      const r = runInProcess(
        ["driver", "--set", 'unitTestCmd="x"', "--repo", repo],
        root,
      );
      assert.equal(r.code, 1);
      assert.equal(r.err.trimEnd().split("\n").length, 1);
    });
  },
);

test(
  "wrote and unchanged print on one line even when the repo path holds a newline",
  {
    skip:
      process.platform === "win32" &&
      "a Windows folder name cannot hold a newline",
  },
  () => {
    withRoot((root) => {
      const repo = path.join(root, "re\npo");
      fs.mkdirSync(repo);
      const wrote = runInProcess(
        ["driver", "--set", 'unitTestCmd="x"', "--repo", repo],
        root,
      );
      assert.equal(wrote.code, 0, wrote.err);
      assert.match(wrote.out, /^wrote [^\n]*re po[^\n]*driver\.json\n$/);
      const same = runInProcess(
        ["driver", "--set", 'unitTestCmd="x"', "--repo", repo],
        root,
      );
      assert.match(same.out, /^unchanged [^\n]*re po[^\n]*driver\.json\n$/);
    });
  },
);

test("the temp file is removed when the rename fails", (t) => {
  withRoot((root) => {
    const target = seed(root, canon({ parallel: true }));
    const before = fs.readFileSync(target);
    t.mock.method(fs, "renameSync", () => {
      throw new Error("rename blocked");
    });
    const r = runInProcess(["driver", "--set", 'unitTestCmd="x"'], root);
    assert.equal(r.code, 1);
    assert.match(r.err, /rename blocked/);
    assertSameBytes(target, before);
    assert.deepEqual(names(path.dirname(target)), ["driver.json"]);
  });
});
