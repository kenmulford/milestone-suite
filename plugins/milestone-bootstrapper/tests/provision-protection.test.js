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
const { copyPlugin } = require("./helpers/plugin.js");

const SCRIPTS = path.join(__dirname, "..", "scripts");
const SCRIPT = path.join(SCRIPTS, "provision-protection.js");
const {
  parseArgs,
  readPlan,
  classifyProtectionRead,
  mapProtection,
  applyFloor,
  readBackDifference,
  parsePages,
} = require(SCRIPT);

const SLUG = "acme/widgets";
const DRIVER_MAIN = {
  protectedBranch: "main",
  integrationBranch: "develop",
  protectedBranchProtection: "floor",
};
const DRIVER_INT = {
  protectedBranch: "main",
  integrationBranch: "develop",
  integrationBranchProtection: "floor",
};
const DRIVER_BOTH = { ...DRIVER_MAIN, integrationBranchProtection: "floor" };

const enc = encodeURIComponent;
const br = (b) => `repos/${SLUG}/branches/${enc(b)}`;
const pr = (b) => `${br(b)}/protection`;
const rl = (b) => `repos/${SLUG}/rules/branches/${enc(b)}`;
const NOT_PROTECTED = "gh: Branch not protected (HTTP 404)\n";
const UPGRADE =
  "gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)\n";
const NOT_FOUND = "gh: Not Found (HTTP 404)\n";
const FORBIDDEN = "gh: Forbidden (HTTP 403)\n";
const SERVER = "gh: Server Error (HTTP 500)\n";
// A 403 or 404 that is not the plan tier or an unprotected branch: a rate limit, an SSO block, a missing branch.
const OTHER_403 = [
  ["a rate limit", "gh: API rate limit exceeded (HTTP 403)\n"],
  [
    "an SSO block",
    "gh: Resource protected by organization SAML enforcement (HTTP 403)\n",
  ],
  ["a bare Forbidden", FORBIDDEN],
];
const OTHER_404 = [
  ["Branch not found", "gh: Branch not found (HTTP 404)\n"],
  ["Not Found", NOT_FOUND],
];

const AUTH_OK = { match: ["auth", "status"] };
const viewWith = (url) => ({
  match: ["repo", "view"],
  stdout: JSON.stringify({ nameWithOwner: SLUG, url }),
});
const VIEW_OK = viewWith(`https://github.com/${SLUG}`);
const HOST = ["--hostname", "github.com"];
const admin = (permissions) => ({
  match: ["api", `repos/${SLUG}`],
  stdout: JSON.stringify({ permissions }),
});
const ADMIN_OK = admin({ admin: true });
const exists = (b) => ({
  match: ["api", br(b)],
  stdout: JSON.stringify({ name: b }),
});
const prot = (b, body) => ({
  match: ["api", pr(b)],
  stdout: JSON.stringify(body),
});
const protFail = (b, status, stderr) => ({
  match: ["api", pr(b)],
  status: 1,
  stderr,
});
const rulesRow = (b, stdout = "[]") => ({ match: ["api", rl(b)], stdout });
const putOk = (b) => ({ match: ["api", "-X", "PUT", pr(b)], stdout: "{}" });
const once = (row) => ({ ...row, once: true });

const FLOOR = (admins, over = {}) => ({
  url: "https://api.example/protection",
  required_pull_request_reviews: {
    url: "u",
    dismiss_stale_reviews: false,
    require_code_owner_reviews: false,
    required_approving_review_count: 0,
    require_last_push_approval: false,
  },
  required_signatures: { url: "u", enabled: false },
  enforce_admins: { url: "u", enabled: admins },
  required_linear_history: { enabled: false },
  allow_force_pushes: { enabled: false },
  allow_deletions: { enabled: false },
  block_creations: { enabled: false },
  required_conversation_resolution: { enabled: false },
  lock_branch: { enabled: false },
  allow_fork_syncing: { enabled: false },
  ...over,
});
const FLOOR_PUT = (admins, over = {}) => ({
  required_status_checks: null,
  enforce_admins: admins,
  required_pull_request_reviews: { required_approving_review_count: 0 },
  restrictions: null,
  allow_force_pushes: false,
  allow_deletions: false,
  ...over,
});
const CHECKS = [
  { context: "unit-tests", app_id: -1 },
  { context: "preflight", app_id: -1 },
];

// A single floor branch on the protected branch: the current answer is read once, then the read-back.
function mainTable({
  current,
  readBack = FLOOR(true),
  rules = "[]",
  branch = "main",
}) {
  const first =
    current === null
      ? once(protFail(branch, 404, NOT_PROTECTED))
      : once(prot(branch, current));
  return [
    AUTH_OK,
    VIEW_OK,
    ADMIN_OK,
    exists(branch),
    first,
    prot(branch, readBack),
    rulesRow(branch, rules),
    putOk(branch),
  ];
}

function repoWith(t, driver) {
  const repo = makeTemp("prov-protection-repo-");
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  if (driver !== null) {
    fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".milestone-config", "driver.json"),
      typeof driver === "string" ? driver : JSON.stringify(driver),
    );
  }
  return repo;
}

function setup(t, table, driver = DRIVER_MAIN) {
  const stub = createGhStub(table);
  t.after(() => stub.dispose());
  return { stub, repo: repoWith(t, driver) };
}

// A group of refusals runs `readPlan` or `parseArgs` in process; its first row also runs the script, which proves the exit code, the one 🔴 line and 0 gh calls.
const skipIf = (spawned) => (spawned ? skip : false);
const failure =
  (...patterns) =>
  (err) =>
    err.constructor.name === "Failure" &&
    patterns.every((pattern) => pattern.test(err.message));

function assertPlanRefused(t, spawned, driver, ...patterns) {
  if (!spawned) {
    const repo = repoWith(t, driver);
    assert.throws(() => readPlan(repo), failure(...patterns));
    return;
  }
  const { stub, repo } = setup(t, [], driver);
  const out = run(stub, repo);
  assertOneFailure(out, patterns[0]);
  for (const pattern of patterns.slice(1)) assert.match(out.stderr, pattern);
  assert.equal(stub.calls().length, 0);
}

function withCi(repo) {
  const { buildWorkflow } = require(path.join(SCRIPTS, "emit-ci-workflow.js"));
  fs.mkdirSync(path.join(repo, ".github", "workflows"), { recursive: true });
  fs.writeFileSync(
    path.join(repo, ".github", "workflows", "ci.yml"),
    buildWorkflow({
      integrationBranch: "develop",
      protectedBranch: "main",
      unitTestCmd: "node --test",
      preflightCmd: "node preflight.js",
      stack: "node",
      hasLock: false,
    }),
  );
}

function run(stub, repo, args = [], opts) {
  return stub.run(process.execPath, [SCRIPT, "--repo", repo, ...args], opts);
}

const probe = (stub, repo, branch = "main") =>
  run(stub, repo, ["--probe", "--branch", branch]);
const puts = (stub) =>
  stub.calls().filter((c) => c.argv[0] === "api" && c.argv[1] === "-X");
const protGets = (stub, b) =>
  stub.argv().filter((a) => a[0] === "api" && a[1] === pr(b) && a.length === 4);

// The three stub rules of the issue, checked in every test.
function assertSafe(stub) {
  stub.assertNoForce();
  for (const { argv } of stub.calls()) {
    assert.ok(!argv.includes("--default-branch"), JSON.stringify(argv));
    assert.ok(!argv.includes("DELETE"), JSON.stringify(argv));
  }
}

const lines = (text) => text.split("\n").filter(Boolean);

// The field the script's read-back check names for a read-back of a floor write on `main`, or null when it passes. It builds the PUT target and maps the read-back as applyBranch does; the script prints it after "differs from what was written on".
function readBackField({ current = null, readBack, ci = false }) {
  const base = current === null ? null : mapProtection(current);
  const target = applyFloor(base, { enforceAdmins: true, addChecks: ci });
  return readBackDifference(mapProtection(readBack), target);
}
const fieldOf = (args) => readBackField({ ...args, ci: true });

// ---- the pure mapping ----

