"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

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

// A hook's environment can point git at the real repo through these, so the test repo never inherits them.
const GIT_LOCATION_VARS =
  /^GIT_(CONFIG_.*|DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|TEMPLATE_DIR|EXEC_PATH)$/;

function cleanEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!GIT_LOCATION_VARS.test(key)) env[key] = value;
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

function createRepo() {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "repo-helper-")),
  );
  const root = path.join(base, "repo");
  const remote = path.join(base, "origin.git");
  const worktree = path.join(base, "worktree");
  const env = cleanEnv();

  function git(args, cwd = root) {
    const out = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
      cwd,
      env,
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

  try {
    fs.mkdirSync(root);
    git(["init", "--bare", "--initial-branch=main", remote], base);
    git(["init", "--initial-branch=main"], root);
    fs.writeFileSync(path.join(root, "README.md"), "scratch\n");
    git(["add", "README.md"]);
    git(["commit", "-m", "initial"]);
    git(["remote", "add", "origin", remote]);
    git(["push", "-u", "origin", "main"]);
    git(["worktree", "add", "-b", "work", worktree]);
  } catch (err) {
    fs.rmSync(base, { recursive: true, force: true });
    throw err;
  }

  return {
    root,
    remote,
    worktree,
    env,
    git,
    dispose() {
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

module.exports = { createRepo, cleanEnv };
