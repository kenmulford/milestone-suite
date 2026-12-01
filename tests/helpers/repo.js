"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after } = require("node:test");
const { makeTemp } = require("./temp.js");

// A PATH entry is the driver's shim folder when its last two segments are hooks and shim.
function isShimEntry(entry) {
  return (
    entry
      .split(/[\\/]+/)
      .filter(Boolean)
      .slice(-2)
      .join("/") === "hooks/shim"
  );
}

function cleanEnv() {
  const env = {};
  // A hook's environment can point git at the real repo, and any other GIT_ variable can change what git does, so the test repo inherits none.
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  env.PATH = (process.env.PATH || "")
    .split(path.delimiter)
    .filter((entry) => !isShimEntry(entry))
    .join(path.delimiter);
  Object.assign(env, {
    GIT_AUTHOR_NAME: "Test Author",
    GIT_AUTHOR_EMAIL: "author@example.test",
    GIT_COMMITTER_NAME: "Test Committer",
    GIT_COMMITTER_EMAIL: "committer@example.test",
    // git documents /dev/null as "no file" on every system, so os.devNull is not used.
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  });
  return env;
}

function git(cwd, args) {
  const out = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: cleanEnv(),
    encoding: "utf8",
  });
  if (out.error || out.status !== 0) {
    const err = new Error(
      `git ${args.join(" ")} failed: ${out.stderr || (out.error && out.error.message)}`,
    );
    err.stderr = out.stderr;
    err.status = out.status;
    throw err;
  }
  return out.stdout;
}

function createRepo() {
  const base = makeTemp("repo-helper-");
  const root = path.join(base, "repo");
  const remote = path.join(base, "origin.git");
  const worktree = path.join(base, "worktree");
  const env = cleanEnv();

  function repoGit(args, cwd = root) {
    return git(cwd, args);
  }

  try {
    fs.mkdirSync(root);
    git(base, ["init", "--bare", "--initial-branch=main", remote]);
    git(root, ["init", "--initial-branch=main"]);
    fs.writeFileSync(path.join(root, "README.md"), "scratch\n");
    repoGit(["add", "README.md"]);
    repoGit(["commit", "-m", "initial"]);
    repoGit(["remote", "add", "origin", remote]);
    repoGit(["push", "-u", "origin", "main"]);
    repoGit(["worktree", "add", "-b", "work", worktree]);
  } catch (err) {
    fs.rmSync(base, { recursive: true, force: true });
    throw err;
  }

  return {
    root,
    remote,
    worktree,
    env,
    git: repoGit,
    dispose() {
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

// One pool per test file: the returned function makes a repo, and one `after` hook disposes them all once the file's last test ends.
function repoPool() {
  const repos = [];
  after(() => {
    for (const repo of repos) repo.dispose();
  });
  return () => {
    const repo = createRepo();
    repos.push(repo);
    return repo;
  };
}

// Writes the file, commits it on the checked-out branch and returns the new commit's sha.
function commitFile(repo, rel, content) {
  const file = path.join(repo.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  repo.git(["add", rel]);
  repo.git(["commit", "-m", `add ${rel}`]);
  return repo.git(["rev-parse", "HEAD"]).trim();
}

module.exports = { createRepo, repoPool, commitFile, cleanEnv, git };
