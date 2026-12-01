"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "emit-ci-workflow.js");
const { run: runInProcess, checkWorkflow, scanWorkflow, yamlSquote } = require(
  SCRIPT,
);
const CWD = path.dirname(SCRIPT);
const BASE = {
  integrationBranch: "develop",
  protectedBranch: "main",
  unitTestCmd: "npm test",
  preflightCmd: "npm run lint",
};

const temp = tempPool();

// driver is an object (serialized LF), a string (written as is) or null (no driver.json).
function scratch(driver, files = {}) {
  const dir = temp("emit-ci-");
  if (driver !== null) {
    fs.mkdirSync(path.join(dir, ".milestone-config"));
    const text =
      typeof driver === "string" ? driver : JSON.stringify(driver, null, 2);
    fs.writeFileSync(path.join(dir, ".milestone-config", "driver.json"), text);
  }
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

// The tests call the exported run in process; the spawned test below proves the exit code of each outcome through the script's main.
function run(args, cwd) {
  return runInProcess(args, cwd ?? process.cwd());
}

function runSpawned(args, cwd) {
  const out = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
  });
  assert.ifError(out.error);
  return { code: out.status, stdout: out.stdout, stderr: out.stderr };
}

test("run as a process, the script exits 0 on a write, 1 on a bad argument and 3 on --check with no file, as run does", () => {
  const cases = [
    [(dir) => ["--repo", dir], 0],
    [() => ["--bogus"], 1],
    [(dir) => ["--check", "--branch", "develop", "--repo", dir], 3],
  ];
  for (const [args, code] of cases) {
    const spawned = runSpawned(args(scratch(BASE)), CWD);
    const direct = run(args(scratch(BASE)), CWD);
    assert.equal(spawned.code, code, spawned.stderr);
    assert.equal(direct.code, code, direct.stderr);
    assert.equal(spawned.stderr === "", direct.stderr === "");
    assert.equal(spawned.stdout === "", direct.stdout === "");
  }
});

test("run as a process, the script exits 2 on a .github that is a file and 4 on an unset key, as run does", () => {
  const { unitTestCmd, ...unset } = BASE;
  const cases = [
    [() => scratch(BASE, { ".github": "a file\n" }), 2],
    [() => scratch(unset), 4],
  ];
  for (const [make, code] of cases) {
    const spawned = runSpawned(["--repo", make()], CWD);
    const direct = run(["--repo", make()], CWD);
    assert.equal(spawned.code, code, spawned.stderr);
    assert.equal(direct.code, code, direct.stderr);
    assert.equal(spawned.stderr === "", direct.stderr === "");
    assert.equal(spawned.stdout === "", direct.stdout === "");
  }
});

const ciPath = (dir) => path.join(dir, ".github", "workflows", "ci.yml");
const readCi = (dir) => fs.readFileSync(ciPath(dir), "utf8");
const emit = (dir) => run(["--repo", dir], CWD);

function emitted(driver, files) {
  const dir = scratch(driver, files);
  const res = emit(dir);
  assert.equal(res.code, 0, res.stderr);
  return { dir, text: readCi(dir) };
}

