"use strict";

const { test, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./temp.js");
const { createRepo, repoPool, commitFile } = require("./repo.js");

const poolBases = [];
describe("repoPool", () => {
  const make = repoPool();
  it("makes a repo per call and keeps each of them until the file's last test of the suite ends", () => {
    const first = make();
    const second = make();
    assert.notEqual(first.root, second.root);
    for (const repo of [first, second]) {
      poolBases.push(path.dirname(repo.root));
      assert.equal(repo.git(["rev-list", "--count", "main"]).trim(), "1");
    }
  });
  it("still holds the first test's repos in the next test", () => {
    assert.equal(poolBases.length, 2);
    for (const base of poolBases) assert.ok(fs.existsSync(base), base);
  });
});

test("one after hook of the pool removed every repo it made", () => {
  assert.equal(poolBases.length, 2);
  for (const base of poolBases) assert.equal(fs.existsSync(base), false, base);
});

test("commitFile writes the file under a new folder, commits it on the checked-out branch and returns the new sha", () => {
  const repo = createRepo();
  try {
    const before = repo.git(["rev-parse", "HEAD"]).trim();
    const sha = commitFile(repo, "a/b/c.txt", "text\n");
    assert.match(sha, /^[0-9a-f]{40}$/);
    assert.notEqual(sha, before);
    assert.equal(sha, repo.git(["rev-parse", "HEAD"]).trim());
    assert.equal(repo.git(["show", "HEAD:a/b/c.txt"]), "text\n");
    assert.equal(repo.git(["rev-parse", "HEAD^"]).trim(), before);
    assert.equal(repo.git(["status", "--porcelain"]), "");
    assert.equal(commitFile(repo, "a/b/c.txt", "next\n") === sha, false);
  } finally {
    repo.dispose();
  }
});

test("createRepo returns a repo with an origin and a worktree that can push", () => {
  const repo = createRepo();
  try {
    assert.equal(repo.git(["rev-list", "--count", "main"]).trim(), "1");
    assert.equal(
      repo.git(["rev-parse", "main", "origin/main"]).trim().split("\n").length,
      2,
    );
    assert.ok(fs.existsSync(repo.remote));
    assert.ok(fs.existsSync(path.join(repo.worktree, ".git")));
    repo.git(["commit", "--allow-empty", "-m", "work"], repo.worktree);
    repo.git(["push", "origin", "HEAD"], repo.worktree);
  } finally {
    repo.dispose();
  }
});

test("the returned env drops GIT_CONFIG_* and hooks/shim PATH entries", () => {
  const saved = {
    PATH: process.env.PATH,
    COUNT: process.env.GIT_CONFIG_COUNT,
    KEY: process.env.GIT_CONFIG_KEY_0,
  };
  const shim = path.join("some", "plugin", "hooks", "shim");
  process.env.GIT_CONFIG_COUNT = "1";
  process.env.GIT_CONFIG_KEY_0 = "core.hooksPath";
  process.env.PATH = [shim, process.env.PATH].join(path.delimiter);
  let repo;
  try {
    repo = createRepo();
    assert.deepEqual(
      Object.keys(repo.env)
        .filter((k) => k.startsWith("GIT_CONFIG_"))
        .sort(),
      ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"],
    );
    assert.equal(repo.env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(repo.env.GIT_CONFIG_NOSYSTEM, "1");
    const entries = repo.env.PATH.split(path.delimiter);
    assert.ok(
      !entries.some(
        (e) => e.split(/[\\/]/).slice(-2).join("/") === "hooks/shim",
      ),
    );
  } finally {
    if (repo) repo.dispose();
    for (const [name, value] of [
      ["PATH", saved.PATH],
      ["GIT_CONFIG_COUNT", saved.COUNT],
      ["GIT_CONFIG_KEY_0", saved.KEY],
    ]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("with GIT_DIR and friends set in the parent env, createRepo touches only its own folder", () => {
  const other = makeTemp("repo-helper-other-");
  const names = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  ];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  process.env.GIT_DIR = path.join(other, "git-dir");
  process.env.GIT_WORK_TREE = other;
  process.env.GIT_INDEX_FILE = path.join(other, "index");
  process.env.GIT_OBJECT_DIRECTORY = path.join(other, "objects");
  process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES = other;
  let repo;
  try {
    repo = createRepo();
    for (const n of names) assert.equal(repo.env[n], undefined, n);
    assert.equal(
      path.normalize(repo.git(["rev-parse", "--show-toplevel"]).trim()),
      repo.root,
    );
    assert.deepEqual(fs.readdirSync(other), []);
  } finally {
    if (repo) repo.dispose();
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test("the returned env holds no inherited GIT_ variable", () => {
  const names = ["GIT_TRACE", "GIT_EDITOR"];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  process.env.GIT_TRACE = "0";
  process.env.GIT_EDITOR = "true";
  let repo;
  try {
    repo = createRepo();
    assert.deepEqual(
      Object.keys(repo.env)
        .filter((k) => k.startsWith("GIT_"))
        .sort(),
      [
        "GIT_AUTHOR_EMAIL",
        "GIT_AUTHOR_NAME",
        "GIT_COMMITTER_EMAIL",
        "GIT_COMMITTER_NAME",
        "GIT_CONFIG_GLOBAL",
        "GIT_CONFIG_NOSYSTEM",
      ],
    );
  } finally {
    if (repo) repo.dispose();
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  }
});

test("a failing git call throws with git stderr and dispose removes the folder", () => {
  const repo = createRepo();
  const base = path.dirname(repo.root);
  assert.throws(
    () => repo.git(["checkout", "no-such-ref"]),
    (err) => {
      assert.match(err.message, /no-such-ref/);
      assert.match(err.stderr, /no-such-ref/);
      return true;
    },
  );
  repo.dispose();
  assert.equal(fs.existsSync(base), false);
});

test("a global git config with a failing pre-commit hook does not reach the test repo", () => {
  const dir = makeTemp("repo-helper-global-");
  const hooks = path.join(dir, "hooks");
  fs.mkdirSync(hooks);
  fs.writeFileSync(path.join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n", {
    mode: 0o755,
  });
  const config = path.join(dir, "gitconfig");
  fs.writeFileSync(config, `[core]\n\thooksPath = ${hooks}\n`);
  fs.copyFileSync(config, path.join(dir, ".gitconfig"));
  const saved = {
    global: process.env.GIT_CONFIG_GLOBAL,
    home: process.env.HOME,
  };
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.HOME = dir;
  let repo;
  try {
    repo = createRepo();
    assert.equal(repo.git(["rev-list", "--count", "main"]).trim(), "1");
  } finally {
    if (repo) repo.dispose();
    if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved.global;
    if (saved.home === undefined) delete process.env.HOME;
    else process.env.HOME = saved.home;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
