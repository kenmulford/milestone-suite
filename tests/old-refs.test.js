"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFileSync } = require("node:child_process");
const { fetchOldRefs } = require("../scripts/old-refs.js");
const { cleanEnv, git } = require("./helpers/repo.js");
const { makeTemp } = require("./helpers/temp.js");

const PLUGINS = [
  "milestone-bootstrapper",
  "milestone-coherence-reviewer",
  "milestone-designer",
  "milestone-driver",
  "milestone-feeder",
];

let tmp;
let base;
let suiteRemote;
let entries;
let commits;

function makeBare(dir, refName, file) {
  const work = `${dir}.work`;
  fs.mkdirSync(work, { recursive: true });
  git(work, ["init", "-q"]);
  fs.writeFileSync(path.join(work, file), `${file}\n`);
  git(work, ["add", "."]);
  git(work, ["commit", "-q", "-m", "init"]);
  const sha = git(work, ["rev-parse", "HEAD"]).trim();
  git(work, ["init", "-q", "--bare", dir]);
  git(work, ["push", "-q", dir, `HEAD:${refName}`]);
  fs.rmSync(work, { recursive: true, force: true });
  return sha;
}

function makeClone() {
  const dir = fs.mkdtempSync(path.join(tmp, "clone-"));
  git(dir, ["init", "-q"]);
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "init"]);
  return dir;
}

before(() => {
  tmp = makeTemp("old-refs-");
  const remotes = path.join(tmp, "remotes");
  fs.mkdirSync(remotes);
  base = pathToFileURL(remotes).href;
  commits = {};
  entries = [];
  for (const plugin of PLUGINS) {
    commits[plugin] = makeBare(
      path.join(remotes, `${plugin}.git`),
      "refs/heads/seed",
      `${plugin}.txt`,
    );
    entries.push({ name: plugin, plugin, source: commits[plugin] });
  }
  const suiteDir = path.join(remotes, "suite.git");
  suiteRemote = pathToFileURL(suiteDir).href;
  commits["suite-pr-63"] = makeBare(suiteDir, "refs/pull/63/head", "pr63.txt");
  commits["suite-pr-53"] = makeBare(suiteDir, "refs/pull/53/head", "pr53.txt");
  entries.push({ name: "suite-pr-63", source: "refs/pull/63/head" });
  entries.push({ name: "suite-pr-53", source: "refs/pull/53/head" });
});

after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("first run creates all seven refs at their pinned commits and git show reads a file from each", () => {
  const cwd = makeClone();
  assert.equal(git(cwd, ["status", "--porcelain"]).trim(), "");
  const result = fetchOldRefs({ cwd, base, suiteRemote, entries });
  assert.equal(result.fetched.length, 7);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(result.failed, []);
  for (const plugin of PLUGINS) {
    assert.equal(
      git(cwd, ["rev-parse", `refs/old/${plugin}`]).trim(),
      commits[plugin],
    );
    assert.equal(
      git(cwd, ["show", `refs/old/${plugin}:${plugin}.txt`]).trim(),
      `${plugin}.txt`,
    );
  }
  assert.equal(
    git(cwd, ["rev-parse", "refs/old/suite-pr-63"]).trim(),
    commits["suite-pr-63"],
  );
  assert.equal(
    git(cwd, ["show", "refs/old/suite-pr-63:pr63.txt"]).trim(),
    "pr63.txt",
  );
  assert.equal(
    git(cwd, ["rev-parse", "refs/old/suite-pr-53"]).trim(),
    commits["suite-pr-53"],
  );
  assert.equal(
    git(cwd, ["show", "refs/old/suite-pr-53:pr53.txt"]).trim(),
    "pr53.txt",
  );
  assert.equal(git(cwd, ["status", "--porcelain"]).trim(), "");
});

test("second run skips all seven refs and changes nothing, even with the remote unreachable", () => {
  const cwd = makeClone();
  fetchOldRefs({ cwd, base, suiteRemote, entries });
  const before = git(cwd, ["for-each-ref", "refs/old"]).trim();
  const result = fetchOldRefs({
    cwd,
    base: pathToFileURL(path.join(tmp, "gone")).href,
    suiteRemote: pathToFileURL(path.join(tmp, "gone", "suite.git")).href,
    entries,
  });
  assert.deepEqual(result.fetched, []);
  assert.equal(result.skipped.length, 7);
  assert.deepEqual(result.failed, []);
  assert.equal(git(cwd, ["for-each-ref", "refs/old"]).trim(), before);
});

test("a failed fetch is named with git's first error line and the rest are still attempted", () => {
  const cwd = makeClone();
  const bad = entries.map((e) =>
    e.name === "milestone-designer"
      ? { ...e, source: "0000000000000000000000000000000000000001" }
      : e,
  );
  const result = fetchOldRefs({ cwd, base, suiteRemote, entries: bad });
  assert.deepEqual(result.failed, ["refs/old/milestone-designer"]);
  assert.ok(result.errors["refs/old/milestone-designer"].length > 0);
  assert.equal(result.fetched.length, 6);
});