function jobBlock(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === `  ${name}:`);
  assert.ok(start >= 0, `job ${name} is missing`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^ {0,2}\S/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

const GOLDEN = `name: CI

# CI gate for PRs into the integration and protected branches. Emitted by milestone-bootstrapper
# from .milestone-config/driver.json. Apply and update never rewrite this file:
# to change it, edit it, or delete it and run apply or update again.
#
# The two job names below ("unit-tests" and "preflight") are the required-status-check
# contexts wired into branch protection. Branch protection requires these exact strings.
#
# Runs on pull_request only: required status checks are evaluated on PRs, so a
# push-triggered run would gate nothing and only add noise on the protected
# branch tip.

on:
  pull_request:
    branches: ['develop', 'main']

permissions:
  contents: read

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  unit-tests:
    name: unit-tests
    runs-on: ubuntu-latest
    steps:
      - name: Check out the code under review
        uses: actions/checkout@v7
      - name: Run the unit-test gate
        run: 'npm test'

  preflight:
    name: preflight
    runs-on: ubuntu-latest
    steps:
      - name: Check out the code under review
        uses: actions/checkout@v7
      - name: Run the preflight gate
        run: 'npm run lint'
`;

test("writes the workflow frame with both jobs and both branches and exits 0", () => {
  const dir = scratch(BASE);
  const res = emit(dir);
  assert.equal(res.code, 0, res.stderr);
  const buf = fs.readFileSync(ciPath(dir));
  assert.notEqual(buf[0], 0xef, "no BOM");
  assert.ok(!buf.includes("\r"), "LF only");
  assert.equal(buf.toString("utf8"), GOLDEN);
  assert.deepEqual(
    fs.readdirSync(path.dirname(ciPath(dir))),
    ["ci.yml"],
    "no temp file is left",
  );
});

test("the default repo is the current directory", () => {
  const dir = scratch(BASE);
  const res = run([], dir);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(readCi(dir), GOLDEN);
});

test("a protected branch that is absent or equal gives one branches entry; otherwise integration then protected", () => {
  const { protectedBranch, ...noProtected } = BASE;
  assert.ok(protectedBranch);
  for (const driver of [
    noProtected,
    { ...BASE, protectedBranch: "develop" },
    { ...BASE, protectedBranch: "" },
    { ...BASE, protectedBranch: 7 },
  ]) {
    const { text } = emitted(driver);
    assert.match(text, /^ {4}branches: \['develop'\]$/m);
  }
  const { text } = emitted({
    ...BASE,
    integrationBranch: "z-int",
    protectedBranch: "a-prot",
  });
  assert.match(text, /^ {4}branches: \['z-int', 'a-prot'\]$/m);
});

const SETUP = {
  nodeLock: {
    stack: "node",
    files: { "package-lock.json": "{}\n" },
    steps: [
      "      - name: Set up Node.js",
      "        uses: actions/setup-node@v6",
      "        with:",
      "          node-version: 'lts/*'",
      "      - name: Install dependencies (clean, from lockfile)",
      "        run: npm ci",
    ],
  },
  nodeLockFile: {
    stack: "node",
    version: ".nvmrc",
    files: { "package-lock.json": "{}\n" },
    steps: ["          node-version-file: '.nvmrc'", "        run: npm ci"],
  },
  nodeNoLock: {
    stack: "node",
    steps: [
      "          node-version: 'lts/*'",
      "      - name: Install dependencies (no lockfile committed)",
      '          echo "::warning::milestone-bootstrapper: no package-lock.json committed',
      "          npm install",
    ],
    absent: ["npm ci"],
  },
  nodeNoLockFile: {
    stack: "node",
    version: "tool/.node-version",
    steps: [
      "          node-version-file: 'tool/.node-version'",
      "          npm install",
    ],
  },
  python: {
    stack: "python",
    steps: [
      "      - name: Set up Python",
      "        uses: actions/setup-python@v6",
      "          python-version: '3.x'",
      "          python -m pip install --upgrade pip",
      "          pip install pytest",
      "          if [ -f requirements.txt ]; then pip install -r requirements.txt; else echo",
    ],
  },
  pythonFile: {
    stack: "python",
    version: ".python-version",
    steps: ["          python-version-file: '.python-version'"],
    absent: ["python-version: '3.x'"],
  },
  dotnet: {
    stack: "dotnet",
    steps: [
      "      - name: Set up .NET",
      "        uses: actions/setup-dotnet@v5",
    ],
    absent: ["global-json-file"],
  },
  dotnetFile: {
    stack: "dotnet",
    version: "global.json",
    steps: [
      "        uses: actions/setup-dotnet@v5",
      "        with:",
      "          global-json-file: 'global.json'",
    ],
  },
  maui: {
    stack: "maui",
    steps: ["        uses: actions/setup-dotnet@v5"],
    absent: ["global-json-file"],
  },
  mauiFile: {
    stack: "maui",
    version: "src/global.json",
    steps: ["          global-json-file: 'src/global.json'"],
  },
  rust: {
    stack: "rust",
    steps: [
      "      # Rust toolchain (rustc + cargo) is pre-installed on ubuntu-latest: no setup step needed.",
    ],
  },
};

for (const [name, spec] of Object.entries(SETUP)) {
  test(`stack setup steps sit between checkout and the gate in both jobs: ${name}`, () => {
    const driver = { ...BASE, stack: spec.stack };
    if (spec.version) driver.stackVersionFile = spec.version;
    const { text } = emitted(driver, spec.files);
    assert.ok(!text.includes("—"), "no em dash");
    for (const [job, gate] of [
      ["unit-tests", "Run the unit-test gate"],
      ["preflight", "Run the preflight gate"],
    ]) {
      const block = jobBlock(text, job);
      const checkout = block.indexOf("uses: actions/checkout@v7");
      const gateAt = block.indexOf(`- name: ${gate}`);
      assert.ok(checkout >= 0 && gateAt > checkout, `${job} frame`);
      const between = block.slice(
        checkout + "uses: actions/checkout@v7".length,
        gateAt,
      );
      for (const line of spec.steps) {
        assert.ok(between.includes(line), `${job} lacks: ${line}`);
      }
      for (const line of spec.absent || []) {
        assert.ok(!block.includes(line), `${job} holds: ${line}`);
      }
    }
  });
}

test("plugin, none, an unknown stack, an absent stack and a non-string stack add nothing", () => {
  for (const stack of ["plugin", "none", "cobol", undefined, 4, ""]) {
    const driver = { ...BASE, stackVersionFile: ".nvmrc" };
    if (stack !== undefined) driver.stack = stack;
    const { text } = emitted(driver, { "package-lock.json": "{}\n" });
    assert.equal(text, GOLDEN, `stack ${String(stack)}`);
  }
});

test("a stackVersionFile with a single quote is emitted single-quoted with the quote doubled", () => {
  const { text } = emitted({
    ...BASE,
    stack: "node",
    stackVersionFile: "it's/.nvmrc",
  });
  assert.ok(text.includes("          node-version-file: 'it''s/.nvmrc'\n"));
});

test("a command holding YAML-significant characters is a single-quoted scalar with each quote doubled", () => {
  const cmds = [
    "echo 'hi' && npm test",
    "make: all",
    "npm test # not a comment",
    "-x --flag",
    'echo ${{ github.sha }} | grep "a: b"',
    "''",
  ];
  for (const cmd of cmds) {
    const { text } = emitted({ ...BASE, unitTestCmd: cmd, preflightCmd: cmd });
    const want = `        run: '${cmd.replace(/'/g, "''")}'`;
    assert.equal(
      text.split("\n").filter((l) => l === want).length,
      2,
      `command ${cmd}`,
    );
  }
});

test("--check reads the written file back for both branches and rejects any other", () => {
  const { dir } = emitted(BASE);
  for (const b of ["develop", "main"]) {
    const res = run(["--repo", dir, "--check", "--branch", b], CWD);
    assert.equal(res.code, 0, res.stdout + res.stderr);
  }
  const other = run(["--repo", dir, "--check", "--branch", "dev"], CWD);
  assert.equal(other.code, 3);
  assert.match(other.stdout + other.stderr, /dev/);
  const single = emitted({ ...BASE, protectedBranch: "develop" });
  assert.equal(
    run(["--repo", single.dir, "--check", "--branch", "develop"], CWD).code,
    0,
  );
  assert.equal(
    run(["--repo", single.dir, "--check", "--branch", "main"], CWD).code,
    3,
  );
});

test("branch names with a quote, a slash and a leading hash read back with the doubled quotes undone", () => {
  for (const [a, b] of [
    ["rel/it's", "#hash/main"],
    ["#x", "feature/a, b]"],
    ["it''s", "plain"],
  ]) {
    const { dir, text } = emitted({
      ...BASE,
      integrationBranch: a,
      protectedBranch: b,
    });
    const esc = (s) => s.replace(/'/g, "''").replace(/[*+?![\]]/g, "\\$&");
    assert.ok(text.includes(`    branches: ['${esc(a)}', '${esc(b)}']\n`));
    for (const name of [a, b]) {
      const res = run(["--repo", dir, "--check", "--branch", name], CWD);
      assert.equal(res.code, 0, `${name}: ${res.stdout}${res.stderr}`);
    }
    assert.equal(
      run(["--repo", dir, "--check", "--branch", a + "'"], CWD).code,
      3,
    );
  }
});

test("--check without a ci.yml exits 3 naming the file and creates nothing", () => {
  const dir = scratch(BASE);
  const res = run(["--repo", dir, "--check", "--branch", "develop"], CWD);
  assert.equal(res.code, 3);
  assert.ok((res.stdout + res.stderr).includes(ciPath(dir)));
  assert.ok(!fs.existsSync(path.join(dir, ".github")));
});

test("--check ignores driver.json and a missing repo exits 3", () => {
  const dir = scratch(null);
  const missing = path.join(dir, "no-such-repo");
  const res = run(["--repo", missing, "--check", "--branch", "develop"], CWD);
  assert.equal(res.code, 3);
  assert.ok((res.stdout + res.stderr).includes("ci.yml"));
});

const OLD_GENERATED = `name: CI

# CI gate for PRs into the integration and protected branches. Emitted by milestone-bootstrapper
# from .milestone-config/driver.json (output of #8) — do not hand-edit.

on:
  pull_request:
    branches: ['develop', 'main']

permissions:
  contents: read

jobs:
  unit-tests:
    name: unit-tests
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        # a comment
      - name: Run the unit-test gate
        run: 'echo "::error::x [TBD]" && exit 1'

  preflight:
    name: preflight
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
`;

const HAND_WRITTEN = `name: CI
on:
  pull_request:
    branches: [develop, main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: npm test
`;

test("a marked file from an older generator reads as generated and a hand-written one does not", () => {
  const old = scratch(null, { ".github/workflows/ci.yml": OLD_GENERATED });
  for (const b of ["develop", "main"]) {
    assert.equal(
      run(["--repo", old, "--check", "--branch", b], CWD).code,
      0,
      b,
    );
  }
  const hand = scratch(null, { ".github/workflows/ci.yml": HAND_WRITTEN });
  const res = run(["--repo", hand, "--check", "--branch", "develop"], CWD);
  assert.equal(res.code, 3);
  const text = res.stdout + res.stderr;
  assert.match(text, /marker/);
  assert.match(text, /unit-tests/);
});

test("--check exits 3 for each of: no marker, no unit-tests, no preflight, a branch not listed", () => {
  const cases = {
    noMarker: OLD_GENERATED.replace(
      "Emitted by milestone-bootstrapper",
      "Written by hand",
    ),
    noUnit: OLD_GENERATED.replace("  unit-tests:", "  unit-test:"),
    noPreflight: OLD_GENERATED.replace("  preflight:", "  pre-flight:"),
    noBranch: OLD_GENERATED.replace("['develop', 'main']", "['main']"),
  };
  for (const [name, text] of Object.entries(cases)) {
    const dir = scratch(null, { ".github/workflows/ci.yml": text });
    const res = run(["--repo", dir, "--check", "--branch", "develop"], CWD);
    assert.equal(res.code, 3, name);
  }
});

function frame({
  on,
  jobs = "jobs:\n  unit-tests:\n    name: unit-tests\n  preflight:\n    name: preflight\n",
  marker = "# CI gate. Emitted by milestone-bootstrapper\n",
}) {
  return `name: CI\n${marker}${on}${jobs}`;
}

const READS = [
  [
    "flow list, bare names",
    "on:\n  pull_request:\n    branches: [develop, main]\n",
    ["develop", "main"],
  ],
  [
    "flow list, single quotes",
    "on:\n  pull_request:\n    branches: ['develop', 'main']\n",
    ["develop", "main"],
  ],
  [
    "flow list, double quotes",
    'on:\n  pull_request:\n    branches: ["develop", "main"]\n',
    ["develop", "main"],
  ],
  [
    "flow list, one entry",
    'on:\n  pull_request:\n    branches: ["develop"]\n',
    ["develop"],
  ],
  [
    "flow list, trailing comment",
    "on:\n  pull_request:\n    branches: [develop, 'a#b'] # not, an, entry\n",
    ["develop", "a#b"],
  ],
  [
    "flow list across lines",
    "on:\n  pull_request:\n    branches: [develop,\n      main]\n",
    ["develop", "main"],
  ],
  [
    "flow list closed at the key's own column",
    "on:\n  pull_request:\n    branches: [\n      main\n    ]\n",
    ["main"],
  ],
  [
    "flow list closed at the key's own column with a following key",
    "on:\n  pull_request:\n    branches: [\n      develop,\n      main\n    ]\n    types: [opened]\n",
    ["develop", "main"],
  ],
  [
    "flow list with a quoted comma and bracket",
    "on:\n  pull_request:\n    branches: ['a, b]', c]\n",
    ["a, b]", "c"],
  ],
  [
    "flow list, doubled quote",
    "on:\n  pull_request:\n    branches: ['it''s']\n",
    ["it's"],
  ],
  [
    "block list",
    "on:\n  pull_request:\n    branches:\n      - develop\n      - 'main' # kept\n",
    ["develop", "main"],
  ],
  [
    "block list at the key indent",
    'on:\n  pull_request:\n    branches:\n    - develop\n    - "main"\n',
    ["develop", "main"],
  ],
  [
    "block list stops at the next key",
    "on:\n  pull_request:\n    branches:\n      - develop\n    paths:\n      - src\n",
    ["develop"],
  ],
  [
    "longer on map",
    "on:\n  push:\n    branches: [nope]\n  pull_request:\n    types: [opened]\n    branches: [develop]\n  workflow_dispatch:\n",
    ["develop"],
  ],
  [
    "quoted keys",
    '"on":\n  \'pull_request\':\n    "branches": [develop]\n',
    ["develop"],
  ],
  [
    "four-space indent",
    "on:\n    pull_request:\n        branches: [develop]\n",
    ["develop"],
  ],
  [
    "CRLF and BOM",
    "\uFEFFon:\r\n  pull_request:\r\n    branches: [develop]\r\n",
    ["develop"],
  ],
];

test("scanWorkflow reads the pull_request branches", () => {
  assert.equal(typeof scanWorkflow, "function");
  for (const [name, on, want] of READS) {
    const text = on.startsWith("\uFEFF") ? on : frame({ on });
    const got = scanWorkflow(text);
    assert.deepEqual(got.branches, want, name);
  }
});

const NOT_READ = [
  [
    "no branches key (every pull request)",
    "on:\n  pull_request:\n    types: [opened]\n",
  ],
  ["on is a list", "on: [pull_request]\n"],
  ["on is a scalar", "on: pull_request\n"],
  ["branches-ignore", "on:\n  pull_request:\n    branches-ignore: [develop]\n"],
  [
    "pull_request_target",
    "on:\n  pull_request_target:\n    branches: [develop]\n",
  ],
  ["push only", "on:\n  push:\n    branches: [develop]\n"],
  [
    "pull_request commented",
    "on:\n  # pull_request:\n  #   branches: [develop]\n  push:\n",
  ],
  [
    "branches commented",
    "on:\n  pull_request:\n    # branches: [develop]\n    types: [opened]\n",
  ],
  [
    "pull_request nested under workflow_call",
    "on:\n  workflow_call:\n    pull_request:\n      branches: [develop]\n",
  ],
  [
    "branches nested under another key",
    "on:\n  pull_request:\n    types:\n      branches: [develop]\n",
  ],
  [
    "pull_request under another top-level key",
    "other:\n  pull_request:\n    branches: [develop]\non:\n  push:\n",
  ],
  [
    "pull_request inside a block scalar",
    "on:\n  push:\n    note: |\n      pull_request:\n      branches: [develop]\n",
  ],
];

test("scanWorkflow reads no branches where a pull_request branches entry does not stand", () => {
  for (const [name, on] of NOT_READ) {
    assert.deepEqual(scanWorkflow(frame({ on })).branches, [], name);
  }
});

const ON_OK = "on:\n  pull_request:\n    branches: [develop]\n";

test("scanWorkflow counts a job key and the marker only where they stand", () => {
  const jobs = (text) => scanWorkflow(frame({ on: ON_OK, jobs: text }));
  assert.deepEqual(jobs("jobs:\n  unit-tests:\n  preflight:\n").jobs, [
    "unit-tests",
    "preflight",
  ]);
  assert.deepEqual(
    jobs("jobs:\n  'unit-tests':\n  \"preflight\": # c\n").jobs,
    ["unit-tests", "preflight"],
  );
  assert.deepEqual(jobs("jobs:\n    unit-tests:\n    preflight:\n").jobs, [
    "unit-tests",
    "preflight",
  ]);
  assert.deepEqual(jobs("jobs:\n  # unit-tests:\n  preflight:\n").jobs, [
    "preflight",
  ]);
  assert.deepEqual(jobs("# jobs:\n#   unit-tests:\n").jobs, []);
  assert.deepEqual(
    jobs(
      "jobs:\n  build:\n    steps:\n      - run: |\n          unit-tests:\n          preflight:\n",
    ).jobs,
    [],
  );
  assert.deepEqual(
    jobs("jobs:\n  build:\n    unit-tests:\n    preflight:\n").jobs,
    [],
  );
  assert.deepEqual(
    jobs("on_call:\n  workflow_call:\n    jobs:\n      unit-tests:\n").jobs,
    [],
  );
  assert.deepEqual(jobs("other:\n  unit-tests:\n  preflight:\n").jobs, []);
  assert.deepEqual(
    jobs("name2: x\njobs:\n  unit-tests-extra:\n  preflight2:\n").jobs,
    [],
  );
  assert.equal(scanWorkflow(frame({ on: ON_OK, marker: "" })).marker, false);
  assert.equal(
    scanWorkflow(
      frame({
        on: ON_OK,
        marker: "# hand written, Emitted by milestone-bootstrapper\n",
      }),
    ).marker,
    true,
  );
  assert.equal(
    scanWorkflow(
      frame({
        on: ON_OK,
        marker: "x: |\n  # Emitted by milestone-bootstrapper\n",
      }),
    ).marker,
    false,
  );
  assert.equal(
    scanWorkflow(
      frame({
        on: ON_OK,
        marker: "run: echo Emitted by milestone-bootstrapper\n",
      }),
    ).marker,
    false,
  );
});

test("checkWorkflow names each missing part", () => {
  const ok = checkWorkflow(frame({ on: ON_OK }), "develop");
  assert.equal(ok.generated, true);
  assert.deepEqual(ok.missing, []);
  const bad = checkWorkflow("on:\n  pull_request:\n", "develop");
  assert.equal(bad.generated, false);
  assert.equal(bad.missing.length, 4);
});

test("yamlSquote doubles single quotes", () => {
  assert.equal(yamlSquote("a'b''"), "'a''b'''''");
  assert.equal(yamlSquote(""), "''");
});

const KEYS = ["integrationBranch", "unitTestCmd", "preflightCmd"];

test("an unset key exits 4 with one red line naming it, writes nothing and creates no directory", () => {
  for (const key of KEYS) {
    for (const value of [undefined, "", "   ", 5, null, true, ["x"], {}]) {
      const driver = { ...BASE };
      if (value === undefined) delete driver[key];
      else driver[key] = value;
      const dir = scratch(driver);
      const res = emit(dir);
      assert.equal(res.code, 4, `${key}=${JSON.stringify(value)}`);
      const lines = (res.stdout + res.stderr).split("\n").filter(Boolean);
      assert.equal(lines.length, 1, lines.join("|"));
      assert.ok(lines[0].startsWith("\u{1F534}"), lines[0]);
      assert.ok(lines[0].includes(key), lines[0]);
      assert.ok(!fs.existsSync(path.join(dir, ".github")));
    }
  }
});

test("several unset keys give one line each", () => {
  const dir = scratch({ protectedBranch: "main" });
  const res = emit(dir);
  assert.equal(res.code, 4);
  const lines = (res.stdout + res.stderr).split("\n").filter(Boolean);
  assert.equal(lines.length, 3);
  for (const key of KEYS) {
    assert.equal(lines.filter((l) => l.includes(key)).length, 1, key);
  }
  assert.ok(lines.every((l) => l.startsWith("\u{1F534}")));
  assert.ok(!fs.existsSync(path.join(dir, ".github")));
});

test("preflightCmd github-ci exits 4 naming preflightCmd and github-ci, and --check then exits 3", () => {
  const dir = scratch({ ...BASE, preflightCmd: "github-ci" });
  const res = emit(dir);
  assert.equal(res.code, 4);
  const lines = (res.stdout + res.stderr).split("\n").filter(Boolean);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith("\u{1F534}"));
  assert.ok(
    lines[0].includes("preflightCmd") && lines[0].includes("github-ci"),
  );
  assert.ok(!fs.existsSync(path.join(dir, ".github")));
  const check = run(["--repo", dir, "--check", "--branch", "develop"], CWD);
  assert.equal(check.code, 3);
  const other = scratch({ ...BASE, unitTestCmd: "github-ci" });
  assert.equal(
    emit(other).code,
    0,
    "only preflightCmd treats github-ci as unset",
  );
});

test("an unset key is reported even when a ci.yml exists, and that file is kept", () => {
  const dir = scratch(
    { ...BASE, unitTestCmd: "" },
    { ".github/workflows/ci.yml": "hand written\n" },
  );
  const res = emit(dir);
  assert.equal(res.code, 4);
  assert.equal(readCi(dir), "hand written\n");
});

test("a driver.json that is missing, malformed or not an object exits 1 naming the file and writes nothing", () => {
  const cases = {
    missing: null,
    malformed: "{ not json",
    empty: "",
    array: "[]",
    arrayOfObject: JSON.stringify([BASE]),
    nullValue: "null",
    string: '"x"',
    number: "3",
  };
  for (const [name, driver] of Object.entries(cases)) {
    const dir = scratch(driver);
    const res = emit(dir);
    assert.equal(res.code, 1, name);
    assert.ok(
      (res.stdout + res.stderr).includes(
        path.join(dir, ".milestone-config", "driver.json"),
      ),
      name,
    );
    assert.ok(!fs.existsSync(path.join(dir, ".github")), name);
  }
});

test("a --repo that does not exist exits 1 naming driver.json", () => {
  const dir = scratch(null);
  const missing = path.join(dir, "gone");
  const res = run(["--repo", missing], CWD);
  assert.equal(res.code, 1);
  assert.ok((res.stdout + res.stderr).includes("driver.json"));
  assert.ok(!fs.existsSync(missing));
});

test("a driver.json with a BOM and CRLF reads the same as its LF form", () => {
  const plain = JSON.stringify({ ...BASE, stack: "python" }, null, 2);
  const crlf = "\uFEFF" + plain.replace(/\n/g, "\r\n") + "\r\n";
  const a = emitted(plain);
  const b = emitted(crlf);
  assert.equal(b.text, a.text);
  assert.ok(!b.text.includes("\r") && !b.text.startsWith("\uFEFF"));
});

test("an existing ci.yml that differs exits 3 with its bytes unchanged", () => {
  const original = Buffer.from("\uFEFFname: mine\r\non: push\r\n");
  const dir = scratch(BASE, { ".github/workflows/ci.yml": original });
  const res = emit(dir);
  assert.equal(res.code, 3);
  assert.ok(fs.readFileSync(ciPath(dir)).equals(original));
  assert.deepEqual(fs.readdirSync(path.dirname(ciPath(dir))), ["ci.yml"]);
});

test("an identical ci.yml exits 0 and is not rewritten, with LF or with a BOM and CRLF", () => {
  for (const variant of [
    (t) => t,
    (t) => "\uFEFF" + t.replace(/\n/g, "\r\n"),
    (t) => t.replace(/\n/g, "\r\n"),
  ]) {
    const original = Buffer.from(variant(GOLDEN));
    const dir = scratch(BASE, { ".github/workflows/ci.yml": original });
    const file = ciPath(dir);
    const old = new Date(2001, 1, 3);
    fs.utimesSync(file, old, old);
    const res = emit(dir);
    assert.equal(res.code, 0, res.stderr);
    assert.ok(fs.readFileSync(file).equals(original));
    assert.equal(fs.statSync(file).mtimeMs, old.getTime());
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["ci.yml"]);
  }
});