const FULL_GET = {
  url: "https://api.example/protection",
  required_status_checks: {
    url: "u",
    strict: true,
    contexts: ["ci"],
    contexts_url: "u",
    checks: [{ context: "ci", app_id: null }],
  },
  required_pull_request_reviews: {
    url: "u",
    dismiss_stale_reviews: true,
    require_code_owner_reviews: true,
    required_approving_review_count: 2,
    require_last_push_approval: true,
    dismissal_restrictions: {
      url: "u",
      users_url: "u",
      teams_url: "u",
      users: [{ login: "ann", id: 1 }],
      teams: [{ slug: "core" }],
      apps: [{ slug: "bot" }],
    },
    bypass_pull_request_allowances: {
      users: [{ login: "bo" }],
      teams: [{ slug: "ops" }],
      apps: [{ slug: "deploy" }],
    },
  },
  required_signatures: { url: "u", enabled: true },
  enforce_admins: { url: "u", enabled: true },
  required_linear_history: { enabled: true },
  allow_force_pushes: { enabled: false },
  allow_deletions: { enabled: false },
  block_creations: { enabled: true },
  required_conversation_resolution: { enabled: true },
  lock_branch: { enabled: false },
  allow_fork_syncing: { enabled: true },
  restrictions: {
    url: "u",
    users_url: "u",
    teams_url: "u",
    apps_url: "u",
    users: [{ login: "cy" }],
    teams: [{ slug: "dev" }],
    apps: [{ slug: "app" }],
  },
  enforcement_level: "everyone",
  name: "main",
  enabled: true,
};

test("mapProtection unwraps enabled objects, keeps every named field and drops the rest", () => {
  assert.deepStrictEqual(mapProtection(FULL_GET), {
    required_status_checks: {
      strict: true,
      checks: [{ context: "ci", app_id: -1 }],
    },
    enforce_admins: true,
    required_pull_request_reviews: {
      required_approving_review_count: 2,
      dismiss_stale_reviews: true,
      require_code_owner_reviews: true,
      require_last_push_approval: true,
      dismissal_restrictions: {
        users: ["ann"],
        teams: ["core"],
        apps: ["bot"],
      },
      bypass_pull_request_allowances: {
        users: ["bo"],
        teams: ["ops"],
        apps: ["deploy"],
      },
    },
    restrictions: { users: ["cy"], teams: ["dev"], apps: ["app"] },
    required_linear_history: true,
    allow_force_pushes: false,
    allow_deletions: false,
    block_creations: true,
    required_conversation_resolution: true,
    lock_branch: false,
    allow_fork_syncing: true,
  });
});

for (const name of [
  "block_creations",
  "lock_branch",
  "allow_fork_syncing",
  "required_conversation_resolution",
]) {
  for (const state of [true, false]) {
    test(`mapProtection carries ${name} ${state} unwrapped`, () => {
      const body = mapProtection({ [name]: { url: "u", enabled: state } });
      assert.strictEqual(body[name], state);
    });
  }
}

const LIST_SLOTS = {
  restrictions: [(v) => ({ restrictions: v }), (b) => b.restrictions],
  dismissal_restrictions: [
    (v) => ({ required_pull_request_reviews: { dismissal_restrictions: v } }),
    (b) => b.required_pull_request_reviews.dismissal_restrictions,
  ],
  bypass_pull_request_allowances: [
    (v) => ({
      required_pull_request_reviews: { bypass_pull_request_allowances: v },
    }),
    (b) => b.required_pull_request_reviews.bypass_pull_request_allowances,
  ],
};
for (const [slot, [wrap, pick]] of Object.entries(LIST_SLOTS)) {
  test(`mapProtection sends ${slot} holding users, teams and apps as logins and slugs`, () => {
    const got = pick(
      mapProtection(
        wrap({
          users: [{ login: "a" }, { login: "b" }],
          teams: [{ slug: "t" }],
          apps: [{ slug: "x" }],
        }),
      ),
    );
    assert.deepStrictEqual(got, {
      users: ["a", "b"],
      teams: ["t"],
      apps: ["x"],
    });
  });
  test(`mapProtection sends ${slot} with each list empty or null as empty lists`, () => {
    const empty = { users: [], teams: [], apps: [] };
    assert.deepStrictEqual(pick(mapProtection(wrap(empty))), empty);
    assert.deepStrictEqual(
      pick(mapProtection(wrap({ users: null, teams: null, apps: null }))),
      empty,
    );
  });
}

test("mapProtection keeps a null restrictions and drops a null dismissal_restrictions", () => {
  const body = mapProtection({
    restrictions: null,
    required_pull_request_reviews: { dismissal_restrictions: null },
  });
  assert.strictEqual(body.restrictions, null);
  assert.ok(!("dismissal_restrictions" in body.required_pull_request_reviews));
});

test("mapProtection turns contexts only into checks with app_id -1", () => {
  assert.deepStrictEqual(
    mapProtection({
      required_status_checks: { strict: false, contexts: ["a", "b"] },
    }).required_status_checks,
    {
      strict: false,
      checks: [
        { context: "a", app_id: -1 },
        { context: "b", app_id: -1 },
      ],
    },
  );
});

test("mapProtection keeps checks only with their app_id and sends -1 for a null one", () => {
  assert.deepStrictEqual(
    mapProtection({
      required_status_checks: {
        strict: true,
        checks: [
          { context: "a", app_id: 7 },
          { context: "b", app_id: null },
        ],
      },
    }).required_status_checks,
    {
      strict: true,
      checks: [
        { context: "a", app_id: 7 },
        { context: "b", app_id: -1 },
      ],
    },
  );
});

test("mapProtection adds a name only in contexts beside the checks and sends no contexts", () => {
  const got = mapProtection({
    required_status_checks: {
      strict: true,
      contexts: ["a", "b"],
      checks: [{ context: "a", app_id: 9 }],
    },
  }).required_status_checks;
  assert.deepStrictEqual(got, {
    strict: true,
    checks: [
      { context: "a", app_id: 9 },
      { context: "b", app_id: -1 },
    ],
  });
});

test("mapProtection with no required_status_checks and no restrictions gives nulls", () => {
  const body = mapProtection(FLOOR(false));
  assert.strictEqual(body.required_status_checks, null);
  assert.strictEqual(body.restrictions, null);
});

const BAD_GETS = [
  ["an unknown scalar", { foo: 1 }, /foo/],
  ["an unknown array", { foo: [] }, /foo/],
  ["an unknown object without enabled", { foo: { x: 1 } }, /foo/],
  [
    "an enabled object holding another key",
    { foo: { enabled: true, extra: 1 } },
    /foo/,
  ],
  ["an unknown null", { foo: null }, /foo/],
  ["a named enabled field that is null", { lock_branch: null }, /lock_branch/],
  [
    "an enabled that is not a boolean",
    { lock_branch: { enabled: "yes" } },
    /lock_branch/,
  ],
  [
    "an unknown reviews key",
    { required_pull_request_reviews: { bogus: 1 } },
    /bogus/,
  ],
  [
    "a strict that is not a boolean",
    { required_status_checks: { strict: "yes" } },
    /strict/,
  ],
  [
    "a check whose app_id is a string",
    { required_status_checks: { checks: [{ context: "a", app_id: "x" }] } },
    /app_id/,
  ],
  [
    "a check with no context",
    { required_status_checks: { checks: [{ app_id: 1 }] } },
    /context/,
  ],
  ["a user with no login", { restrictions: { users: [{}] } }, /restrictions/],
  [
    "a count that is not a number",
    { required_pull_request_reviews: { required_approving_review_count: "2" } },
    /required_approving_review_count/,
  ],
  ["protection that is an array", [], /JSON object/],
  ["protection that is null", null, /JSON object/],
  ["protection that is a string", "x", /JSON object/],
];
for (const [label, get, pattern] of BAD_GETS) {
  test(`mapProtection throws naming the field for ${label}`, () => {
    assert.throws(() => mapProtection(get), pattern);
  });
}

test("applyFloor on no protection gives the floor alone", () => {
  assert.deepStrictEqual(
    applyFloor(null, { enforceAdmins: true, addChecks: false }),
    FLOOR_PUT(true),
  );
  assert.deepStrictEqual(
    applyFloor(null, { enforceAdmins: false, addChecks: true }),
    FLOOR_PUT(false, {
      required_status_checks: { strict: false, checks: CHECKS },
    }),
  );
});

test("applyFloor keeps a check named unit-tests under its own app_id once and keeps strict", () => {
  const body = mapProtection({
    required_status_checks: {
      strict: true,
      checks: [
        { context: "unit-tests", app_id: 15368 },
        { context: "ext", app_id: 3 },
      ],
    },
  });
  assert.deepStrictEqual(
    applyFloor(body, { enforceAdmins: true, addChecks: true })
      .required_status_checks,
    {
      strict: true,
      checks: [
        { context: "unit-tests", app_id: 15368 },
        { context: "ext", app_id: 3 },
        { context: "preflight", app_id: -1 },
      ],
    },
  );
});

