"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { cleanEnv } = require("../../../../tests/helpers/repo.js");
const { stubPool, skip: STUB_SKIP } = require("../../../../tests/helpers/gh.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");

const PLUGIN = path.resolve(__dirname, "..", "..");
const HOOKS = path.join(PLUGIN, "hooks");
const ROWS = path.join(PLUGIN, "tests", "data", "protected-branch.cases.tsv");
const POSIX = { skip: process.platform === "win32" && "needs a POSIX shell, a mode bit or a directory descriptor" };
const MATCHER =
  "^mcp__.*[Gg]it[Hh]ub.*__(create_pull_request|update_pull_request|merge_pull_request|push_files|create_or_update_file|delete_file)$";

const PROFILE = { integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["src/**"] };
const temp = tempPool();
const newStub = stubPool();

const tool = (name) => `mcp__plugin_github_github__${name}`;
const reasonOf = (action, branch, integ = "develop") =>
  `milestone-driver: ${action} into '${branch}' is blocked. Agents stop at the integration branch '${integ}'; anything past it is a human step.`;

function mcpEntry() {
  const file = JSON.parse(fs.readFileSync(path.join(HOOKS, "hooks.json"), "utf8"));
  const group = file.hooks.PreToolUse.find((g) => g.matcher === MATCHER);
  return { group, entry: group.hooks[0] };
}

function commandOf(pluginRoot = PLUGIN) {
  const { entry } = mcpEntry();
  return { command: entry.command, args: entry.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", pluginRoot)) };
}

function writeProfile(dir, profile = PROFILE) {
  const text = typeof profile === "string" ? profile : JSON.stringify(profile);
  fs.mkdirSync(path.join(dir, ".milestone-config"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".milestone-config", "driver.json"), text);
}

function project(profile = PROFILE) {
  const dir = temp("guard-mcp-");
  if (profile !== null) writeProfile(dir, profile);
  return dir;
}

function envOf({ stub, extra = {} } = {}) {
  const env = cleanEnv();
  delete env.CLAUDE_PROJECT_DIR;
  const node = path.dirname(process.execPath);
  const rest = env.PATH;
  env.PATH = stub ? [stub.dir, node, rest].join(path.delimiter) : `${node}${path.delimiter}${rest}`;
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

// Runs the hooks.json command with the payload on stdin, as Claude Code does.
function hook(payload, { cwd = temp("guard-mcp-cwd-"), env = envOf(), input, pluginRoot, stdio } = {}) {
  const { command, args } = commandOf(pluginRoot);
  const r = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: Infinity,
    ...(stdio ? { stdio } : { input: input === undefined ? JSON.stringify(payload) : input }),
  });
  let reason = null;
  if (r.stdout !== "") {
    const out = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(out), ["hookSpecificOutput"]);
    assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    reason = out.hookSpecificOutput.permissionDecisionReason;
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, reason };
}

function call(dir, name, toolInput, opts = {}) {
  return hook({ tool_name: tool(name), tool_input: toolInput, cwd: dir }, opts);
}

function passes(r) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout + r.stderr, "");
}

function denied(r, action, branch, integ) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(r.reason, reasonOf(action, branch, integ));
}

function stubbed(table) {
  const stub = newStub(table);
  return { stub, env: envOf({ stub }) };
}

const API = ["api", "repos/o/r"];
const VIEW = (n = "5") => ["pr", "view", n, "-R", "o/r"];
const answer = (match, stdout) => [{ match, stdout }];
const FAIL = [{ match: [], status: 1 }];