test("a BOM and CRLF generated file reads the same under --check", () => {
  const dir = scratch(null, {
    ".github/workflows/ci.yml": "\uFEFF" + GOLDEN.replace(/\n/g, "\r\n"),
  });
  assert.equal(
    run(["--repo", dir, "--check", "--branch", "main"], CWD).code,
    0,
  );
});

test("--check without --branch, --branch without --check and an unknown argument exit 1 with one usage line", () => {
  const argsets = [
    ["--check"],
    ["--branch", "develop"],
    ["--bogus"],
    ["stray"],
    ["--check", "--branch"],
    ["--check", "--branch", ""],
    ["--check", "--branch", "--repo", "x"],
    ["--repo"],
    ["--repo", "--check"],
  ];
  for (const args of argsets) {
    const dir = scratch(BASE);
    const res = run(args, dir);
    assert.equal(res.code, 1, args.join(" "));
    const out = (res.stdout + res.stderr).replace(/\n$/, "");
    assert.ok(out.startsWith("usage:") && !out.includes("\n"), out);
    assert.ok(!fs.existsSync(path.join(dir, ".github")), args.join(" "));
  }
});

test("a command, branch name or stackVersionFile with a control character exits 1 naming the key and writes nothing", () => {
  const cases = [
    ["unitTestCmd", "npm test\nrm -rf x"],
    ["preflightCmd", "a\rb"],
    ["integrationBranch", "dev\telop"],
    ["protectedBranch", "ma\u0000in"],
    ["unitTestCmd", `a${String.fromCharCode(0x2028)}b`],
    ["unitTestCmd", "a\u0085b"],
    ["stackVersionFile", ".nvmrc\n"],
  ];
  for (const [key, value] of cases) {
    const driver = { ...BASE, stack: "node", [key]: value };
    const dir = scratch(driver);
    const res = emit(dir);
    assert.equal(res.code, 1, `${key}=${JSON.stringify(value)}`);
    assert.ok((res.stdout + res.stderr).includes(key), key);
    assert.ok(!fs.existsSync(path.join(dir, ".github")), key);
  }
  const unused = scratch({ ...BASE, stack: "none", stackVersionFile: "a\nb" });
  assert.equal(
    emit(unused).code,
    0,
    "an unused stackVersionFile is not emitted",
  );
});

