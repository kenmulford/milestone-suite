"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, isolateGit } = require("../../../../tests/helpers/repo.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");
const { stubPool } = require("../../../../tests/helpers/gh.js");
const { install } = require("../../hooks/guard/install.js");
const { runGit } = require("../../hooks/guard/profile.js");
const support = require("./support.js");
const { readRows } = require("../rows.js");

isolateGit();

// Loaded on first use, so a missing gh.js fails the tests that need it and not the whole file.
const gh = () => require("../../hooks/guard/gh.js");

const { PLUGIN, HOOKS, PROFILE } = support;
const ROWS = path.join(PLUGIN, "tests", "data", "protected-branch.cases.tsv");
const POSIX = { skip: process.platform === "win32" && "needs the POSIX sh shim and a POSIX stub gh" };
const UB = "unknown base";
const UK = "unknown branch";

const newRepo = repoPool();
const temp = tempPool();
const newStub = stubPool();

const deny = (action, branch, integ = "develop") =>
  `milestone-driver: ${action} into '${branch}' is blocked. Agents stop at the integration branch '${integ}'; anything past it is a human step.`;

const baseEnv = (repo, extra = {}) => support.envOf(repo.env, { GH_REPO: undefined, GH_HOST: undefined, ...extra });

// A repo whose origin names o/r, with the profile and a copy of hooks/ (guard.js, guard/, shim/gh) in a data folder whose name holds a space.
function world(profile = PROFILE) {
  const repo = newRepo();
  repo.git(["remote", "set-url", "origin", "https://github.com/o/r.git"]);
  if (profile !== null) support.writeProfile(repo.root, profile);
  const data = temp("gh data ");
  install({ dir: repo.root, data, source: HOOKS, say: () => {} });
  return { repo, data, guard: path.join(data, "guard.js"), shim: path.join(data, "shim", "gh") };
}

const memo = (make) => {
  let value;
  return () => (value ??= make());
};
const shared = memo(() => world());

// The guard on its own, with a real gh that does not exist: a call that needs a lookup fails it, and a call that needs none never starts it.
function viaGuard(w, argv, { cwd = w.repo.root, env = {}, real = path.join(w.data, "no-such-gh") } = {}) {
  return spawnSync(process.execPath, [w.guard, "gh", real, ...argv], { cwd, env: baseEnv(w.repo, env), encoding: "utf8" });
}

function viaShim(w, stub, argv, { cwd = w.repo.root, env = {}, file = w.shim } = {}) {
  const e = baseEnv(w.repo, env);
  e.PATH = [path.dirname(w.shim), stub.dir, path.dirname(process.execPath), e.PATH].join(path.delimiter);
  return spawnSync(file, argv, { cwd, env: e, encoding: "utf8" });
}

function denied(r, action, branch, integ) {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.stderr, `${deny(action, branch, integ)}\n`);
  assert.equal(r.stdout, "");
}

function allowed(r) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(r.stdout, "");
}

const sameArgv = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ran = (stub, argv) => stub.argv().filter((a) => sameArgv(a, argv)).length;

// A case is [action, branch, ...argv] for a refusal and [...argv] for a call that runs.
function checkDenials(cases, opts) {
  for (const [action, branch, ...argv] of cases) denied(viaGuard(shared(), argv, opts), action, branch);
}
function checkAllows(cases, opts) {
  for (const argv of cases) {
    const r = viaGuard(shared(), argv, opts);
    assert.equal(r.status, 0, `${argv.join(" ")}: ${r.stderr}`);
    assert.equal(r.stderr + r.stdout, "", argv.join(" "));
  }
}

test("flag spellings: a short cluster, attached and = values, the last flag wins, -- ends flags, and a value is never a flag", () => {
  const base = (words, spec = "create") => gh().parseWords(words, gh().SPECS[spec]).flags.get("base");
  for (const words of [["--base", "x"], ["--base=x"], ["-B", "x"], ["-Bx"], ["-B=x"], ["-dB", "x"], ["-dB=x"], ["--base", "y", "--base", "x"]])
    assert.equal(base(words), "x", words.join(" "));
  assert.equal(base(["--title", "--base=develop"]), undefined);
  assert.equal(base(["-t", "-Bx"]), undefined);
  assert.equal(base(["--", "--base", "x"]), undefined);
  assert.deepEqual(gh().parseWords(["--", "--base", "x"], gh().SPECS.create).pos, ["--base", "x"]);
  assert.equal(base(["-B", "--base=y"]), "--base=y");
  assert.deepEqual(gh().commandOf(["pr", "-R", "o/r", "create"]), { group: "pr", sub: "create" });
  assert.deepEqual(gh().commandOf(["-R", "o/r", "pr", "new"]), { group: "pr", sub: "new" });
  assert.deepEqual(gh().commandOf(["--version"]), { group: undefined, sub: undefined });
});

test("repoKey reads the last two path parts of every spelling of a repo and ignores case", () => {
  for (const raw of [
    "o/r", "O/R", "github.com/o/r", "https://github.com/o/r", "https://github.com/o/r.git", "https://github.com/o/r/",
    "git@github.com:o/r.git", "ssh://git@github.com/o/r.git", "ghe.example.com/Org/o/r", "https://user:pw@h.example/o/r.git",
  ])
    assert.equal(gh().repoKey(raw), "o/r", raw);
  for (const raw of ["", "r", "https://github.com/", "/"]) assert.equal(gh().repoKey(raw), null, raw);
});

test("decodeEndpoint judges an endpoint on what it decodes to, and gives null for one it cannot decode", () => {
  const want = ["repos", "o", "r", "git", "refs", "heads", "main"];
  for (const raw of [
    "repos/o/r/git/refs/heads/main", "/repos/o/r/git/refs/heads/main", "https://api.github.com/repos/o/r/git/refs/heads/main",
    "repos/o/r/git/refs/heads/main?x=1", "repos/o/r/git/refs/heads/main#f", "api/v3/repos/o/r/git/refs/heads/main",
    "https://ghe.example.com/api/v3/repos/o/r/git/refs/heads/main", "repos//o///r/git/refs/heads/main",
    "repos/o/r/git/refs/heads%2Fmain", "repos/o/r/git/refs/heads/%6dain", "repos/o/r/git/refs/heads/main/",
  ])
    assert.deepEqual(gh().decodeEndpoint(raw), want, raw);
  assert.deepEqual(gh().decodeEndpoint("api/graphql"), ["graphql"]);
  assert.deepEqual(gh().decodeEndpoint("/graphql"), ["graphql"]);
  assert.deepEqual(gh().decodeEndpoint("graphql"), ["graphql"]);
  // Decoded once: a text that changes on a second decoding, or holds a . or .. segment after the first, cannot be routed.
  for (const raw of [
    "repos/o/r/contents/%zz", "repos/o/r/contents/%E0%A4%A", "repos/o/r/contents/100%", "http://[bad/repos",
    "repos/o/x/../r/git/refs/heads/main", "repos/o/r/./git/refs/heads/main", "repos/o/r/%2e%2e/r/git/refs/heads/main",
    "repos/o/r/git/refs/heads%252Fmain", "https://api.github.com/repos/o/x/../r/git/refs/heads/main", "%2567raphql",
  ])
    assert.equal(gh().decodeEndpoint(raw), null, raw);
});

test("branchForms removes a refs/heads/ or heads/ prefix, as many times as it is there", () => {
  assert.deepEqual(gh().branchForms("main"), ["main"]);
  assert.deepEqual(gh().branchForms("refs/heads/main"), ["refs/heads/main", "main"]);
  assert.deepEqual(gh().branchForms("heads/main"), ["heads/main", "main"]);
  assert.deepEqual(gh().branchForms("refs/heads/heads/main"), ["refs/heads/heads/main", "heads/main", "main"]);
});

test("startGh sets NoDefaultCurrentDirectoryInExePath for the child it starts", () => {
  delete process.env.NoDefaultCurrentDirectoryInExePath;
  const r = gh().startGh(process.execPath, ["-e", "process.stdout.write(String(process.env.NoDefaultCurrentDirectoryInExePath))"]);
  assert.equal(r.stdout, "1");
});

test("guard.js: the gh mode is in the mode list and a call needs no profile to start", () => {
  const text = fs.readFileSync(path.join(HOOKS, "guard.js"), "utf8");
  assert.match(text, /^ {2}"gh",$/m);
  const r = spawnSync(process.execPath, [path.join(HOOKS, "guard.js"), "gh"], { encoding: "utf8", cwd: shared().repo.root });
  assert.equal(r.status, 0);
});