test("the CLI exits 1 and prints the failed line when a fetch fails", () => {
  const cwd = makeClone();
  const script = path.join(__dirname, "..", "scripts", "old-refs.js");
  let status = 0;
  let out = "";
  try {
    out = execFileSync(process.execPath, [script], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...cleanEnv(),
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "url.file:///nonexistent/.insteadOf",
        GIT_CONFIG_VALUE_0: "https://github.com/",
      },
    });
  } catch (err) {
    status = err.status;
    out = err.stdout;
  }
  assert.equal(status, 1);
  assert.match(out, /^failed refs\/old\/milestone-bootstrapper: /m);
  assert.match(out, /^failed refs\/old\/suite-pr-53: /m);
});

test("a plugin ref at a different commit is fetched again and moved to its pin", () => {
  const cwd = makeClone();
  const other = git(cwd, ["rev-parse", "HEAD"]).trim();
  git(cwd, ["update-ref", "refs/old/milestone-driver", other]);
  const result = fetchOldRefs({ cwd, base, suiteRemote, entries });
  assert.ok(result.fetched.includes("refs/old/milestone-driver"));
  assert.equal(
    git(cwd, ["rev-parse", "refs/old/milestone-driver"]).trim(),
    commits["milestone-driver"],
  );
  assert.equal(result.fetched.length, 7);
});

test("a plugin ref that points at a blob is fetched again and the later entries are still fetched", () => {
  const cwd = makeClone();
  const blob = git(cwd, ["hash-object", "-w", "a.txt"]).trim();
  git(cwd, ["update-ref", "refs/old/milestone-bootstrapper", blob]);
  const result = fetchOldRefs({ cwd, base, suiteRemote, entries });
  assert.deepEqual(result.failed, []);
  assert.equal(result.fetched.length, 7);
  assert.equal(
    git(cwd, ["rev-parse", "refs/old/milestone-bootstrapper"]).trim(),
    commits["milestone-bootstrapper"],
  );
  assert.equal(
    git(cwd, ["rev-parse", "refs/old/suite-pr-53"]).trim(),
    commits["suite-pr-53"],
  );
});

test("a plugin ref at a different commit stays as it is when the fetch fails", () => {
  const cwd = makeClone();
  const other = git(cwd, ["rev-parse", "HEAD"]).trim();
  git(cwd, ["update-ref", "refs/old/milestone-driver", other]);
  const result = fetchOldRefs({
    cwd,
    base: pathToFileURL(path.join(tmp, "nowhere")).href,
    suiteRemote,
    entries: entries.slice(0, 5),
  });
  assert.ok(result.failed.includes("refs/old/milestone-driver"));
  assert.equal(
    git(cwd, ["rev-parse", "refs/old/milestone-driver"]).trim(),
    other,
  );
});

test("a plugin ref at its pin makes no fetch, and a suite ref at any commit is skipped", () => {
  const cwd = makeClone();
  const other = git(cwd, ["rev-parse", "HEAD"]).trim();
  git(cwd, ["update-ref", "refs/old/suite-pr-63", other]);
  fetchOldRefs({ cwd, base, suiteRemote, entries: [entries[3]] });
  const result = fetchOldRefs({
    cwd,
    base: pathToFileURL(path.join(tmp, "nowhere")).href,
    suiteRemote,
    entries: [entries[3], entries[5]],
  });
  assert.deepEqual(result.skipped.sort(), [
    "refs/old/milestone-driver",
    "refs/old/suite-pr-63",
  ]);
  assert.deepEqual(result.failed, []);
  assert.equal(git(cwd, ["rev-parse", "refs/old/suite-pr-63"]).trim(), other);
});

test("a suite entry is fetched with full history and a plugin entry stays shallow", () => {
  const suiteDir = path.join(tmp, "history.git");
  const work = `${suiteDir}.work`;
  fs.mkdirSync(work, { recursive: true });
  git(work, ["init", "-q"]);
  for (const n of ["one", "two"]) {
    fs.writeFileSync(path.join(work, `${n}.txt`), `${n}\n`);
    git(work, ["add", "."]);
    git(work, ["commit", "-q", "-m", n]);
  }
  git(work, ["init", "-q", "--bare", suiteDir]);
  git(work, ["push", "-q", suiteDir, "HEAD:refs/pull/9/head"]);
  fs.rmSync(work, { recursive: true, force: true });

  const suite = makeClone();
  fetchOldRefs({
    cwd: suite,
    base,
    suiteRemote: pathToFileURL(suiteDir).href,
    entries: [{ name: "suite-pr-9", source: "refs/pull/9/head" }],
  });
  assert.equal(
    git(suite, ["rev-parse", "--is-shallow-repository"]).trim(),
    "false",
  );
  assert.equal(
    git(suite, ["show", "refs/old/suite-pr-9~1:one.txt"]).trim(),
    "one",
  );

  const shallow = makeClone();
  fetchOldRefs({
    cwd: shallow,
    base,
    suiteRemote,
    entries: entries.slice(0, 1),
  });
  assert.equal(
    git(shallow, ["rev-parse", "--is-shallow-repository"]).trim(),
    "true",
  );
});