test("applyFloor adds no check and removes none when addChecks is false", () => {
  const body = mapProtection({
    required_status_checks: { strict: true, contexts: ["ext"] },
  });
  assert.deepStrictEqual(
    applyFloor(body, { enforceAdmins: true, addChecks: false })
      .required_status_checks,
    { strict: true, checks: [{ context: "ext", app_id: -1 }] },
  );
});

test("applyFloor never lowers an approval count or drops a restrictions allowlist, and raises force pushes", () => {
  const body = mapProtection({
    ...FULL_GET,
    allow_force_pushes: { enabled: true },
    allow_deletions: { enabled: true },
  });
  const got = applyFloor(body, { enforceAdmins: true, addChecks: false });
  assert.strictEqual(
    got.required_pull_request_reviews.required_approving_review_count,
    2,
  );
  assert.deepStrictEqual(got.restrictions, {
    users: ["cy"],
    teams: ["dev"],
    apps: ["app"],
  });
  assert.strictEqual(got.allow_force_pushes, false);
  assert.strictEqual(got.allow_deletions, false);
  assert.strictEqual(got.required_linear_history, true);
});

test("parsePages reads one page and two pages printed back to back", () => {
  assert.deepStrictEqual(parsePages('[{"type":"a"}]'), [{ type: "a" }]);
  assert.deepStrictEqual(parsePages('[{"type":"a]["}]\n[{"type":"b"}]\n[]\n'), [
    { type: "a][" },
    { type: "b" },
  ]);
});

for (const [label, text] of [
  ["empty output", ""],
  ["an object", '{"message":"x"}'],
  ["text after a page", "[]\nnope"],
  ["an unterminated page", '[{"type":"a"}'],
]) {
  test(`parsePages throws for ${label}`, () => {
    assert.throws(() => parsePages(text));
  });
}

// ---- the script ----

test(
  "no protection: one PUT carrying the floor on stdin, then one read-back GET",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, mainTable({ current: null }));
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    const [call] = puts(stub);
    assert.equal(puts(stub).length, 1);
    assert.deepStrictEqual(call.argv, [
      "api",
      "-X",
      "PUT",
      pr("main"),
      "--input",
      "-",
      ...HOST,
    ]);
    assert.deepStrictEqual(JSON.parse(call.stdin), FLOOR_PUT(true));
    assert.equal(protGets(stub, "main").length, 2);
    assert.deepStrictEqual(
      stub.argv().map((a) => a.slice(0, 2).join(" ")),
      [
        "auth status",
        "repo view",
        `api repos/${SLUG}`,
        `api ${br("main")}`,
        `api ${pr("main")}`,
        `api ${rl("main")}`,
        "api -X",
        `api ${pr("main")}`,
      ],
    );
    assert.equal(lines(out.stdout).length, 2);
    assert.match(out.stdout, /main/);
    assertSafe(stub);
  },
);

test(
  "a ci.yml that emit-ci-workflow accepts adds unit-tests and preflight and keeps the existing checks and fields",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_linear_history: { enabled: true },
      required_status_checks: {
        url: "u",
        strict: true,
        contexts: ["ext"],
        checks: [{ context: "ext", app_id: 5 }],
      },
    });
    const readBack = FLOOR(true, {
      required_linear_history: { enabled: true },
      required_status_checks: {
        strict: true,
        checks: [{ context: "ext", app_id: 5 }, ...CHECKS],
      },
    });
    const { stub, repo } = setup(t, mainTable({ current, readBack }));
    withCi(repo);
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    const body = JSON.parse(puts(stub)[0].stdin);
    assert.deepStrictEqual(body.required_status_checks, {
      strict: true,
      checks: [{ context: "ext", app_id: 5 }, ...CHECKS],
    });
    assert.strictEqual(body.required_linear_history, true);
    assert.ok(!("contexts" in body.required_status_checks));
    assertSafe(stub);
  },
);

test("emit-ci-workflow --check exiting 3 adds no check", { skip }, (t) => {
  const current = FLOOR(false, {
    required_status_checks: {
      strict: false,
      contexts: ["ext"],
      checks: [{ context: "ext", app_id: 5 }],
    },
  });
  const readBack = FLOOR(true, {
    required_status_checks: {
      strict: false,
      checks: [{ context: "ext", app_id: 5 }],
    },
  });
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.deepStrictEqual(
    JSON.parse(puts(stub)[0].stdin).required_status_checks,
    {
      strict: false,
      checks: [{ context: "ext", app_id: 5 }],
    },
  );
  assertSafe(stub);
});

for (const [status, source] of [
  [1, "process.exitCode = 1;\n"],
  [2, "process.exitCode = 2;\n"],
  [4, "process.exitCode = 4;\n"],
  [null, 'process.kill(process.pid, "SIGKILL");\n'],
]) {
  test(
    `emit-ci-workflow --check ending with status ${status} fails with no PUT`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, mainTable({ current: null }));
      const plugin = makeTemp("prov-protection-scripts-");
      t.after(() => fs.rmSync(plugin, { recursive: true, force: true }));
      const copy = copyPlugin(plugin, "provision-protection.js");
      fs.writeFileSync(
        path.join(plugin, "scripts", "emit-ci-workflow.js"),
        source,
      );
      const out = stub.run(process.execPath, [copy, "--repo", repo]);
      assertOneFailure(
        out,
        /^🔴 .*emit-ci-workflow.*main.*, so nothing was written to main$/,
      );
      assert.equal(puts(stub).length, 0);
      assertSafe(stub);
    },
  );
}

test(
  "a first read holding a field the PUT cannot carry names the branch in the refusal",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, mainTable({ current: { foo: 1 } }));
    const out = run(stub, repo);
    assertOneFailure(
      out,
      /^🔴 protection field foo is not one the PUT can carry, so nothing was written to main$/,
    );
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  },
);

test(
  "a read-back holding a field the PUT cannot carry says read-back and not that nothing was written",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null, readBack: { foo: 1 } }),
    );
    const out = run(stub, repo);
    assertOneFailure(
      out,
      /^🔴 read-back of main: protection field foo is not one the PUT can carry$/,
    );
    assert.ok(!out.stderr.includes("nothing was written"));
    assert.equal(puts(stub).length, 1);
  },
);

test(
  "a second branch whose first read holds an unmappable field names that branch",
  { skip },
  (t) => {
    const table = bothTable().map((row) =>
      row.match && row.match[1] === pr("develop") && row.once
        ? once(prot("develop", { foo: 1 }))
        : row,
    );
    const { stub, repo } = setup(t, table, DRIVER_BOTH);
    const out = run(stub, repo);
    assertOneFailure(
      out,
      /^🔴 protection field foo is not one the PUT can carry, so nothing was written to develop$/,
    );
    assert.deepStrictEqual(
      puts(stub).map((c) => c.argv[3]),
      [pr("main")],
    );
  },
);

test("mapProtection's own message carries no claim about what was written", () => {
  assert.throws(
    () => mapProtection({ foo: 1 }),
    (err) =>
      err.message === "protection field foo is not one the PUT can carry",
  );
});

test(
  "the enforce_admins refusal names the branch it left alone",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        ADMIN_OK,
        exists("develop"),
        once(prot("develop", FLOOR(true))),
        rulesRow("develop"),
      ],
      DRIVER_INT,
    );
    const out = run(stub, repo);
    assertOneFailure(
      out,
      /^🔴 refusing to write develop: .*set integrationBranchProtection to none, nothing was written to develop$/,
    );
    assert.equal(puts(stub).length, 0);
  },
);

for (const [slot, branchKey, answer, name] of [
  ["protectedBranchProtection", "protectedBranch", "none", "main"],
  ["integrationBranchProtection", "integrationBranch", "external", "develop"],
]) {
  for (const blank of ["   ", " \n \t "]) {
    test(`a ${answer} answer with the ${branchKey} ${JSON.stringify(blank)} prints the key ${slot}`, () => {
      const driver = {
        protectedBranch: "main",
        integrationBranch: "develop",
        [branchKey]: blank,
        [slot]: answer,
      };
      const repo = repoWith({ after() {} }, driver);
      try {
        const { entries } = readPlan(repo);
        const entry = entries.find((e) => e.key === slot);
        assert.equal(entry.name, slot);
        assert.notEqual(name, entry.name);
      } finally {
        fs.rmSync(repo, { recursive: true, force: true });
      }
    });
  }
}