test("pr create, new and edit: a base of main is refused in every spelling, and develop runs", () => {
  const create = (action, branch, ...rest) => [action, branch, ...rest];
  const open = "opening a PR";
  checkDenials([
    create(open, "main", "pr", "create", "--base", "main"),
    create(open, "main", "pr", "create", "--base=main"),
    create(open, "main", "pr", "create", "-B", "main"),
    create(open, "main", "pr", "create", "-Bmain"),
    create(open, "main", "pr", "create", "-B=main"),
    create(open, "main", "pr", "create", "-dB", "main"),
    create(open, "main", "pr", "create", "--base", "develop", "--base", "main"),
    create(open, "main", "pr", "create", "--title", "--base=develop", "--base", "main"),
    create(open, "main", "pr", "create", "--base", "refs/heads/main"),
    create(open, "main", "pr", "create", "--base=heads/main"),
    create(open, "main", "pr", "new", "--base", "main"),
    create(open, "main", "pr", "-R", "o/r", "create", "--base", "main"),
    create(open, "main", "-R", "O/R", "pr", "create", "--base", "main"),
    create(open, "main", "pr", "create", "--repo=github.com/o/r", "--base=main"),
    create(open, "main", "pr", "create", "-Ro/r", "--base", "main"),
    create(open, "main", "pr", "create", "-R", "https://github.com/o/r", "--base", "main"),
    create(open, "main", "pr", "create", "-R", "git@github.com:o/r.git", "--base", "main"),
    create(open, "production", "pr", "create", "--base", "production"),
    create(open, "develop2", "pr", "create", "--base", "develop2"),
    create(open, UB, "pr", "create", "--base="),
    create(open, UB, "pr", "create", "--title", "x"),
    create("retargeting a PR", "main", "pr", "edit", "5", "--base", "main"),
    create("retargeting a PR", "main", "pr", "edit", "5", "-B", "main"),
    create("retargeting a PR", "main", "pr", "edit", "5", "--base=main"),
    create("retargeting a PR", "main", "pr", "edit", "5", "-Bmain"),
    create("retargeting a PR", "main", "pr", "-R", "o/r", "edit", "5", "-B", "main"),
    create("retargeting a PR", UB, "pr", "edit", "5", "--base="),
  ]);
  checkAllows([
    ["pr", "create", "--base", "develop"],
    ["pr", "create", "--base=develop"],
    ["pr", "create", "-B", "develop"],
    ["pr", "create", "-Bdevelop"],
    ["pr", "create", "-B=develop"],
    ["pr", "create", "-dB", "develop"],
    ["pr", "create", "--base", "main", "--base", "develop"],
    ["pr", "create", "--base", "refs/heads/develop"],
    ["pr", "new", "--base", "develop"],
    ["pr", "create", "--base", "develop", "--title", "main", "--body", "merge main into main"],
    ["pr", "create", "--title", "x --base main", "--base", "develop"],
    ["pr", "create", "-R", "other/zzz", "--base", "main"],
    ["pr", "-R", "other/zzz", "create", "--base", "main"],
    ["pr", "create", "-R", "github.com/other/zzz", "--base", "main"],
    ["pr", "edit", "5", "--base", "develop"],
    ["pr", "edit", "5", "--title", "main"],
    ["pr", "edit", "5", "--body", "--base main"],
    ["pr", "edit", "5", "-R", "other/zzz", "--base", "main"],
    ["issue", "close", "5"],
    ["issue", "list"],
    ["pr", "view", "5"],
  ]);
});

test("pr merge by URL or -R: a URL naming the origin repo stays gated, one naming another repo runs ungated", () => {
  denied(viaGuard(shared(), ["pr", "merge", "https://github.com/o/r/pull/5"]), "merging a PR", UB);
  denied(viaGuard(shared(), ["pr", "merge", "https://github.com/o/r/pull/5", "-R", "other/zzz"]), "merging a PR", UB);
  denied(viaGuard(shared(), ["pr", "merge", "5", "-R", "O/R"]), "merging a PR", UB);
  allowed(viaGuard(shared(), ["pr", "merge", "https://github.com/other/zzz/pull/5"]));
  allowed(viaGuard(shared(), ["pr", "merge", "5", "-R", "other/zzz"]));
  allowed(viaGuard(shared(), ["pr", "merge", "5"], { env: { GH_REPO: "other/zzz" } }));
  denied(viaGuard(shared(), ["pr", "merge", "5"], { env: { GH_REPO: "github.com/O/R" } }), "merging a PR", UB);
  denied(viaGuard(shared(), ["pr", "merge", "5", "-R", "nonsense"]), "merging a PR", UB);
  denied(viaGuard(shared(), ["pr", "merge", "-5"]), "merging a PR", UB);
});

test("gh api pulls: create, update and merge need a base of develop, in every spelling of the method, field and endpoint", () => {
  const open = "opening a PR";
  const post = (...rest) => ["api", "-X", "POST", "repos/o/r/pulls", ...rest];
  checkDenials([
    [open, "main", ...post("-f", "base=main", "-f", "head=x")],
    [open, "main", "api", "-XPOST", "repos/o/r/pulls", "-fbase=main"],
    [open, "main", "api", "-X=POST", "repos/o/r/pulls", "-F", "base=main"],
    [open, "main", "api", "--method", "post", "repos/o/r/pulls", "--field", "base=main"],
    [open, "main", "api", "--method=POST", "repos/o/r/pulls", "--raw-field=base=main"],
    [open, "main", "api", "--field=base=main", "repos/o/r/pulls"],
    [open, UB, "api", "repos/o/r/pulls", "-f", "base=develop", "-f", "base=main"],
    [open, "main", "api", "--method", "GET", "--method", "POST", "repos/o/r/pulls", "-f", "base=main"],
    [open, "main", ...post("-f", "base=refs/heads/main")],
    [open, UB, ...post("-f", "base[]=develop")],
    [open, UB, ...post("-f", "head=x")],
    [open, UB, "api", "repos/o/r/pulls", "--input", "body.json"],
    [open, UB, "api", "repos/o/r/pulls", "-F", "base=@file"],
    [open, "main", "api", "-X", "POST", "/repos/o/r/pulls", "-f", "base=main"],
    [open, "main", "api", "-X", "POST", "https://api.github.com/repos/o/r/pulls", "-f", "base=main"],
    [open, "main", "api", "-X", "POST", "repos/o/r/pulls?per_page=1", "-f", "base=main"],
    [open, "main", "api", "-X", "POST", "api/v3/repos/o/r/pulls", "-f", "base=main"],
    [open, "main", "api", "-X", "POST", "https://ghe.example.com/api/v3/repos/o/r/pulls", "-f", "base=main"],
    [open, "main", "api", "-X", "POST", "repos//o///r/pulls", "-f", "base=main"],
    ["pushing", UK, "api", "-X", "POST", "repos/o/x/../r/pulls", "-f", "base=main"],
    ["pushing", UK, "api", "-X", "POST", "repos/o/r/./pulls", "-f", "base=main"],
    [open, UB, "api", "repos/o/r/pulls", "-f", "base=main", "-f", "base=develop"],
    [open, "main", "api", "-X", "POST", "repos/o/r/%70ulls", "-f", "base=main"],
    ["retargeting a PR", "main", "api", "-X", "PATCH", "repos/o/r/pulls/5", "-f", "base=main"],
    ["retargeting a PR", UB, "api", "-X", "PATCH", "repos/o/r/pulls/5", "-f", "title=x"],
    ["retargeting a PR", UB, "api", "-X", "PATCH", "repos/o/r/pulls/5", "--input", "f"],
    ["retargeting a PR", UB, "api", "-X", "PATCH", "repos/o/r/pulls/comments", "-f", "title=x"],
    ["merging a PR", UB, "api", "-X", "PUT", "repos/o/r/pulls/5/merge", "--input", "body.json"],
    ["merging a PR", UB, "api", "-X", "PUT", "repos/o/r/pulls/5/merge", "-F", "commit_title=@f"],
    ["merging a PR", UB, "api", "-X", "PUT", "repos/o/r/pulls/5/merge"],
    ["merging a PR", UB, "api", "-X", "PUT", "repos/O/R/pulls/5/merge"],
  ]);
  checkAllows([
    ["api", "repos/o/r/pulls", "-f", "base=develop", "-f", "head=x"],
    ["api", "--method", "POST", "--method", "GET", "repos/o/r/pulls", "-f", "base=main"],
    ["api", "-X", "POST", "repos/o/r/pulls", "-f", "base=refs/heads/develop", "-f", "body=@x"],
    ["api", "-X", "PATCH", "repos/o/r/pulls/5", "-f", "base=develop"],
    ["api", "-X", "POST", "repos/o/r/pulls/5/comments", "-f", "body=main"],
    ["api", "-X", "POST", "repos/o/r/issues/5/comments", "-f", "body=main"],
    ["api", "-X", "PATCH", "repos/other/zzz/pulls/5", "-f", "base=main"],
    ["api", "repos/o/r/pulls/5"],
    ["api", "--method", "GET", "repos/o/r/pulls", "-f", "base=main"],
  ]);
});

