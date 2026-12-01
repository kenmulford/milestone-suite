"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("../../../tests/helpers/temp.js");
const { createGhStub } = require("../../../tests/helpers/gh.js");

const SCRIPTS = path.join(__dirname, "..", "scripts");
const SCRIPT = path.join(SCRIPTS, "provision-protection.js");
const skip =
  process.platform === "win32" ? "the gh stub is a POSIX executable" : false;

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
  ["an SSO block", "gh: Resource protected by organization SAML enforcement (HTTP 403)\n"],
  ["a bare Forbidden", FORBIDDEN],
];
const OTHER_404 = [
  ["Branch not found", "gh: Branch not found (HTTP 404)\n"],
  ["Not Found", NOT_FOUND],
];

const AUTH_OK = { match: ["auth", "status"] };
const VIEW_OK = {
  match: ["repo", "view"],
  stdout: JSON.stringify({ nameWithOwner: SLUG }),
};
const admin = (permissions) => ({
  match: ["api", `repos/${SLUG}`],
  stdout: JSON.stringify({ permissions }),
});
const ADMIN_OK = admin({ admin: true });
const exists = (b) => ({ match: ["api", br(b)], stdout: "{}" });
const prot = (b, body) => ({ match: ["api", pr(b)], stdout: JSON.stringify(body) });
const protFail = (b, status, stderr) => ({ match: ["api", pr(b)], status: 1, stderr });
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

function setup(t, table, driver = DRIVER_MAIN) {
  const stub = createGhStub(table);
  const repo = makeTemp("prov-protection-repo-");
  t.after(() => {
    stub.dispose();
    fs.rmSync(repo, { recursive: true, force: true });
  });
  if (driver !== null) {
    fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".milestone-config", "driver.json"),
      typeof driver === "string" ? driver : JSON.stringify(driver),
    );
  }
  return { stub, repo };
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
  stub.argv().filter((a) => a.length === 2 && a[1] === pr(b));

// The three stub rules of the issue, checked in every test.
function assertSafe(stub) {
  for (const { argv } of stub.calls()) {
    assert.ok(!argv.includes("--default-branch"), JSON.stringify(argv));
    assert.ok(!argv.includes("--force"), JSON.stringify(argv));
    assert.ok(!argv.includes("DELETE"), JSON.stringify(argv));
  }
}

function assertFail(out, pattern) {
  assert.equal(out.status, 1, out.stdout + out.stderr);
  const lines = out.stderr.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, out.stderr);
  assert.ok(lines[0].startsWith("🔴 "), lines[0]);
  assert.match(lines[0], pattern);
}

const lines = (text) => text.split("\n").filter(Boolean);

