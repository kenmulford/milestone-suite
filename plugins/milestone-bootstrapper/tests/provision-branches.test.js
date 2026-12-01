"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("../../../tests/helpers/temp.js");
const {
  createGhStub,
  skip,
  assertOneFailure,
} = require("../../../tests/helpers/gh.js");
const { Failure } = require("../scripts/consumer.js");
const { readBranches } = require("../scripts/provision-branches.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "provision-branches.js");

const SLUG = "acme/widgets";
const DEFAULT = "trunk";
const DRIVER = { integrationBranch: "develop", protectedBranch: "main" };
const REFS = `repos/${SLUG}/git/refs`;

const AUTH_OK = { match: ["auth", "status"] };
const URL_OK = `https://github.com/${SLUG}`;
const view = (defaultBranchRef, url = URL_OK) => ({
  match: ["repo", "view"],
  stdout: JSON.stringify({ nameWithOwner: SLUG, url, defaultBranchRef }),
});
const HOST = "--hostname";
const VIEW_OK = view({ name: DEFAULT });
const refPath = (branch) => `repos/${SLUG}/git/ref/heads/${branch}`;
const present = (branch, sha) => ({
  match: ["api", refPath(branch)],
  stdout: JSON.stringify({ ref: `refs/heads/${branch}`, object: { sha } }),
});
const failing = (branch, status, stderr) => ({
  match: ["api", refPath(branch)],
  status,
  stderr,
});
const absent = (branch) => failing(branch, 1, "gh: Not Found (HTTP 404)\n");
const CREATE_OK = { match: ["api", REFS], stdout: "{}" };

function setup(t, table, driver = DRIVER) {
  const stub = createGhStub(table);
  const repo = makeTemp("prov-branches-repo-");
  t.after(() => {
    stub.dispose();
    fs.rmSync(repo, { recursive: true, force: true });
  });
  if (driver !== null)
    writeDriver(
      repo,
      typeof driver === "string" ? driver : JSON.stringify(driver),
    );
  return { stub, repo };
}

function writeDriver(repo, text) {
  fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".milestone-config", "driver.json"), text);
}

function run(stub, args, opts) {
  return stub.run(process.execPath, [SCRIPT, ...args], opts);
}

const writes = (stub) =>
  stub.argv().filter((a) => a[0] === "api" && a[1] === REFS);
const createArgv = (branch, sha) => [
  "api",
  REFS,
  "-f",
  `ref=refs/heads/${branch}`,
  "-f",
  `sha=${sha}`,
  HOST,
  "github.com",
];

function assertCreateOnly(stub) {
  stub.assertNoForce();
  for (const call of stub.argv()) {
    assert.ok(!call.includes("--default-branch"), JSON.stringify(call));
    assert.ok(!call.includes("DELETE"), JSON.stringify(call));
    assert.ok(
      !(call[0] === "repo" && call[1] === "edit"),
      JSON.stringify(call),
    );
  }
}

test(
  "both branches present: 0 writes and the default branch is not read",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      present("main", "m1"),
      present("develop", "d1"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(writes(stub).length, 0);
    assert.equal(out.stdout, "branches: 0 created, 2 present\n");
    assert.equal(stub.argv().length, 4);
    assertCreateOnly(stub);
  },
);

test(
  "protected branch missing: created from the default head, then integration from it",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      absent("main"),
      absent("develop"),
      present(DEFAULT, "t1"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(writes(stub), [
      createArgv("main", "t1"),
      createArgv("develop", "t1"),
    ]);
    assert.equal(
      out.stdout,
      "created branch main\ncreated branch develop\nbranches: 2 created, 0 present\n",
    );
    assertCreateOnly(stub);
  },
);

test(
  "integration missing with the protected branch present: created from the protected head",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      present("main", "m1"),
      absent("develop"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(writes(stub), [createArgv("develop", "m1")]);
    assert.equal(
      out.stdout,
      "created branch develop\nbranches: 1 created, 1 present\n",
    );
  },
);

