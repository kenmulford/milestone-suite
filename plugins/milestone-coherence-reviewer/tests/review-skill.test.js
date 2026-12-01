"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");
const { createRepo, git } = require("../../../tests/helpers/repo.js");
const { createGhStub, skip: ghSkip } = require("../../../tests/helpers/gh.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const AGENT_FILE = path.join(PLUGIN, "agents", "coherence-reviewer.md");
const GRADER = path.join(PLUGIN, "evals", "bad-argument", "graders", "forms-named.md");
const RESULT_CONTRACT = path.join(PLUGIN, "contracts", "coherence-result.json");

const tmp = tempPool();
const repos = [];
test.after(() => repos.forEach((r) => r.dispose()));

// A command or a stop line stands alone on its line as one code span, so the tests read it from there.
const SPAN = /^\s*`([^`]+)`\s*$/;
const skillText = () => fs.readFileSync(SKILL_FILE, "utf8");
const spans = () =>
  skillText()
    .split("\n")
    .map((line) => SPAN.exec(line))
    .filter(Boolean)
    .map((m) => m[1]);

function only(predicate, what) {
  const found = spans().filter(predicate);
  assert.equal(found.length, 1, `${what}: ${found.length} lines in SKILL.md`);
  return found[0];
}

const L = {
  root: () => only((s) => s.startsWith("git rev-parse --show-toplevel"), "root"),
  ref: () => only((s) => s.includes('rev-parse --verify --quiet "<ref>^{commit}"'), "ref"),
  originRef: () => only((s) => s.includes('rev-parse --verify --quiet "origin/<ref>^{commit}"'), "origin ref"),
  emptyTree: () => only((s) => s.includes("hash-object -t tree"), "empty tree"),
  prView: () => only((s) => s.startsWith("gh pr view") && s.includes("--json number"), "pr view"),
  fetchPr: () => only((s) => s.includes("fetch origin") && s.includes("pull/<n>/head"), "fetch pr"),
  fetchBase: () => only((s) => s.includes("fetch origin") && s.includes("<baseRefName>") && !s.includes("pull/"), "fetch base"),
  runtime: () => only((s) => s.startsWith("node "), "runtime folder"),
  quiet: () => only((s) => s.includes("--quiet") && s.includes('"<range>"') && s.includes("diff"), "quiet"),
  write: () => only((s) => s.includes("--output=") && s.includes('"<range>"'), "write"),
  appQuiet: () => only((s) => s.includes("--quiet") && s.includes("<empty tree>"), "app quiet"),
  appWrite: () => only((s) => s.includes("--output=") && s.includes("<empty tree>"), "app write"),
  log: () => only((s) => s.startsWith('git -C "<root>" log'), "log"),
};

// Splits a command line the way a POSIX shell reads quotes, so no test depends on the host shell.
function tokenize(line) {
  const tokens = [];
  let cur = null;
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur ??= "";
    } else if (/\s/.test(ch)) {
      if (cur !== null) tokens.push(cur);
      cur = null;
    } else {
      cur = (cur ?? "") + ch;
    }
  }
  assert.equal(quote, null, `unclosed quote in ${line}`);
  if (cur !== null) tokens.push(cur);
  return tokens;
}

function fill(token, values) {
  return token.replace(/<([^<>]+)>/g, (whole, name) => {
    assert.ok(name in values, `no value for ${whole} in ${token}`);
    return values[name];
  });
}

// A bare `...` token repeats the token before it once per glob.
function argvOf(line, values, globs) {
  const tokens = tokenize(line.replaceAll("${CLAUDE_PLUGIN_ROOT}", PLUGIN));
  const out = [];
  tokens.forEach((token, i) => {
    if (token === "...") return;
    if (tokens[i + 1] === "...") {
      for (const glob of globs) out.push(fill(token, { ...values, glob }));
    } else {
      out.push(fill(token, values));
    }
  });
  return out;
}

function runLine(line, values, { cwd, env, globs = [], gh } = {}) {
  const [cmd, ...args] = argvOf(line, values, globs);
  const file = cmd === "node" ? process.execPath : cmd;
  const out =
    cmd === "gh"
      ? gh.run(file, args, { cwd, env: gh.env(env) })
      : spawnSync(file, args, { cwd, env, encoding: "utf8" });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

// Runs a skill line in the repo's root with its own `<root>` filled.
const sh = (repo, line, extra = {}, opts = {}) =>
  runLine(line, { root: repo.root, ...extra }, { cwd: repo.root, env: repo.env, ...opts });

function commit(repo, rel, content) {
  const file = path.join(repo.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  repo.git(["add", rel]);
  repo.git(["commit", "-m", `add ${rel}`]);
  return repo.git(["rev-parse", "HEAD"]).trim();
}

// main holds src/a.js and docs/notes.md, feat adds src/b.js, and HEAD is on feat.
function fixture() {
  const repo = createRepo();
  repos.push(repo);
  commit(repo, "src/a.js", "a1\n");
  commit(repo, "docs/notes.md", "notes\n");
  repo.git(["push", "origin", "main"]);
  repo.git(["checkout", "-b", "feat"]);
  commit(repo, "src/b.js", "b1\n");
  repo.git(["push", "origin", "feat"]);
  return repo;
}

function clone(repo) {
  const dir = path.join(tmp("review-clone-"), "clone");
  // A local clone shares the object folder, so --no-local is what leaves out commits that no branch reaches.
  git(path.dirname(dir), ["clone", "--no-local", repo.remote, dir]);
  return { root: dir, env: repo.env, git: (args) => git(dir, args) };
}

function folderOf(repo) {
  const out = sh(repo, L.runtime());
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
}

// Quiet exits 1 for a change, the write line then fills range.diff, and the file is returned.
function diffFile(repo, { quiet, write }, extra = {}, opts = {}) {
  const folder = folderOf(repo);
  const values = { folder, ...extra };
  const q = sh(repo, quiet, values, opts);
  assert.equal(q.status, 1, q.stderr);
  const w = sh(repo, write, values, opts);
  assert.equal(w.status, 0, w.stderr);
  return fs.readFileSync(path.join(folder, "range.diff"), "utf8");
}

const PLAIN = () => ({ quiet: L.quiet(), write: L.write() });
const APP = () => ({ quiet: L.appQuiet(), write: L.appWrite() });
const plainDiff = (repo, range, opts) => diffFile(repo, PLAIN(), { range }, opts);
const expectedDiff = (repo, range) =>
  repo.git(["diff", "--no-color", "--no-ext-diff", range]);

test("the frontmatter holds the three keys, and the description names a coherence or fit review", () => {
  const { data, errors } = parseFrontmatter(skillText());
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(data), ["name", "description", "argument-hint"]);
  assert.equal(data.name, "review");
  assert.equal(data["argument-hint"], "[branch | #pr | range | app [pattern]]");
  assert.match(data.description, /\bcoherence\b/);
  assert.match(data.description, /\bfit\b/);
  assert.doesNotMatch(data.description, /bugs|correctness|bug review/i);
  assert.ok(!data.description.includes("\n"));
});

test("the file is plain UTF-8 with no dash, no BOM, no CR and fewer than 500 lines", () => {
  const text = skillText();
  assert.ok(text.split("\n").length < 500);
  assert.ok(!text.includes("—") && !text.includes("–"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.ok(!text.includes("\r"));
  assert.ok(text.endsWith("\n"));
});

test("the stop rules and the loop come first, and the loop is fourteen bold-led numbered steps", () => {
  const text = skillText();
  const headings = text.split("\n").filter((l) => l.startsWith("#"));
  assert.deepEqual(headings, ["# review", "## Stop rules", "## Loop"]);
  const intro = text.slice(text.indexOf("# review"), text.indexOf("## Stop rules"));
  assert.equal(intro.split(/\n\n/).filter((p) => p.trim()).length, 2, "title and one paragraph");
  const steps = [...text.slice(text.indexOf("## Loop")).matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)];
  assert.deepEqual(
    steps.map((m) => [Number(m[1]), m[2]]),
    [
      [1, "Root"],
      [2, "Config"],
      [3, "Classify"],
      [4, "Resolve the scope"],
      [5, "Runtime folder"],
      [6, "Unit and lookup"],
      [7, "Diff file"],
      [8, "Earlier write-ups and decided items"],
      [9, "Dispatch"],
      [10, "Check the return"],
      [11, "Save"],
      [12, "Route"],
      [13, "Propose"],
      [14, "Print"],
    ],
  );
});

test("exactly the eight lines that wait on a human carry the marker, and the nothing-to-review line does not", () => {
  const text = skillText();
  const red = spans().filter((s) => s.startsWith("🔴 "));
  assert.equal(text.split("🔴").length - 1, 8, "every marker is in a stop line or a Propose line");
  assert.equal(red.length, 8);
  const stems = [
    "<url> is open",
    "is still on chore/propose-<unit>",
    "<root>/.milestone-config/driver.json",
    "Argument not recognized",
    'integrationBranch "<name>"',
    "PR <n> cannot be reviewed",
    "<command> failed",
    "The coherence agent returned no result",
  ];
  for (const stem of stems) {
    assert.equal(red.filter((s) => s.includes(stem)).length, 1, stem);
  }
  const nothing = only((s) => s.startsWith("Nothing to review"), "nothing to review");
  assert.ok(!nothing.includes("🔴"));
  assert.ok(red.find((s) => s.includes("driver.json")).includes("/milestone-bootstrapper:plan"));
});

test("the driver.json line is stated before the argument line, and step 2 comes before step 3", () => {
  const text = skillText();
  assert.ok(text.indexOf("driver.json <problem>") < text.indexOf("Argument not recognized"));
  assert.ok(text.indexOf("2. **Config.**") < text.indexOf("3. **Classify.**"));
  assert.ok(text.indexOf("3. **Classify.**") < text.indexOf("9. **Dispatch.**"));
});

test("the no-form line passes the bad-argument grader", () => {
  const { data } = parseFrontmatter(fs.readFileSync(GRADER, "utf8"));
  const line = only((s) => s.includes("Argument not recognized"), "no-form");
  assert.match(line, new RegExp(data.pattern, data.flags));
  assert.ok(!line.includes("\n"));
});

test("the forms are tried in the stated order", () => {
  const text = skillText();
  const order = [
    "- No argument.",
    "- `app` or `app <pattern>`",
    "- A bare number or `#<n>`",
    "- A pull request URL",
    "- Text holding `..`",
    "- Any other text",
  ].map((needle) => {
    assert.ok(text.includes(needle), needle);
    return text.indexOf(needle);
  });
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