test("a control character in a key reports exit 1 before an unset key reports 4", () => {
  const dir = scratch({ ...BASE, unitTestCmd: "a\nb", preflightCmd: "" });
  assert.equal(emit(dir).code, 1);
});

test(".github as a file exits 2, leaves it unchanged and creates no temp file", () => {
  const dir = scratch(BASE, { ".github": "a file\n" });
  const res = emit(dir);
  assert.equal(res.code, 2);
  assert.equal(fs.readFileSync(path.join(dir, ".github"), "utf8"), "a file\n");
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    ".github",
    ".milestone-config",
  ]);
});

test("ci.yml as a directory exits 2 and leaves no temp file", () => {
  const dir = scratch(BASE);
  fs.mkdirSync(ciPath(dir), { recursive: true });
  const res = emit(dir);
  assert.equal(res.code, 2);
  assert.ok(fs.statSync(ciPath(dir)).isDirectory());
  assert.deepEqual(fs.readdirSync(path.dirname(ciPath(dir))), ["ci.yml"]);
  assert.deepEqual(fs.readdirSync(ciPath(dir)), []);
});

test(
  "an unwritable workflows folder exits 2 and leaves no partial file",
  { skip: process.platform === "win32" || process.getuid?.() === 0 },
  () => {
    const dir = scratch(BASE);
    const folder = path.dirname(ciPath(dir));
    fs.mkdirSync(folder, { recursive: true });
    fs.chmodSync(folder, 0o500);
    try {
      const res = emit(dir);
      assert.equal(res.code, 2);
      assert.deepEqual(fs.readdirSync(folder), []);
    } finally {
      fs.chmodSync(folder, 0o700);
    }
  },
);

const NO_LINKS = { skip: process.platform === "win32" };
const check = (dir) =>
  run(["--repo", dir, "--check", "--branch", "develop"], CWD);
const lineCount = (text) => text.trimEnd().split("\n").length;

const outsideDir = () => temp("emit-out-");

test(
  "a ci.yml that is a link to a file outside the repo exits 2 on the write path and 3 under --check, with one line",
  NO_LINKS,
  () => {
    const generated = emitted(BASE).text;
    const dir = scratch(BASE);
    const out = outsideDir();
    const real = path.join(out, "ci.yml");
    fs.writeFileSync(real, generated);
    fs.mkdirSync(path.dirname(ciPath(dir)), { recursive: true });
    fs.symlinkSync(real, ciPath(dir));
    const w = emit(dir);
    assert.equal(w.code, 2, w.stdout + w.stderr);
    assert.equal(w.stdout, "");
    assert.equal(lineCount(w.stderr), 1, w.stderr);
    const c = check(dir);
    assert.equal(c.code, 3, c.stdout + c.stderr);
    assert.equal(lineCount(c.stdout + c.stderr), 1);
    assert.equal(fs.readFileSync(real, "utf8"), generated);
    assert.deepEqual(fs.readdirSync(out), ["ci.yml"]);
  },
);

for (const linked of [".github", ".github/workflows"]) {
  test(
    `a ${linked} link leading outside the repo exits 2 on the write path and 3 under --check, and nothing is created outside`,
    NO_LINKS,
    () => {
      const dir = scratch(BASE);
      const out = outsideDir();
      const at = path.join(dir, ...linked.split("/"));
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.symlinkSync(out, at, "dir");
      const w = emit(dir);
      assert.equal(w.code, 2, w.stdout + w.stderr);
      assert.equal(lineCount(w.stderr), 1, w.stderr);
      assert.equal(check(dir).code, 3);
      assert.deepEqual(fs.readdirSync(out), []);
    },
  );
}

test(
  "a dangling ci.yml link exits 2 with one line and creates nothing",
  NO_LINKS,
  () => {
    const dir = scratch(BASE);
    fs.mkdirSync(path.dirname(ciPath(dir)), { recursive: true });
    fs.symlinkSync(path.join(dir, "nowhere"), ciPath(dir));
    const w = emit(dir);
    assert.equal(w.code, 2);
    assert.equal(lineCount(w.stderr), 1, w.stderr);
    assert.ok(!fs.existsSync(path.join(dir, "nowhere")));
  },
);