test("a second run after the first makes 0 writes", { skip }, (t) => {
  const first = setup(t, [
    AUTH_OK,
    VIEW_OK,
    absent("main"),
    absent("develop"),
    present(DEFAULT, "t1"),
    CREATE_OK,
  ]);
  assert.equal(run(first.stub, ["--repo", first.repo]).status, 0);
  assert.equal(writes(first.stub).length, 2);
  const second = setup(t, [
    AUTH_OK,
    VIEW_OK,
    present("main", "t1"),
    present("develop", "t1"),
    CREATE_OK,
  ]);
  const out = run(second.stub, ["--repo", second.repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(writes(second.stub).length, 0);
  assert.equal(out.stdout, "branches: 0 created, 2 present\n");
});

test("one name for both keys is created once", { skip }, (t) => {
  const { stub, repo } = setup(
    t,
    [AUTH_OK, VIEW_OK, absent("main"), present(DEFAULT, "t1"), CREATE_OK],
    { integrationBranch: "main", protectedBranch: "main" },
  );
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(writes(stub), [createArgv("main", "t1")]);
  assert.equal(
    out.stdout,
    "created branch main\nbranches: 1 created, 0 present\n",
  );
});

test("--repo defaults to the working folder", { skip }, (t) => {
  const { stub, repo } = setup(t, [
    AUTH_OK,
    VIEW_OK,
    present("main", "m1"),
    present("develop", "d1"),
  ]);
  const out = run(stub, [], { cwd: repo });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "branches: 0 created, 2 present\n");
});

test(
  "a branch name holding / keeps its slash in the ref read and the create",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        absent("release/1.0"),
        present("develop", "d1"),
        present(DEFAULT, "t1"),
        CREATE_OK,
      ],
      { integrationBranch: "develop", protectedBranch: "release/1.0" },
    );
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(writes(stub), [createArgv("release/1.0", "t1")]);
    assert.ok(
      stub
        .argv()
        .some((a) => a[1] === `repos/${SLUG}/git/ref/heads/release/1.0`),
    );
  },
);

test(
  "a create failing on the protected branch names it and lists none created",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      absent("main"),
      absent("develop"),
      present(DEFAULT, "t1"),
      {
        match: ["api", REFS],
        status: 1,
        stderr: "gh: Validation Failed (HTTP 422)\n",
      },
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /main.*created this run: none/);
    assert.equal(writes(stub).length, 1);
    assert.ok(!out.stdout.includes("branches:"));
    assertCreateOnly(stub);
  },
);

test(
  "a create failing on the integration branch names it and lists the protected branch",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      absent("main"),
      absent("develop"),
      present(DEFAULT, "t1"),
      {
        match: ["api", REFS, "-f", "ref=refs/heads/develop"],
        status: 1,
        stderr: "gh: Validation Failed (HTTP 422)\n",
      },
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /develop.*created this run: main$/);
    assert.equal(out.stdout, "created branch main\n");
  },
);

for (const [name, ref] of [
  ["defaultBranchRef null", null],
  ["an empty default branch name", { name: "" }],
  ["a default branch ref with no name", {}],
]) {
  test(
    `${name} is an empty repo: one 🔴 line naming the initial commit, 0 writes`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [AUTH_OK, view(ref), CREATE_OK]);
      const out = run(stub, ["--repo", repo]);
      assertOneFailure(out, /initial commit/);
      assert.equal(writes(stub).length, 0);
      assert.equal(out.stdout, "");
      assert.deepEqual(stub.argv(), [
        ["auth", "status"],
        ["repo", "view", "--json", "nameWithOwner,url,defaultBranchRef"],
      ]);
    },
  );
}

test(
  "the default branch ref read failing with HTTP 409 is an empty repo with 0 writes",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      absent("main"),
      absent("develop"),
      failing(DEFAULT, 1, "gh: Git Repository is empty. (HTTP 409)\n"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /initial commit/);
    assert.equal(writes(stub).length, 0);
  },
);

test(
  "a ref read failing with HTTP 500 exits 1 naming the read with 0 writes, even after an absent branch",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      absent("main"),
      failing("develop", 1, "gh: Server Error (HTTP 500)\n"),
      present(DEFAULT, "t1"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /ref read.*develop.*HTTP 500/);
    assert.equal(writes(stub).length, 0);
    assertCreateOnly(stub);
  },
);