function regexFrom(startsWith) {
  const source = only((s) => s.startsWith(startsWith), startsWith);
  return new RegExp(source);
}

test("the safe set accepts refs and ranges and refuses a flag, a quote and a shell word", () => {
  const safe = regexFrom("^[A-Za-z0-9._/~^@{}#:]");
  const accepted = [
    "feat",
    "release/1.2",
    "HEAD~3",
    "HEAD^",
    "a@{u}",
    "origin/x",
    "x:y",
    "#12",
    "main..feat",
    "main...feat",
    "https://github.com/o/r/pull/7",
    "a-b",
  ];
  const refused = [
    "",
    "-x",
    "--everything",
    "a b",
    "a;b",
    "a$(x)",
    'a"b',
    "a`b",
    "a'b",
    "a|b",
    "a&b",
    "a*b",
    "a\\b",
    "a?b",
    "a\nb",
    "ü",
  ];
  for (const s of accepted) assert.ok(safe.test(s), `accepts ${JSON.stringify(s)}`);
  for (const s of refused) assert.ok(!safe.test(s), `refuses ${JSON.stringify(s)}`);
});

test("the pull request forms read the number, the owner and the repo", () => {
  const num = regexFrom("^#?([0-9]+)$");
  assert.equal(num.exec("#42")[1], "42");
  assert.equal(num.exec("42")[1], "42");
  for (const s of ["#", "4x", "#4#4", "-4", ""]) assert.ok(!num.test(s), s);

  const url = regexFrom("^https://");
  const m = url.exec("https://github.example/Some-Owner/the.repo/pull/17");
  assert.deepEqual(m.slice(1), ["Some-Owner", "the.repo", "17"]);
  for (const s of [
    "http://github.com/o/r/pull/7",
    "https://github.com/o/r/pull/7/files",
    "https://github.com/o/r/pull/7?x=1",
    "https://github.com/o/r/issues/7",
    "https://github.com/o/pull/7",
    "https://github.com/o/r/pull/",
  ]) {
    assert.ok(!url.test(s), s);
  }
});