test(
  "a ci.yml that is a link to a file inside the repo is followed",
  NO_LINKS,
  () => {
    const generated = emitted(BASE).text;
    const dir = scratch(BASE, { "real-ci.yml": generated });
    fs.mkdirSync(path.dirname(ciPath(dir)), { recursive: true });
    fs.symlinkSync(path.join(dir, "real-ci.yml"), ciPath(dir));
    const w = emit(dir);
    assert.equal(w.code, 0, w.stderr);
    assert.match(w.stdout, /already matches/);
    assert.equal(check(dir).code, 0);
    assert.ok(fs.lstatSync(ciPath(dir)).isSymbolicLink());
  },
);

test("a write that creates .github/workflows leaves exactly ci.yml in it", () => {
  const dir = scratch(BASE);
  assert.ok(!fs.existsSync(path.join(dir, ".github")));
  assert.equal(emit(dir).code, 0);
  assert.deepEqual(fs.readdirSync(path.join(dir, ".github")), ["workflows"]);
});

test("package-lock.json at the repo root decides npm ci", () => {
  const driver = { ...BASE, stack: "node" };
  const withLock = emitted(driver, { "package-lock.json": "{}\n" }).text;
  assert.ok(withLock.includes("run: npm ci"));
  const nested = emitted(driver, { "app/package-lock.json": "{}\n" }).text;
  assert.ok(!nested.includes("npm ci") && nested.includes("npm install"));
});

test("the script and this test use Node built-ins only and make no gh call or old-code read", () => {
  const source = fs.readFileSync(SCRIPT, "utf8");
  for (const m of source.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
    assert.ok(
      m[1].startsWith("node:") || m[1] === "./consumer.js",
      `non built-in require ${m[1]}`,
    );
  }
  assert.ok(!/child_process/.test(source), "the script starts no process");
  const own = fs.readFileSync(__filename, "utf8");
  assert.ok(!own.includes(["refs", "old"].join("/")));
  assert.ok(!source.includes(["refs", "old"].join("/")));
  assert.ok(!/\bgh\b/.test(source.replace(/\bgithub\b/g, "")), "no gh call");
});

const checkLine = (dir, branch) =>
  run(["--repo", dir, "--check", "--branch", branch], CWD);

test("each of * + ? ! [ ] in a branch name is emitted with a backslash and read back without it", () => {
  for (const c of ["*", "+", "?", "!", "[", "]"]) {
    const name = `a${c}b`;
    const { dir, text } = emitted({
      ...BASE,
      integrationBranch: name,
      protectedBranch: `x${c}`,
    });
    assert.ok(
      text.includes(`    branches: ['a\\${c}b', 'x\\${c}']\n`),
      `${c}: ${text}`,
    );
    for (const b of [name, `x${c}`]) {
      const res = checkLine(dir, b);
      assert.equal(res.code, 0, `${b}: ${res.stdout}${res.stderr}`);
    }
    assert.equal(checkLine(dir, `a\\${c}b`).code, 3);
  }
  for (const name of ["release+1", "feature!x"]) {
    const { dir } = emitted({ ...BASE, integrationBranch: name });
    assert.equal(checkLine(dir, name).code, 0, name);
  }
});

// GitHub reads an unescaped + as "one or more of the preceding character", so the item never matches the branch release+1 and the check never reports there.
test("an unescaped + in a branches item names no branch, and an escaped one does", () => {
  const onFlow = (items) => `on:\n  pull_request:\n    branches: [${items}]\n`;
  const forms = {
    single: onFlow("'release+1'"),
    double: onFlow('"release+1"'),
    plain: onFlow("release+1"),
    "block list": "on:\n  pull_request:\n    branches:\n      - release+1\n",
  };
  for (const [name, on] of Object.entries(forms)) {
    const dir = scratch(null, { ".github/workflows/ci.yml": frame({ on }) });
    const res = checkLine(dir, "release+1");
    assert.equal(res.code, 3, name);
    assert.ok(res.stdout.includes("release+1"), name);
  }
  // A double-quoted YAML scalar holds only the escapes of the spec, so `\+` there is no escape and a parser refuses the file; `\\+` is a backslash and a plus.
  for (const [name, items] of Object.entries({
    single: "'release\\+1'",
    plain: "release\\+1",
    double: '"release\\\\+1"',
  })) {
    const dir = scratch(null, {
      ".github/workflows/ci.yml": frame({ on: onFlow(items) }),
    });
    assert.equal(checkLine(dir, "release+1").code, 0, name);
  }
  const mixed = scratch(null, {
    ".github/workflows/ci.yml": frame({ on: onFlow("release+1, main") }),
  });
  assert.equal(checkLine(mixed, "main").code, 0);
  assert.equal(checkLine(mixed, "release+1").code, 3);
});

test("a stackVersionFile is not escaped", () => {
  const { text } = emitted({
    ...BASE,
    stack: "node",
    stackVersionFile: ".nvmrc+[x]*",
  });
  assert.ok(text.includes("          node-version-file: '.nvmrc+[x]*'\n"));
});

test("a hand-written or older item holds no backslash and reads as it stands", () => {
  const read = (items) =>
    scanWorkflow(
      frame({ on: `on:\n  pull_request:\n    branches: [${items}]\n` }),
    ).branches;
  assert.deepEqual(read("'feature?x', 'a!b', 'x]', 'it''s'"), [
    "feature?x",
    "a!b",
    "x]",
    "it's",
  ]);
  assert.deepEqual(read("'a\\+b', 'c\\d', 'e\\\\*'"), ["a+b", "c\\d", "e\\*"]);
  assert.deepEqual(read('"a\\\\+b"'), ["a+b"]);
  assert.deepEqual(read('"a\\\\\\\\b", "q\\"r"'), ["a\\\\b", 'q"r']);
});

function jobsWith(unit, preflight = "preflight") {
  return `jobs:\n  unit-tests:\n    name: ${unit}\n    steps:\n      - name: Check out\n  preflight:\n    name: ${preflight}\n`;
}

const checked = (text, branch = "develop") => checkWorkflow(text, branch);

test("a job name that differs from its key reads as not generated, and a step's name does not count", () => {
  const on = ON_OK;
  for (const [unit, generated] of [
    ["unit-tests", true],
    ['"unit-tests"', true],
    ["'unit-tests'", true],
    ["unit-tests # the gate", true],
    ["Unit tests", false],
    ["unit-tests-2", false],
    ["${{ matrix.os }}", false],
    ["", false],
  ]) {
    const got = checked(frame({ on, jobs: jobsWith(unit) }));
    assert.equal(got.generated, generated, unit);
    if (!generated) {
      assert.ok(
        got.refused.some((r) => r.includes("unit-tests") && r.includes("name")),
        unit,
      );
    }
  }
  const stepOnly = frame({
    on,
    jobs: "jobs:\n  unit-tests:\n    steps:\n      - name: other\n  preflight:\n    steps:\n      - name: other\n",
  });
  assert.equal(checked(stepOnly).generated, true);
});

test("a paths, paths-ignore, branches-ignore or types key under pull_request reads as not generated and the exit 3 line names it", () => {
  for (const key of ["paths", "paths-ignore", "branches-ignore", "types"]) {
    const text = frame({
      on: `on:\n  pull_request:\n    branches: [develop]\n    ${key}: [x]\n`,
    });
    const got = checked(text);
    assert.equal(got.generated, false, key);
    const dir = scratch(null, { ".github/workflows/ci.yml": text });
    const res = checkLine(dir, "develop");
    assert.equal(res.code, 3, key);
    assert.ok(res.stdout.includes(key), `${key}: ${res.stdout}`);
  }
  const push = frame({
    on: "on:\n  push:\n    paths: [x]\n  pull_request:\n    branches: [develop]\n",
  });
  assert.equal(checked(push).generated, true);
});

test("a ! pattern in the pull_request branches reads as not generated, from every entry form, and an escaped ! does not", () => {
  const forms = {
    single: "[develop, '!x']",
    double: '[develop, "!x"]',
    plain: "[develop, !x]",
    "block list": "\n      - develop\n      - '!x'\n",
  };
  for (const [name, items] of Object.entries(forms)) {
    const on = items.startsWith("\n")
      ? `on:\n  pull_request:\n    branches:${items}`
      : `on:\n  pull_request:\n    branches: ${items}\n`;
    const text = frame({ on });
    const got = checked(text);
    assert.equal(got.generated, false, name);
    const dir = scratch(null, { ".github/workflows/ci.yml": text });
    const res = checkLine(dir, "develop");
    assert.equal(res.code, 3, name);
    assert.match(res.stdout, /!/, name);
  }
  const escaped = frame({
    on: "on:\n  pull_request:\n    branches: [develop, 'feature\\!x', \"a\\\\!b\", 'release!1']\n",
  });
  assert.equal(checked(escaped).generated, true);
});