test(
  "a branch ref read failing with HTTP 409 is a failure, not an empty repo",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      failing("main", 1, "gh: Conflict (HTTP 409)\n"),
      absent("develop"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /ref read.*main.*HTTP 409/);
    assert.doesNotMatch(out.stderr, /initial commit/);
    assert.equal(writes(stub).length, 0);
  },
);

test(
  "a failing gh repo view exits 1 naming the call with 0 writes",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      {
        match: ["repo", "view"],
        status: 1,
        stderr: "gh: Not Found (HTTP 404)\n",
      },
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /gh repo view failed/);
    assert.deepEqual(stub.argv().length, 2);
  },
);

for (const [name, stdout] of [
  ["invalid JSON", "nope"],
  ["an array", "[]"],
  ["no nameWithOwner", '{"defaultBranchRef":{"name":"trunk"}}'],
]) {
  test(`gh repo view printing ${name} exits 1 with 0 writes`, { skip }, (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      { match: ["repo", "view"], stdout },
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /gh repo view/);
    assert.equal(writes(stub).length, 0);
  });
}

test(
  "a ref read printing no object sha exits 1 with 0 writes",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      AUTH_OK,
      VIEW_OK,
      { match: ["api", refPath("main")], stdout: "{}" },
      absent("develop"),
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /ref read.*main/);
    assert.equal(writes(stub).length, 0);
  },
);

test("driver.json with a BOM and CRLF is read", { skip }, (t) => {
  const text = JSON.stringify(DRIVER, null, 2).replace(/\n/g, "\r\n");
  const { stub, repo } = setup(
    t,
    [AUTH_OK, VIEW_OK, present("main", "m1"), present("develop", "d1")],
    `\uFEFF${text}`,
  );
  const out = run(stub, ["--repo", repo]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "branches: 0 created, 2 present\n");
});

for (const [name, driver, pattern] of [
  ["a missing driver.json", null, /driver\.json/],
  ["invalid JSON", "{", /driver\.json/],
  ["a JSON array", "[]", /driver\.json/],
  [
    "an absent integrationBranch",
    { protectedBranch: "main" },
    /integrationBranch/,
  ],
  [
    "an empty protectedBranch",
    { integrationBranch: "develop", protectedBranch: "" },
    /protectedBranch/,
  ],
  [
    "a null protectedBranch",
    { integrationBranch: "develop", protectedBranch: null },
    /protectedBranch/,
  ],
  [
    "an integrationBranch of 42",
    { integrationBranch: 42, protectedBranch: "main" },
    /integrationBranch/,
  ],
]) {
  test(
    `${name} exits 1 naming the file or key with 0 gh calls`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK, CREATE_OK], driver);
      const out = run(stub, ["--repo", repo]);
      assertOneFailure(out, pattern);
      assert.deepEqual(stub.argv(), []);
    },
  );
}

for (const args of [
  ["--bogus"],
  ["--repo"],
  ["extra"],
  ["--repo", "a", "--bogus"],
  ["--repo", "a", "--repo", "b"],
  ["--repo", ""],
  ["--repo", "--bogus"],
  ["--repo", "--repo", "a"],
]) {
  test(
    `arguments ${JSON.stringify(args)} exit 1 with 0 gh calls`,
    { skip },
    (t) => {
      const { stub } = setup(t, [AUTH_OK, VIEW_OK, CREATE_OK]);
      const out = run(stub, args);
      assertOneFailure(out, /./);
      assert.deepEqual(stub.argv(), []);
    },
  );
}