for (const [name, url, host] of [
  ["an enterprise url", "https://ghe.example.com/o/r", "ghe.example.com"],
  ["a url with a port", "https://ghe.example.com:8443/o/r", "ghe.example.com"],
]) {
  test(
    `every gh api call of the apply run ends with --hostname <host> for ${name}`,
    { skip },
    (t) => {
      const table = mainTable({ current: null }).map((r) =>
        r === VIEW_OK ? viewWith(url) : r,
      );
      const { stub, repo } = setup(t, table);
      const out = run(stub, repo);
      assert.equal(out.status, 0, out.stderr);
      const api = stub.argv().filter((a) => a[0] === "api");
      assert.equal(api.length, 6);
      for (const argv of api)
        assert.deepEqual(argv.slice(-2), ["--hostname", host]);
      assert.ok(api.some((a) => a.includes("--paginate")));
    },
  );

  test(
    `--probe ends its gh api calls with --hostname <host> for ${name}`,
    { skip },
    (t) => {
      const { stub, repo } = setup(
        t,
        [AUTH_OK, viewWith(url), ADMIN_OK, prot("main", FLOOR(true))],
        null,
      );
      const out = probe(stub, repo);
      assert.equal(out.stdout, "available\n");
      const api = stub.argv().filter((a) => a[0] === "api");
      assert.equal(api.length, 2);
      for (const argv of api)
        assert.deepEqual(argv.slice(-2), ["--hostname", host]);
    },
  );
}

for (const [name, stdout] of [
  ["no url", JSON.stringify({ nameWithOwner: SLUG })],
  [
    "a url that is not one",
    JSON.stringify({ nameWithOwner: SLUG, url: "nope" }),
  ],
  ["a url of a number", JSON.stringify({ nameWithOwner: SLUG, url: 5 })],
]) {
  test(
    `gh repo view printing ${name} exits 1 naming the call with 0 api calls`,
    { skip },
    (t) => {
      const table = mainTable({ current: null }).map((r) =>
        r === VIEW_OK ? { match: ["repo", "view"], stdout } : r,
      );
      const { stub, repo } = setup(t, table);
      assertOneFailure(
        run(stub, repo),
        /^🔴 gh repo view did not print a usable url$/,
      );
      assert.ok(stub.argv().every((a) => a[0] !== "api"));
    },
  );
}

test(
  "the repo view of the apply run asks for nameWithOwner and url",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, mainTable({ current: null }));
    assert.equal(run(stub, repo).status, 0);
    assert.deepEqual(stub.argv()[1], [
      "repo",
      "view",
      "--json",
      "nameWithOwner,url",
    ]);
  },
);

test("mapProtection accepts enforcement_level inside required_status_checks and drops it", () => {
  assert.deepStrictEqual(
    mapProtection({
      required_status_checks: {
        strict: true,
        contexts: ["a"],
        enforcement_level: "non_admins",
      },
    }).required_status_checks,
    { strict: true, checks: [{ context: "a", app_id: -1 }] },
  );
});

test(
  "a GET holding enforcement_level inside required_status_checks is written",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_status_checks: {
        strict: false,
        contexts: ["ext"],
        checks: [{ context: "ext", app_id: 5 }],
        enforcement_level: "everyone",
      },
    });
    const readBack = FLOOR(true, {
      required_status_checks: {
        strict: false,
        checks: [{ context: "ext", app_id: 5 }],
      },
    });
    const { stub, repo } = setup(t, mainTable({ current, readBack }));
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 1);
    assert.ok(
      !(
        "enforcement_level" in
        JSON.parse(puts(stub)[0].stdin).required_status_checks
      ),
    );
  },
);

// ---- --only ----

const bothTable = () => [
  AUTH_OK,
  VIEW_OK,
  ADMIN_OK,
  exists("main"),
  exists("develop"),
  once(protFail("main", 1, NOT_PROTECTED)),
  once(protFail("develop", 1, NOT_PROTECTED)),
  prot("main", FLOOR(true)),
  prot("develop", FLOOR(false)),
  rulesRow("main"),
  rulesRow("develop"),
  putOk("main"),
  putOk("develop"),
];

for (const [only, kept, other] of [
  ["protected", "main", "develop"],
  ["integration", "develop", "main"],
]) {
  test(
    `--only ${only} writes ${kept} and makes no call and prints no line for ${other}`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, bothTable(), DRIVER_BOTH);
      const out = run(stub, repo, ["--only", only]);
      assert.equal(out.status, 0, out.stderr);
      assert.deepStrictEqual(
        puts(stub).map((c) => c.argv[3]),
        [pr(kept)],
      );
      assert.ok(stub.argv().every((a) => !a.join(" ").includes(other)));
      assert.equal(lines(out.stdout).length, 1);
      assert.ok(!out.stdout.includes(other));
    },
  );

  test(
    `--only ${only} ignores an answer in driver.json that is invalid for ${other}`,
    { skip },
    (t) => {
      const driver =
        only === "protected"
          ? { ...DRIVER_BOTH, integrationBranchProtection: "maybe" }
          : { ...DRIVER_BOTH, protectedBranchProtection: "maybe" };
      const { stub, repo } = setup(t, bothTable(), driver);
      const out = run(stub, repo, ["--only", only]);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(puts(stub).length, 1);
    },
  );
}

test(
  "--only integration with equal names is the normal pass",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null, readBack: FLOOR(false) }),
      {
        protectedBranch: "main",
        integrationBranch: "main",
        integrationBranchProtection: "floor",
      },
    );
    const out = run(stub, repo, ["--only", "integration"]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 1);
    assert.deepStrictEqual(JSON.parse(puts(stub)[0].stdin), FLOOR_PUT(false));
  },
);

test(
  "--only protected with equal names prints one line and calls no gh",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, mainTable({ current: null }), {
      protectedBranch: "main",
      integrationBranch: "main",
      protectedBranchProtection: "floor",
      integrationBranchProtection: "floor",
    });
    const out = run(stub, repo, ["--only", "protected"]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(
      out.stdout,
      "protection main: the integration answer governs the shared branch, nothing written\n",
    );
    assert.equal(stub.calls().length, 0);
  },
);

for (const [label, args] of [
  [
    "--only with --probe",
    ["--probe", "--branch", "main", "--only", "protected"],
  ],
  ["--only with another value", ["--only", "both"]],
  ["--only with an empty value", ["--only", ""]],
  ["--only given twice", ["--only", "protected", "--only", "integration"]],
  ["--only with no value", ["--only"]],
  ["--only with a --led value", ["--only", "--repo"]],
]) {
  test(`${label} is a usage error with 0 gh calls`, { skip }, (t) => {
    const { stub, repo } = setup(t, [], null);
    const out = stub.run(process.execPath, [SCRIPT, "--repo", repo, ...args]);
    assertOneFailure(out, /usage/);
    assert.equal(stub.calls().length, 0);
  });
}

test("parseArgs takes --only protected and --only integration", () => {
  assert.equal(parseArgs(["--only", "protected"]).only, "protected");
  assert.equal(
    parseArgs(["--only", "integration", "--repo", "r"]).only,
    "integration",
  );
  assert.equal(parseArgs([]).only, undefined);
});

// ---- A6: equal names ----

test(
  "equal names validate the protected answer too, before any gh call",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, mainTable({ current: null }), {
      protectedBranch: "main",
      integrationBranch: "main",
      protectedBranchProtection: "maybe",
      integrationBranchProtection: "floor",
    });
    assertOneFailure(run(stub, repo), /protectedBranchProtection/);
    assert.equal(stub.calls().length, 0);
  },
);

test(
  "equal names with a protected answer that is set print the unused line once, not as a 🔴 line",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null, readBack: FLOOR(false) }),
      {
        protectedBranch: "main",
        integrationBranch: "main",
        protectedBranchProtection: "floor",
        integrationBranchProtection: "floor",
      },
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    const got = lines(out.stdout);
    assert.equal(got.length, 2);
    assert.equal(
      got.filter(
        (l) =>
          l ===
          "protection main: the protected answer is unused, because both names are main",
      ).length,
      1,
    );
    assert.ok(got.every((l) => !l.startsWith("🔴")));
  },
);

test(
  "equal names with no protected answer print no unused line",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null, readBack: FLOOR(false) }),
      {
        protectedBranch: "main",
        integrationBranch: "main",
        integrationBranchProtection: "floor",
      },
    );
    const out = run(stub, repo);
    assert.equal(lines(out.stdout).length, 1);
    assert.doesNotMatch(out.stdout, /unused/);
  },
);