test("gh api refs, contents, merges, merge-upstream and a branch rename: a denylisted branch is refused, a feature branch and develop run", () => {
  const push = "pushing";
  const merge = "merging a branch";
  checkDenials([
    [push, "main", "api", "-X", "PATCH", "repos/o/r/git/refs/heads/main", "-f", "sha=x"],
    [push, "main", "api", "-X", "PATCH", "repos/o/r/git/refs/heads%2Fmain", "-f", "sha=x"],
    [push, "main", "api", "-X", "PATCH", "repos/o/r/git/refs/heads/%6dain", "-f", "sha=x"],
    [push, "main", "api", "-X", "PATCH", "repos/o/r/git/refs/%68eads/%6dain", "-f", "sha=x"],
    [push, "main", "api", "-X", "DELETE", "repos/o/r/git/refs/heads/main"],
    [push, "release/1.0", "api", "-X", "PATCH", "repos/o/r/git/refs/heads/release/1.0"],
    [push, "hotfix/x", "api", "-X", "PATCH", "repos/o/r/git/refs/heads%2Fhotfix%2Fx"],
    [push, "main", "api", "repos/o/r/git/refs", "-f", "ref=refs/heads/main", "-f", "sha=x"],
    [push, "main", "api", "repos/o/r/git/refs", "-f", "ref=heads/main", "-f", "sha=x"],
    [push, UK, "api", "repos/o/r/git/refs", "-f", "ref=refs/heads/develop", "-f", "ref=refs/heads/main"],
    [push, UK, "api", "-X", "POST", "repos/o/r/git/refs", "-f", "sha=x"],
    [push, UK, "api", "-X", "PATCH", "repos/o/r/git/refs/heads/issue/9-x", "--input", "f"],
    [push, "main", "api", "-X", "POST", "-H", "X-HTTP-Method-Override: PATCH", "repos/o/r/git/refs/heads/main"],
    [push, "main", "api", "--method", "GET", "-H", "x-http-method-override: PUT", "repos/o/r/contents/a.txt", "-f", "branch=main"],
    [push, "main", "api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "branch=main", "-f", "message=m"],
    [push, "main", "api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "branch=refs/heads/main"],
    [push, "main", "api", "-X", "PUT", "repos/o/r/contents/a.txt", "-F", "branch=heads/main"],
    [push, "main", "api", "-X", "DELETE", "repos/o/r/contents/a.txt", "-f", "branch=main"],
    [push, UK, "api", "-X", "PUT", "repos/o/r/contents/a.txt", "-F", "content=@f"],
    [push, UK, "api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "message=m"],
    [push, UK, "api", "-X", "PUT", "repos/o/r/contents/%zz", "-f", "branch=develop"],
    [merge, "main", "api", "repos/o/r/merges", "-f", "base=main", "-f", "head=x"],
    [merge, "main", "api", "repos/o/r/merges", "-f", "base=heads/main", "-f", "head=x"],
    [push, "main", "api", "-X", "POST", "repos/o/r/merge-upstream", "-f", "branch=main"],
    [push, "main", "api", "-X", "POST", "repos/o/r/branches/main/rename", "-f", "new_name=x"],
    [push, "release/1", "api", "-X", "POST", "repos/o/r/branches/release%2F1/rename", "-f", "new_name=x"],
    [push, "main", "api", "-X", "POST", "repos/o/r/branches/issue/9-x/rename", "-f", "new_name=main"],
    [push, UK, "api", "-X", "POST", "repos/o/r/branches/issue/9-x/rename", "--input", "f"],
  ]);
  checkAllows([
    ["api", "-X", "PATCH", "repos/o/r/git/refs/heads/issue/9-x", "-f", "sha=x"],
    ["api", "-X", "PATCH", "repos/o/r/git/refs/heads%2Fissue%2F9-x", "-f", "sha=x"],
    ["api", "-X", "PATCH", "repos/o/r/git/refs/heads/develop", "-f", "sha=x"],
    ["api", "-X", "DELETE", "repos/o/r/git/refs/heads/issue/9-x"],
    ["api", "-X", "PATCH", "repos/o/r/git/refs/tags/v1", "-f", "sha=x"],
    ["api", "repos/o/r/git/refs", "-f", "ref=refs/heads/develop", "-f", "sha=x"],
    ["api", "repos/o/r/git/refs/heads/main"],
    ["api", "--method", "GET", "repos/o/r/git/refs/heads/main"],
    ["api", "--method", "GET", "repos/o/r/contents/a.txt", "-f", "ref=main"],
    ["api", "--method", "GET", "-H", "Accept: application/vnd.github+json", "repos/o/r/contents/a.txt"],
    ["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "branch=issue/9-x", "-f", "message=m"],
    ["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "branch=develop"],
    ["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "branch=refs/heads/develop"],
    ["api", "repos/o/r/merges", "-f", "base=develop", "-f", "head=x"],
    ["api", "-X", "POST", "repos/o/r/merge-upstream", "-f", "branch=issue/9-x"],
    ["api", "-X", "POST", "repos/o/r/branches/issue/9-x/rename", "-f", "new_name=issue/10-y"],
    ["api", "-X", "PUT", "repos/other/zzz/contents/a.txt", "-f", "branch=main"],
    ["api", "-X", "PATCH", "repos/other/zzz/git/refs/heads/main", "-f", "sha=x"],
  ]);
});

test("gh api placeholders: {owner}, {repo}, :owner and {branch} stand for GH_REPO, else origin, else the checked-out branch", () => {
  const refs = (owner, repo, branch) => ["api", "-X", "PATCH", `repos/${owner}/${repo}/git/refs/heads/${branch}`, "-f", "sha=x"];
  denied(viaGuard(shared(), refs("{owner}", "{repo}", "main")), "pushing", "main");
  denied(viaGuard(shared(), refs(":owner", ":repo", "main")), "pushing", "main");
  denied(viaGuard(shared(), refs("{owner}", "{repo}", "main"), { env: { GH_REPO: "github.com/O/R" } }), "pushing", "main");
  allowed(viaGuard(shared(), refs("{owner}", "{repo}", "main"), { env: { GH_REPO: "x/y" } }));
  allowed(viaGuard(shared(), refs(":owner", ":repo", "main"), { env: { GH_REPO: "x/y" } }));
  denied(viaGuard(shared(), refs("{owner}", "{repo}", "{branch}")), "pushing", "main");
  denied(viaGuard(shared(), refs("{owner}", "{repo}", ":branch")), "pushing", "main");
  allowed(viaGuard(shared(), refs("{owner}", "{repo}", "{branch}"), { cwd: shared().repo.worktree }));
  const create = ["api", "repos/{owner}/{repo}/git/refs", "-F", "ref=refs/heads/{branch}", "-f", "sha=x"];
  denied(viaGuard(shared(), create), "pushing", "main");
  allowed(viaGuard(shared(), create, { cwd: shared().repo.worktree }));
});

test("gh api graphql: each of the ten mutations is refused by name, a query from a file is refused, and a query that names none runs", () => {
  const names = [
    ["mergePullRequest", "merging a PR", UB],
    ["enablePullRequestAutoMerge", "merging a PR", UB],
    ["enqueuePullRequest", "merging a PR", UB],
    ["createPullRequest", "opening a PR", UB],
    ["updatePullRequest", "retargeting a PR", UB],
    ["mergeBranch", "merging a branch", UK],
    ["createCommitOnBranch", "pushing", UK],
    ["createRef", "pushing", UK],
    ["updateRef", "pushing", UK],
    ["deleteRef", "pushing", UK],
  ];
  assert.equal(names.length, gh().MUTATIONS.length);
  for (const [name, action, branch] of names) {
    denied(viaGuard(shared(), ["api", "graphql", "-f", `query=mutation { ${name}(input: {}) { clientMutationId } }`]), action, branch);
    denied(viaGuard(shared(), ["api", "/graphql", "--method", "GET", "-f", `query=mutation { ${name}(input: {}) { x } }`]), action, branch);
    denied(viaGuard(shared(), ["api", "api/graphql", "-F", `query=@q.graphql`, "-f", name]), action, branch);
    denied(viaGuard(shared(), ["api", "graphql", "-f", "query=mutation { x }", "-F", `variables=${name}`]), action, branch);
  }
  const file = "running a GraphQL query from a file";
  denied(viaGuard(shared(), ["api", "graphql", "--input", "q.json"]), file, UK);
  denied(viaGuard(shared(), ["api", "graphql", "-F", "query=@q.graphql"]), file, UK);
  denied(viaGuard(shared(), ["api", "graphql", "-f", "query=@q.graphql"]), file, UK);
  denied(viaGuard(shared(), ["api", "graphql", "--input", "x"], { env: { GH_REPO: "other/zzz" } }), file, UK);
  checkAllows([
    ["api", "graphql", "-f", "query={ viewer { login } }"],
    ["api", "graphql", "-f", 'query=query { repository(owner: "o", name: "main") { id } }'],
    ["api", "graphql", "-f", "query=query($n: Int!) { repository(owner: \"o\", name: \"r\") { pullRequest(number: $n) { baseRefName } } }", "-F", "n=5"],
  ]);
});

test("a call that runs no gated route and a failure inside the mode: a throw with a profile refuses, and no profile means no gate", () => {
  const w = world();
  fs.rmSync(path.join(w.data, "read-config.js"));
  const gated = viaGuard(w, ["pr", "create", "--base", "develop"]);
  assert.equal(gated.status, 1);
  assert.equal(gated.stderr, "milestone-driver: the gh call is blocked because it could not be judged.\n");
  allowed(viaGuard(w, ["issue", "list"]));
  allowed(viaGuard(w, ["api", "repos/o/r/pulls/5"]));
  for (const profile of [null, "{", '{"protectedBranch":"main"}']) {
    const none = world(profile);
    allowed(viaGuard(none, ["pr", "create", "--base", "main"]));
    allowed(viaGuard(none, ["api", "-X", "PATCH", "repos/o/r/git/refs/heads/main"]));
    allowed(viaGuard(none, ["api", "graphql", "--input", "q.json"]));
  }
});

test("the canary: gh --milestone-guard prints milestone-guard ok with a profile and nothing without one", () => {
  const w = world();
  const ok = spawnSync(process.execPath, [w.guard, "gh", "--milestone-guard"], { cwd: w.repo.root, env: baseEnv(w.repo), encoding: "utf8" });
  assert.deepEqual([ok.status, ok.stdout, ok.stderr], [0, "milestone-guard ok\n", ""]);
  const none = world(null);
  const quiet = spawnSync(process.execPath, [none.guard, "gh", "--milestone-guard"], { cwd: none.repo.root, env: baseEnv(none.repo), encoding: "utf8" });
  assert.deepEqual([quiet.status, quiet.stdout, quiet.stderr], [0, "", ""]);
  const broken = world();
  fs.rmSync(path.join(broken.data, "read-config.js"));
  const bad = spawnSync(process.execPath, [broken.guard, "gh", "--milestone-guard"], { cwd: broken.repo.root, env: baseEnv(broken.repo), encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
});

const pr = (n, base, extra = []) => ({ match: ["pr", "view", n, ...extra], stdout: `${base}\n` });
const PR_LOOKUP = (n, extra = []) => ["pr", "view", n, ...extra, "--json", "baseRefName", "--jq", ".baseRefName"];
const REPO_LOOKUP = ["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"];
const ANY = { match: [], stdout: "ran\n", status: 3 };

test("the shim starts the real gh once with argv unchanged and returns its exit code for the calls that pass", POSIX, () => {
  const w = world();
  for (const argv of [
    ["pr", "create", "--base", "develop", "--title", "x"],
    ["pr", "edit", "5", "--base", "develop"],
    ["issue", "close", "5"],
  ]) {
    const stub = newStub([ANY]);
    const r = viaShim(w, stub, argv);
    assert.deepEqual([r.status, r.stdout, r.stderr], [3, "ran\n", ""]);
    assert.deepEqual(stub.argv(), [argv]);
  }
  const merge = ["pr", "merge", "5", "--squash", "--delete-branch", "--match-head-commit", "abc123"];
  const stub = newStub([pr("5", "develop"), ANY]);
  const r = viaShim(w, stub, merge);
  assert.deepEqual([r.status, r.stdout, r.stderr], [3, "ran\n", ""]);
  assert.deepEqual(stub.argv(), [PR_LOOKUP("5"), merge]);
});

test("the shim refuses with exit 1 and the deny text, and never starts the real gh with the call's own argv", POSIX, () => {
  const w = world();
  const cases = [
    [["pr", "create", "--base", "main"], [], "opening a PR", "main", []],
    [["pr", "create", "--title", "x"], [{ match: ["repo", "view"], stdout: "main\n" }], "opening a PR", "main", [REPO_LOOKUP]],
    [["pr", "edit", "5", "--base", "main"], [], "retargeting a PR", "main", []],
    [["pr", "merge", "5"], [pr("5", "main")], "merging a PR", "main", [PR_LOOKUP("5")]],
    [["api", "-X", "PATCH", "repos/o/r/pulls/5", "-f", "title=x"], [pr("5", "main", ["-R", "o/r"])], "retargeting a PR", "main", [PR_LOOKUP("5", ["-R", "o/r"])]],
    [["api", "-X", "PUT", "repos/o/r/pulls/5/merge"], [pr("5", "main", ["-R", "o/r"])], "merging a PR", "main", [PR_LOOKUP("5", ["-R", "o/r"])]],
    [["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "message=m"], [{ match: ["api", "repos/o/r"], stdout: "main\n" }], "pushing", "main", [["api", "repos/o/r", "--jq", ".default_branch"]]],
    [["api", "-X", "POST", "repos/o/r/merge-upstream"], [{ match: ["api", "repos/o/r"], stdout: "release/1\n" }], "pushing", "release/1", [["api", "repos/o/r", "--jq", ".default_branch"]]],
  ];
  for (const [argv, table, action, branch, lookups] of cases) {
    const stub = newStub([...table, ANY]);
    denied(viaShim(w, stub, argv), action, branch);
    assert.equal(ran(stub, argv), 0, argv.join(" "));
    assert.deepEqual(stub.argv(), lookups, argv.join(" "));
  }
  const allows = [
    [["api", "-X", "PATCH", "repos/o/r/pulls/5", "-f", "title=x"], [pr("5", "develop", ["-R", "o/r"])], [PR_LOOKUP("5", ["-R", "o/r"])]],
    [["api", "-X", "PUT", "repos/o/r/pulls/5/merge"], [pr("5", "develop", ["-R", "o/r"])], [PR_LOOKUP("5", ["-R", "o/r"])]],
    [["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "message=m"], [{ match: ["api", "repos/o/r"], stdout: "develop\n" }], [["api", "repos/o/r", "--jq", ".default_branch"]]],
    [["pr", "create", "--title", "--base=main"], [{ match: ["repo", "view"], stdout: "develop\n" }], [REPO_LOOKUP]],
  ];
  for (const [argv, table, lookups] of allows) {
    const stub = newStub([...table, ANY]);
    const r = viaShim(w, stub, argv);
    assert.equal(r.status, 3, r.stderr);
    assert.deepEqual(stub.argv(), [...lookups, argv], argv.join(" "));
  }
});

test("a lookup that fails, prints nothing or prints more than the value refuses with unknown base or unknown branch", POSIX, () => {
  const w = world();
  const bad = [
    { match: [], status: 1 },
    { match: [], stdout: "develop\n", status: 1 },
    { match: [], stdout: "" },
    { match: [], stdout: "\n" },
    { match: [], stdout: "develop\nmain\n" },
    { match: [], stdout: "develop main\n" },
    { match: [], stdout: "develop\n\n" },
    { match: [], stdout: "dev\u0007elop\n" },
  ];
  for (const row of bad) {
    for (const [argv, action, branch] of [
      [["pr", "merge", "5"], "merging a PR", UB],
      [["pr", "create", "--title", "x"], "opening a PR", UB],
      [["api", "-X", "PUT", "repos/o/r/pulls/5/merge"], "merging a PR", UB],
      [["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "message=m"], "pushing", UK],
    ]) {
      const stub = newStub([row, ANY]);
      denied(viaShim(w, stub, argv), action, branch);
      assert.equal(ran(stub, argv), 0, `${JSON.stringify(row)} ${argv.join(" ")}`);
    }
  }
});

test("a lookup runs with the -R or GH_REPO selection of the call it judges", POSIX, () => {
  const w = world();
  const lookup = (argv, env, table) => {
    const stub = newStub([...table, ANY]);
    const r = viaShim(w, stub, argv, { env });
    return { r, stub };
  };
  let { r, stub } = lookup(["-R", "o/r", "pr", "merge", "5", "--squash"], {}, [pr("5", "develop", ["-R", "o/r"])]);
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(stub.argv()[0], PR_LOOKUP("5", ["-R", "o/r"]));
  ({ r, stub } = lookup(["pr", "merge", "5"], { GH_REPO: "https://github.com/O/R" }, [pr("5", "main", ["-R", "https://github.com/O/R"])]));
  denied(r, "merging a PR", "main");
  assert.deepEqual(stub.argv(), [PR_LOOKUP("5", ["-R", "https://github.com/O/R"])]);
  ({ r, stub } = lookup(["pr", "create", "--title", "x"], { GH_REPO: "o/r" }, [{ match: ["repo", "view", "o/r"], stdout: "develop\n" }]));
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(stub.argv()[0], ["repo", "view", "o/r", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]);
  ({ r, stub } = lookup(["pr", "merge"], {}, [{ match: ["pr", "view"], stdout: "develop\n" }]));
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(stub.argv()[0], PR_LOOKUP(undefined).filter((a) => a !== undefined));
  ({ r, stub } = lookup(["api", "--hostname", "ghe.example.com", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "message=m"], {}, [{ match: ["api", "repos/o/r"], stdout: "develop\n" }]));
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(stub.argv()[0], ["api", "repos/o/r", "--jq", ".default_branch", "--hostname", "ghe.example.com"]);
  ({ r, stub } = lookup(["pr", "merge", "5", "-R", "other/zzz"], {}, []));
  assert.equal(r.status, 3);
  assert.deepEqual(stub.argv(), [["pr", "merge", "5", "-R", "other/zzz"]]);
});

test("a call on no gated route, a read, and a title naming main run with no lookup", POSIX, () => {
  const w = world();
  for (const argv of [
    ["issue", "list"],
    ["pr", "view", "5"],
    ["pr", "list", "--base", "main"],
    ["pr", "edit", "5", "--title", "main"],
    ["pr", "create", "--base", "develop", "--title", "main", "--body", "merge main into main"],
    ["api", "repos/o/r/git/refs/heads/main"],
    ["api", "--method", "GET", "repos/o/r/contents/main"],
    ["api", "graphql", "-f", "query={ viewer { login } }"],
    [],
  ]) {
    const stub = newStub([ANY]);
    const r = viaShim(w, stub, argv);
    assert.equal(r.status, 3, `${argv.join(" ")}: ${r.stderr}`);
    assert.deepEqual(stub.argv(), [argv]);
  }
});

test("with no profile a gated call starts the real gh and the shim prints nothing of its own", POSIX, () => {
  for (const profile of [null, '{"integrationBranch":"develop"}']) {
    const w = world(profile);
    const argv = ["pr", "merge", "5"];
    const stub = newStub([{ match: ["pr", "merge"], stdout: "merged\n", stderr: "note\n" }, pr("5", "main")]);
    const r = viaShim(w, stub, argv);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "merged\n", "note\n"]);
    assert.deepEqual(stub.argv(), [argv]);
    const quiet = newStub([]);
    const canary = viaShim(w, quiet, ["--milestone-guard"]);
    assert.deepEqual([canary.status, canary.stdout, canary.stderr], [0, "", ""]);
    assert.deepEqual(quiet.argv(), []);
  }
});

test("gh --milestone-guard with a profile prints milestone-guard ok and never starts the real gh", POSIX, () => {
  const w = world();
  const stub = newStub([ANY]);
  const r = viaShim(w, stub, ["--milestone-guard"]);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "milestone-guard ok\n", ""]);
  assert.deepEqual(stub.argv(), []);
});

test("the shim exits non-zero and starts no real gh when guard.js is missing or node cannot start", POSIX, () => {
  const w = world();
  const stub = newStub([ANY]);
  const argv = ["pr", "create", "--base", "develop"];
  const noNode = temp("no-node-");
  const e = { ...baseEnv(w.repo), PATH: [path.dirname(w.shim), stub.dir, noNode].join(path.delimiter) };
  const r = spawnSync(w.shim, argv, { cwd: w.repo.root, env: e, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.equal(r.status === 3, false);
  assert.deepEqual(stub.argv(), []);
  const issue = spawnSync(w.shim, ["issue", "list"], { cwd: w.repo.root, env: e, encoding: "utf8" });
  assert.notEqual(issue.status, 0);
  assert.deepEqual(stub.argv(), []);
  fs.rmSync(w.guard);
  for (const call of [argv, ["issue", "list"], ["--milestone-guard"]]) {
    const out = viaShim(w, stub, call);
    assert.notEqual(out.status, 0, call.join(" "));
    assert.notEqual(out.status, 3);
  }
  assert.deepEqual(stub.argv(), []);
});

test("with no gh on PATH other than the shim, the shim exits 127 and names the cause", POSIX, () => {
  const w = world();
  const empty = temp("empty-path-");
  const e = { ...baseEnv(w.repo), PATH: [path.dirname(w.shim), empty, path.dirname(process.execPath)].join(path.delimiter) };
  for (const argv of [["issue", "list"], ["pr", "create", "--base", "main"]]) {
    const r = spawnSync(w.shim, argv, { cwd: w.repo.root, env: e, encoding: "utf8" });
    assert.deepEqual([r.status, r.stdout, r.stderr], [127, "", "milestone-driver: no gh found on PATH\n"]);
  }
});

// Two copies of the shim on one PATH, the way the 2.0 data folder and a 1.35.0 cache folder sat after /reload-plugins. Every shim call here has a timeout and a hard kill, so a loop between the copies fails the test and does not hang it.
const NODE_DIR = path.dirname(process.execPath);
const REENTERED = "milestone-driver: gh shim re-entered, so the call is blocked\n";
const MARKER = "# milestone-driver gh shim.";

function copyShim() {
  const data = temp("gh copy ");
  install({ dir: temp("gh copy cwd "), data, source: HOOKS, say: () => {} });
  return path.join(data, "shim", "gh");
}

const dropMarker = (file) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(MARKER, "# the gh shim."));

// PATH is exactly `dirs`, so no gh of the machine can answer.
function viaPath(w, dirs, argv, env = {}) {
  const e = { ...baseEnv(w.repo, env), PATH: dirs.join(path.delimiter) };
  const r = spawnSync(w.shim, argv, { cwd: w.repo.root, env: e, encoding: "utf8", timeout: 20000, killSignal: "SIGKILL" });
  assert.equal(r.error, undefined, `the shim did not end: ${r.error}`);
  return r;
}

// A node on PATH that counts its starts and then runs the real one.
function countingNode() {
  const dir = temp("gh counting node ");
  const log = path.join(dir, "starts.log");
  fs.writeFileSync(path.join(dir, "node"), '#!/bin/sh\necho started >> "$NODE_LOG"\nexec "$NODE_REAL" "$@"\n', { mode: 0o755 });
  return { dir, env: { NODE_LOG: log, NODE_REAL: process.execPath }, starts: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0) };
}

test("with two shim copies ahead of a stub gh, the first starts the stub once with argv unchanged and returns its exit code", POSIX, () => {
  const w = world();
  const second = path.dirname(copyShim());
  const argv = ["issue", "close", "5"];
  const stub = newStub([ANY]);
  const r = viaPath(w, [path.dirname(w.shim), second, stub.dir, NODE_DIR], argv);
  assert.deepEqual([r.status, r.stdout, r.stderr], [3, "ran\n", ""]);
  assert.deepEqual(stub.argv(), [argv]);
});

test("with only shim copies on PATH and no other gh, the shim exits 127 and names the cause", POSIX, () => {
  const w = world();
  const second = path.dirname(copyShim());
  const r = viaPath(w, [path.dirname(w.shim), second, NODE_DIR], ["issue", "list"]);
  assert.deepEqual([r.status, r.stdout, r.stderr], [127, "", "milestone-driver: no gh found on PATH\n"]);
});

test("a call that arrives with MILESTONE_DRIVER_SHIM_DEPTH of 1 or more exits 1 and starts no node and no gh", POSIX, () => {
  const w = world();
  const counted = countingNode();
  const stub = newStub([ANY]);
  for (const depth of ["1", "2", "07", "10"]) {
    const r = viaPath(w, [path.dirname(w.shim), stub.dir, counted.dir], ["issue", "close", "5"], { ...counted.env, MILESTONE_DRIVER_SHIM_DEPTH: depth });
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", REENTERED], depth);
  }
  assert.deepEqual(stub.argv(), []);
  assert.equal(counted.starts(), 0);
  const canary = viaPath(w, [path.dirname(w.shim), stub.dir, counted.dir], ["--milestone-guard"], { ...counted.env, MILESTONE_DRIVER_SHIM_DEPTH: "1" });
  assert.deepEqual([canary.status, canary.stdout, canary.stderr], [0, "milestone-guard ok\n", ""]);
  assert.equal(counted.starts(), 1);
});

test("two shim copies without the marker stop at the depth check: the stub runs zero times and the first call exits 1 with one line", POSIX, () => {
  const w = world();
  const second = copyShim();
  dropMarker(w.shim);
  dropMarker(second);
  const stub = newStub([ANY]);
  const r = viaPath(w, [path.dirname(w.shim), path.dirname(second), stub.dir, NODE_DIR], ["issue", "close", "5"]);
  assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", REENTERED]);
  assert.deepEqual(stub.argv(), []);
});

test("a MILESTONE_DRIVER_SHIM_DEPTH that is unset, empty, 0 or not a whole number reads as 0 and the call runs as before", POSIX, () => {
  const w = world();
  for (const depth of [undefined, "", "0", "00", "abc", "1.5", "-1", "1x", " 1"]) {
    const stub = newStub([ANY]);
    const r = viaPath(w, [path.dirname(w.shim), stub.dir, NODE_DIR], ["issue", "close", "5"], { MILESTONE_DRIVER_SHIM_DEPTH: depth });
    assert.deepEqual([r.status, r.stdout, r.stderr], [3, "ran\n", ""], String(depth));
    assert.deepEqual(stub.argv(), [["issue", "close", "5"]], String(depth));
  }
});

test("a gh file is skipped when its first 3 lines hold the marker, and taken as the real gh when the marker sits on line 4 or later or is missing", POSIX, () => {
  const w = world();
  const fake = (lines) => {
    const dir = temp("gh fake ");
    fs.writeFileSync(path.join(dir, "gh"), `${lines.join("\n")}\n`, { mode: 0o755 });
    return dir;
  };
  const body = ["#!/bin/sh", 'echo "real $*"'];
  const marked = (at) => {
    const lines = ["#!/bin/sh", "# one", "# two", "# three", "# four"];
    lines[at - 1] = `${MARKER} Another copy.`;
    return [...lines, 'echo "real $*"'];
  };
  for (const at of [1, 2, 3]) {
    const stub = newStub([ANY]);
    const r = viaPath(w, [path.dirname(w.shim), fake(marked(at)), stub.dir, NODE_DIR], ["issue", "list"]);
    assert.deepEqual([r.status, r.stdout, r.stderr], [3, "ran\n", ""], `line ${at}`);
  }
  for (const [label, lines] of [["line 4", marked(4)], ["line 5", marked(5)], ["none", body]]) {
    const stub = newStub([ANY]);
    const r = viaPath(w, [path.dirname(w.shim), fake(lines), stub.dir, NODE_DIR], ["issue", "list"]);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "real issue list\n", ""], label);
    assert.deepEqual(stub.argv(), [], label);
  }
});

test("a compiled real gh is taken as the real gh, and reading its first 3 lines prints nothing to stderr", POSIX, () => {
  const w = world();
  const dir = temp("gh binary ");
  fs.symlinkSync(process.execPath, path.join(dir, "gh"));
  const r = viaPath(w, [path.dirname(w.shim), dir, NODE_DIR], ["--version"]);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${process.version}\n`, ""]);
});

test("a symlink to a shim whose marker is gone is still skipped by the -ef self-test, and the canary runs without a gh search", POSIX, () => {
  const w = world();
  dropMarker(w.shim);
  const links = temp("gh self links ");
  fs.symlinkSync(w.shim, path.join(links, "gh"));
  const stub = newStub([ANY]);
  const r = viaPath(w, [links, stub.dir, NODE_DIR], ["issue", "close", "5"]);
  assert.deepEqual([r.status, r.stdout, r.stderr], [3, "ran\n", ""]);
  assert.deepEqual(stub.argv(), [["issue", "close", "5"]]);
  const canary = viaPath(w, [NODE_DIR], ["--milestone-guard"]);
  assert.deepEqual([canary.status, canary.stdout, canary.stderr], [0, "milestone-guard ok\n", ""]);
});

test("the shim finds itself through a relative $0 and a symlink, and passes an empty argument, spaces and shell text through untouched", POSIX, () => {
  const w = world();
  const odd = ["issue", "comment", "1", "--body", "", "a b  c", "tab\there", "line1\nline2", "$HOME `id` $(id) ; echo hi", "*", "-n", "--", "'q'", '"d"'];
  let stub = newStub([ANY]);
  let r = viaShim(w, stub, odd, { cwd: path.dirname(w.shim), file: "./gh", env: { IFS: "/ab" } });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(stub.argv(), [odd]);
  const links = temp("shim links ");
  fs.symlinkSync(w.shim, path.join(links, "gh"));
  stub = newStub([pr("5", "main"), ANY]);
  // readlink is found on the rest of PATH, as it is in a session.
  const e = { ...baseEnv(w.repo) };
  e.PATH = [links, stub.dir, e.PATH].join(path.delimiter);
  r = spawnSync(path.join(links, "gh"), ["pr", "merge", "5"], { cwd: w.repo.root, env: e, encoding: "utf8" });
  denied(r, "merging a PR", "main");
  assert.deepEqual(stub.argv(), [PR_LOOKUP("5")]);
  fs.mkdirSync(path.join(links, "rel"));
  fs.symlinkSync(path.join("..", "gh"), path.join(links, "rel", "gh"));
  stub = newStub([ANY]);
  r = spawnSync("./gh", ["issue", "list"], { cwd: path.join(links, "rel"), env: { ...e, PATH: [path.join(links, "rel"), stub.dir, e.PATH].join(path.delimiter) }, encoding: "utf8" });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(stub.argv(), [["issue", "list"]]);
});

test("cobraCommandOf reads the command as cobra's stripFlags does: a flag without = takes the next word, -- ends the loop, --help and --version take none", () => {
  const read = (...argv) => gh().cobraCommandOf(argv);
  assert.deepEqual(read("pr", "--base", "x", "create"), { group: "pr", sub: "create" });
  assert.deepEqual(read("pr", "--subject", "x", "merge", "5"), { group: "pr", sub: "merge" });
  assert.deepEqual(read("pr", "-B", "x", "create"), { group: "pr", sub: "create" });
  assert.deepEqual(read("--method", "PUT", "api", "repos/o/r/merges").group, "api");
  assert.deepEqual(read("--help", "pr", "create"), { group: "pr", sub: "create" });
  assert.deepEqual(read("--version", "pr", "create"), { group: "pr", sub: "create" });
  assert.deepEqual(read("pr", "--base=x", "create"), { group: "pr", sub: "create" });
  assert.deepEqual(read("pr", "--", "create"), { group: "pr", sub: undefined });
  assert.deepEqual(read("pr", "-dB", "x", "create"), { group: "pr", sub: "x" });
});

test("a flag before the subcommand takes the next word, so pr --base x create and --method PUT api are still gated, and the same calls with a non-gated word run", () => {
  denied(viaGuard(shared(), ["pr", "--base", "x", "create"]), "opening a PR", "x");
  denied(viaGuard(shared(), ["pr", "--base", "main", "create", "--title", "t"]), "opening a PR", "main");
  denied(viaGuard(shared(), ["pr", "--subject", "x", "merge", "5"]), "merging a PR", UB);
  denied(viaGuard(shared(), ["--method", "PUT", "api", "repos/o/r/merges", "-f", "base=main", "-f", "head=x"]), "merging a branch", "main");
  denied(viaGuard(shared(), ["--help", "pr", "create", "--base", "main"]), "opening a PR", "main");
  checkAllows([
    ["pr", "--base", "develop", "create"],
    ["pr", "--subject", "x", "view", "5"],
    ["--method", "PUT", "api", "repos/o/r/merges", "-f", "base=develop", "-f", "head=x"],
    ["--method", "PUT", "issue", "list"],
  ]);
});

test("pr --subject x merge 5 reads the pull request's base through the real gh", POSIX, () => {
  const w = world();
  const argv = ["pr", "--subject", "x", "merge", "5"];
  let stub = newStub([pr("5", "main"), ANY]);
  denied(viaShim(w, stub, argv), "merging a PR", "main");
  assert.deepEqual(stub.argv(), [PR_LOOKUP("5")]);
  stub = newStub([pr("5", "develop"), ANY]);
  assert.equal(viaShim(w, stub, argv).status, 3);
  assert.deepEqual(stub.argv(), [PR_LOOKUP("5"), argv]);
});

test("argument list of gh api: cobra drops the command word, so the endpoint is the first word left and a flag before api cannot hide it", () => {
  const mutation = "query=mutation{mergePullRequest(input:{pullRequestId:\"x\"}){clientMutationId}}";
  denied(viaGuard(shared(), ["--paginate", "repos/o/r/merges", "api", "-f", "base=main", "-f", "head=x"]), "merging a branch", "main");
  denied(viaGuard(shared(), ["--verbose", "graphql", "api", "-f", mutation]), "merging a PR", UB);
  checkAllows([
    ["--paginate", "repos/o/r/merges", "api", "-f", "base=develop", "-f", "head=x"],
    ["--verbose", "graphql", "api", "-f", "query=query{viewer{login}}"],
    ["--paginate", "repos/o/r/issues", "api", "-f", "title=t"],
  ]);
});

test("argument list of gh pr: cobra drops the group and subcommand words, so the PR is the first word left, and a plain call makes one lookup", POSIX, () => {
  const w = world();
  for (const argv of [["pr", "--squash", "5", "merge"], ["pr", "--admin", "5", "merge"]]) {
    let stub = newStub([pr("5", "main"), ANY]);
    denied(viaShim(w, stub, argv), "merging a PR", "main");
    assert.deepEqual(stub.argv(), [PR_LOOKUP("5")], argv.join(" "));
    stub = newStub([pr("5", "develop"), ANY]);
    assert.equal(viaShim(w, stub, argv).status, 3, argv.join(" "));
    assert.deepEqual(stub.argv(), [PR_LOOKUP("5"), argv], argv.join(" "));
  }
  const plain = ["pr", "merge", "5", "--squash"];
  const stub = newStub([pr("5", "develop"), ANY]);
  assert.equal(viaShim(w, stub, plain).status, 3);
  assert.deepEqual(stub.argv(), [PR_LOOKUP("5"), plain]);
});

test("a -F graphql value is judged after gh fills {owner}, {repo} and {branch}, and a -f value, which gh does not fill, is not", () => {
  const query = "mutation{merge{repo}(input: {}) { clientMutationId } }";
  denied(viaGuard(shared(), ["api", "graphql", "-F", `query=${query}`], { env: { GH_REPO: "x/PullRequest" } }), "merging a PR", UB);
  denied(viaGuard(shared(), ["api", "graphql", "--field", `query=mutation{update{owner}(input: {}) { x } }`], { env: { GH_REPO: "Ref/x" } }), "pushing", UK);
  allowed(viaGuard(shared(), ["api", "graphql", "-f", `query=${query}`], { env: { GH_REPO: "x/PullRequest" } }));
  allowed(viaGuard(shared(), ["api", "graphql", "-F", `query=${query}`], { env: { GH_REPO: "x/y" } }));
});

test("pr create with no --base takes branch.<head>.gh-merge-base from git config, and refuses when it is not the integration branch", () => {
  const w = world();
  const set = (branch, value) => w.repo.git(["config", `branch.${branch}.gh-merge-base`, value]);
  const inWorktree = { cwd: w.repo.worktree };
  set("work", "main");
  denied(viaGuard(w, ["pr", "create", "--title", "x"], inWorktree), "opening a PR", "main");
  denied(viaGuard(w, ["pr", "create", "--title", "x", "--base", ""], inWorktree), "opening a PR", "main");
  allowed(viaGuard(w, ["pr", "create", "--title", "x", "--base", "develop"], inWorktree));
  set("work", "develop");
  allowed(viaGuard(w, ["pr", "create", "--title", "x"], inWorktree));
  set("work", "refs/heads/develop");
  allowed(viaGuard(w, ["pr", "create", "--title", "x"], inWorktree));
  set("feat", "release/1");
  for (const head of [["--head", "feat"], ["-H", "owner:feat"], ["--head=owner:feat"], ["-Hfeat"]])
    denied(viaGuard(w, ["pr", "create", ...head], inWorktree), "opening a PR", "release/1");
  set("feat", "develop");
  allowed(viaGuard(w, ["pr", "create", "--head", "owner:feat"], inWorktree));
  set("feat", "");
  denied(viaGuard(w, ["pr", "create", "--head", "feat"], inWorktree), "opening a PR", UB);
});

test("a gh-merge-base read that fails other than as unset refuses as unknown base, even when the default branch is the integration branch", POSIX, () => {
  const w = world();
  const dir = temp("gh-failing-git-");
  const wrapper = path.join(dir, "git");
  // The wrapper fails only the gh-merge-base read, then runs whichever git the PATH holds after its own folder.
  const script = [
    "#!/bin/sh",
    'case "$*" in *gh-merge-base*) echo "fatal: simulated" >&2; exit 128;; esac',
    'rest=""; IFS=:',
    `for p in $PATH; do [ "$p" = "${dir}" ] || rest="\${rest:+$rest:}$p"; done`,
    'PATH="$rest"; export PATH; exec git "$@"',
    "",
  ].join("\n");
  fs.writeFileSync(wrapper, script, { mode: 0o755 });
  const env = { PATH: `${dir}${path.delimiter}${process.env.PATH}` };
  const rows = [{ match: ["repo", "view"], stdout: "develop\n" }, ANY];
  const refused = newStub(rows);
  denied(viaShim(w, refused, ["pr", "create", "--head", "nobranch"], { cwd: w.repo.worktree, env }), "opening a PR", UB);
  assert.deepEqual(refused.argv(), []);
  const given = newStub(rows);
  const ok = viaShim(w, given, ["pr", "create", "--head", "nobranch", "--base", "develop"], { cwd: w.repo.worktree, env });
  assert.equal(ok.status, 3, ok.stdout + ok.stderr);
});

test("an unset gh-merge-base keeps the default-branch lookup", POSIX, () => {
  const w = world();
  const stub = newStub([{ match: ["repo", "view"], stdout: "main\n" }, ANY]);
  denied(viaShim(w, stub, ["pr", "create", "--title", "x"], { cwd: w.repo.worktree }), "opening a PR", "main");
  assert.deepEqual(stub.argv(), [REPO_LOOKUP]);
});

test("repositories/<id>/... is another spelling of repos/<o>/<r>/...: a gated write is refused, a read and an ungated route run", () => {
  checkDenials([
    ["pushing", UK, "api", "-X", "PUT", "repositories/123/contents/a.txt", "-f", "branch=develop", "-f", "message=m"],
    ["pushing", UK, "api", "-X", "PATCH", "repositories/123/git/refs/heads/issue/9-x", "-f", "sha=x"],
    ["pushing", UK, "api", "-X", "POST", "api/v3/repositories/123/merge-upstream", "-f", "branch=x"],
    ["pushing", UK, "api", "-X", "POST", "repositories/123/branches/a/rename", "-f", "new_name=b"],
    ["merging a branch", UK, "api", "repositories/123/merges", "-f", "base=develop", "-f", "head=x"],
    ["opening a PR", UB, "api", "repositories/123/pulls", "-f", "base=develop"],
    ["retargeting a PR", UB, "api", "-X", "PATCH", "repositories/123/pulls/5", "-f", "base=develop"],
    ["merging a PR", UB, "api", "-X", "PUT", "/repositories/123/pulls/5/merge"],
  ]);
  checkAllows([
    ["api", "--method", "GET", "repositories/123/contents/a.txt"],
    ["api", "repositories/123"],
    ["api", "-X", "POST", "repositories/123/issues/5/comments", "-f", "body=x"],
    ["api", "-X", "PUT", "repos/o/r/contents/a.txt", "-f", "branch=develop", "-f", "message=m"],
    ["api", "-X", "PATCH", "repos/o/r/git/refs/heads/issue/9-x", "-f", "sha=x"],
  ]);
});

test("the could-not-be-judged text prints the integration branch through showBranch, so a profile value cannot add a line", () => {
  const printed = (profile) => {
    const write = process.stderr.write;
    let out = "";
    process.stderr.write = (text) => {
      out += text;
      return true;
    };
    try {
      assert.equal(gh().refuse({ profile }, new Error("boom")), 1);
    } finally {
      process.stderr.write = write;
    }
    return out;
  };
  assert.equal(
    printed({ integrationBranch: "develop" }),
    "milestone-driver: the gh call is blocked because it could not be judged. Agents stop at the integration branch 'develop'; anything past it is a human step.\n",
  );
  assert.equal(
    printed({ integrationBranch: "dev\nelop x" }),
    "milestone-driver: the gh call is blocked because it could not be judged. Agents stop at the integration branch 'dev?elop?x'; anything past it is a human step.\n",
  );
});

const PUT = ["api", "-X", "PUT"];
const MSG = ["-f", "message=m"];

test("scan fix: a typed -F value of base, branch, ref or new_name refuses on a gated route, and a string -f value is judged as the branch", () => {
  checkDenials([
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch=null", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch=true", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch=false", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch=12", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch=-1", ...MSG],
    ["opening a PR", UB, "api", "repos/o/r/pulls", "-F", "base=null", "-f", "head=x"],
    ["pushing", UK, "api", "repos/o/r/git/refs", "-F", "ref=null", "-f", "sha=1"],
    ["pushing", UK, "api", "-X", "POST", "repos/o/r/branches/feature/rename", "-F", "new_name=7"],
  ]);
  checkAllows([
    [...PUT, "repos/o/r/contents/a.txt", "-f", "branch=null", ...MSG],
    [...PUT, "repos/o/r/contents/a.txt", "-F", "branch=issue/9-x", ...MSG],
    [...PUT, "repos/o/r/contents/a.txt", "-f", "branch=issue/9-x", "-F", "per_page=1"],
    ["api", "repos/o/r/pulls", "-F", "base=develop", "-f", "head=x"],
    ["api", "-X", "POST", "repos/o/r/branches/feature/rename", "-f", "new_name=7"],
    ["api", "-X", "POST", "repos/o/r/git/refs", "-f", "ref=refs/heads/x", "-f", "sha=1"],
  ]);
});

test("scan fix: a key of base, branch, ref or new_name given more than once refuses on a gated route", () => {
  checkDenials([
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch=main", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "branch=issue/9-x", "-f", "branch=issue/9-y", ...MSG],
    ["opening a PR", UB, "api", "repos/o/r/pulls", "-f", "base=develop", "-f", "base=develop", "-f", "head=x"],
    ["pushing", UK, "api", "repos/o/r/git/refs", "-f", "ref=refs/heads/x", "-f", "ref=refs/heads/y", "-f", "sha=1"],
  ]);
  checkAllows([
    [...PUT, "repos/o/r/contents/a.txt", "-f", "branch=issue/9-x", ...MSG],
    [...PUT, "repos/o/r/contents/a.txt", "-f", "branch=issue/9-x", "-f", "message=a", "-f", "message=b"],
    ["api", "repos/o/r/pulls", "-f", "base=develop", "-f", "head=x"],
  ]);
});

test("scan fix: a query string that names base, branch, ref or new_name refuses a gated write, and another key or a read runs", () => {
  checkDenials([
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?branch=main", "-f", "branch=issue/9-x", ...MSG],
    ["opening a PR", UB, "api", "repos/o/r/pulls?base=main", "-f", "base=develop", "-f", "head=x"],
    ["pushing", UK, "api", "repos/o/r/git/refs?ref=refs/heads/main", "-f", "ref=refs/heads/x", "-f", "sha=1"],
    ["pushing", UK, "api", "-X", "POST", "repos/o/r/branches/feature/rename?new_name=main", "-f", "new_name=y"],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?bran%63h=main", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "https://api.github.com/repos/o/r/contents/x?branch=main", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?per_page=1&branch=main", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?%zz=1", "-f", "branch=issue/9-x", ...MSG],
  ]);
  checkAllows([
    [...PUT, "repos/o/r/contents/x?per_page=1", "-f", "branch=issue/9-x", ...MSG],
    [...PUT, "repos/o/r/contents/x?x=branch", "-f", "branch=issue/9-x", ...MSG],
    [...PUT, "repos/o/r/contents/x#branch=main", "-f", "branch=issue/9-x", ...MSG],
    ["api", "repos/o/r/contents/x?branch=main"],
  ]);
});

test("scan fix: a write endpoint that changes on a second decoding or holds a dot segment refuses as pushing, and a read runs", () => {
  checkDenials([
    ["pushing", UK, ...PUT, "repos/o/x/../r/contents/a", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/./contents/a", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/%2e%2e/r/contents/a", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents%252Fa", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, ...PUT, "https://api.github.com/repos/o/x/../r/contents/a", "-f", "branch=issue/9-x", ...MSG],
    ["pushing", UK, "api", "%2567raphql", "-f", "query=x"],
  ]);
  checkAllows([
    ["api", "repos/o/x/../r/contents/a"],
    ["api", "repos/o/r/contents%252Fa"],
    ["api", "%2567raphql"],
    [...PUT, "repos/o/r/contents/a%2Fb", "-f", "branch=issue/9-x", ...MSG],
    ["api", "graphql", "-f", "query=query{viewer{login}}"],
  ]);
});

test("scan fix: a repo name outside letters, digits, . _ and - cannot be compared and refuses, and a pull request URL that does not match refuses", () => {
  for (const raw of ["https://github.com/%6f/r", "o/r%", "a b/c", "o/r$", "https://github.com/o/%72"]) assert.equal(gh().repoKey(raw), null, raw);
  for (const raw of ["https://github.com/o/r", "my_org/re.po-x", "https://h:8080/o/r"]) assert.notEqual(gh().repoKey(raw), null, raw);
  checkDenials([
    ["merging a PR", UB, "pr", "merge", "5", "-R", "https://github.com/%6f/r"],
    ["merging a PR", UB, "pr", "merge", "https://github.com/%6f/r/pull/5"],
    ["merging a PR", UB, "pr", "merge", "https://github.com/o/r/issues/5"],
    ["merging a PR", UB, "pr", "merge", "http://example.com/x"],
  ]);
  checkAllows([
    ["pr", "merge", "5", "-R", "other/repo"],
    ["pr", "merge", "5", "-R", "my_org/re.po-x"],
    ["pr", "merge", "https://github.com/other/repo/pull/5"],
    ["pr", "merge", "https://github.com/other/repo/pull/5/files"],
    ["pr", "merge", "https://github.com/other/repo/pull/5?x"],
    ["pr", "merge", "https://github.com/other/repo/pull/5#y"],
  ]);
});

test("scan fix: a URL argument that is not a pull request URL refuses before any lookup, and one with a trailing part is read", POSIX, () => {
  const w = world();
  for (const arg of ["https://github.com/o/r/issues/5", "http://example.com/x"]) {
    const stub = newStub([pr(arg, "develop"), ANY]);
    denied(viaShim(w, stub, ["pr", "merge", arg]), "merging a PR", UB);
    assert.deepEqual(stub.argv(), [], arg);
  }
  const url = "https://github.com/o/r/pull/5/files";
  const stub = newStub([pr(url, "develop"), ANY]);
  assert.equal(viaShim(w, stub, ["pr", "merge", url]).status, 3);
  assert.deepEqual(stub.argv(), [PR_LOOKUP(url), ["pr", "merge", url]]);
});

test("scan fix: a field key with [ or ] whose root is empty or a branch key, or a branch key with white space around it, refuses; other bracket keys run", () => {
  const ok = ["-f", "branch=issue/9-x"];
  checkDenials([
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "branch[=main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "branch[]=main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-F", "branch[]=main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "[branch]=main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "[]=main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", " branch [x]=main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "branch =main", ...ok, ...MSG],
    ["pushing", UK, ...PUT, "repos/o/r/contents/a.txt", "-f", "branch\t=main", ...ok, ...MSG],
    ["opening a PR", UB, "api", "repos/o/r/pulls", "-f", "base[x]=main", "-f", "base=develop", "-f", "head=x"],
    ["pushing", UK, "api", "repos/o/r/git/refs", "-f", "ref]=x", "-f", "ref=refs/heads/x", "-f", "sha=1"],
    ["pushing", UK, "api", "-X", "POST", "repos/o/r/branches/feature/rename", "-f", "new_name[=main", "-f", "new_name=y"],
  ]);
  checkAllows([
    [...PUT, "repos/o/r/contents/a.txt", "-f", "labels[]=a", ...ok, ...MSG],
    [...PUT, "repos/o/r/contents/a.txt", "-f", "committer[name]=x", ...ok, ...MSG],
    [...PUT, "repos/o/r/contents/a.txt", "-F", "committer[email]=x", ...ok, ...MSG],
    ["api", "repos/o/r/pulls", "-f", "labels[]=a", "-f", "base=develop", "-f", "head=x"],
  ]);
});

test("scan fix: on a gated write every query key must be [A-Za-z0-9_-]+ and none of the branch keys, and an empty pair changes nothing", () => {
  const ok = ["-f", "branch=issue/9-x", ...MSG];
  checkDenials([
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?branch[]=main", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?[branch]=main", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?%20branch=main", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?+branch=main", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?x;branch=main", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?a=1;branch=main", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?a.b=1", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?=1", ...ok],
    ["pushing", UK, ...PUT, "repos/o/r/contents/x?%zz=1", ...ok],
  ]);
  checkAllows([
    [...PUT, "repos/o/r/contents/x?per_page=1&page=2", ...ok],
    [...PUT, "repos/o/r/contents/x?", ...ok],
    [...PUT, "repos/o/r/contents/x?a=1&", ...ok],
    [...PUT, "repos/o/r/contents/x?a_b-c=1&D2=x", ...ok],
    ["api", "repos/o/r/contents/x?branch[]=main"],
  ]);
});

test("scan fix: the scp form without a user, host:o/r, names the repo o/r, so an ssh alias as origin or in GH_REPO stays gated", () => {
  for (const raw of ["gh-alias:o/r", "gh-alias:o/r.git", "git@github.com:o/r.git", "https://github.com/o/r", "C:\\repos\\o\\r.git"])
    assert.equal(gh().repoKey(raw), "o/r", raw);
  const w = world();
  w.repo.git(["remote", "set-url", "origin", "gh-alias:o/r"]);
  denied(viaGuard(w, ["pr", "merge", "5", "-R", "o/r"]), "merging a PR", UB);
  allowed(viaGuard(w, ["pr", "merge", "5", "-R", "other/r"]));
  denied(viaGuard(shared(), ["pr", "merge", "5"], { env: { GH_REPO: "gh-alias:o/r" } }), "merging a PR", UB);
  allowed(viaGuard(shared(), ["pr", "merge", "5"], { env: { GH_REPO: "gh-alias:other/r" } }));
});

test("hooks/shim/gh is sh, holds no policy, and is mode 100755 in the git index", () => {
  const file = path.join(HOOKS, "shim", "gh");
  const text = fs.readFileSync(file, "utf8");
  assert.ok(text.startsWith("#!/bin/sh\n"));
  assert.ok(!text.includes("\r"));
  assert.doesNotMatch(text, /\beval\b/);
  assert.doesNotMatch(text, /\bmain\b.*=|integrationBranch/);
  const r = runGit(PLUGIN, ["ls-files", "-s", "--", "hooks/shim/gh"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^100755 /, "hooks/shim/gh must be mode 100755 in the index, or no gate runs on macOS and Linux (issue 136)");
});

const PATH_LINE = (data) =>
  `export PATH='${data}/shim'"$(r=$PATH:; o=; while [ -n "$r" ]; do d=\${r%%:*}; r=\${r#*:}; case $d in (*/milestone-driver/*/shims|*/milestone-driver-*/shim) ;; (*) o=$o:$d ;; esac; done; printf %s "$o")"`;

test("session writes the PATH export, the unalias and the gh function once, in that order, and nothing without a profile", POSIX, () => {
  const plugin = temp("gh-session-plugin-");
  support.copyPlugin(plugin);
  const { entry, args } = support.hookCommand("SessionStart", undefined, plugin);
  const session = (repo, data, envFile) =>
    spawnSync(entry.command, args, {
      cwd: temp("gh-session-cwd-"),
      env: baseEnv(repo, { CLAUDE_PLUGIN_DATA: data, CLAUDE_ENV_FILE: envFile }),
      input: JSON.stringify({ cwd: repo.root }),
      encoding: "utf8",
    });
  const withProfile = world();
  const data = path.join(temp("gh-session-data-"), "data");
  const envFile = path.join(temp("gh-session-env-"), "env.sh");
  for (let i = 0; i < 2; i++) assert.equal(session(withProfile.repo, data, envFile).status, 0);
  assert.equal(
    fs.readFileSync(envFile, "utf8"),
    `${PATH_LINE(data)}\nunalias gh 2>/dev/null || true\nfunction gh { "${data}/shim/gh" "$@"; }\n`,
  );
  assert.ok(fs.statSync(path.join(data, "shim", "gh")).mode & 0o111);
  const without = world(null);
  const dataTwo = path.join(temp("gh-session-data-"), "data");
  const envTwo = path.join(temp("gh-session-env-"), "env.sh");
  const r = session(without.repo, dataTwo, envTwo);
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(fs.existsSync(envTwo), false);
});

// The gh rows of protected-branch.cases.tsv run through the shim as argv. A row that holds more than one gh statement runs one shim call per statement, with a prefixed or exported GH_REPO in the environment, and is refused when any call is refused.
const call = (argv, env = {}) => ({ argv, env });
const REPO_ENV = { GH_REPO: "o/r" };
const CUSTOM = {
  create_heredoc_body_allow: [
    call(["pr", "create", "--base", "develop", "--title", "x", "--body", "## Summary\n--base staging Non-Blocking gh pr merge 5 gh api -X PUT repos/o/r/pulls/5/merge"]),
  ],
  merge_chained_both_develop: [call(["pr", "merge", "4", "--squash"]), call(["pr", "merge", "5", "--squash"])],
  create_changelog_block_continuation_allow: [
    call(["pr", "list", "--head", "docs/changelog-x", "--json", "number", "--jq", ".[0].number // empty"]),
    call(["pr", "create", "--base", "develop", "--title", "docs: v1.2.0", "--body", "## CHANGELOG preview\n\n~~~~\n<paste the authored CHANGELOG entry verbatim here>\n~~~~"]),
  ],
  comment_body_subst_create_main: [
    call(["pr", "create", "--base", "main", "--title", "x", "--body", "y"]),
    call(["issue", "comment", "1", "--body", "https://github.com/o/r/pull/9"]),
  ],
  merge_gh_repo_env_develop_allow: [call(["pr", "merge", "5", "--squash"], REPO_ENV)],
  create_gh_repo_env_no_base_allow: [call(["pr", "create", "--title", "x"], REPO_ENV)],
  merge_export_gh_repo_develop_allow: [call(["pr", "merge", "5", "--squash"], REPO_ENV)],
  merge_export_gh_repo_second_merge_allow: [call(["pr", "merge", "4", "--squash"], REPO_ENV), call(["pr", "merge", "5", "--squash"], REPO_ENV)],
  merge_gh_repo_prefix_command_develop_allow: [call(["pr", "merge", "5", "--squash"], REPO_ENV)],
  merge_export_then_statement_allow: [call(["pr", "merge", "5"], REPO_ENV)],
};
// No gh statement at all: the shim never sees it, so the row is dropped.
const DROPPED = new Set(["commit_heredoc_names_merge_create_allow"]);
// Differences from the old shim, each written in the commit body.
const CHANGED = {
  // The new reader rejects a profile with no integrationBranch, so the row has no profile and no gate.
  create_main_no_integ_dev: { want: "allow" },
  // A pulls update that names no base reads the pull request's base, so the row needs a stub answering it.
  api_pulls_patch_title_allow: { gh: "R!5=develop" },
};
const WORKSPACES = {
  P: PROFILE,
  STAGING: { ...PROFILE, integrationBranch: "staging" },
  NOPROFILE: null,
  NODEV: null,
  NOINTEG: '{"protectedBranch":"main","sourceGlobs":[]}',
};

// A shell-style split: quotes join a word, and a backslash escapes inside double quotes.
function words(text) {
  const out = [];
  let cur = null;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && i + 1 < text.length) cur += text[++i];
      else cur += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur ??= "";
    } else if (/\s/.test(ch)) {
      if (cur !== null) out.push(cur);
      cur = null;
    } else cur = (cur ?? "") + ch;
  }
  if (cur !== null) out.push(cur);
  return out;
}

// The gh column: FAIL makes every stubbed call exit 1, `<pr>=<base>` answers a pr view, `*` any pull request, DEFAULT the repo's default branch, and an R! prefix answers only a call that names o/r.
function stubTable(spec) {
  if (spec === "") return [];
  if (spec === "FAIL") return [{ match: [], status: 1 }];
  const only = spec.startsWith("R!");
  const table = [];
  for (const entry of spec.replace(/^R!/, "").split(",")) {
    const [key, value] = entry.split("=");
    if (key === "DEFAULT") {
      table.push({ match: ["repo", "view", ...(only ? ["o/r"] : [])], stdout: `${value}\n` });
      table.push({ match: ["api", "repos/o/r", "--jq", ".default_branch"], stdout: `${value}\n` });
      continue;
    }
    const prs = key === "*" ? [null, "1", "2", "3", "4", "5", "6", "7", "8", "9"] : [key];
    for (const n of prs) table.push({ match: ["pr", "view", ...(n === null ? [] : [n]), ...(only ? ["-R", "o/r"] : [])], stdout: `${value}\n` });
  }
  return table;
}

function ghRows() {
  const rows = [];
  for (const cols of readRows(ROWS)) {
    const [name, gate, tool, workspace, ghSpec, want, input] = cols;
    if (tool === "" && gate === "no-pr-to-protected") rows.push({ name, workspace, ghSpec, want, input: input.replace(/\\n/g, "\n") });
  }
  return rows;
}

test("every gh row carried by item 4.1 runs through the shim as argv against a stub gh and returns its row's verdict", POSIX, () => {
  const worlds = new Map();
  const worldOf = (name) => {
    if (!worlds.has(name)) worlds.set(name, world(WORKSPACES[name]));
    return worlds.get(name);
  };
  const rows = ghRows();
  assert.equal(rows.length, 42);
  let dropped = 0;
  for (const row of rows) {
    if (DROPPED.has(row.name)) {
      assert.ok(!/^\s*gh /m.test(row.input) || /^git /.test(row.input), row.name);
      dropped += 1;
      continue;
    }
    const calls = CUSTOM[row.name] || (row.input.startsWith("gh ") ? [call(words(row.input).slice(1))] : null);
    assert.ok(calls, `${row.name} is neither one gh argv nor named in CUSTOM`);
    const changed = CHANGED[row.name] || {};
    const want = changed.want || row.want;
    const w = worldOf(row.workspace || "P");
    const spec = changed.gh ?? row.ghSpec;
    // The call itself answers 0, except under FAIL, where the stub exits 1 for the call too and only the missing deny text and the logged argv show that it ran.
    const stub = newStub([...stubTable(spec), ...(spec === "FAIL" ? [] : [{ match: [], status: 0 }])]);
    const results = calls.map((c) => ({ c, r: viaShim(w, stub, c.argv, { env: c.env }) }));
    if (want === "allow") {
      for (const { c, r } of results) {
        assert.equal(r.status, spec === "FAIL" ? 1 : 0, `${row.name}: ${r.stderr}`);
        assert.equal(r.stderr, "", row.name);
        assert.equal(ran(stub, c.argv), 1, row.name);
      }
    } else {
      const [, action, branch] = want.split("|");
      const refused = results.filter(({ r }) => r.status === 1);
      assert.ok(refused.length >= 1, row.name);
      denied(refused[0].r, action, branch);
      for (const { c } of refused) assert.equal(ran(stub, c.argv), 0, row.name);
    }
  }
  assert.equal(dropped, DROPPED.size);
});