function loadScript() {
  return require(SCRIPT);
}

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
  const { mapProtection } = loadScript();
  assert.deepStrictEqual(mapProtection(FULL_GET), {
    required_status_checks: { strict: true, checks: [{ context: "ci", app_id: -1 }] },
    enforce_admins: true,
    required_pull_request_reviews: {
      required_approving_review_count: 2,
      dismiss_stale_reviews: true,
      require_code_owner_reviews: true,
      require_last_push_approval: true,
      dismissal_restrictions: { users: ["ann"], teams: ["core"], apps: ["bot"] },
      bypass_pull_request_allowances: { users: ["bo"], teams: ["ops"], apps: ["deploy"] },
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
      const { mapProtection } = loadScript();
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
    (v) => ({ required_pull_request_reviews: { bypass_pull_request_allowances: v } }),
    (b) => b.required_pull_request_reviews.bypass_pull_request_allowances,
  ],
};
for (const [slot, [wrap, pick]] of Object.entries(LIST_SLOTS)) {
  test(`mapProtection sends ${slot} holding users, teams and apps as logins and slugs`, () => {
    const { mapProtection } = loadScript();
    const got = pick(
      mapProtection(
        wrap({
          users: [{ login: "a" }, { login: "b" }],
          teams: [{ slug: "t" }],
          apps: [{ slug: "x" }],
        }),
      ),
    );
    assert.deepStrictEqual(got, { users: ["a", "b"], teams: ["t"], apps: ["x"] });
  });
  test(`mapProtection sends ${slot} with each list empty or null as empty lists`, () => {
    const { mapProtection } = loadScript();
    const empty = { users: [], teams: [], apps: [] };
    assert.deepStrictEqual(pick(mapProtection(wrap(empty))), empty);
    assert.deepStrictEqual(
      pick(mapProtection(wrap({ users: null, teams: null, apps: null }))),
      empty,
    );
  });
}

test("mapProtection keeps a null restrictions and drops a null dismissal_restrictions", () => {
  const { mapProtection } = loadScript();
  const body = mapProtection({
    restrictions: null,
    required_pull_request_reviews: { dismissal_restrictions: null },
  });
  assert.strictEqual(body.restrictions, null);
  assert.ok(!("dismissal_restrictions" in body.required_pull_request_reviews));
});

test("mapProtection turns contexts only into checks with app_id -1", () => {
  const { mapProtection } = loadScript();
  assert.deepStrictEqual(
    mapProtection({ required_status_checks: { strict: false, contexts: ["a", "b"] } })
      .required_status_checks,
    { strict: false, checks: [{ context: "a", app_id: -1 }, { context: "b", app_id: -1 }] },
  );
});

test("mapProtection keeps checks only with their app_id and sends -1 for a null one", () => {
  const { mapProtection } = loadScript();
  assert.deepStrictEqual(
    mapProtection({
      required_status_checks: {
        strict: true,
        checks: [{ context: "a", app_id: 7 }, { context: "b", app_id: null }],
      },
    }).required_status_checks,
    { strict: true, checks: [{ context: "a", app_id: 7 }, { context: "b", app_id: -1 }] },
  );
});

test("mapProtection adds a name only in contexts beside the checks and sends no contexts", () => {
  const { mapProtection } = loadScript();
  const got = mapProtection({
    required_status_checks: {
      strict: true,
      contexts: ["a", "b"],
      checks: [{ context: "a", app_id: 9 }],
    },
  }).required_status_checks;
  assert.deepStrictEqual(got, {
    strict: true,
    checks: [{ context: "a", app_id: 9 }, { context: "b", app_id: -1 }],
  });
});

test("mapProtection with no required_status_checks and no restrictions gives nulls", () => {
  const { mapProtection } = loadScript();
  const body = mapProtection(FLOOR(false));
  assert.strictEqual(body.required_status_checks, null);
  assert.strictEqual(body.restrictions, null);
});

const BAD_GETS = [
  ["an unknown scalar", { foo: 1 }, /foo/],
  ["an unknown array", { foo: [] }, /foo/],
  ["an unknown object without enabled", { foo: { x: 1 } }, /foo/],
  ["an enabled object holding another key", { foo: { enabled: true, extra: 1 } }, /foo/],
  ["an unknown null", { foo: null }, /foo/],
  ["a named enabled field that is null", { lock_branch: null }, /lock_branch/],
  ["an enabled that is not a boolean", { lock_branch: { enabled: "yes" } }, /lock_branch/],
  ["an unknown reviews key", { required_pull_request_reviews: { bogus: 1 } }, /bogus/],
  ["a strict that is not a boolean", { required_status_checks: { strict: "yes" } }, /strict/],
  ["a check whose app_id is a string", { required_status_checks: { checks: [{ context: "a", app_id: "x" }] } }, /app_id/],
  ["a check with no context", { required_status_checks: { checks: [{ app_id: 1 }] } }, /context/],
  ["a user with no login", { restrictions: { users: [{}] } }, /restrictions/],
  ["a count that is not a number", { required_pull_request_reviews: { required_approving_review_count: "2" } }, /required_approving_review_count/],
  ["protection that is an array", [], /JSON object/],
  ["protection that is null", null, /JSON object/],
  ["protection that is a string", "x", /JSON object/],
];
for (const [label, get, pattern] of BAD_GETS) {
  test(`mapProtection throws naming the field for ${label}`, () => {
    const { mapProtection } = loadScript();
    assert.throws(() => mapProtection(get), pattern);
  });
}

test("applyFloor on no protection gives the floor alone", () => {
  const { applyFloor } = loadScript();
  assert.deepStrictEqual(
    applyFloor(null, { enforceAdmins: true, addChecks: false }),
    FLOOR_PUT(true),
  );
  assert.deepStrictEqual(
    applyFloor(null, { enforceAdmins: false, addChecks: true }),
    FLOOR_PUT(false, { required_status_checks: { strict: false, checks: CHECKS } }),
  );
});

test("applyFloor keeps a check named unit-tests under its own app_id once and keeps strict", () => {
  const { applyFloor, mapProtection } = loadScript();
  const body = mapProtection({
    required_status_checks: {
      strict: true,
      checks: [{ context: "unit-tests", app_id: 15368 }, { context: "ext", app_id: 3 }],
    },
  });
  assert.deepStrictEqual(
    applyFloor(body, { enforceAdmins: true, addChecks: true }).required_status_checks,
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
  const { applyFloor, mapProtection } = loadScript();
  const body = mapProtection({
    required_status_checks: { strict: true, contexts: ["ext"] },
  });
  assert.deepStrictEqual(
    applyFloor(body, { enforceAdmins: true, addChecks: false }).required_status_checks,
    { strict: true, checks: [{ context: "ext", app_id: -1 }] },
  );
});

test("applyFloor never lowers an approval count or drops a restrictions allowlist, and raises force pushes", () => {
  const { applyFloor, mapProtection } = loadScript();
  const body = mapProtection({
    ...FULL_GET,
    allow_force_pushes: { enabled: true },
    allow_deletions: { enabled: true },
  });
  const got = applyFloor(body, { enforceAdmins: true, addChecks: false });
  assert.strictEqual(got.required_pull_request_reviews.required_approving_review_count, 2);
  assert.deepStrictEqual(got.restrictions, { users: ["cy"], teams: ["dev"], apps: ["app"] });
  assert.strictEqual(got.allow_force_pushes, false);
  assert.strictEqual(got.allow_deletions, false);
  assert.strictEqual(got.required_linear_history, true);
});

test("parsePages reads one page and two pages printed back to back", () => {
  const { parsePages } = loadScript();
  assert.deepStrictEqual(parsePages('[{"type":"a"}]'), [{ type: "a" }]);
  assert.deepStrictEqual(
    parsePages('[{"type":"a]["}]\n[{"type":"b"}]\n[]\n'),
    [{ type: "a][" }, { type: "b" }],
  );
});

for (const [label, text] of [
  ["empty output", ""],
  ["an object", '{"message":"x"}'],
  ["text after a page", '[]\nnope'],
  ["an unterminated page", '[{"type":"a"}'],
]) {
  test(`parsePages throws for ${label}`, () => {
    const { parsePages } = loadScript();
    assert.throws(() => parsePages(text));
  });
}

// ---- the script ----

test("no protection: one PUT carrying the floor on stdin, then one read-back GET", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null }));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  const [call] = puts(stub);
  assert.equal(puts(stub).length, 1);
  assert.deepStrictEqual(call.argv, ["api", "-X", "PUT", pr("main"), "--input", "-"]);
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
});