const INVALID_NAMES = [
  "a b",
  "a\ud800b",
  " a",
  "a..b",
  "a@{b",
  "a\u0001b",
  "a\u007fb",
  "a~b",
  "a^b",
  "a:b",
  "a?b",
  "a*b",
  "a[b",
  "a\\b",
  "/a",
  "a/",
  "a//b",
  ".a",
  "a/.b",
  "a.lock",
  "a/b.lock/c",
  "a.",
  "@",
  "-a",
];
for (const name of INVALID_NAMES) {
  for (const key of ["integrationBranch", "protectedBranch"]) {
    test(
      name === INVALID_NAMES[0]
        ? `${key} ${JSON.stringify(name)} is refused before any gh call`
        : `readBranches refuses ${key} ${JSON.stringify(name)}`,
      { skip },
      (t) => {
        const driver = { ...DRIVER, [key]: name };
        const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK], driver);
        // readBranches never calls gh, so the direct call proves the refusal; the first name of each key also runs the script for the exit code, the one 🔴 line and the gh call count.
        assert.throws(
          () => readBranches(repo),
          (err) => err instanceof Failure && new RegExp(key).test(err.message),
        );
        if (name !== INVALID_NAMES[0]) return;
        const out = run(stub, ["--repo", repo]);
        assertOneFailure(out, new RegExp(key));
        assert.deepEqual(stub.argv(), []);
      },
    );
  }
}

test(
  "names git accepts, such as release/1.0, a@b and v1.2.3, are read",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        present("release/1.0", "a"),
        { ...present("a@b", "b"), match: ["api", refPath("a%40b")] },
        present("v1.2.3", "c"),
      ],
      { integrationBranch: "release/1.0", protectedBranch: "a@b" },
    );
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(writes(stub), []);
    writeDriver(
      repo,
      JSON.stringify({ integrationBranch: "v1.2.3", protectedBranch: "a@b" }),
    );
    assert.equal(run(stub, ["--repo", repo]).status, 0);
  },
);

for (const [name, body] of [
  ["another ref", { ref: "refs/heads/main/extra", object: { sha: "a" } }],
  ["a ref of another kind", { ref: "refs/tags/main", object: { sha: "a" } }],
  ["no ref", { object: { sha: "a" } }],
  ["a list of refs", [{ ref: "refs/heads/main", object: { sha: "a" } }]],
]) {
  test(
    `a ref read answering with ${name} is a failure with 0 writes`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [
        AUTH_OK,
        VIEW_OK,
        { match: ["api", refPath("main")], stdout: JSON.stringify(body) },
        present("develop", "b"),
        CREATE_OK,
      ]);
      const out = run(stub, ["--repo", repo]);
      assertOneFailure(out, /ref read.*main/);
      assert.deepEqual(writes(stub), []);
    },
  );
}

test(
  "a signed-out gh prints one gh auth login line, writes nothing and exits 0",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      {
        match: ["auth", "status"],
        status: 1,
        stderr: "You are not logged in\n",
      },
      { match: ["repo", "view", "--json", "nameWithOwner"], status: 1 },
      VIEW_OK,
      CREATE_OK,
    ]);
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0);
    const lines = out.stdout.split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].startsWith("🔴 ") && lines[0].includes("gh auth login"));
    assert.equal(out.stderr, "");
    assert.deepEqual(stub.argv(), [
      ["auth", "status"],
      ["repo", "view", "--json", "nameWithOwner"],
    ]);
  },
);

test(
  "a gh auth status that fails but a gh repo view that works runs the step",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [
      { match: ["auth", "status"], status: 1, stderr: "no host\n" },
      { match: ["repo", "view", "--json", "nameWithOwner"], stdout: "{}" },
      VIEW_OK,
      present("main", "m1"),
      present("develop", "d1"),
    ]);
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "branches: 0 created, 2 present\n");
  },
);

for (const [name, url, host] of [
  ["an enterprise url", "https://ghe.example.com/o/r", "ghe.example.com"],
  [
    "a url with a port",
    "https://ghe.example.com:8443/o/r",
    "ghe.example.com:8443",
  ],
]) {
  test(
    `every gh api call ends with --hostname <host> for ${name}`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [
        AUTH_OK,
        view({ name: DEFAULT }, url),
        absent("main"),
        absent("develop"),
        present(DEFAULT, "t1"),
        CREATE_OK,
      ]);
      const out = run(stub, ["--repo", repo]);
      assert.equal(out.status, 0, out.stderr);
      const api = stub.argv().filter((a) => a[0] === "api");
      assert.equal(api.length, 5);
      for (const argv of api) assert.deepEqual(argv.slice(-2), [HOST, host]);
      assert.equal(writes(stub).length, 2);
    },
  );
}