test("the exit 3 line names every reason, missing parts and refusals together", () => {
  const text = frame({
    on: "on:\n  pull_request:\n    branches: ['!x']\n    paths: [a]\n",
    jobs: jobsWith("other"),
    marker: "",
  });
  const dir = scratch(null, { ".github/workflows/ci.yml": text });
  const res = checkLine(dir, "develop");
  assert.equal(res.code, 3);
  for (const part of ["marker", "develop", "paths", "!", "other"]) {
    assert.ok(res.stdout.includes(part), `${part}: ${res.stdout}`);
  }
  assert.equal(res.stdout.trimEnd().split("\n").length, 1);
});

for (const stack of [
  "node",
  "python",
  "dotnet",
  "maui",
  "rust",
  "plugin",
  "none",
  undefined,
]) {
  for (const protectedBranch of ["main", undefined]) {
    test(`an emitted file for stack ${String(stack)} ${protectedBranch ? "with" : "without"} a protected branch reads as generated`, () => {
      const driver = { ...BASE, stackVersionFile: ".version" };
      if (stack !== undefined) driver.stack = stack;
      if (protectedBranch === undefined) delete driver.protectedBranch;
      const { dir } = emitted(driver);
      const branches = ["develop", ...(protectedBranch ? ["main"] : [])];
      for (const b of branches) {
        const res = checkLine(dir, b);
        assert.equal(res.code, 0, `${b}: ${res.stdout}${res.stderr}`);
      }
    });
  }
}

test("an older generator's file with quoted job names stays generated", () => {
  const dir = scratch(null, {
    ".github/workflows/ci.yml": OLD_GENERATED.replace(
      "    name: unit-tests",
      '    name: "unit-tests"',
    ),
  });
  assert.equal(checkLine(dir, "develop").code, 0);
});

test("the emitted header says to edit the file or delete it and run apply or update again", () => {
  const { text } = emitted(BASE);
  assert.ok(
    text.includes(
      "to change it, edit it, or delete it and run apply or update again.",
    ),
  );
  assert.ok(!text.includes("re-run apply/update"));
});

test("a flag given twice is a usage error with one line", () => {
  for (const args of [
    ["--repo", "a", "--repo", "b"],
    ["--check", "--check", "--branch", "x"],
    ["--check", "--branch", "a", "--branch", "b"],
  ]) {
    const dir = scratch(BASE);
    const res = run(args, dir);
    assert.equal(res.code, 1, args.join(" "));
    const out = (res.stdout + res.stderr).replace(/\n$/, "");
    assert.ok(out.startsWith("usage:") && !out.includes("\n"), out);
    assert.ok(!fs.existsSync(path.join(dir, ".github")));
  }
});

// A package-lock.json that git ignores is not committed, so `npm ci` would fail on CI.
function gitRepoWith(driver, ignore, track) {
  const dir = scratch(driver, { "package-lock.json": "{}\n" });
  const { git } = require("../../../tests/helpers/repo.js");
  git(dir, ["init", "-q", "--initial-branch=main"]);
  if (ignore)
    fs.writeFileSync(path.join(dir, ".gitignore"), "package-lock.json\n");
  if (track) git(dir, ["add", "-f", "package-lock.json"]);
  return dir;
}

test("a package-lock.json that git ignores counts as absent, and a tracked one counts as present", () => {
  const driver = { ...BASE, stack: "node" };
  const ignored = gitRepoWith(driver, true, false);
  assert.equal(emit(ignored).code, 0);
  assert.ok(readCi(ignored).includes("\n          npm install\n"));
  assert.ok(!readCi(ignored).includes("npm ci"));

  const tracked = gitRepoWith(driver, true, true);
  assert.equal(emit(tracked).code, 0);
  assert.ok(readCi(tracked).includes("run: npm ci"));

  const plain = gitRepoWith(driver, false, false);
  assert.equal(emit(plain).code, 0);
  assert.ok(readCi(plain).includes("run: npm ci"));
});

test(
  "with no git on the path the file on disk decides, and a folder that is no git repo uses the file",
  { skip: process.platform === "win32" },
  () => {
    const driver = { ...BASE, stack: "node" };
    const ignored = gitRepoWith(driver, true, false);
    const saved = process.env.PATH;
    process.env.PATH = "";
    try {
      assert.equal(emit(ignored).code, 0);
    } finally {
      process.env.PATH = saved;
    }
    assert.ok(readCi(ignored).includes("run: npm ci"));
  },
);

test(
  "a write failure prints on one line even when the repo path holds a newline",
  { skip: process.platform === "win32" },
  () => {
    const dir = path.join(temp("emit-nl-"), "re\npo");
    fs.mkdirSync(path.join(dir, ".milestone-config"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".milestone-config", "driver.json"),
      JSON.stringify(BASE),
    );
    fs.writeFileSync(path.join(dir, ".github"), "a file\n");
    const res = emit(dir);
    assert.equal(res.code, 2);
    assert.equal((res.stdout + res.stderr).trimEnd().split("\n").length, 1);
  },
);

test("a folder that is no git repo uses the package-lock.json on disk", () => {
  const dir = scratch(
    { ...BASE, stack: "node" },
    { "package-lock.json": "{}\n" },
  );
  assert.equal(emit(dir).code, 0);
  assert.ok(readCi(dir).includes("run: npm ci"));
  assert.ok(!readCi(dir).includes("npm install"));
});

const checkJobs = (jobs, on = ON_OK) => checked(frame({ on, jobs }));
const unitJob = (body) =>
  `jobs:\n  unit-tests:\n${body}  preflight:\n    name: preflight\n`;

test("a job's continue-on-error: false is no reason and every other value is, and a step's own key stays the consumer's", () => {
  const ok = checkJobs(
    unitJob("    name: unit-tests\n    continue-on-error: false\n"),
  );
  assert.deepEqual(ok.refused, []);
  assert.equal(ok.generated, true);
  const noted = checkJobs(
    unitJob(
      "    name: unit-tests\n    continue-on-error: false # kept on purpose\n",
    ),
  );
  assert.deepEqual(noted.refused, []);
  const step = checkJobs(
    unitJob(
      "    steps:\n      - run: x\n        continue-on-error: true\n    name: unit-tests\n",
    ),
  );
  assert.deepEqual(step.refused, []);
  for (const value of [
    "true",
    "'false'",
    '"false"',
    "False",
    "${{ github.event_name == 'push' }}",
    "",
  ]) {
    const got = checkJobs(unitJob(`    continue-on-error: ${value}\n`));
    assert.equal(got.generated, false, value);
    assert.ok(
      got.refused.includes("the job unit-tests has the key continue-on-error"),
      `${value}: ${got.refused}`,
    );
  }
  const preflight = checkJobs(
    "jobs:\n  unit-tests:\n    name: unit-tests\n  preflight:\n    continue-on-error: true\n",
  );
  assert.ok(
    preflight.refused.includes(
      "the job preflight has the key continue-on-error",
    ),
    String(preflight.refused),
  );
});

test("a job's strategy, uses, if or needs key is a reason with the value false too, because only continue-on-error: false is none", () => {
  for (const key of ["strategy", "uses", "if", "needs"]) {
    const got = checkJobs(unitJob(`    ${key}: false\n`));
    assert.equal(got.generated, false, key);
    assert.ok(
      got.refused.includes(`the job unit-tests has the key ${key}`),
      `${key}: ${got.refused}`,
    );
  }
});