test("a ci.yml that emit-ci-workflow accepts adds unit-tests and preflight and keeps the existing checks and fields", { skip }, (t) => {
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
    required_status_checks: { strict: true, checks: [{ context: "ext", app_id: 5 }, ...CHECKS] },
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
});

test("emit-ci-workflow --check exiting 3 adds no check", { skip }, (t) => {
  const current = FLOOR(false, {
    required_status_checks: { strict: false, contexts: ["ext"], checks: [{ context: "ext", app_id: 5 }] },
  });
  const readBack = FLOOR(true, {
    required_status_checks: { strict: false, checks: [{ context: "ext", app_id: 5 }] },
  });
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.deepStrictEqual(JSON.parse(puts(stub)[0].stdin).required_status_checks, {
    strict: false,
    checks: [{ context: "ext", app_id: 5 }],
  });
  assertSafe(stub);
});

test("emit-ci-workflow --check exiting 1 adds no check", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null }));
  const scripts = makeTemp("prov-protection-scripts-");
  t.after(() => fs.rmSync(scripts, { recursive: true, force: true }));
  fs.copyFileSync(SCRIPT, path.join(scripts, "provision-protection.js"));
  fs.copyFileSync(path.join(SCRIPTS, "consumer.js"), path.join(scripts, "consumer.js"));
  fs.writeFileSync(
    path.join(scripts, "emit-ci-workflow.js"),
    "process.exitCode = 1;\n",
  );
  const out = stub.run(
    process.execPath,
    [path.join(scripts, "provision-protection.js"), "--repo", repo],
  );
  assert.equal(out.status, 0, out.stderr);
  assert.strictEqual(JSON.parse(puts(stub)[0].stdin).required_status_checks, null);
  assertSafe(stub);
});

for (const [label, status, stderr, expected] of [
  ["200", 0, "", "available\n"],
  ["404 Branch not protected", 1, NOT_PROTECTED, "available\n"],
  ["404 Branch not found", 1, "gh: Branch not found (HTTP 404)\n", "available\n"],
  ["404 Not Found", 1, NOT_FOUND, "available\n"],
  ["403 Upgrade to GitHub", 1, UPGRADE, "unavailable: plan\n"],
]) {
  test(`--probe on a ${label} from the protection endpoint prints ${expected.trim()}`, { skip }, (t) => {
    const { stub, repo } = setup(
      t,
      [
        AUTH_OK,
        VIEW_OK,
        ADMIN_OK,
        status === 0 ? prot("main", FLOOR(true)) : protFail("main", status, stderr),
      ],
      null,
    );
    const out = probe(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, expected);
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  });
}