test("the hooks.json entry for mcp holds the matcher regex and onFailure block in exec form, and the edit entry holds its matcher and no onFailure", () => {
  const { group, entry } = mcpEntry();
  assert.equal(group.hooks.length, 1);
  assert.deepEqual(entry, {
    type: "command",
    command: "node",
    args: ["${CLAUDE_PLUGIN_ROOT}/hooks/guard.js", "mcp"],
    onFailure: "block",
  });
  const file = JSON.parse(fs.readFileSync(path.join(HOOKS, "hooks.json"), "utf8"));
  const edit = file.hooks.PreToolUse.find((g) => g.matcher === "Write|Edit|NotebookEdit");
  assert.deepEqual(edit.hooks, [
    { type: "command", command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/hooks/guard.js", "edit"] },
  ]);
});

test("the mode applies the matcher to tool_name: a GitHub tool outside the six names and another server's tool exit 0 with no output", () => {
  const dir = project();
  const { stub, env } = stubbed([]);
  for (const name of [
    tool("list_issues"),
    tool("create_pull_requests"),
    "mcp__other__merge_pull_request",
    "mcp__plugin_github_github__merge_pull_request_x",
    "Bash",
  ]) {
    passes(hook({ tool_name: name, tool_input: { owner: "o", repo: "r", pullNumber: 5, base: "main", branch: "main" }, cwd: dir }, { env }));
  }
  assert.deepEqual(stub.argv(), []);
  denied(hook({ tool_name: "mcp__github__create_pull_request", tool_input: { base: "main" }, cwd: dir }, { env }), "opening a PR", "main");
  denied(hook({ tool_name: "mcp__GitHub__create_pull_request", tool_input: { base: "main" }, cwd: dir }, { env }), "opening a PR", "main");
});

// The carried mcp_ rows, each run through the mode with the stub gh the row's gh column describes.
function tableOf(gh) {
  if (gh === "") return [];
  if (gh === "FAIL") return FAIL;
  return gh.split(",").map((part) => {
    const body = part.startsWith("R!") ? part.slice(2) : part;
    if (body.startsWith("DEFAULT=")) return { match: API, stdout: `${body.slice("DEFAULT=".length)}\n` };
    const [pr, base] = body.split("=");
    return { match: VIEW(pr), stdout: `${base}\n` };
  });
}

const rows = fs
  .readFileSync(ROWS, "utf8")
  .split(/\r?\n/)
  .filter((line) => line.trim() !== "" && !line.startsWith("#"))
  .map((line) => line.split("\t"))
  .filter((cols) => cols[2] !== "")
  .map(([name, , toolName, workspace, gh, want, input]) => ({ name, toolName, workspace, gh, want, input }));

for (const row of rows) {
  // A row with a gh answer starts the stub, an extensionless script with a shebang that spawnSync cannot start on Windows without a shell.
  test(row.name, { skip: row.gh === "" ? false : STUB_SKIP }, () => {
    assert.equal(row.workspace, "P");
    const dir = project();
    const { stub, env } = stubbed(tableOf(row.gh));
    const r = hook({ tool_name: row.toolName, tool_input: JSON.parse(row.input), cwd: dir }, { env });
    if (row.want === "allow") passes(r);
    else {
      const [, action, branch] = row.want.split("|");
      denied(r, action, branch);
    }
    if (row.gh === "") assert.deepEqual(stub.argv(), [], "a row with no gh answer started gh");
  });
}

test("the 17 carried mcp_ rows are all run", () => {
  assert.equal(rows.length, 17);
});

test("create_pull_request: the integration branch passes, any other base, a missing base and a base that is not a string are denied", () => {
  const dir = project();
  const { stub, env } = stubbed([]);
  passes(call(dir, "create_pull_request", { base: "develop", head: "x" }, { env }));
  denied(call(dir, "create_pull_request", { base: "main", head: "x" }, { env }), "opening a PR", "main");
  denied(call(dir, "create_pull_request", { base: "feature", head: "x" }, { env }), "opening a PR", "feature");
  for (const base of [undefined, null, "", 5, true, ["develop"], { a: 1 }]) {
    denied(call(dir, "create_pull_request", base === undefined ? { head: "x" } : { base }, { env }), "opening a PR", "unknown base");
  }
  denied(hook({ tool_name: tool("create_pull_request"), cwd: dir }, { env }), "opening a PR", "unknown base");
  assert.deepEqual(stub.argv(), []);
});

test("update_pull_request: no base, null and no key pass, and any other present base is judged", () => {
  const dir = project();
  const { env } = stubbed([]);
  passes(call(dir, "update_pull_request", { owner: "o", repo: "r", pullNumber: 5, title: "x" }, { env }));
  passes(call(dir, "update_pull_request", { pullNumber: 5, base: null }, { env }));
  passes(call(dir, "update_pull_request", { pullNumber: 5, base: "develop" }, { env }));
  denied(call(dir, "update_pull_request", { pullNumber: 5, base: "main" }, { env }), "retargeting a PR", "main");
  for (const base of ["", 0, false, 5, ["develop"], {}]) {
    denied(call(dir, "update_pull_request", { pullNumber: 5, base }, { env }), "retargeting a PR", "unknown base");
  }
});

for (const name of ["push_files", "create_or_update_file", "delete_file"]) {
  test(`${name}: the integration branch and a feature branch pass, a branch of the denylist is denied, and a prefix is dropped`, () => {
    const dir = project({ ...PROFILE, protectedBranch: "live", protectedBranches: ["rel-*"] });
    const { stub, env } = stubbed([]);
    for (const branch of ["develop", "issue/9-x", "refs/heads/develop", "heads/develop", "refs/heads/issue/9-x", "main2"]) {
      passes(call(dir, name, { owner: "o", repo: "r", branch }, { env }));
    }
    for (const [given, judged] of [
      ["main", "main"], ["master", "master"], ["production", "production"], ["release/1.0", "release/1.0"],
      ["live", "live"], ["rel-3", "rel-3"], ["refs/heads/main", "main"], ["heads/main", "main"],
      ["refs/heads/heads/main", "main"], ["heads/refs/heads/release/2", "release/2"],
    ]) {
      denied(call(dir, name, { owner: "o", repo: "r", branch: given }, { env }), "pushing", judged);
    }
    for (const branch of [null, 5, true, ["main"], { a: 1 }, "refs/heads/", "heads/"]) {
      denied(call(dir, name, { owner: "o", repo: "r", branch }, { env }), "pushing", "unknown branch");
    }
    assert.deepEqual(stub.argv(), []);
  });

  test(`${name}: no branch is judged on the default branch, and an answer that is not exactly one line is unknown`, { skip: STUB_SKIP }, () => {
    const dir = project();
    for (const [stdout, want] of [["develop\n", null], ["develop\r\n", null], ["develop", null], ["main\n", "main"], ["issue/9-x\n", null]]) {
      const { stub, env } = stubbed(answer(API, stdout));
      const r = call(dir, name, { owner: "o", repo: "r" }, { env });
      if (want === null) passes(r);
      else denied(r, "pushing", want);
      assert.deepEqual(stub.argv(), [["api", "repos/o/r", "--jq", ".default_branch"]]);
    }
    for (const stdout of ["", "\n", "develop\nmain\n", "main\ndevelop\n", "refs/heads/main\n"]) {
      const { env } = stubbed(answer(API, stdout));
      const r = call(dir, name, { owner: "o", repo: "r" }, { env });
      if (stdout === "refs/heads/main\n") denied(r, "pushing", "main");
      else denied(r, "pushing", "unknown branch");
    }
    const failed = stubbed([{ match: API, stdout: "develop\n", status: 1 }]);
    denied(call(dir, name, { owner: "o", repo: "r" }, { env: failed.env }), "pushing", "unknown branch");
    const unmatched = stubbed([]);
    denied(call(dir, name, { owner: "o", repo: "r" }, { env: unmatched.env }), "pushing", "unknown branch");
  });
}

test("merge_pull_request reads the base with gh pr view by argv: develop passes, any other base and an unreadable answer are denied", { skip: STUB_SKIP }, () => {
  const dir = project();
  const view = ["pr", "view", "5", "-R", "o/r", "--json", "baseRefName", "--jq", ".baseRefName"];
  for (const [stdout, want] of [["develop\n", null], ["develop\r\n", null], ["main\n", "main"], ["release/1\n", "release/1"]]) {
    const { stub, env } = stubbed(answer(VIEW(), stdout));
    const r = call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: 5 }, { env });
    if (want === null) passes(r);
    else denied(r, "merging a PR", want);
    assert.deepEqual(stub.argv(), [view]);
  }
  for (const stdout of ["", "\n", "develop\nmain\n"]) {
    const { env } = stubbed(answer(VIEW(), stdout));
    denied(call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: 5 }, { env }), "merging a PR", "unknown base");
  }
  const failed = stubbed([{ match: VIEW(), stdout: "develop\n", status: 1 }]);
  denied(call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: 5 }, { env: failed.env }), "merging a PR", "unknown base");
  const text = stubbed(answer(VIEW("7"), "develop\n"));
  passes(call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: "7" }, { env: text.env }));
  assert.deepEqual(text.stub.argv()[0].slice(0, 3), ["pr", "view", "7"]);
});