test("a ref resolves locally, then as origin/<ref>, and a missing one resolves neither way", () => {
  const repo = fixture();
  repo.git(["checkout", "-b", "remote-only", "main"]);
  const sha = commit(repo, "src/r.js", "r1\n");
  repo.git(["push", "origin", "remote-only"]);
  repo.git(["checkout", "feat"]);
  repo.git(["branch", "-D", "remote-only"]);

  const feat = repo.git(["rev-parse", "feat"]).trim();
  const local = sh(repo, L.ref(), { ref: "feat" });
  assert.deepEqual([local.status, local.stdout.trim()], [0, feat]);

  const miss = sh(repo, L.ref(), { ref: "remote-only" });
  assert.deepEqual([miss.status, miss.stdout], [1, ""]);
  const viaOrigin = sh(repo, L.originRef(), { ref: "remote-only" });
  assert.deepEqual([viaOrigin.status, viaOrigin.stdout.trim()], [0, sha]);

  for (const line of [L.ref(), L.originRef()]) {
    const none = sh(repo, line, { ref: "no-such-ref" });
    assert.deepEqual([none.status, none.stdout], [1, ""]);
  }
});

test("the root line prints the repository root", () => {
  const repo = fixture();
  const out = sh(repo, L.root());
  assert.equal(path.resolve(out.stdout.trim()), repo.root);
});