for (const [label, stderr] of OTHER_403) {
  test(`--probe on a 403 that is ${label} exits 1 and does not answer unavailable: plan`, { skip }, (t) => {
    const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK, ADMIN_OK, protFail("main", 1, stderr)], null);
    const out = probe(stub, repo);
    assertFail(out, /403/);
    assert.equal(out.stdout, "");
    assertSafe(stub);
  });
}

test("--probe with a 500 from the protection endpoint exits 1", { skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK, ADMIN_OK, protFail("main", 1, SERVER)], null);
  assertFail(probe(stub, repo), /500/);
  assertSafe(stub);
});

test("--probe puts a branch with a slash in the path as one %2F", { skip }, (t) => {
  const { stub, repo } = setup(t, [AUTH_OK, VIEW_OK, ADMIN_OK, prot("release/1.0", FLOOR(true))], null);
  const out = probe(stub, repo, "release/1.0");
  assert.equal(out.stdout, "available\n");
  const last = stub.argv().at(-1);
  assert.equal(last[1], `repos/${SLUG}/branches/release%2F1.0/protection`);
  assert.equal((last[1].match(/%2F/g) || []).length, 1);
});

for (const [label, permissions] of [
  ["false", { admin: false }],
  ["missing", undefined],
  ["null", null],
  ["an object with no admin", {}],
]) {
  test(`permissions ${label}: apply exits 0 with 0 PUT and names the admin permission, probe prints unavailable: not admin`, { skip }, (t) => {
    const table = [AUTH_OK, VIEW_OK, admin(permissions), exists("main"), protFail("main", 1, NOT_PROTECTED)];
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
  });
}

test("a plan-tier 403 on the protection GET exits 0 with 0 PUT calls", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null }).map((r) =>
    r.match[1] === pr("main") ? protFail("main", 1, UPGRADE) : r,
  ));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(puts(stub).length, 0);
  assert.equal(lines(out.stdout).filter((l) => /plan/.test(l)).length, 1);
  assertSafe(stub);
});

test("an absent answer key makes no gh call for that branch and writes nothing", { skip }, (t) => {
  const { stub, repo } = setup(t, [], { protectedBranch: "main", integrationBranch: "develop" });
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(stub.calls().length, 0);
  assert.equal(lines(out.stdout).length, 2);
});

test("an absent integration key leaves the integration branch alone while the protected branch is written", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null }));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(puts(stub).length, 1);
  assert.ok(stub.argv().every((a) => !a.join(" ").includes("develop")));
});

for (const answer of ["none", "external"]) {
  test(`an answer of ${answer} makes 0 PUT calls and prints one line naming it`, { skip }, (t) => {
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
  });
}

for (const type of ["update", "pull_request", "required_status_checks"]) {
  test(`a ruleset holding a ${type} rule gives 0 PUT calls`, { skip }, (t) => {
    const { stub, repo } = setup(
      t,
      mainTable({ current: null, rules: JSON.stringify([{ type: "deletion" }, { type }]) }),
    );
    const out = run(stub, repo);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(puts(stub).length, 0);
    assert.match(out.stdout, new RegExp(type));
    assertSafe(stub);
  });
}

test("the ruleset call passes --paginate and a second page holding an update rule gives 0 PUT calls", { skip }, (t) => {
  const { stub, repo } = setup(
    t,
    mainTable({ current: null, rules: '[{"type":"deletion"}]\n[{"type":"update"}]\n' }),
  );
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(puts(stub).length, 0);
  assert.ok(stub.argv().some((a) => a[1] === rl("main") && a.includes("--paginate")));
});

test("a ruleset of another type does not block the write", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null, rules: '[{"type":"deletion"}]' }));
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
    assertFail(out, /rules|ruleset/);
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  });
}

test("an empty array of rules lets the write through", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null, rules: "[]" }));
  assert.equal(run(stub, repo).status, 0);
  assert.equal(puts(stub).length, 1);
});

test("equal branch names make one PUT with the integration answer and enforce_admins false", { skip }, (t) => {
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
  assert.equal(lines(out.stdout).length, 1);
  assertSafe(stub);
});