for (const [name, stdout] of [
  [
    "no url",
    JSON.stringify({
      nameWithOwner: SLUG,
      defaultBranchRef: { name: DEFAULT },
    }),
  ],
  [
    "a url that is not one",
    JSON.stringify({
      nameWithOwner: SLUG,
      url: "nope",
      defaultBranchRef: { name: DEFAULT },
    }),
  ],
  [
    "a url of a number",
    JSON.stringify({
      nameWithOwner: SLUG,
      url: 7,
      defaultBranchRef: { name: DEFAULT },
    }),
  ],
]) {
  test(
    `gh repo view printing ${name} exits 1 naming the call with 0 api calls`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [
        AUTH_OK,
        { match: ["repo", "view"], stdout },
        present("main", "m1"),
        CREATE_OK,
      ]);
      const out = run(stub, ["--repo", repo]);
      assertOneFailure(out, /^🔴 gh repo view did not print a usable url$/);
      assert.ok(stub.argv().every((a) => a[0] !== "api"));
    },
  );
}

test("a gh stderr of several lines is printed as one line", { skip }, (t) => {
  const { stub, repo } = setup(t, [
    AUTH_OK,
    VIEW_OK,
    failing("main", 1, "first\nsecond\n\nthird (HTTP 500)\n"),
    absent("develop"),
  ]);
  const out = run(stub, ["--repo", repo]);
  assertOneFailure(out, /first second third \(HTTP 500\)$/);
});

test(
  "a branch name holding # and % is percent-encoded in the ref read and stays raw in the create",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        {
          match: ["api", refPath("feat/a%23b%25c")],
          status: 1,
          stderr: "gh: Not Found (HTTP 404)\n",
        },
        present("develop", "d1"),
        present(DEFAULT, "t1"),
        CREATE_OK,
      ],
      { integrationBranch: "develop", protectedBranch: "feat/a#b%c" },
    );
    const out = run(stub, ["--repo", repo]);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(
      stub
        .argv()
        .some((a) => a[1] === `repos/${SLUG}/git/ref/heads/feat/a%23b%25c`),
    );
    assert.deepEqual(writes(stub), [createArgv("feat/a#b%c", "t1")]);
  },
);

test(
  "a driver.json that is not UTF-8 exits 1 naming it with 0 gh calls",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK], null);
    writeDriver(repo, Buffer.from([0x7b, 0xff, 0x7d]));
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /^🔴 .*driver\.json is not UTF-8$/);
    assert.deepEqual(stub.argv(), []);
  },
);

test(
  "a driver.json with invalid JSON quotes none of its content",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK], 'hunter2 {"x":');
    const out = run(stub, ["--repo", repo]);
    assertOneFailure(out, /driver\.json is not valid JSON$/);
    assert.doesNotMatch(out.stderr, /hunter2/);
  },
);

test(
  "a PATH with no gh prints one gh auth login line and exits 0",
  { skip },
  (t) => {
    const empty = makeTemp("prov-branches-nopath-");
    const repo = makeTemp("prov-branches-repo-");
    t.after(() => {
      fs.rmSync(empty, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    });
    writeDriver(repo, JSON.stringify(DRIVER));
    const out = spawnSync(process.execPath, [SCRIPT, "--repo", repo], {
      encoding: "utf8",
      env: { PATH: empty },
    });
    assert.equal(out.status, 0, out.stderr);
    const lines = out.stdout.split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].startsWith("🔴 ") && lines[0].includes("gh auth login"));
    assert.equal(out.stderr, "");
  },
);

test("a spawn error other than ENOENT is a failure", { skip }, (t) => {
  const dir = makeTemp("prov-branches-noexec-");
  const repo = makeTemp("prov-branches-repo-");
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  });
  writeDriver(repo, JSON.stringify(DRIVER));
  fs.writeFileSync(path.join(dir, "gh"), "#!/bin/sh\n", { mode: 0o644 });
  const out = spawnSync(process.execPath, [SCRIPT, "--repo", repo], {
    encoding: "utf8",
    env: { PATH: dir },
  });
  assertOneFailure(out, /^🔴 gh auth status could not start/);
  assert.equal(out.stdout, "");
});
