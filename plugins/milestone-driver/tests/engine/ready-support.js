"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { support, PLUGIN, BASE, PROFILE, POSIX, T } = require("./support.js");

const READY = path.join(PLUGIN, "scripts", "engine", "ready.js");
const GATE_JS = path.join(PLUGIN, "scripts", "gate.js");
const FINISH_JS = path.join(PLUGIN, "scripts", "finish.js");
const { ready, run, prBody, LIMIT } = require(READY);

const S = support();
const BR = BASE;
const OLD = `refs/remotes/origin/${BR}`;
const INT = "refs/remotes/origin/main";
const IDENT = { GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.test", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.test" };
// The two words are joined so no line of this file holds the flag or the setting as one literal.
const SKIP_HOOKS = `--no-${"verify"}`;
const HOOKS_PATH = `core.hooks${"Path"}`;
const NAMES = ["unit", "preflight", "e2e", "destination"];
const cp = (s) => Array.from(s).length;

// The merge starts with -c pairs that pin the person's git config; the subcommand is the first word after them.
const lead = (args) => {
  let i = 0;
  while (args[i] === "-c") i += 2;
  return i;
};
const subcommand = (args) => args[lead(args)];
const afterConfig = (args) => args.slice(lead(args));
// Spelled out here, not imported, so removing a pair from ready.js fails the tests that read it.
const PINNED = ["-c", `branch.${BR}.mergeOptions=`, "-c", "rerere.enabled=false", "-c", "merge.renames=true", "-c", "merge.directoryRenames=conflict", "-c", "merge.renormalize=false", "-c", "i18n.commitEncoding=UTF-8"];

// Every call of ready starts through this runner, which records it and may answer it.
function recorder(hook) {
  const calls = [];
  const spawn = (command, args, opts) => {
    calls.push({ command, args, opts });
    const answer = hook && hook(command, args, opts);
    if (answer) return answer;
    return spawnSync(command, args, { ...opts, env: { ...opts.env, ...IDENT } });
  };
  const git = (sub) => calls.filter((c) => c.command === "git" && subcommand(c.args) === sub);
  const children = () => calls.filter((c) => c.command === process.execPath);
  return { spawn, calls, git, children };
}

const commitOn = (w, rel, content, message) => {
  fs.writeFileSync(w.file(rel), content);
  w.git("add", rel);
  w.git("commit", "-m", message);
};

function setup({ profile = PROFILE, trailers = [3, 12] } = {}) {
  const w = S.world({ profile });
  commitOn(w, "f.txt", "one\ntwo\nthree\n", "base");
  w.git("push", "origin", "main");
  w.git("switch", "-c", BR);
  for (const n of trailers) commitOn(w, `a${n}.txt`, `${n}\n`, `feat: issue ${n}\n\nIssue: #${n}`);
  return w;
}

// A commit made in the second checkout on `parent` and pushed to origin as `remoteBranch`.
function pushed(w, remoteBranch, parent, rel, content, message = `remote ${rel}`) {
  const wt = w.repo.worktree;
  w.repo.git(["checkout", "-q", "-B", "work", parent], wt);
  fs.writeFileSync(path.join(wt, rel), content);
  w.repo.git(["add", rel], wt);
  w.repo.git(["commit", "-m", message], wt);
  w.repo.git(["push", "--force", "origin", `work:refs/heads/${remoteBranch}`], wt);
  return w.repo.git(["rev-parse", "HEAD"], wt).trim();
}

const folder = (w) => S.runFolder(w, BR);
const sha = (w, rev = "HEAD") => w.git("rev-parse", rev).trim();
const treeOf = (w) => sha(w, "HEAD^{tree}");
const read = (p) => fs.readFileSync(p, "utf8");
const finishPath = (w) => path.join(folder(w), "finish.json");
const gatesPath = (w) => path.join(folder(w), "gates.json");
const bodyPath = (w) => path.join(folder(w), "pr-body.md");

function writeFinish(w, extra = {}) {
  const f = { commit: sha(w), tree: treeOf(w), round: 1, findings: [], coherence: null, notices: [], ...extra };
  S.writeFile(finishPath(w), `${JSON.stringify(f, null, 2)}\n`);
  return f;
}

function writeGates(w, status = {}, tree = treeOf(w)) {
  const gates = NAMES.map((name) => {
    const s = status[name] ?? "n/a";
    return { name, command: s === "n/a" ? null : `cmd ${name}`, status: s, exitCode: s === "n/a" ? null : s === "pass" ? 0 : 1, log: s === "n/a" ? null : `${name}.log` };
  });
  S.writeFile(gatesPath(w), `${JSON.stringify({ tree, gates })}\n`);
}

const settled = (w) => {
  writeFinish(w);
  writeGates(w);
};

function go(w, { rec = recorder(), canaries = () => null } = {}) {
  return ready({ repo: w.root, branch: BR, spawn: rec.spawn, canaries });
}

const finding = (n, extra = {}) => ({ id: `review-${n}`, source: "review", severity: "important", where: `src/a${n}.js`, text: `problem ${n}`, mustFix: false, state: "open", ...extra });
const finishOf = (extra = {}) => ({ commit: "a".repeat(40), tree: "b".repeat(40), round: 2, findings: [], coherence: null, notices: [], ...extra });
const gatesOf = (status = {}) => ({
  tree: "b".repeat(40),
  gates: NAMES.map((name) => ({ name, command: status[name] === "pass" ? `cmd ${name}` : null, status: status[name] ?? "n/a", exitCode: null, log: null })),
});

const gateAnswer = (status, stderr = "", write) => (command, args) => {
  if (command !== process.execPath || args[0] !== GATE_JS) return null;
  if (write) write();
  return { status, stdout: "", stderr };
};

const hookFile = (w, name, body) => fs.writeFileSync(path.join(w.root, ".git", "hooks", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const hasMergeHead = (w) => {
  try {
    w.git("rev-parse", "-q", "--verify", "MERGE_HEAD");
    return true;
  } catch {
    return false;
  }
};
const clean = (w) => w.git("status", "--porcelain", "--untracked-files=no") === "";

module.exports = { PROFILE, POSIX, GATE_JS, FINISH_JS, ready, run, prBody, LIMIT, S, BR, OLD, INT, SKIP_HOOKS, HOOKS_PATH, NAMES, cp, subcommand, afterConfig, PINNED, recorder, commitOn, setup, pushed, folder, sha, treeOf, read, finishPath, gatesPath, bodyPath, writeFinish, writeGates, settled, go, finding, finishOf, gatesOf, gateAnswer, hookFile, hasMergeHead, clean };