test("both branches: the protected branch first with enforce_admins true, then the integration branch with false", { skip }, (t) => {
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
    [[pr("main"), true], [pr("develop"), false]],
  );
  assert.equal(lines(out.stdout).length, 2);
});

test("a branch whose GET already meets the floor and holds the required checks gets 0 PUT calls", { skip }, (t) => {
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
});

test("an existing approval count above 0 and a restrictions allowlist stay in the PUT", { skip }, (t) => {
  const current = FLOOR(false, {
    required_pull_request_reviews: {
      url: "u",
      dismiss_stale_reviews: true,
      require_code_owner_reviews: false,
      required_approving_review_count: 2,
      require_last_push_approval: false,
    },
    restrictions: { url: "u", users: [{ login: "cy" }], teams: [], apps: [{ slug: "app" }] },
  });
  const readBack = { ...current, enforce_admins: { url: "u", enabled: true } };
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  const body = JSON.parse(puts(stub)[0].stdin);
  assert.equal(body.required_pull_request_reviews.required_approving_review_count, 2);
  assert.equal(body.required_pull_request_reviews.dismiss_stale_reviews, true);
  assert.deepStrictEqual(body.restrictions, { users: ["cy"], teams: [], apps: ["app"] });
  assert.equal(body.enforce_admins, true);
});

test("a protected branch with protection but no required_pull_request_reviews gets the requirement added", { skip }, (t) => {
  const current = FLOOR(true);
  delete current.required_pull_request_reviews;
  const { stub, repo } = setup(t, mainTable({ current }));
  assert.equal(run(stub, repo).status, 0);
  assert.deepStrictEqual(JSON.parse(puts(stub)[0].stdin).required_pull_request_reviews, {
    required_approving_review_count: 0,
  });
});

test("protection met except for one missing check makes one PUT", { skip }, (t) => {
  const current = FLOOR(true, {
    required_status_checks: { strict: false, checks: [{ context: "unit-tests", app_id: -1 }] },
  });
  const readBack = FLOOR(true, { required_status_checks: { strict: false, checks: CHECKS } });
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  withCi(repo);
  assert.equal(run(stub, repo).status, 0);
  assert.equal(puts(stub).length, 1);
  assert.deepStrictEqual(JSON.parse(puts(stub)[0].stdin).required_status_checks.checks, CHECKS);
});

test("an integration branch holding enforce_admins true gets 0 PUT calls and exit 1 naming the deadlock", { skip }, (t) => {
  const { stub, repo } = setup(
    t,
    [AUTH_OK, VIEW_OK, ADMIN_OK, exists("develop"), prot("develop", FLOOR(true)), rulesRow("develop"), putOk("develop")],
    DRIVER_INT,
  );
  const out = run(stub, repo);
  assertFail(out, /deadlock/);
  assert.equal(puts(stub).length, 0);
  assertSafe(stub);
});

test("a ruleset on the integration branch is checked before the enforce_admins refusal", { skip }, (t) => {
  const { stub, repo } = setup(
    t,
    [AUTH_OK, VIEW_OK, ADMIN_OK, exists("develop"), prot("develop", FLOOR(true)), rulesRow("develop", '[{"type":"update"}]'), putOk("develop")],
    DRIVER_INT,
  );
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(puts(stub).length, 0);
});

const MISMATCHES = [
  ["required_pull_request_reviews", (b) => { delete b.required_pull_request_reviews; }],
  ["allow_force_pushes", (b) => { b.allow_force_pushes = { enabled: true }; }],
  ["allow_deletions", (b) => { b.allow_deletions = { enabled: true }; }],
  ["enforce_admins", (b) => { b.enforce_admins = { enabled: false }; }],
];
for (const [field, change] of MISMATCHES) {
  test(`a read-back differing on ${field} exits 1 naming it`, { skip }, (t) => {
    const readBack = FLOOR(true);
    change(readBack);
    const { stub, repo } = setup(t, mainTable({ current: null, readBack }));
    const out = run(stub, repo);
    assertFail(out, new RegExp(field));
    assert.equal(puts(stub).length, 1);
    assert.equal(protGets(stub, "main").length, 2);
    assertSafe(stub);
  });
}

test("a read-back with a lower approval count than the PUT exits 1 naming the count", { skip }, (t) => {
  const current = FLOOR(false, {
    required_pull_request_reviews: { required_approving_review_count: 2 },
  });
  const readBack = FLOOR(true, {
    required_pull_request_reviews: { required_approving_review_count: 1 },
  });
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  assertFail(run(stub, repo), /required_approving_review_count/);
});