for (const [label, body] of [
  ["another name", { name: "other" }],
  ["no name", {}],
  ["a name that is a number", { name: 3 }],
]) {
  test(
    `a branch read answering with ${label} exits 1 naming both branches with 0 PUT`,
    { skip },
    (t) => {
      const table = mainTable({ current: null }).map((r) =>
        r.match[1] === br("main") ? { ...r, stdout: JSON.stringify(body) } : r,
      );
      const { stub, repo } = setup(t, table);
      const out = run(stub, repo);
      assertOneFailure(out, /main.*not.*main|not.*main/);
      assert.match(out.stderr, label === "another name" ? /other/ : /main/);
      assert.equal(puts(stub).length, 0);
    },
  );
}

for (const [label, stdout] of [
  ["text", "nope"],
  ["an array", "[]"],
]) {
  test(`a branch read printing ${label} exits 1 with 0 PUT`, { skip }, (t) => {
    const table = mainTable({ current: null }).map((r) =>
      r.match[1] === br("main") ? { ...r, stdout } : r,
    );
    const { stub, repo } = setup(t, table);
    assertOneFailure(run(stub, repo), /main/);
    assert.equal(puts(stub).length, 0);
  });
}

for (const answer of ["none", "external", undefined]) {
  test(
    `the printed branch name of a ${answer === undefined ? "missing" : answer} answer is one line`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [], {
        protectedBranch: "ma\nin\tx",
        integrationBranch: "develop",
        protectedBranchProtection: answer,
      });
      const out = run(stub, repo);
      assert.equal(out.status, 0, out.stderr);
      const got = lines(out.stdout);
      assert.equal(got.length, 2);
      assert.match(got[0], /^protection ma in x: /);
    },
  );
}

test("a gh stderr of several lines is printed as one line", { skip }, (t) => {
  const table = mainTable({ current: null }).map((r) =>
    r.match[1] === pr("main")
      ? protFail("main", 1, "first\nsecond\n\nthird (HTTP 500)\n")
      : r,
  );
  const { stub, repo } = setup(t, table);
  assertOneFailure(run(stub, repo), /first second third \(HTTP 500\)$/);
});

test(
  "a gh auth status that fails but a gh repo view that works writes the floor",
  { skip },
  (t) => {
    const table = mainTable({ current: null });
    table[0] = { match: ["auth", "status"], status: 1, stderr: "no host\n" };
    const { stub, repo } = setup(t, table);
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 1);
  },
);

for (const [label, args] of [
  ["--repo with a --led value", ["--repo", "--bogus"]],
  ["--branch with a --led value", ["--probe", "--branch", "--bogus"]],
]) {
  test(`parseArgs refuses ${label}`, () => {
    assert.throws(() => parseArgs(args), failure(/usage/));
  });
}

// Each row is classified in process; one row per classification (found, none, missing, plan) also runs the script, so the mapping to the printed answer and the exit code is proven through main.
for (const [label, status, stderr, expected, kind, spawned] of [
  ["200", 0, "", "available\n", "found", true],
  ["404 Branch not protected", 1, NOT_PROTECTED, "available\n", "none", true],
  [
    "404 Branch not found",
    1,
    "gh: Branch not found (HTTP 404)\n",
    "available\n",
    "missing",
    true,
  ],
  ["404 Not Found", 1, NOT_FOUND, "available\n", "missing", false],
  ["403 Upgrade to GitHub", 1, UPGRADE, "unavailable: plan\n", "plan", true],
]) {
  test(
    spawned
      ? `--probe on a ${label} from the protection endpoint prints ${expected.trim()}`
      : `classifyProtectionRead reads a ${label} as ${kind}`,
    { skip: skipIf(spawned) },
    (t) => {
      if (!spawned) {
        assert.equal(classifyProtectionRead({ status, stderr }), kind);
        return;
      }
      const { stub, repo } = setup(
        t,
        [
          AUTH_OK,
          VIEW_OK,
          ADMIN_OK,
          status === 0
            ? prot("main", FLOOR(true))
            : protFail("main", status, stderr),
        ],
        null,
      );
      const out = probe(stub, repo);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(out.stdout, expected);
      assert.equal(puts(stub).length, 0);
      assertSafe(stub);
    },
  );
}

for (const [index, [label, stderr]] of OTHER_403.entries()) {
  test(
    index === 0
      ? `--probe on a 403 that is ${label} exits 1 and does not answer unavailable: plan`
      : `classifyProtectionRead reads a 403 that is ${label} as failed`,
    { skip: skipIf(index === 0) },
    (t) => {
      if (index !== 0) {
        assert.equal(classifyProtectionRead({ status: 1, stderr }), "failed");
        return;
      }
      const { stub, repo } = setup(
        t,
        [AUTH_OK, VIEW_OK, ADMIN_OK, protFail("main", 1, stderr)],
        null,
      );
      const out = probe(stub, repo);
      assertOneFailure(out, /403/);
      assert.equal(out.stdout, "");
      assertSafe(stub);
    },
  );
}

test(
  "--probe with a 500 from the protection endpoint exits 1",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [AUTH_OK, VIEW_OK, ADMIN_OK, protFail("main", 1, SERVER)],
      null,
    );
    assertOneFailure(probe(stub, repo), /500/);
    assertSafe(stub);
  },
);

test(
  "--probe puts a branch with a slash in the path as one %2F",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [AUTH_OK, VIEW_OK, ADMIN_OK, prot("release/1.0", FLOOR(true))],
      null,
    );
    const out = probe(stub, repo, "release/1.0");
    assert.equal(out.stdout, "available\n");
    const last = stub.argv().at(-1);
    assert.equal(last[1], `repos/${SLUG}/branches/release%2F1.0/protection`);
    assert.equal((last[1].match(/%2F/g) || []).length, 1);
  },
);

for (const [label, permissions] of [
  ["false", { admin: false }],
  ["missing", undefined],
  ["null", null],
  ["an object with no admin", {}],
]) {
  test(
    `permissions ${label}: apply exits 0 with 0 PUT and names the admin permission, probe prints unavailable: not admin`,
    { skip },
    (t) => {
      const table = [
        AUTH_OK,
        VIEW_OK,
        admin(permissions),
        exists("main"),
        protFail("main", 1, NOT_PROTECTED),
      ];
      const apply = setup(t, table);
      const out = run(apply.stub, apply.repo);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(puts(apply.stub).length, 0);
      assert.equal(apply.stub.argv().length, 3);
      assert.equal(lines(out.stdout).filter((l) => /admin/.test(l)).length, 1);
      assertSafe(apply.stub);
      const p = setup(t, table, null);
      const probed = probe(p.stub, p.repo);
      assert.equal(probed.status, 0, probed.stderr);
      assert.equal(probed.stdout, "unavailable: not admin\n");
      assert.equal(p.stub.argv().length, 3);
    },
  );
}

test(
  "a plan-tier 403 on the protection GET exits 0 with 0 PUT calls",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null }).map((r) =>
        r.match[1] === pr("main") ? protFail("main", 1, UPGRADE) : r,
      ),
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 0);
    assert.equal(lines(out.stdout).filter((l) => /plan/.test(l)).length, 1);
    assertSafe(stub);
  },
);

test(
  "an absent answer key makes no gh call for that branch and writes nothing",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [], {
      protectedBranch: "main",
      integrationBranch: "develop",
    });
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(stub.calls().length, 0);
    assert.equal(lines(out.stdout).length, 2);
  },
);

test(
  "an absent integration key leaves the integration branch alone while the protected branch is written",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, mainTable({ current: null }));
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 1);
    assert.ok(stub.argv().every((a) => !a.join(" ").includes("develop")));
  },
);

for (const answer of ["none", "external"]) {
  test(
    `an answer of ${answer} makes 0 PUT calls and prints one line naming it`,
    { skip },
    (t) => {
      const { stub, repo } = setup(t, [], {
        protectedBranch: "main",
        integrationBranch: "develop",
        protectedBranchProtection: answer,
      });
      const out = run(stub, repo);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(stub.calls().length, 0);
      const [line] = lines(out.stdout);
      assert.match(line, new RegExp(answer));
      assert.match(line, /main/);
    },
  );
}

for (const type of ["update", "pull_request", "required_status_checks"]) {
  test(`a ruleset holding a ${type} rule gives 0 PUT calls`, { skip }, (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({
        current: null,
        rules: JSON.stringify([{ type: "deletion" }, { type }]),
      }),
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 0);
    assert.match(out.stdout, new RegExp(type));
    assertSafe(stub);
  });
}