test("owner, repo and pullNumber are data: gh starts only when each is well formed, otherwise the result is unknown", { skip: STUB_SKIP }, () => {
  const dir = project();
  const { stub, env } = stubbed([{ match: [], stdout: "develop\n" }]);
  const badNames = ["", ".", "..", "-x", "--help", "a b", "a;b", "a/b", "a$(x)", "a\nb", "a`b`", "a|b", "é", 5, null, true, ["o"], { a: 1 }];
  for (const bad of badNames) {
    denied(call(dir, "merge_pull_request", { owner: bad, repo: "r", pullNumber: 5 }, { env }), "merging a PR", "unknown base");
    denied(call(dir, "merge_pull_request", { owner: "o", repo: bad, pullNumber: 5 }, { env }), "merging a PR", "unknown base");
    denied(call(dir, "push_files", { owner: bad, repo: "r" }, { env }), "pushing", "unknown branch");
    denied(call(dir, "delete_file", { owner: "o", repo: bad }, { env }), "pushing", "unknown branch");
  }
  for (const bad of [0, -1, 1.5, NaN, "0", "05", "5 ", " 5", "5;x", "--help", "5\n", "1e3", true, null, ["5"], { a: 1 }, 2 ** 60]) {
    denied(call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: bad }, { env }), "merging a PR", "unknown base");
  }
  denied(call(dir, "merge_pull_request", { owner: "o", repo: "r" }, { env }), "merging a PR", "unknown base");
  assert.deepEqual(stub.argv(), []);
  for (const [owner, repo] of [["a-b_c.d", "r.e-po_1"], ["O", ".github"], ["x", "...x"]]) {
    passes(call(dir, "merge_pull_request", { owner, repo, pullNumber: 5 }, { env }));
  }
  assert.equal(stub.argv().length, 3);
});

