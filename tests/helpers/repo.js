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

// A test process runs git in-process, so it holds no GIT_ variable of the session that started it and reads no global or system config.
function isolateGit() {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("GIT_")) delete process.env[key];
  }
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
}

function buildRepoAt(base) {
  const root = path.join(base, "repo");
  const remote = path.join(base, "origin.git");
  const worktree = path.join(base, "worktree");
  fs.mkdirSync(root);
  git(base, ["init", "--bare", "--initial-branch=main", remote]);
  git(root, ["init", "--initial-branch=main"]);
  fs.writeFileSync(path.join(root, "README.md"), "scratch\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-m", "initial"]);
  git(root, ["remote", "add", "origin", remote]);
  git(root, ["push", "-u", "origin", "main"]);
  git(root, ["worktree", "add", "-b", "work", worktree]);
}

// The three files that hold an absolute path of the folder the repo was built in.
const PATH_FILES = [
  path.join("repo", ".git", "config"),
  path.join("repo", ".git", "worktrees", "worktree", "gitdir"),
  path.join("worktree", ".git"),
];

// One repo is built per process and each createRepo copies it, because the git calls of a build cost more than the copy.
let template;
function templateBase() {
  if (template === undefined) {
    const dir = makeTemp("repo-template-");
    process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
    try {
      buildRepoAt(dir);
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    }
    template = dir;
  }
  return template;
}

// git writes the folder with the separators of its own platform or with slashes, and in `.git/config` a backslash is the escape character of a value, so a Windows path is stored with each backslash doubled. All three spellings are replaced, the doubled one first, and the unique folder name of the template may remain in none of the files.
function repoint(base, from) {
  const spellings = (dir) => [dir.replaceAll("\\", "\\\\"), dir, dir.replaceAll("\\", "/")];
  const [fromSpellings, toSpellings] = [spellings(from), spellings(base)];
  for (const rel of PATH_FILES) {
    const file = path.join(base, rel);
    let text = fs.readFileSync(file, "utf8");
    fromSpellings.forEach((old, i) => {
      text = text.replaceAll(old, toSpellings[i]);
    });
    if (text.includes(path.basename(from))) {
      throw new Error(`createRepo left the template folder in ${rel}`);
    }
    // Git for Windows hides `.git`, and Node opens a hidden file with the flag w only to fail with EPERM, so the file opens with r+ and is cut to zero first because the new text can be shorter.
    const fd = fs.openSync(file, "r+");
    try {
      fs.ftruncateSync(fd, 0);
      fs.writeFileSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
  }
}

function createRepo() {
  const from = templateBase();
  const base = makeTemp("repo-helper-");
  const root = path.join(base, "repo");
  const remote = path.join(base, "origin.git");
  const worktree = path.join(base, "worktree");
  const env = cleanEnv();

  function repoGit(args, cwd = root) {
    return git(cwd, args);
  }

  try {
    fs.cpSync(from, base, { recursive: true, preserveTimestamps: true });
    repoint(base, from);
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

module.exports = { createRepo, repoPool, commitFile, cleanEnv, isolateGit, git };
