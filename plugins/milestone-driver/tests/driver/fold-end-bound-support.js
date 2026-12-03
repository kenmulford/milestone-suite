"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const path = require("node:path");

const { support, PLUGIN, POSIX } = require("../engine/support.js");

const S = support();
const FOLD = path.join(PLUGIN, "scripts", "engine", "fold.js");
const RUN = "milestone-4-driver";
// Taken before any test swaps childProcess.spawnSync for the in-process engine call.
const { spawnSync } = childProcess;
const mod = () => require(FOLD);
const RED = String.fromCodePoint(0x1f534);
const NO_SAVE = () => {};

// A world whose checked-out branch is the run branch, one commit above origin/main.
function scene(branch = RUN) {
  const w = S.world();
  w.branch = branch;
  w.git("switch", "-c", branch);
  S.writeFile(w.file("a.txt"), "one\n");
  w.git("add", "a.txt");
  w.git("commit", "-m", "feat: a");
  return w;
}

const tip = (w) => w.git("rev-parse", `refs/heads/${w.branch}`).trim();
const plant = (w, ...messages) => S.plantLocal(w, w.branch, messages, w.branch);
const window = (w) => w.git("log", "--format=%s", `origin/main..refs/heads/${w.branch}`).split("\n").filter(Boolean);
const count = (w, subject) => window(w).filter((s) => s === subject).length;
const parentsOf = (w, sha) => w.git("rev-list", "--parents", "-n1", sha).trim().split(" ").slice(1);

function cli(w, flags, status = 0, o = {}) {
  const branch = o.branch ?? w.branch;
  const line = S.parsed(S.exec(w, ["fold", "--repo", w.root, "--run", branch, ...flags], o), status);
  if (status === 1) {
    assert.ok(!/[\r\n]/.test(line.stop));
    assert.ok(!Object.hasOwn(line, "commit"));
  }
  return line;
}
const fix = (w, status = 0) => cli(w, ["--fix"], status);

// A direct call runs with the world's git environment in this process.
function direct(w, mode, o = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, w.repo.env);
  try {
    return mod().endFold({ repo: w.root, branch: w.branch, mode, items: mode === "halt" ? "a" : null, git: spawnSync, save: NO_SAVE, ...o });
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

// Nothing moved: refs, stash and the checked-out files.
function unchanged(w, fn) {
  const before = [S.refs(w), w.git("status", "--porcelain"), w.git("stash", "list")];
  const result = fn();
  assert.deepEqual([S.refs(w), w.git("status", "--porcelain"), w.git("stash", "list")], before);
  return result;
}

function spy() {
  const calls = [];
  return { calls, save: (...args) => void calls.push(args) };
}

function racer(w, times, before, replace) {
  let swaps = 0;
  return {
    swaps: () => swaps,
    git: (command, args, opts) => {
      if (args.includes("update-ref") && args.includes(`refs/heads/${w.branch}`)) {
        swaps++;
        if (swaps <= times) before(swaps);
        if (replace !== undefined) return replace;
      }
      return spawnSync(command, args, opts);
    },
  };
}

module.exports = { PLUGIN, POSIX, S, RUN, spawnSync, mod, RED, scene, tip, plant, window, count, parentsOf, cli, fix, direct, unchanged, spy, racer };