test("gh runs with NoDefaultCurrentDirectoryInExePath set and its output is read without a size limit", POSIX, () => {
  const dir = project();
  const bin = temp("guard-mcp-bin-");
  const script = (body) => fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const env = { ...envOf(), PATH: [bin, path.dirname(process.execPath), cleanEnv().PATH].join(path.delimiter) };
  script('printf "%s\\n" "$NoDefaultCurrentDirectoryInExePath"');
  denied(call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: 5 }, { env }), "merging a PR", "1");
  script("head -c 3000000 /dev/zero | tr '\\0' x; echo");
  const big = call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: 5 }, { env });
  assert.equal(big.status, 0);
  assert.ok(big.reason.startsWith("milestone-driver: merging a PR into 'xxxxxxxx"), big.reason.slice(0, 80));
  assert.equal(big.reason.includes("unknown base"), false);
});

test("the protected branch of the profile, protectedBranches and an integration branch outside the default are judged by the profile", () => {
  const dir = project({ integrationBranch: "staging", protectedBranch: "live", sourceGlobs: ["src/**"], protectedBranches: ["rel-*"] });
  const { env } = stubbed([]);
  passes(call(dir, "create_pull_request", { base: "staging" }, { env }));
  denied(call(dir, "create_pull_request", { base: "develop" }, { env }), "opening a PR", "develop", "staging");
  passes(call(dir, "push_files", { owner: "o", repo: "r", branch: "staging" }, { env }));
  denied(call(dir, "push_files", { owner: "o", repo: "r", branch: "live" }, { env }), "pushing", "live", "staging");
  denied(call(dir, "delete_file", { owner: "o", repo: "r", branch: "rel-9" }, { env }), "pushing", "rel-9", "staging");
});

test("with no profile or a rejected one, mcp exits 0 and prints nothing on a call it would otherwise deny", () => {
  const bad = ["{", '{"integrationBranch": 1, "protectedBranch": "main", "sourceGlobs": []}', '{"integrationBranch":"develop"}', "[]"];
  for (const profile of [null, ...bad]) {
    const dir = project(profile);
    const { stub, env } = stubbed([]);
    passes(call(dir, "create_pull_request", { base: "main" }, { env }));
    passes(call(dir, "merge_pull_request", { owner: "o", repo: "r", pullNumber: 5 }, { env }));
    passes(call(dir, "push_files", { owner: "o", repo: "r", branch: "main" }, { env }));
    passes(hook({}, { cwd: dir, input: "{", env }));
    passes(hook({}, { cwd: dir, input: "", env }));
    assert.deepEqual(stub.argv(), []);
  }
});

