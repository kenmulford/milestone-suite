"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { support, PLUGIN, PROFILE, POSIX } = require("./engine/support.js");

const S = support();
const FOLD = path.join(PLUGIN, "scripts", "engine", "fold.js");
const ENGINE = path.join(PLUGIN, "scripts", "engine.js");
const RUN = "milestone-4-driver";
// Taken before any test swaps childProcess.spawnSync for the in-process engine call.
const { spawnSync } = childProcess;
const fold = (options) => require(FOLD).fold(options);

function gitRun(w, args, { cwd = w.root, env = {}, input } = {}) {
  return spawnSync("git", args, { cwd, env: { ...w.repo.env, ...env }, encoding: "utf8", input });
}

function g(w, args, o) {
  const r = gitRun(w, args, o);
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

const lines = (edits = {}) => Array.from({ length: 10 }, (_, i) => edits[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";

// A world with origin/main, a run branch at its tip and every checkout the test makes recorded in `dirs`, whose state a call must leave alone.
function scene({ seed = {}, message = "seed", config = {} } = {}) {
  const w = S.world();
  w.dirs = [w.root, w.repo.worktree];
  w.branch = RUN;
  w.indexes = new Map();
  profile(w.repo.worktree);
  for (const [key, value] of Object.entries(config)) g(w, ["config", key, value]);
  const names = Object.keys(seed);
  if (names.length > 0) {
    for (const name of names) S.writeFile(w.file(name), seed[name]);
    g(w, ["add", "--", ...names]);
    g(w, ["commit", "-m", message]);
    g(w, ["push", "origin", "main"]);
  }
  g(w, ["branch", RUN]);
  w.tip = (branch = RUN) => {
    const r = gitRun(w, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return r.status === 0 ? r.stdout.trim() : null;
  };
  return w;
}

function profile(dir) {
  S.writeFile(path.join(dir, ".milestone-config", "driver.json"), JSON.stringify(PROFILE));
}

// A detached checkout one commit above `base` (the run tip when omitted), as the build leaves an implementer's.
function impl(w, files = {}, message = "change\n", { base, env, latin1 = false } = {}) {
  const dir = S.temp("fold-wt-");
  g(w, ["worktree", "add", "--detach", dir, base ?? w.tip()]);
  profile(dir);
  const names = Object.keys(files);
  for (const name of names) S.writeFile(path.join(dir, name), files[name]);
  if (names.length > 0) g(w, ["add", "--", ...names], { cwd: dir });
  const file = path.join(S.temp("fold-msg-"), "message");
  // git does not transcode a message: a commit labelled ISO-8859-1 holds the bytes it was given.
  fs.writeFileSync(file, latin1 ? Buffer.from(message, "latin1") : message);
  g(w, ["commit", "--allow-empty", "--cleanup=verbatim", "-F", file], { cwd: dir, env });
  w.dirs.push(dir);
  return dir;
}

// A checkout whose HEAD is `base` with no commit beyond it.
function idle(w, base = w.tip()) {
  const dir = S.temp("fold-idle-");
  g(w, ["worktree", "add", "--detach", dir, base]);
  profile(dir);
  w.dirs.push(dir);
  return dir;
}

function orphan(w, files = null, name = "orph") {
  const dir = S.temp("fold-orphan-");
  g(w, ["worktree", "add", "--orphan", "-b", name, dir]);
  profile(dir);
  if (files !== null) {
    for (const [file, text] of Object.entries(files)) S.writeFile(path.join(dir, file), text);
    g(w, ["add", "--", ...Object.keys(files)], { cwd: dir });
    g(w, ["commit", "-m", "unrelated root"], { cwd: dir });
  }
  w.dirs.push(dir);
  return dir;
}

function snapshot(w, branch) {
  const refs = g(w, ["for-each-ref", "--format=%(refname) %(objectname)"])
    .split("\n")
    .filter((l) => l !== "" && !l.startsWith(`refs/heads/${branch} `));
  const checkouts = w.dirs
    .filter((dir) => fs.existsSync(dir))
    .map((dir) => {
      if (!w.indexes.has(dir)) w.indexes.set(dir, g(w, ["rev-parse", "--path-format=absolute", "--git-path", "index"], { cwd: dir }).trim());
      const index = w.indexes.get(dir);
      return {
        dir,
        // v2 with --branch also prints HEAD's commit.
        status: g(w, ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z"], { cwd: dir }),
        index: fs.existsSync(index) ? fs.readFileSync(index).toString("hex") : null,
      };
    });
  return { refs, checkouts };
}

// Every outcome leaves the work trees, the indexes and every other ref as they were, and the run ref too unless the call moves it.
function guarded(w, fn, { moves = false, branch = RUN } = {}) {
  const before = snapshot(w, branch);
  const tip = w.tip(branch);
  const result = fn();
  assert.deepEqual(snapshot(w, branch), before);
  if (!moves) assert.equal(w.tip(branch), tip);
  return result;
}

function runFold(w, dir, issue, { branch = RUN, expect = 0, moves = false, env } = {}) {
  return guarded(
    w,
    () => S.parsed(S.exec(w, ["fold", "--repo", dir, "--run", branch, "--issue", String(issue)], { env }), expect),
    { moves, branch },
  );
}

function refused(w, dir, issue, pattern, o = {}) {
  const line = runFold(w, dir, issue, { expect: 1, ...o });
  assert.deepEqual(Object.keys(line), ["command", "status", "branch", "issue", "stop"]);
  assert.equal(line.status, "refused");
  assert.match(line.stop, pattern);
  assert.ok(!/[\r\n]/.test(line.stop));
  return line;
}

// Direct calls of fold() run with the world's git environment in this process.
function direct(w, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, w.repo.env);
  try {
    return fn();
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

function recording() {
  const calls = [];
  return { calls, git: (command, args, opts) => (calls.push({ command, args, opts }), spawnSync(command, args, opts)) };
}

const body = (w, sha) => {
  const raw = g(w, ["cat-file", "commit", sha]);
  return raw.slice(raw.indexOf("\n\n") + 2);
};
const issueLines = (text) => text.split("\n").filter((l) => l.startsWith("Issue: #"));
const parents = (w, sha) => g(w, ["rev-list", "--parents", "-n1", sha]).trim().split(" ").slice(1);
const blob = (w, sha, file) => g(w, ["cat-file", "-p", `${sha}:${file}`]);

// The other writer of the retry tests: a commit on the run tip, moved in with the ref's own compare-and-swap.
function otherWriter(w, message) {
  const tip = w.tip();
  const sha = g(w, ["commit-tree", "-p", tip, "-m", message, `${tip}^{tree}`]).trim();
  g(w, ["update-ref", `refs/heads/${RUN}`, sha, tip]);
  return sha;
}

// Runs `before(n)` ahead of the first `times` swaps of the run ref.
function racer(w, times, before) {
  let swaps = 0;
  return {
    swaps: () => swaps,
    git: (command, args, opts) => {
      if (args.includes("update-ref") && args.includes(`refs/heads/${RUN}`)) {
        swaps++;
        if (swaps <= times) before(swaps);
      }
      return spawnSync(command, args, opts);
    },
  };
}

module.exports = { POSIX, S, FOLD, ENGINE, RUN, spawnSync, fold, gitRun, g, lines, scene, profile, impl, idle, orphan, snapshot, guarded, runFold, refused, direct, recording, body, issueLines, parents, blob, otherWriter, racer };