test("the runtime folder line prints the coherence folder under the root", () => {
  const repo = fixture();
  const folder = folderOf(repo);
  assert.equal(
    folder.replaceAll("\\", "/"),
    path.join(repo.root, ".milestone-config", ".runtime", "coherence").replaceAll("\\", "/"),
  );
  assert.ok(fs.statSync(folder).isDirectory());
});

test("no argument: the range is the integration branch to HEAD, and an external diff setting does not leak", () => {
  const repo = fixture();
  repo.git(["config", "diff.external", "no-such-diff-program"]);
  const written = plainDiff(repo, "main...HEAD");
  assert.equal(written, expectedDiff(repo, "main...HEAD"));
  assert.match(written, /\+b1/);
  assert.doesNotMatch(written, /a1/);
});

test("a local branch is diffed against the integration branch whatever HEAD is", () => {
  const repo = fixture();
  repo.git(["checkout", "main"]);
  const written = plainDiff(repo, "main...feat");
  assert.equal(written, expectedDiff(repo, "main...feat"));
  assert.match(written, /src\/b\.js/);
});

test("a branch that exists only on origin is diffed as origin/<ref>", () => {
  const repo = fixture();
  repo.git(["checkout", "-b", "remote-only", "main"]);
  commit(repo, "src/r.js", "r1\n");
  repo.git(["push", "origin", "remote-only"]);
  repo.git(["checkout", "main"]);
  repo.git(["branch", "-D", "remote-only"]);
  assert.equal(sh(repo, L.ref(), { ref: "remote-only" }).status, 1);
  const written = plainDiff(repo, "main...origin/remote-only");
  assert.equal(written, expectedDiff(repo, "main...origin/remote-only"));
  assert.match(written, /src\/r\.js/);
});