test(
  "the ruleset call passes --paginate and a second page holding an update rule gives 0 PUT calls",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({
        current: null,
        rules: '[{"type":"deletion"}]\n[{"type":"update"}]\n',
      }),
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 0);
    assert.ok(
      stub.argv().some((a) => a[1] === rl("main") && a.includes("--paginate")),
    );
  },
);

test("a ruleset of another type does not block the write", { skip }, (t) => {
  const { stub, repo } = setup(
    t,
    mainTable({ current: null, rules: '[{"type":"deletion"}]' }),
  );
  assert.equal(run(stub, repo).status, 0);
  assert.equal(puts(stub).length, 1);
});

for (const [label, stdout, status, stderr] of [
  ["a 403", "", 1, FORBIDDEN],
  ["a 404", "", 1, NOT_FOUND],
  ["a 500", "", 1, SERVER],
  ["an object", '{"message":"x"}', 0, ""],
  ["empty output", "", 0, ""],
  ["a null entry", "[null]", 0, ""],
  ["an entry that is not an object", '["update"]', 0, ""],
]) {
  test(`a rules answer of ${label} exits 1 with 0 PUT calls`, { skip }, (t) => {
    const table = mainTable({ current: null }).map((r) =>
      r.match[1] === rl("main") ? { ...r, stdout, status, stderr } : r,
    );
    const { stub, repo } = setup(t, table);
    const out = run(stub, repo);
    assertOneFailure(out, /rules|ruleset/);
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  });
}

test("an empty array of rules lets the write through", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null, rules: "[]" }));
  assert.equal(run(stub, repo).status, 0);
  assert.equal(puts(stub).length, 1);
});

test(
  "equal branch names make one PUT with the integration answer and enforce_admins false",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null, readBack: FLOOR(false), branch: "main" }),
      {
        protectedBranch: "main",
        integrationBranch: "main",
        protectedBranchProtection: "none",
        integrationBranchProtection: "floor",
      },
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 1);
    assert.deepStrictEqual(JSON.parse(puts(stub)[0].stdin), FLOOR_PUT(false));
    assert.equal(lines(out.stdout).length, 2);
    assertSafe(stub);
  },
);

test(
  "both branches: the protected branch first with enforce_admins true, then the integration branch with false",
  { skip },
  (t) => {
    const table = [
      AUTH_OK,
      VIEW_OK,
      ADMIN_OK,
      exists("main"),
      exists("develop"),
      once(protFail("main", 1, NOT_PROTECTED)),
      once(protFail("develop", 1, NOT_PROTECTED)),
      prot("main", FLOOR(true)),
      prot("develop", FLOOR(false)),
      rulesRow("main"),
      rulesRow("develop"),
      putOk("main"),
      putOk("develop"),
    ];
    const { stub, repo } = setup(t, table, DRIVER_BOTH);
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.deepStrictEqual(
      puts(stub).map((c) => [c.argv[3], JSON.parse(c.stdin).enforce_admins]),
      [
        [pr("main"), true],
        [pr("develop"), false],
      ],
    );
    assert.equal(lines(out.stdout).length, 2);
  },
);

test(
  "a branch whose GET already meets the floor and holds the required checks gets 0 PUT calls",
  { skip },
  (t) => {
    const current = FLOOR(true, {
      required_status_checks: {
        url: "u",
        strict: false,
        contexts: ["unit-tests", "preflight"],
        checks: CHECKS,
      },
    });
    const { stub, repo } = setup(t, mainTable({ current }));
    withCi(repo);
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 0);
    assert.equal(protGets(stub, "main").length, 1);
    assert.match(out.stdout, /already/);
    assertSafe(stub);
  },
);

test(
  "an existing approval count above 0 and a restrictions allowlist stay in the PUT",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_pull_request_reviews: {
        url: "u",
        dismiss_stale_reviews: true,
        require_code_owner_reviews: false,
        required_approving_review_count: 2,
        require_last_push_approval: false,
      },
      restrictions: {
        url: "u",
        users: [{ login: "cy" }],
        teams: [],
        apps: [{ slug: "app" }],
      },
    });
    const readBack = {
      ...current,
      enforce_admins: { url: "u", enabled: true },
    };
    const { stub, repo } = setup(t, mainTable({ current, readBack }));
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    const body = JSON.parse(puts(stub)[0].stdin);
    assert.equal(
      body.required_pull_request_reviews.required_approving_review_count,
      2,
    );
    assert.equal(
      body.required_pull_request_reviews.dismiss_stale_reviews,
      true,
    );
    assert.deepStrictEqual(body.restrictions, {
      users: ["cy"],
      teams: [],
      apps: ["app"],
    });
    assert.equal(body.enforce_admins, true);
  },
);

test(
  "a protected branch with protection but no required_pull_request_reviews gets the requirement added",
  { skip },
  (t) => {
    const current = FLOOR(true);
    delete current.required_pull_request_reviews;
    const { stub, repo } = setup(t, mainTable({ current }));
    assert.equal(run(stub, repo).status, 0);
    assert.deepStrictEqual(
      JSON.parse(puts(stub)[0].stdin).required_pull_request_reviews,
      {
        required_approving_review_count: 0,
      },
    );
  },
);

test(
  "protection met except for one missing check makes one PUT",
  { skip },
  (t) => {
    const current = FLOOR(true, {
      required_status_checks: {
        strict: false,
        checks: [{ context: "unit-tests", app_id: -1 }],
      },
    });
    const readBack = FLOOR(true, {
      required_status_checks: { strict: false, checks: CHECKS },
    });
    const { stub, repo } = setup(t, mainTable({ current, readBack }));
    withCi(repo);
    assert.equal(run(stub, repo).status, 0);
    assert.equal(puts(stub).length, 1);
    assert.deepStrictEqual(
      JSON.parse(puts(stub)[0].stdin).required_status_checks.checks,
      CHECKS,
    );
  },
);

test(
  "an integration branch holding enforce_admins true gets 0 PUT calls and exit 1 naming the deadlock",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        ADMIN_OK,
        exists("develop"),
        prot("develop", FLOOR(true)),
        rulesRow("develop"),
        putOk("develop"),
      ],
      DRIVER_INT,
    );
    const out = run(stub, repo);
    assertOneFailure(out, /deadlock/);
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  },
);

test(
  "a ruleset on the integration branch is checked before the enforce_admins refusal",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        ADMIN_OK,
        exists("develop"),
        prot("develop", FLOOR(true)),
        rulesRow("develop", '[{"type":"update"}]'),
        putOk("develop"),
      ],
      DRIVER_INT,
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 0);
  },
);

const MISMATCHES = [
  [
    "required_pull_request_reviews",
    (b) => {
      delete b.required_pull_request_reviews;
    },
  ],
  [
    "allow_force_pushes",
    (b) => {
      b.allow_force_pushes = { enabled: true };
    },
  ],
  [
    "allow_deletions",
    (b) => {
      b.allow_deletions = { enabled: true };
    },
  ],
  [
    "enforce_admins",
    (b) => {
      b.enforce_admins = { enabled: false };
    },
  ],
];
for (const [field, change] of MISMATCHES) {
  test(
    field === "enforce_admins"
      ? `a read-back differing on ${field} exits 1 naming it`
      : `readBackDifference names ${field} for a read-back that differs on it`,
    { skip },
    (t) => {
      const readBack = FLOOR(true);
      change(readBack);
      assert.equal(readBackField({ readBack }), field);
      // One spawned case proves the exit code, the one 🔴 line, the PUT and GET counts.
      if (field !== "enforce_admins") return;
      const { stub, repo } = setup(t, mainTable({ current: null, readBack }));
      const out = run(stub, repo);
      assertOneFailure(out, new RegExp(field));
      assert.equal(puts(stub).length, 1);
      assert.equal(protGets(stub, "main").length, 2);
      assertSafe(stub);
    },
  );
}

test(
  "readBackDifference names the approval count when the read-back is lower than the PUT",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_pull_request_reviews: { required_approving_review_count: 2 },
    });
    const readBack = FLOOR(true, {
      required_pull_request_reviews: { required_approving_review_count: 1 },
    });
    assert.match(
      readBackField({ current, readBack }),
      /required_approving_review_count/,
    );
  },
);

test("a failing PUT exits 1 and makes no read-back", { skip }, (t) => {
  const table = mainTable({ current: null }).map((r) =>
    r.match[1] === "-X" ? { ...r, status: 1, stdout: "", stderr: SERVER } : r,
  );
  const { stub, repo } = setup(t, table);
  assertOneFailure(run(stub, repo), /500/);
  assert.equal(protGets(stub, "main").length, 1);
  assertSafe(stub);
});