test("a failing PUT exits 1 and makes no read-back", { skip }, (t) => {
  const table = mainTable({ current: null }).map((r) =>
    r.match[1] === "-X" ? { ...r, status: 1, stdout: "", stderr: SERVER } : r,
  );
  const { stub, repo } = setup(t, table);
  assertFail(run(stub, repo), /500/);
  assert.equal(protGets(stub, "main").length, 1);
  assertSafe(stub);
});

test("a failing read-back exits 1", { skip }, (t) => {
  const table = mainTable({ current: null });
  table[5] = protFail("main", 1, SERVER);
  const { stub, repo } = setup(t, table);
  assertFail(run(stub, repo), /read-back/);
  assert.equal(puts(stub).length, 1);
});

test("a read-back that is not a JSON object exits 1", { skip }, (t) => {
  const table = mainTable({ current: null });
  table[5] = { match: ["api", pr("main")], stdout: "[]" };
  const { stub, repo } = setup(t, table);
  assertFail(run(stub, repo), /read-back/);
});

for (const answer of ["maybe", 5, null, ["floor"], ""]) {
  test(`an unrecognized protection answer ${JSON.stringify(answer)} exits 1 naming floor, none and external with 0 gh calls`, { skip }, (t) => {
    const { stub, repo } = setup(t, [], { ...DRIVER_MAIN, protectedBranchProtection: answer });
    const out = run(stub, repo);
    assertFail(out, /floor.*none.*external/);
    assert.match(out.stderr, /protectedBranchProtection/);
    assert.equal(stub.calls().length, 0);
  });
}

test("an unrecognized integration answer exits 1 before any gh call even when the protected answer is floor", { skip }, (t) => {
  const { stub, repo } = setup(t, [], { ...DRIVER_BOTH, integrationBranchProtection: "yes" });
  assertFail(run(stub, repo), /integrationBranchProtection/);
  assert.equal(stub.calls().length, 0);
});

test("a driver.json saved with CRLF and a BOM reads the same as one without", { skip }, (t) => {
  const plain = setup(t, mainTable({ current: null }));
  const text = `\uFEFF${JSON.stringify(DRIVER_MAIN, null, 2).replace(/\n/g, "\r\n")}\r\n`;
  const odd = setup(t, mainTable({ current: null }), text);
  const a = run(plain.stub, plain.repo);
  const b = run(odd.stub, odd.repo);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.stdout, a.stdout);
  assert.deepStrictEqual(puts(odd.stub), puts(plain.stub));
  assert.equal(puts(odd.stub).length, 1);
});

for (const [label, driver] of [
  ["missing", null],
  ["an array", "[]"],
  ["null", "null"],
  ["invalid JSON", "{"],
]) {
  test(`a driver.json that is ${label} exits 1 with 0 gh calls`, { skip }, (t) => {
    const { stub, repo } = setup(t, [], driver);
    assertFail(run(stub, repo), /driver\.json/);
    assert.equal(stub.calls().length, 0);
  });
}

for (const key of ["protectedBranch", "integrationBranch"]) {
  for (const [label, value] of [["missing", undefined], ["empty", ""], ["not a string", 3]]) {
    test(`${key} ${label} for a floor branch exits 1 naming the key with 0 gh calls`, { skip }, (t) => {
      const driver = { ...DRIVER_BOTH, [key]: value };
      const { stub, repo } = setup(t, [], driver);
      assertFail(run(stub, repo), new RegExp(key));
      assert.equal(stub.calls().length, 0);
    });
  }
  test(`${key} that git refuses exits 1 naming the key with 0 gh calls`, { skip }, (t) => {
    const { stub, repo } = setup(t, [], { ...DRIVER_BOTH, [key]: "a..b" });
    assertFail(run(stub, repo), new RegExp(`${key}.*not a valid branch name`));
    assert.equal(stub.calls().length, 0);
  });
}

test("--probe with a branch name git refuses exits 1 naming --branch with 0 gh calls", { skip }, (t) => {
  const { stub, repo } = setup(t, [], null);
  assertFail(probe(stub, repo, "a..b"), /--branch.*not a valid branch name/);
  assert.equal(stub.calls().length, 0);
});