test("a required job with a strategy, uses, if, needs or continue-on-error key of its own, or a value on its key's line, reads as not generated with its reason", () => {
  const rows = [
    [
      "strategy",
      unitJob("    strategy:\n      matrix:\n        node: [20]\n"),
      "the job unit-tests has the key strategy",
    ],
    [
      "uses",
      unitJob("    uses: ./.github/workflows/x.yml\n"),
      "the job unit-tests has the key uses",
    ],
    [
      "if",
      unitJob("    if: github.event_name == 'push'\n"),
      "the job unit-tests has the key if",
    ],
    [
      "a quoted key",
      unitJob('    "if": true\n'),
      "the job unit-tests has the key if",
    ],
    [
      "needs",
      unitJob(
        "    name: unit-tests\n    needs: [a, b]\n    env:\n      A: 1\n",
      ),
      "the job unit-tests has the key needs",
    ],
    [
      "needs on preflight",
      "jobs:\n  unit-tests:\n  preflight:\n    needs: unit-tests\n",
      "the job preflight has the key needs",
    ],
    [
      "continue-on-error",
      unitJob("    name: unit-tests\n    continue-on-error: true\n"),
      "the job unit-tests has the key continue-on-error",
    ],
    [
      "a value on the key's line",
      "jobs:\n  unit-tests: {name: Tests}\n  preflight:\n    name: preflight\n",
      "the job unit-tests has a value on its key's line",
    ],
    [
      "a value on the preflight key's line",
      "jobs:\n  unit-tests:\n    name: unit-tests\n  preflight: &p\n    name: preflight\n",
      "the job preflight has a value on its key's line",
    ],
    [
      "preflight strategy",
      "jobs:\n  unit-tests:\n  preflight:\n    strategy: {matrix: {os: [a]}}\n",
      "the job preflight has the key strategy",
    ],
  ];
  for (const [label, jobs, reason] of rows) {
    const got = checkJobs(jobs);
    assert.equal(got.generated, false, label);
    assert.ok(got.refused.includes(reason), `${label}: ${got.refused}`);
    const dir = scratch(null, {
      ".github/workflows/ci.yml": frame({ on: ON_OK, jobs }),
    });
    const res = checkLine(dir, "develop");
    assert.equal(res.code, 3, label);
    assert.ok(res.stdout.includes(reason), `${label}: ${res.stdout}`);
    assert.equal(lineCount(res.stdout), 1, label);
  }
});

test("a step's if and uses sit deeper and are never read, and a block list at the key's indent is read", () => {
  const steps = [
    "    steps:\n      - uses: actions/checkout@v7\n        if: always()\n      - name: x\n        uses: ./y\n",
    "    steps:\n    - uses: actions/checkout@v7\n      if: always()\n",
    "    runs-on: ubuntu-latest\n    steps:\n    - name: x\n      run: echo hi\n",
    "    name: unit-tests\n    env:\n      A: 1\n",
  ];
  for (const body of steps) {
    const got = checkJobs(unitJob(body));
    assert.deepEqual(got.refused, [], body);
    assert.equal(got.generated, true, body);
  }
});

test("a flow list or mapping closed at its key's own column is read, and a bracket closing nothing is not", () => {
  for (const body of [
    "    runs-on: [\n      self-hosted\n    ]\n    name: unit-tests\n",
    "    runs-on: [\n      self-hosted\n    ]\n",
    "    env: {\n      A: 1\n    }\n    name: unit-tests\n",
    "    name: unit-tests\n    runs-on: [\n      a,\n      b\n    ]\n    env: {\n      A: 1\n    }\n",
  ]) {
    const got = checkJobs(unitJob(body));
    assert.deepEqual(got.refused, [], body);
    assert.equal(got.generated, true, body);
  }
  for (const [body, text] of [
    ["    runs-on: x\n    ]\n", "]"],
    ["    runs-on: [a]\n    ]\n", "]"],
    ["    runs-on:\n    }\n", "}"],
    ["    runs-on: [\n      a\n    ]\n    ]\n", "]"],
  ]) {
    const got = checkJobs(unitJob(body));
    assert.equal(got.generated, false, body);
    assert.ok(
      got.refused.includes(
        `the job unit-tests holds ${text}, which cannot be read`,
      ),
      `${body}: ${got.refused}`,
    );
  }
});

test("a closer line with text after it is no end, and a line below a key that opened no flow adds no depth", () => {
  for (const [body, text] of [
    ["    runs-on: [\n      self-hosted\n    ] if: false\n", "] if: false"],
    ["    env: {\n      A: 1\n    } x: y\n", "} x: y"],
    ["    runs-on: [\n      a\n    ]#x\n", "]#x"],
    ["    runs-on: [\n      [a],\n    ]\n    ]\n", "]"],
    ["    runs-on: ubuntu\n      [\n    ]\n", "]"],
    ["    steps:\n      - run: echo [\n    ]\n", "]"],
    ["    env:\n      A: {\n    }\n", "}"],
  ]) {
    const got = checkJobs(unitJob(body));
    assert.equal(got.generated, false, body);
    assert.ok(
      got.refused.includes(
        `the job unit-tests holds ${text}, which cannot be read`,
      ),
      `${body}: ${got.refused}`,
    );
  }
  for (const body of [
    "    runs-on: [\n      a\n    ]]\n",
    "    runs-on: [\n      a\n    ] # done\n",
    "    runs-on: [\n      a\n    ],\n",
    "    runs-on: [\n      [a],\n      [b]\n    ]\n",
  ]) {
    const got = checkJobs(unitJob(body));
    assert.deepEqual(got.refused, [], body);
  }
  const on =
    "on:\n  pull_request:\n    branches: [\n      main\n    ] if: false\n";
  assert.equal(checked(frame({ on })).generated, false);
});

test("a job child line the reader cannot parse reads as not generated and the line is named", () => {
  const rows = [
    ["a ? key", unitJob("    ? if\n    : true\n"), "? if"],
    ["a merge key", unitJob("    <<: *defaults\n"), "<<: *defaults"],
    [
      "a dedent short of the first child",
      unitJob("      name: unit-tests\n    runs-on: x\n"),
      "runs-on: x",
    ],
    [
      "a deeper line under name",
      unitJob("    name: unit-tests\n      more\n"),
      "more",
    ],
    [
      "a dash line under a key with a value",
      unitJob("    runs-on: x\n    - y\n"),
      "- y",
    ],
  ];
  for (const [label, jobs, text] of rows) {
    const got = checkJobs(jobs);
    assert.equal(got.generated, false, label);
    assert.ok(
      got.refused.includes(
        `the job unit-tests holds ${text}, which cannot be read`,
      ),
      `${label}: ${got.refused}`,
    );
  }
});

const onWith = (branches, extra = "") =>
  `on:\n  pull_request:\n${branches}${extra}`;
const flow = (items) => `    branches: ${items}\n`;
const block = (lines) => `    branches:\n${lines}`;

test("pull_request content the reader cannot parse reads as not generated, and its reason is the exit 3 line", () => {
  const rows = [
    [
      "a plain item starting with &",
      onWith(flow("[&a develop]")),
      "pull_request holds &a develop, which cannot be read",
    ],
    [
      "a plain item starting with *",
      onWith(block("      - *x\n")),
      "pull_request holds *x, which cannot be read",
    ],
    [
      "a plain item starting with a backtick",
      onWith(flow("[`x]")),
      "pull_request holds `x, which cannot be read",
    ],
    [
      "a plain item with a colon and a space",
      onWith(block("      - a: b\n")),
      "pull_request holds a: b, which cannot be read",
    ],
    [
      "a plain item ending in a colon",
      onWith(block("      - a:\n")),
      "pull_request holds a:, which cannot be read",
    ],
    [
      "a double-quoted item with an escape of YAML's other than \\\\ and \\\"",
      onWith(flow('["a\\tb"]')),
      'pull_request holds "a\\tb", which cannot be read',
    ],
    [
      "a double-quoted glob escape",
      onWith(flow('["release\\+1"]')),
      'pull_request holds "release\\+1", which cannot be read',
    ],
    [
      "a block item with no text",
      onWith(block("      -\n      - develop\n")),
      "pull_request has a branches entry with no text",
    ],
    [
      "a flow item with no text between commas",
      onWith(flow("[develop, , main]")),
      "pull_request has a branches entry with no text",
    ],
    [
      "a flow item with no text before the first comma",
      onWith(flow("[, develop]")),
      "pull_request has a branches entry with no text",
    ],
    [
      "a branches value that is not a list",
      onWith(flow("develop")),
      "pull_request holds branches: develop, which cannot be read",
    ],
    [
      "a branches alias",
      onWith(flow("*main")),
      "pull_request holds branches: *main, which cannot be read",
    ],
    [
      "text after the closing bracket",
      onWith(flow("[develop] main")),
      "pull_request holds branches: [develop] main, which cannot be read",
    ],
    [
      "text after a quoted item",
      onWith(flow("['develop' main]")),
      "pull_request holds branches: ['develop' main], which cannot be read",
    ],
    [
      "an unclosed list",
      onWith(flow("[develop, main"), "    types: [opened]\n"),
      "pull_request holds branches: [develop, main, which cannot be read",
    ],
    [
      "an unclosed quote",
      onWith(flow("['develop, main]")),
      "pull_request holds branches: ['develop, main], which cannot be read",
    ],
    [
      "a deeper line that is no item",
      onWith(block("      - develop\n        more\n")),
      "pull_request holds more, which cannot be read",
    ],
    [
      "an uneven item",
      onWith(block("      - develop\n    - main\n")),
      "pull_request holds - main, which cannot be read",
    ],
    [
      "a ? key",
      onWith(flow("[develop]"), "    ? paths\n    : [x]\n"),
      "pull_request holds ? paths, which cannot be read",
    ],
    [
      "a merge key",
      onWith(flow("[develop]"), "    <<: *x\n"),
      "pull_request holds <<: *x, which cannot be read",
    ],
    [
      "a dash line under a key with a value",
      onWith(flow("[develop]"), "    - x\n"),
      "pull_request holds - x, which cannot be read",
    ],
  ];
  for (const [label, on, reason] of rows) {
    const text = frame({ on });
    const got = checked(text);
    assert.equal(got.generated, false, label);
    assert.ok(got.refused.includes(reason), `${label}: ${got.refused}`);
    const dir = scratch(null, { ".github/workflows/ci.yml": text });
    const res = checkLine(dir, "develop");
    assert.equal(res.code, 3, label);
    assert.ok(res.stdout.includes(reason), `${label}: ${res.stdout}`);
    assert.equal(lineCount(res.stdout), 1, label);
  }
});