test("a profile with CRLF line ends and a BOM gives the same decisions as the same profile without them", { skip: STUB_SKIP }, () => {
  const text = JSON.stringify({ ...PROFILE, protectedBranches: ["rel-*"] }, null, 2);
  const crlf = `${String.fromCharCode(0xfeff)}${text.replace(/\n/g, "\r\n")}\r\n`;
  const { env } = stubbed(answer(API, "main\n"));
  const decide = (profile) => {
    const dir = project(profile);
    return [
      call(dir, "create_pull_request", { base: "develop" }, { env }).reason,
      call(dir, "create_pull_request", { base: "main" }, { env }).reason,
      call(dir, "push_files", { owner: "o", repo: "r", branch: "rel-1" }, { env }).reason,
      call(dir, "push_files", { owner: "o", repo: "r" }, { env }).reason,
      call(dir, "push_files", { owner: "o", repo: "r", branch: "feature" }, { env }).reason,
    ];
  };
  const plain = decide(text);
  assert.deepEqual(decide(crlf), plain);
  assert.deepEqual(plain.map((r) => r !== null), [false, true, true, true, false]);
});

test("mcp reads the profile of the payload cwd, and only where that folder has none, that of CLAUDE_PROJECT_DIR", () => {
  const dir = project();
  const away = project(null);
  const staging = project({ ...PROFILE, integrationBranch: "staging" });
  const stub = newStub([]);
  const env = (cpd) => envOf({ stub, extra: { CLAUDE_PROJECT_DIR: cpd } });
  denied(call(away, "create_pull_request", { base: "main" }, { env: env(dir) }), "opening a PR", "main");
  passes(call(away, "create_pull_request", { base: "develop" }, { env: env(dir) }));
  passes(call(away, "create_pull_request", { base: "main" }, { env: envOf({ stub }) }));
  passes(call(away, "create_pull_request", { base: "main" }, { env: env(project(null)) }));
  passes(call(staging, "create_pull_request", { base: "staging" }, { env: env(dir) }));
  denied(call(staging, "create_pull_request", { base: "develop" }, { env: env(dir) }), "opening a PR", "develop", "staging");
  denied(call(away, "push_files", { owner: "o", repo: "r", branch: "main" }, { env: env(dir) }), "pushing", "main");
  passes(call(away, "push_files", { owner: "o", repo: "r", branch: "issue/9-x" }, { env: env(dir) }));
});

test("mcp fails closed where a profile exists and the payload cannot be read or parsed", () => {
  const dir = project();
  const { env } = stubbed([]);
  const env2 = (extra) => ({ ...env, ...extra });
  const blocked = (r) => {
    assert.notEqual(r.status, 0, "an unreadable payload passed");
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /^milestone-driver: the GitHub call is blocked because it could not be judged\./);
  };
  for (const input of ["{", "", "[]", "null", "5", '"x"', '{"tool_name":5}', "{}"]) {
    blocked(hook(null, { cwd: dir, input, env: env2({ CLAUDE_PROJECT_DIR: undefined }) }));
    blocked(hook(null, { cwd: temp("guard-mcp-away-"), input, env: env2({ CLAUDE_PROJECT_DIR: dir }) }));
  }
  const away = temp("guard-mcp-away-");
  passes(hook(null, { cwd: dir, input: "{", env: env2({ CLAUDE_PROJECT_DIR: away }) }));
});

test("mcp fails closed on a stdin that cannot be read", POSIX, () => {
  const dir = project();
  const fd = fs.openSync(dir, "r");
  try {
    const r = hook(null, { cwd: dir, env: envOf(), stdio: [fd, "pipe", "pipe"] });
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /could not be judged/);
  } finally {
    fs.closeSync(fd);
  }
  const none = temp("guard-mcp-none-");
  const fd2 = fs.openSync(none, "r");
  try {
    passes(hook(null, { cwd: none, env: envOf(), stdio: [fd2, "pipe", "pipe"] }));
  } finally {
    fs.closeSync(fd2);
  }
});

test("mcp ends in a non-zero exit when the profile reader throws, and a profile that is read still decides", () => {
  const dir = project();
  const copy = temp("guard-mcp-copy-");
  fs.cpSync(HOOKS, path.join(copy, "hooks"), { recursive: true });
  const broken = call(dir, "create_pull_request", { base: "develop" }, { pluginRoot: copy });
  assert.notEqual(broken.status, 0);
  assert.equal(broken.stdout, "");
  assert.match(broken.stderr, /could not be judged/);
  fs.mkdirSync(path.join(copy, "scripts"));
  fs.copyFileSync(path.join(PLUGIN, "scripts", "read-config.js"), path.join(copy, "scripts", "read-config.js"));
  passes(call(dir, "create_pull_request", { base: "develop" }, { pluginRoot: copy }));
  denied(call(dir, "create_pull_request", { base: "main" }, { pluginRoot: copy }), "opening a PR", "main");
});