test("a two-dot and a three-dot range are kept as written, and each end resolves with the first ref line", () => {
  const repo = fixture();
  commit(repo, "src/c.js", "c1\n");
  repo.git(["checkout", "main"]);
  commit(repo, "src/m.js", "m1\n");
  for (const [range, ends] of [
    ["main..feat", ["main", "feat"]],
    ["main...feat", ["main", "feat"]],
  ]) {
    for (const end of ends) assert.equal(sh(repo, L.ref(), { ref: end }).status, 0, end);
    assert.equal(plainDiff(repo, range), expectedDiff(repo, range), range);
  }
  assert.notEqual(expectedDiff(repo, "main..feat"), expectedDiff(repo, "main...feat"));
  assert.equal(sh(repo, L.ref(), { ref: "no-such-end" }).status, 1);
});

test("a merged pull request's parent form diffs the merged change, and its parent resolves", () => {
  const repo = fixture();
  repo.git(["checkout", "main"]);
  repo.git(["merge", "--no-ff", "feat", "-m", "merge feat"]);
  const merge = repo.git(["rev-parse", "HEAD"]).trim();
  const parent = repo.git(["rev-parse", `${merge}^`]).trim();
  const range = `${merge}^...${merge}`;
  const written = plainDiff(repo, range);
  assert.equal(written, expectedDiff(repo, range));
  assert.match(written, /src\/b\.js/);
  const head = sh(repo, L.ref(), { ref: merge });
  const base = sh(repo, L.ref(), { ref: `${merge}^` });
  assert.equal(head.stdout.trim(), merge);
  assert.equal(base.stdout.trim(), parent);
});

test("app: two globs write the names of the matching files, and a file outside them is left out", () => {
  const repo = fixture();
  const written = diffFile(repo, APP(), {
    "empty tree": sh(repo, L.emptyTree()).stdout.trim(),
  }, { globs: ["src/**", "docs/*.md"] });
  assert.deepEqual(written.split("\n").filter(Boolean).sort(), [
    "docs/notes.md",
    "src/a.js",
    "src/b.js",
  ]);
  assert.ok(!written.includes("README.md"));
});

test("app: a glob that names one file keeps that file only", () => {
  const repo = fixture();
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  const written = diffFile(repo, APP(), { "empty tree": tree }, { globs: ["README.md"] });
  assert.equal(written, "README.md\n");
});

test("emptiness exits 0 for an empty range and for an app scope that matches no file, and 1 otherwise", () => {
  const repo = fixture();
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  const exit = (line, extra, opts) => sh(repo, line, extra, opts).status;
  assert.equal(exit(L.quiet(), { range: "main...main" }), 0);
  assert.equal(exit(L.quiet(), { range: "main...feat" }), 1);
  assert.equal(exit(L.appQuiet(), { "empty tree": tree }, { globs: ["nothing/**"] }), 0);
  assert.equal(exit(L.appQuiet(), { "empty tree": tree }, { globs: ["nothing/**", "src/**"] }), 1);
  const failed = exit(L.quiet(), { range: "no-such-ref...feat" });
  assert.ok(![0, 1].includes(failed), `status ${failed} is neither empty nor a change`);
});