test("a failing read-back exits 1", { skip }, (t) => {
  const table = mainTable({ current: null });
  table[5] = protFail("main", 1, SERVER);
  const { stub, repo } = setup(t, table);
  assertOneFailure(run(stub, repo), /read-back/);
  assert.equal(puts(stub).length, 1);
});

test("a read-back that is not a JSON object exits 1", { skip }, (t) => {
  const table = mainTable({ current: null });
  table[5] = { match: ["api", pr("main")], stdout: "[]" };
  const { stub, repo } = setup(t, table);
  assertOneFailure(run(stub, repo), /read-back/);
});

for (const [index, answer] of ["maybe", 5, null, ["floor"], ""].entries()) {
  test(
    index === 0
      ? `an unrecognized protection answer ${JSON.stringify(answer)} exits 1 naming floor, none and external with 0 gh calls`
      : `readPlan refuses an unrecognized protection answer ${JSON.stringify(answer)} naming floor, none and external`,
    { skip: skipIf(index === 0) },
    (t) => {
      assertPlanRefused(
        t,
        index === 0,
        { ...DRIVER_MAIN, protectedBranchProtection: answer },
        /floor.*none.*external/,
        /protectedBranchProtection/,
      );
    },
  );
}

test(
  "an unrecognized integration answer exits 1 before any gh call even when the protected answer is floor",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [], {
      ...DRIVER_BOTH,
      integrationBranchProtection: "yes",
    });
    assertOneFailure(run(stub, repo), /integrationBranchProtection/);
    assert.equal(stub.calls().length, 0);
  },
);

test(
  "a driver.json saved with CRLF and a BOM reads the same as one without",
  { skip },
  (t) => {
    const plain = setup(t, mainTable({ current: null }));
    const text = `\uFEFF${JSON.stringify(DRIVER_MAIN, null, 2).replace(/\n/g, "\r\n")}\r\n`;
    const odd = setup(t, mainTable({ current: null }), text);
    const a = run(plain.stub, plain.repo);
    const b = run(odd.stub, odd.repo);
    assert.equal(b.status, 0, b.stderr);
    assert.equal(b.stdout, a.stdout);
    assert.deepStrictEqual(puts(odd.stub), puts(plain.stub));
    assert.equal(puts(odd.stub).length, 1);
  },
);

for (const [index, [label, driver]] of [
  ["missing", null],
  ["an array", "[]"],
  ["null", "null"],
  ["invalid JSON", "{"],
].entries()) {
  test(
    index === 0
      ? `a driver.json that is ${label} exits 1 with 0 gh calls`
      : `readPlan refuses a driver.json that is ${label}`,
    { skip: skipIf(index === 0) },
    (t) => {
      assertPlanRefused(t, index === 0, driver, /driver\.json/);
    },
  );
}

for (const key of ["protectedBranch", "integrationBranch"]) {
  for (const [index, [label, value]] of [
    ["missing", undefined],
    ["empty", ""],
    ["not a string", 3],
  ].entries()) {
    const spawned = key === "protectedBranch" && index === 0;
    test(
      spawned
        ? `${key} ${label} for a floor branch exits 1 naming the key with 0 gh calls`
        : `readPlan refuses ${key} ${label} for a floor branch naming the key`,
      { skip: skipIf(spawned) },
      (t) => {
        assertPlanRefused(
          t,
          spawned,
          { ...DRIVER_BOTH, [key]: value },
          new RegExp(key),
        );
      },
    );
  }
  test(
    key === "protectedBranch"
      ? `${key} that git refuses exits 1 naming the key with 0 gh calls`
      : `readPlan refuses ${key} that git refuses naming the key`,
    { skip: skipIf(key === "protectedBranch") },
    (t) => {
      assertPlanRefused(
        t,
        key === "protectedBranch",
        { ...DRIVER_BOTH, [key]: "a..b" },
        new RegExp(`${key}.*not a valid branch name`),
      );
    },
  );
}

test(
  "--probe with a branch name git refuses exits 1 naming --branch with 0 gh calls",
  { skip },
  (t) => {
    const { stub, repo } = setup(t, [], null);
    assertOneFailure(
      probe(stub, repo, "a..b"),
      /--branch.*not a valid branch name/,
    );
    assert.equal(stub.calls().length, 0);
  },
);

test("a branch with a slash is put in every path as one %2F", { skip }, (t) => {
  const b = "release/1.0";
  const { stub, repo } = setup(t, mainTable({ current: null, branch: b }), {
    ...DRIVER_MAIN,
    protectedBranch: b,
  });
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(puts(stub).length, 1);
  for (const argv of stub.argv().filter((a) => a[0] === "api")) {
    const p = argv.find((a) => a.includes("/branches/"));
    if (p === undefined) continue;
    assert.ok(!p.includes("release/1.0"), p);
    assert.equal((p.match(/%2F/g) || []).length, 1, p);
  }
});

test(
  "a branch that does not exist exits 1 naming it and reads no protection",
  { skip },
  (t) => {
    const table = mainTable({ current: null }).map((r) =>
      r.match[1] === br("main")
        ? { ...r, status: 1, stdout: "", stderr: NOT_FOUND }
        : r,
    );
    const { stub, repo } = setup(t, table);
    assertOneFailure(run(stub, repo), /main/);
    assert.equal(protGets(stub, "main").length, 0);
    assert.equal(puts(stub).length, 0);
  },
);

test(
  "a 403 on the protection GET with admin true is the plan tier, any other failure exits 1",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null }).map((r) =>
        r.match[1] === pr("main") ? protFail("main", 1, SERVER) : r,
      ),
    );
    assertOneFailure(run(stub, repo), /500/);
    assert.equal(puts(stub).length, 0);
  },
);

for (const [label, stdout] of [
  ["an array", "[]"],
  ["null", "null"],
  ["text", "nope"],
]) {
  test(
    `a protection answer that is ${label} exits 1 with 0 PUT calls`,
    { skip },
    (t) => {
      const table = mainTable({ current: null }).map((r) =>
        r.match[1] === pr("main") ? { ...r, status: 0, stdout, stderr: "" } : r,
      );
      const { stub, repo } = setup(t, table);
      assertOneFailure(run(stub, repo), /protection/);
      assert.equal(puts(stub).length, 0);
    },
  );
}

test(
  "a field the mapping does not name exits 1 naming it with 0 PUT calls",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: FLOOR(false, { mystery_rule: 1 }) }),
    );
    assertOneFailure(run(stub, repo), /mystery_rule/);
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  },
);

test(
  "a GET holding allowlists sends them as logins and slugs",
  { skip },
  (t) => {
    const readBack = {
      ...FULL_GET,
      enforce_admins: { url: "u", enabled: true },
    };
    const current = {
      ...FULL_GET,
      enforce_admins: { url: "u", enabled: false },
    };
    const { stub, repo } = setup(t, mainTable({ current, readBack }));
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    const body = JSON.parse(puts(stub)[0].stdin);
    assert.deepStrictEqual(body.restrictions, {
      users: ["cy"],
      teams: ["dev"],
      apps: ["app"],
    });
    assert.deepStrictEqual(
      body.required_pull_request_reviews.dismissal_restrictions,
      {
        users: ["ann"],
        teams: ["core"],
        apps: ["bot"],
      },
    );
    assert.deepStrictEqual(
      body.required_pull_request_reviews.bypass_pull_request_allowances,
      {
        users: ["bo"],
        teams: ["ops"],
        apps: ["deploy"],
      },
    );
  },
);

test(
  "a GET holding required_linear_history and an unknown check keeps both",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_linear_history: { enabled: true },
      required_status_checks: {
        strict: false,
        checks: [{ context: "other-ci", app_id: 4 }],
      },
    });
    const readBack = FLOOR(true, {
      required_linear_history: { enabled: true },
      required_status_checks: {
        strict: false,
        checks: [{ context: "other-ci", app_id: 4 }, ...CHECKS],
      },
    });
    const { stub, repo } = setup(t, mainTable({ current, readBack }));
    withCi(repo);
    assert.equal(run(stub, repo).status, 0);
    const body = JSON.parse(puts(stub)[0].stdin);
    assert.strictEqual(body.required_linear_history, true);
    assert.deepStrictEqual(body.required_status_checks.checks, [
      { context: "other-ci", app_id: 4 },
      ...CHECKS,
    ]);
  },
);