test("a branch with a slash is put in every path as one %2F", { skip }, (t) => {
  const b = "release/1.0";
  const { stub, repo } = setup(
    t,
    mainTable({ current: null, branch: b }),
    { ...DRIVER_MAIN, protectedBranch: b },
  );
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

test("a branch that does not exist exits 1 naming it and reads no protection", { skip }, (t) => {
  const table = mainTable({ current: null }).map((r) =>
    r.match[1] === br("main") ? { ...r, status: 1, stdout: "", stderr: NOT_FOUND } : r,
  );
  const { stub, repo } = setup(t, table);
  assertFail(run(stub, repo), /main/);
  assert.equal(protGets(stub, "main").length, 0);
  assert.equal(puts(stub).length, 0);
});

test("a 403 on the protection GET with admin true is the plan tier, any other failure exits 1", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: null }).map((r) =>
    r.match[1] === pr("main") ? protFail("main", 1, SERVER) : r,
  ));
  assertFail(run(stub, repo), /500/);
  assert.equal(puts(stub).length, 0);
});

for (const [label, stdout] of [["an array", "[]"], ["null", "null"], ["text", "nope"]]) {
  test(`a protection answer that is ${label} exits 1 with 0 PUT calls`, { skip }, (t) => {
    const table = mainTable({ current: null }).map((r) =>
      r.match[1] === pr("main") ? { ...r, status: 0, stdout, stderr: "" } : r,
    );
    const { stub, repo } = setup(t, table);
    assertFail(run(stub, repo), /protection/);
    assert.equal(puts(stub).length, 0);
  });
}

test("a field the mapping does not name exits 1 naming it with 0 PUT calls", { skip }, (t) => {
  const { stub, repo } = setup(t, mainTable({ current: FLOOR(false, { mystery_rule: 1 }) }));
  assertFail(run(stub, repo), /mystery_rule/);
  assert.equal(puts(stub).length, 0);
  assertSafe(stub);
});

test("a GET holding allowlists sends them as logins and slugs", { skip }, (t) => {
  const readBack = { ...FULL_GET, enforce_admins: { url: "u", enabled: true } };
  const current = { ...FULL_GET, enforce_admins: { url: "u", enabled: false } };
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  const body = JSON.parse(puts(stub)[0].stdin);
  assert.deepStrictEqual(body.restrictions, { users: ["cy"], teams: ["dev"], apps: ["app"] });
  assert.deepStrictEqual(body.required_pull_request_reviews.dismissal_restrictions, {
    users: ["ann"],
    teams: ["core"],
    apps: ["bot"],
  });
  assert.deepStrictEqual(body.required_pull_request_reviews.bypass_pull_request_allowances, {
    users: ["bo"],
    teams: ["ops"],
    apps: ["deploy"],
  });
});