test("the log line lists the commit bodies of the range, so the decided items can be read", () => {
  const repo = fixture();
  repo.git(["commit", "--allow-empty", "-m", "subject\n\nUse a queue because a loop drops jobs.\n\nIssue: #9"]);
  const out = sh(repo, L.log(), { base: "main", head: "feat" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Use a queue because a loop drops jobs\.$/m);
  assert.match(out.stdout, /^Issue: #9$/m);
});

test("the data rule is stated once: placeholders in double quotes after the safe set, a glob only in its single quotes", () => {
  const text = skillText();
  const once = (needle) => assert.equal(text.split(needle).length - 1, 1, needle);
  once("An argument, `integrationBranch` and a `gh` field are data.");
  once("A `sourceGlobs` entry enters a command only inside the single quotes of its `':(glob)<glob>'` word");
  once("an entry that holds a single quote stops with the failed-command line");
  once("holds a single quote");
  once("`<root>`, `<folder>`, `<sha>` and `<empty tree>` are outputs of this skill's own commands");
  assert.ok(!text.includes("and a `sourceGlobs` entry are data"));
  assert.ok(L.appWrite().includes("':(glob)<glob>'"));
});

test("a fetch that exits nonzero stops with the pull request line, and both fetch lines fail against a ref the remote lacks", () => {
  const text = skillText();
  assert.ok(
    text.includes(
      "A fetch line above that exits nonzero stops with the pull request line holding its first stderr line, not the failed-command line",
    ),
  );
  const repo = fixture();
  const noPullRef = sh(repo, L.fetchPr(), { baseRefName: "main", n: "99" });
  const noBase = sh(repo, L.fetchBase(), { baseRefName: "no-such-branch" });
  for (const out of [noPullRef, noBase]) {
    assert.notEqual(out.status, 0);
    assert.ok(out.stderr.split("\n")[0].length > 0, "a first stderr line to quote");
  }
});

const FIELDS = "number,state,url,baseRefName,headRefName,headRefOid,mergeCommit";

function prView(n, body) {
  return { match: ["pr", "view", String(n), "--json", FIELDS], stdout: JSON.stringify(body) };
}

test("the pull request read line is the one argv gh is called with", { skip: ghSkip }, () => {
  const repo = fixture();
  const body = { number: 7, state: "OPEN", url: "https://github.com/o/r/pull/7", baseRefName: "main", headRefName: "feat", headRefOid: "a".repeat(40), mergeCommit: null };
  const stub = createGhStub([prView(7, body)]);
  try {
    const out = sh(repo, L.prView(), { n: "7" }, { gh: stub });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), body);
    assert.deepEqual(stub.argv(), [["pr", "view", "7", "--json", FIELDS]]);
  } finally {
    stub.dispose();
  }
});

test("a failed gh exits nonzero with its first stderr line for the pull request line", { skip: ghSkip }, () => {
  const repo = fixture();
  const stub = createGhStub([
    { match: ["pr", "view", "7"], stderr: "GraphQL: Could not resolve to a PullRequest\n", status: 1 },
  ]);
  try {
    const out = sh(repo, L.prView(), { n: "7" }, { gh: stub });
    assert.equal(out.status, 1);
    assert.equal(out.stderr.split("\n")[0], "GraphQL: Could not resolve to a PullRequest");
    assert.match(only((s) => s.startsWith("🔴 PR "), "pr line"), /^🔴 PR <n> cannot be reviewed: <reason>\.$/);
  } finally {
    stub.dispose();
  }
});

test("an open pull request's head is fetched into the clone, and a head still missing after the fetch does not resolve", { skip: ghSkip }, () => {
  const repo = fixture();
  repo.git(["checkout", "-b", "pr-head", "main"]);
  const oid = commit(repo, "src/pr.js", "p1\n");
  repo.git(["push", "origin", `${oid}:refs/pull/7/head`]);
  const c = clone(repo);
  const body = { number: 7, state: "OPEN", url: "https://github.com/o/r/pull/7", baseRefName: "main", headRefName: "pr-head", headRefOid: oid, mergeCommit: null };
  const stub = createGhStub([prView(7, body)]);
  try {
    assert.equal(sh(c, L.ref(), { ref: oid }).status, 1, "the head is not in the clone before the fetch");
    const view = JSON.parse(sh(c, L.prView(), { n: "7" }, { gh: stub }).stdout);
    const fetched = sh(c, L.fetchPr(), { baseRefName: view.baseRefName, n: "7" });
    assert.equal(fetched.status, 0, fetched.stderr);
    assert.equal(sh(c, L.ref(), { ref: view.headRefOid }).stdout.trim(), oid);

    const range = `origin/${view.baseRefName}...${view.headRefOid}`;
    const written = plainDiff(c, range);
    assert.equal(written, c.git(["diff", "--no-color", "--no-ext-diff", range]));
    assert.match(written, /src\/pr\.js/);

    assert.equal(sh(c, L.ref(), { ref: "1234567890abcdef1234567890abcdef12345678" }).status, 1);
  } finally {
    stub.dispose();
  }
});