test("an item the reader cannot read names no branch", () => {
  const read = (on) => scanWorkflow(frame({ on })).branches;
  assert.deepEqual(read(onWith(flow("[&a develop, main]"))), ["main"]);
  assert.deepEqual(read(onWith(block("      - *x\n      - main\n"))), ["main"]);
  assert.deepEqual(read(onWith(flow('["a\\tb", main]'))), ["main"]);
});

test("every form the emitter and the older generator write, and the plain forms of a hand-written file, stay readable", () => {
  const ok = [
    flow("[develop, main]"),
    flow("['develop', 'main']"),
    flow('["develop", "main"]'),
    flow("[develop, main,]"),
    flow("[]"),
    flow("[ ]"),
    flow("[develop,\n      main]"),
    flow("['a, b]', c] # kept"),
    flow("['it''s']"),
    flow("['feature\\+x', 'a\\!b']"),
    flow('["a\\\\+b", "q\\"r", "back\\\\\\\\slash"]'),
    flow("[feature/x, release-1.0, v1.*, '**', 'a b']"),
    block("      - develop\n      - 'main' # kept\n"),
    block('    - develop\n    - "main"\n'),
    block("      - develop\n    paths: [a]\n"),
    block(""),
    "    branches:\n",
  ];
  for (const branches of ok) {
    const got = scanWorkflow(frame({ on: onWith(branches) }));
    assert.deepEqual(got.unreadable, [], branches);
  }
  assert.deepEqual(scanWorkflow(frame({ on: ON_OK })).jobReasons, []);
});

test("the older generator's files and every stack's emitted file give no job or pull_request reason", () => {
  assert.deepEqual(scanWorkflow(OLD_GENERATED).jobReasons, []);
  assert.deepEqual(scanWorkflow(OLD_GENERATED).unreadable, []);
  for (const stack of [
    "node",
    "python",
    "dotnet",
    "maui",
    "rust",
    "plugin",
    "none",
  ]) {
    const { text } = emitted({ ...BASE, stack, stackVersionFile: ".v" });
    const got = scanWorkflow(text);
    assert.deepEqual(got.jobReasons, [], stack);
    assert.deepEqual(got.unreadable, [], stack);
  }
});

const NO_NL = {
  skip:
    process.platform === "win32" &&
    "a Windows folder name cannot hold a newline",
};
const nlFolder = () => path.join(temp("emit-nl-"), "re\npo");

function nlScratch(driver, files = {}) {
  const repo = nlFolder();
  fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
  fs.writeFileSync(
    path.join(repo, ".milestone-config", "driver.json"),
    typeof driver === "string" ? driver : JSON.stringify(driver, null, 2),
  );
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(repo, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return repo;
}

const oneLineOf = (text) => {
  assert.equal(text.split("\n").length, 2, JSON.stringify(text));
  assert.ok(text.includes("re po"), text);
};

test(
  "a driver.json that cannot be read prints one stderr line when the repo path holds a newline",
  NO_NL,
  () => {
    const repo = nlFolder();
    fs.mkdirSync(repo);
    const res = run(["--repo", repo]);
    assert.equal(res.code, 1);
    oneLineOf(res.stderr);
  },
);

test(
  "a control character in a driver key prints one stderr line when the repo path holds a newline",
  NO_NL,
  () => {
    const repo = nlScratch({ ...BASE, unitTestCmd: "npm\ntest" });
    const res = run(["--repo", repo]);
    assert.equal(res.code, 1);
    oneLineOf(res.stderr);
  },
);

test(
  "each unset key prints its own stderr line when the repo path holds a newline",
  NO_NL,
  () => {
    const repo = nlScratch({ protectedBranch: "main" });
    const res = run(["--repo", repo]);
    assert.equal(res.code, 4);
    const lines = res.stderr.split("\n");
    assert.equal(lines.length, 4, JSON.stringify(res.stderr));
    assert.equal(lines[3], "");
    for (const line of lines.slice(0, 3)) {
      assert.ok(line.startsWith("\u{1F534} "), line);
      assert.ok(line.includes("re po"), line);
    }
  },
);

test(
  "a written, matching and differing ci.yml each print one line when the repo path holds a newline",
  NO_NL,
  () => {
    const repo = nlScratch(BASE);
    const wrote = run(["--repo", repo]);
    assert.equal(wrote.code, 0, wrote.stderr);
    oneLineOf(wrote.stdout);
    const again = run(["--repo", repo]);
    assert.equal(again.code, 0);
    oneLineOf(again.stdout);
    fs.appendFileSync(
      path.join(repo, ".github", "workflows", "ci.yml"),
      "# x\n",
    );
    const differs = run(["--repo", repo]);
    assert.equal(differs.code, 3);
    oneLineOf(differs.stderr);
    const check = run(["--check", "--branch", "develop", "--repo", repo]);
    oneLineOf(check.stdout);
  },
);

test(
  "a repo path that holds a newline prints one line for --check with no file",
  NO_NL,
  () => {
    const repo = nlFolder();
    fs.mkdirSync(repo);
    const res = run(["--check", "--branch", "develop", "--repo", repo]);
    assert.equal(res.code, 3);
    oneLineOf(res.stdout);
  },
);

test("a key standing twice under on, jobs, a required job, pull_request or branches reads as not generated with its reason", () => {
  const generated = emitted(BASE).text;
  const ON_BRANCH = "on:\n  pull_request:\n    branches: [develop]\n";
  const JOBS = "jobs:\n  unit-tests:\n  preflight:\n";
  const rows = [
    [
      "a second preflight job with if: false",
      generated + "\n  preflight:\n    runs-on: ubuntu-latest\n    if: false\n",
      "the key preflight stands twice under jobs",
    ],
    [
      "a second unit-tests job",
      generated + "\n  unit-tests:\n    runs-on: ubuntu-latest\n",
      "the key unit-tests stands twice under jobs",
    ],
    [
      "a second quoted preflight job",
      frame({ on: ON_BRANCH, jobs: `${JOBS}  "preflight":\n    if: false\n` }),
      "the key preflight stands twice under jobs",
    ],
    [
      "a second jobs key",
      frame({ on: ON_BRANCH, jobs: `${JOBS}jobs:\n  other:\n` }),
      "the key jobs stands twice at the top level",
    ],
    [
      "a second on key",
      frame({ on: `${ON_BRANCH}on:\n  push:\n`, jobs: JOBS }),
      "the key on stands twice at the top level",
    ],
    [
      "a second pull_request key",
      frame({
        on: `${ON_BRANCH}  pull_request:\n    branches: [other]\n`,
        jobs: JOBS,
      }),
      "the key pull_request stands twice under on",
    ],
    [
      "a second branches key",
      frame({
        on: `${ON_BRANCH}    branches: [other]\n`,
        jobs: JOBS,
      }),
      "the key branches stands twice under pull_request",
    ],
  ];
  for (const [label, text, reason] of rows) {
    const got = checked(text);
    assert.equal(got.generated, false, label);
    assert.ok(got.refused.includes(reason), `${label}: ${got.refused}`);
    const dir = scratch(null, { ".github/workflows/ci.yml": text });
    const res = checkLine(dir, "develop");
    assert.equal(res.code, 3, label);
    assert.ok(res.stdout.includes(reason), `${label}: ${res.stdout}`);
    assert.equal(lineCount(res.stdout), 1, label);
  }
});

test("the same key under two different parents is not a repeat", () => {
  const on =
    "on:\n  push:\n    branches: [main]\n  pull_request:\n    branches: [develop]\n";
  const jobs =
    "jobs:\n  unit-tests:\n    name: unit-tests\n    steps:\n      - name: a\n      - name: b\n  preflight:\n    name: preflight\n    steps:\n      - name: a\n";
  const got = checked(frame({ on, jobs }));
  assert.deepEqual(got.refused, []);
  assert.equal(got.generated, true);
});