test(
  "the protected branch failing stops the run and the integration branch gets no call",
  { skip },
  (t) => {
    const table = [
      AUTH_OK,
      VIEW_OK,
      ADMIN_OK,
      exists("main"),
      exists("develop"),
      protFail("main", 1, SERVER),
      prot("develop", FLOOR(false)),
      rulesRow("main"),
      rulesRow("develop"),
      putOk("develop"),
    ];
    const { stub, repo } = setup(t, table, DRIVER_BOTH);
    assertOneFailure(run(stub, repo), /500/);
    assert.ok(stub.argv().every((a) => !a.join(" ").includes("develop")));
    assert.equal(puts(stub).length, 0);
  },
);

for (const [index, [label, args]] of [
  ["--probe without --branch", ["--probe"]],
  ["--branch without --probe", ["--branch", "main"]],
  ["a repeated --probe", ["--probe", "--probe", "--branch", "main"]],
  ["a repeated --branch", ["--probe", "--branch", "a", "--branch", "b"]],
  ["a repeated --repo", ["--repo", "x"]],
  ["an unknown argument", ["--frobnicate"]],
  ["a --branch with no value", ["--probe", "--branch"]],
].entries()) {
  test(
    index === 0
      ? `${label} exits 1 with the usage and 0 gh calls`
      : `parseArgs refuses ${label} with the usage`,
    { skip: skipIf(index === 0) },
    (t) => {
      if (index !== 0) {
        assert.throws(
          () => parseArgs(["--repo", "r", ...args]),
          failure(/usage/),
        );
        return;
      }
      const { stub, repo } = setup(t, []);
      assertOneFailure(run(stub, repo, args), /usage/);
      assert.equal(stub.calls().length, 0);
    },
  );
}

for (const mode of ["apply", "probe"]) {
  test(
    `${mode} with gh signed out prints one gh auth login line per remote step, exits 0 and writes nothing`,
    { skip },
    (t) => {
      const { stub, repo } = setup(
        t,
        [{ match: ["auth", "status"], status: 1, stderr: "not logged in\n" }],
        mode === "apply" ? DRIVER_BOTH : null,
      );
      const out = mode === "apply" ? run(stub, repo) : probe(stub, repo);
      assert.equal(out.status, 0, out.stderr);
      const got = lines(out.stdout);
      assert.equal(got.length, mode === "apply" ? 2 : 1);
      for (const line of got) {
        assert.ok(line.startsWith("🔴 "), line);
        assert.match(line, /gh auth login/);
      }
      assert.equal(stub.calls().length, 2);
      assertSafe(stub);
    },
  );

  test(
    `${mode} with gh missing prints the gh auth login line and exits 0`,
    { skip },
    (t) => {
      const { stub, repo } = setup(
        t,
        [],
        mode === "apply" ? DRIVER_BOTH : null,
      );
      const empty = makeTemp("prov-protection-nopath-");
      t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
      const args =
        mode === "apply"
          ? [SCRIPT, "--repo", repo]
          : [SCRIPT, "--repo", repo, "--probe", "--branch", "main"];
      const out = spawnSync(process.execPath, args, {
        encoding: "utf8",
        env: { ...process.env, PATH: empty },
      });
      assert.equal(out.status, 0, out.stderr);
      const got = lines(out.stdout);
      assert.equal(got.length, mode === "apply" ? 2 : 1);
      for (const line of got) {
        assert.ok(line.startsWith("🔴 "), line);
        assert.match(line, /gh auth login/);
      }
      assert.equal(stub.calls().length, 0);
    },
  );
}

test(
  "a local-only run with every answer none makes no gh call even with gh signed out",
  { skip },
  (t) => {
    const { stub, repo } = setup(
      t,
      [{ match: ["auth", "status"], status: 1 }],
      {
        ...DRIVER_MAIN,
        protectedBranchProtection: "none",
        integrationBranchProtection: "external",
      },
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(stub.calls().length, 0);
    assert.equal(lines(out.stdout).length, 2);
  },
);

// A 403 reads as failed and a 404 that is not "Branch not protected" as missing, and apply stops on both; the first row of each runs the script.
for (const [index, [label, stderr]] of [...OTHER_403, ...OTHER_404].entries()) {
  const spawned = index === 0 || index === OTHER_403.length;
  test(
    spawned
      ? `apply: a protection GET failing with ${label} exits 1 with 0 PUT calls`
      : `classifyProtectionRead reads a protection GET failing with ${label} as ${index < OTHER_403.length ? "failed" : "missing"}`,
    { skip: skipIf(spawned) },
    (t) => {
      if (!spawned) {
        const kind = index < OTHER_403.length ? "failed" : "missing";
        assert.equal(classifyProtectionRead({ status: 1, stderr }), kind);
        return;
      }
      const table = mainTable({ current: null }).map((r) =>
        r.match[1] === pr("main") ? protFail("main", 1, stderr) : r,
      );
      const { stub, repo } = setup(t, table);
      assertOneFailure(run(stub, repo), /protection read/);
      assert.equal(puts(stub).length, 0);
      assertSafe(stub);
    },
  );
}

function readBackRun(t, { current = null, readBack }) {
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  withCi(repo);
  return { stub, out: run(stub, repo) };
}

test(
  "a read-back missing one required check exits 1 naming the check",
  { skip },
  (t) => {
    const readBack = FLOOR(true, {
      required_status_checks: {
        strict: false,
        checks: [{ context: "unit-tests", app_id: -1 }],
      },
    });
    const { stub, out } = readBackRun(t, { readBack });
    assertOneFailure(out, /required_status_checks\.checks\[preflight\]/);
    assert.equal(puts(stub).length, 1);
  },
);

test(
  "readBackDifference names required_status_checks when the read-back holds none after checks were sent",
  { skip },
  (t) => {
    assert.match(fieldOf({ readBack: FLOOR(true) }), /required_status_checks/);
  },
);

test(
  "readBackDifference names a carried field the read-back is missing",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_linear_history: { enabled: true },
    });
    const readBack = FLOOR(true, {
      required_status_checks: CHECK_STATUS(CHECKS),
    });
    assert.match(fieldOf({ current, readBack }), /required_linear_history/);
  },
);

test(
  "readBackDifference names a carried flag the read-back flipped",
  { skip },
  (t) => {
    const current = FLOOR(false, { lock_branch: { enabled: true } });
    const readBack = FLOOR(true, {
      lock_branch: { enabled: false },
      required_status_checks: CHECK_STATUS(CHECKS),
    });
    assert.match(fieldOf({ current, readBack }), /lock_branch/);
  },
);

const ALLOW = (users) => ({
  users: users.map((login) => ({ login })),
  teams: [],
  apps: [],
});
const CHECK_STATUS = (checks) => ({ strict: false, checks });

test(
  "readBackDifference names the restrictions list when the read-back is one entry shorter",
  { skip },
  (t) => {
    const current = FLOOR(false, { restrictions: ALLOW(["a", "b"]) });
    const readBack = FLOOR(true, {
      restrictions: ALLOW(["a"]),
      required_status_checks: CHECK_STATUS(CHECKS),
    });
    assert.match(fieldOf({ current, readBack }), /restrictions\.users/);
  },
);

test(
  "a read-back holding the same restrictions list in another order passes",
  { skip },
  (t) => {
    const current = FLOOR(false, { restrictions: ALLOW(["a", "b"]) });
    const readBack = FLOOR(true, {
      restrictions: ALLOW(["b", "a"]),
      required_status_checks: CHECK_STATUS(CHECKS),
    });
    assert.equal(fieldOf({ current, readBack }), null);
  },
);

test(
  "readBackDifference names a kept check whose app_id the read-back changed",
  { skip },
  (t) => {
    const current = FLOOR(false, {
      required_status_checks: CHECK_STATUS([{ context: "ext", app_id: 5 }]),
    });
    const readBack = FLOOR(true, {
      required_status_checks: CHECK_STATUS([
        { context: "ext", app_id: 6 },
        ...CHECKS,
      ]),
    });
    assert.match(
      fieldOf({ current, readBack }),
      /required_status_checks\.checks\[ext\]/,
    );
  },
);

test(
  "a read-back that gives a real app_id to a check sent with -1 passes and the printed checks are the read-back's",
  { skip },
  (t) => {
    const readBack = FLOOR(true, {
      required_status_checks: CHECK_STATUS([
        { context: "unit-tests", app_id: 15368 },
        { context: "preflight", app_id: 15368 },
        { context: "bonus", app_id: 1 },
      ]),
    });
    assert.equal(fieldOf({ readBack }), null);
    const { out } = readBackRun(t, { readBack });
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /required checks: unit-tests, preflight, bonus/);
  },
);