test("a merged pull request's merge commit is fetched with the base branch when the clone lacks it", { skip: ghSkip }, () => {
  const repo = fixture();
  const c = clone(repo);
  repo.git(["checkout", "main"]);
  repo.git(["merge", "--no-ff", "feat", "-m", "merge feat"]);
  const merge = repo.git(["rev-parse", "HEAD"]).trim();
  repo.git(["push", "origin", "main"]);
  assert.equal(sh(c, L.ref(), { ref: merge }).status, 1, "the merge commit is not in the clone yet");
  const fetched = sh(c, L.fetchBase(), { baseRefName: "main" });
  assert.equal(fetched.status, 0, fetched.stderr);
  assert.equal(sh(c, L.ref(), { ref: merge }).stdout.trim(), merge);
  assert.equal(
    sh(c, L.ref(), { ref: `${merge}^` }).stdout.trim(),
    repo.git(["rev-parse", `${merge}^`]).trim(),
  );
  const range = `${merge}^...${merge}`;
  assert.equal(plainDiff(c, range), c.git(["diff", "--no-color", "--no-ext-diff", range]));
});

test("the dispatch names the agent once and lists the inputs the agent's brief names, one per line, in the same words", () => {
  const text = skillText();
  assert.equal(text.split("milestone-coherence-reviewer:coherence-reviewer").length - 1, 2, "intro and dispatch step");
  const fence = text.match(/^ *```\n([\s\S]*?)\n *```$/m);
  const lines = fence[1].split("\n").map((l) => l.trim());
  const labels = lines.map((l) => l.slice(0, l.indexOf(":")));
  assert.deepEqual(labels, [
    "Diff path",
    "Head sha",
    "Range",
    "Earlier write-up paths",
    "Decided items",
    "sourceGlobs",
    "domainSkills",
    "Pattern",
  ]);
  const agent = fs.readFileSync(AGENT_FILE, "utf8");
  const brief = agent.slice(agent.indexOf("## The brief"), agent.indexOf("## Sources")).toLowerCase();
  for (const label of labels) assert.ok(brief.includes(label.toLowerCase()), label);
  assert.ok(text.includes("never a second time"));
  assert.ok(text.includes("Leave out the `Pattern` line for every scope but `app`"));
});

test("the skill holds no size name but drift-trivial, once, and no lens name, which only the agent file describes", () => {
  const contract = JSON.parse(fs.readFileSync(RESULT_CONTRACT, "utf8"));
  const sizes = contract.properties.findings.items.properties.size.enum;
  assert.equal(sizes.length, 4);
  const agent = fs.readFileSync(AGENT_FILE, "utf8");
  const lensSection = agent.slice(agent.indexOf("## Lenses"), agent.indexOf("## Sizes"));
  const lenses = [...lensSection.matchAll(/^- `([a-z-]+)`:/gm)].map((m) => m[1]);
  assert.equal(lenses.length, 6);
  const text = skillText();
  assert.equal(text.split("drift-trivial").length - 1, 1);
  for (const name of [...sizes.filter((s) => s !== "drift-trivial"), ...lenses]) assert.ok(!text.includes(name), name);
});