test("a GET holding required_linear_history and an unknown check keeps both", { skip }, (t) => {
  const current = FLOOR(false, {
    required_linear_history: { enabled: true },
    required_status_checks: { strict: false, checks: [{ context: "other-ci", app_id: 4 }] },
  });
  const readBack = FLOOR(true, {
    required_linear_history: { enabled: true },
    required_status_checks: { strict: false, checks: [{ context: "other-ci", app_id: 4 }, ...CHECKS] },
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
});

test("the protected branch failing stops the run and the integration branch gets no call", { skip }, (t) => {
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
  assertFail(run(stub, repo), /500/);
  assert.ok(stub.argv().every((a) => !a.join(" ").includes("develop")));
  assert.equal(puts(stub).length, 0);
});

for (const [label, args] of [
  ["--probe without --branch", ["--probe"]],
  ["--branch without --probe", ["--branch", "main"]],
  ["a repeated --probe", ["--probe", "--probe", "--branch", "main"]],
  ["a repeated --branch", ["--probe", "--branch", "a", "--branch", "b"]],
  ["a repeated --repo", ["--repo", "x"]],
  ["an unknown argument", ["--frobnicate"]],
  ["a --branch with no value", ["--probe", "--branch"]],
]) {
  test(`${label} exits 1 with the usage and 0 gh calls`, { skip }, (t) => {
    const { stub, repo } = setup(t, []);
    assertFail(run(stub, repo, args), /usage/);
    assert.equal(stub.calls().length, 0);
  });
}

for (const mode of ["apply", "probe"]) {
  test(`${mode} with gh signed out prints one gh auth login line per remote step, exits 0 and writes nothing`, { skip }, (t) => {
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
    assert.equal(stub.calls().length, 1);
    assertSafe(stub);
  });

  test(`${mode} with gh missing prints the gh auth login line and exits 0`, { skip }, (t) => {
    const { stub, repo } = setup(t, [], mode === "apply" ? DRIVER_BOTH : null);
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
  });
}

test("a local-only run with every answer none makes no gh call even with gh signed out", { skip }, (t) => {
  const { stub, repo } = setup(
    t,
    [{ match: ["auth", "status"], status: 1 }],
    { ...DRIVER_MAIN, protectedBranchProtection: "none", integrationBranchProtection: "external" },
  );
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(stub.calls().length, 0);
  assert.equal(lines(out.stdout).length, 2);
});

for (const [label, stderr] of [...OTHER_403, ...OTHER_404]) {
  test(`apply: a protection GET failing with ${label} exits 1 with 0 PUT calls`, { skip }, (t) => {
    const table = mainTable({ current: null }).map((r) =>
      r.match[1] === pr("main") ? protFail("main", 1, stderr) : r,
    );
    const { stub, repo } = setup(t, table);
    assertFail(run(stub, repo), /protection read/);
    assert.equal(puts(stub).length, 0);
    assertSafe(stub);
  });
}

function readBackRun(t, { current = null, readBack }) {
  const { stub, repo } = setup(t, mainTable({ current, readBack }));
  withCi(repo);
  return { stub, out: run(stub, repo) };
}

test("a read-back missing one required check exits 1 naming the check", { skip }, (t) => {
  const readBack = FLOOR(true, {
    required_status_checks: { strict: false, checks: [{ context: "unit-tests", app_id: -1 }] },
  });
  const { stub, out } = readBackRun(t, { readBack });
  assertFail(out, /required_status_checks\.checks\[preflight\]/);
  assert.equal(puts(stub).length, 1);
});

test("a read-back with required_status_checks null after checks were sent exits 1", { skip }, (t) => {
  const { out } = readBackRun(t, { readBack: FLOOR(true) });
  assertFail(out, /required_status_checks/);
});

test("a read-back missing a carried field exits 1 naming it", { skip }, (t) => {
  const current = FLOOR(false, { required_linear_history: { enabled: true } });
  const readBack = FLOOR(true, { required_status_checks: CHECK_STATUS(CHECKS) });
  const { out } = readBackRun(t, { current, readBack });
  assertFail(out, /required_linear_history/);
});

test("a read-back with a carried flag flipped exits 1 naming it", { skip }, (t) => {
  const current = FLOOR(false, { lock_branch: { enabled: true } });
  const readBack = FLOOR(true, {
    lock_branch: { enabled: false },
    required_status_checks: CHECK_STATUS(CHECKS),
  });
  assertFail(readBackRun(t, { current, readBack }).out, /lock_branch/);
});

const ALLOW = (users) => ({ users: users.map((login) => ({ login })), teams: [], apps: [] });
const CHECK_STATUS = (checks) => ({ strict: false, checks });

test("a read-back with a restrictions list one entry shorter exits 1 naming the list", { skip }, (t) => {
  const current = FLOOR(false, { restrictions: ALLOW(["a", "b"]) });
  const readBack = FLOOR(true, {
    restrictions: ALLOW(["a"]),
    required_status_checks: CHECK_STATUS(CHECKS),
  });
  assertFail(readBackRun(t, { current, readBack }).out, /restrictions\.users/);
});

test("a read-back holding the same restrictions list in another order passes", { skip }, (t) => {
  const current = FLOOR(false, { restrictions: ALLOW(["a", "b"]) });
  const readBack = FLOOR(true, {
    restrictions: ALLOW(["b", "a"]),
    required_status_checks: CHECK_STATUS(CHECKS),
  });
  const { stub, out } = readBackRun(t, { current, readBack });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(puts(stub).length, 1);
});

test("a read-back with an app_id that differs from a kept check exits 1 naming the check", { skip }, (t) => {
  const current = FLOOR(false, {
    required_status_checks: CHECK_STATUS([{ context: "ext", app_id: 5 }]),
  });
  const readBack = FLOOR(true, {
    required_status_checks: CHECK_STATUS([{ context: "ext", app_id: 6 }, ...CHECKS]),
  });
  assertFail(readBackRun(t, { current, readBack }).out, /required_status_checks\.checks\[ext\]/);
});

test("a read-back that gives a real app_id to a check sent with -1 passes and the printed checks are the read-back's", { skip }, (t) => {
  const readBack = FLOOR(true, {
    required_status_checks: CHECK_STATUS([
      { context: "unit-tests", app_id: 15368 },
      { context: "preflight", app_id: 15368 },
      { context: "bonus", app_id: 1 },
    ]),
  });
  const { out } = readBackRun(t, { readBack });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /required checks: unit-tests, preflight, bonus/);
});
