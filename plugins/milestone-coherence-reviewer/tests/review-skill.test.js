"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");
const {
  cleanEnv,
  git,
  commitFile,
  repoPool,
} = require("../../../tests/helpers/repo.js");
const { stubPool, skip: ghSkip } = require("../../../tests/helpers/gh.js");
const { skillLines } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const AGENT_FILE = path.join(PLUGIN, "agents", "coherence-reviewer.md");
const GRADER = path.join(
  PLUGIN,
  "evals",
  "bad-argument",
  "graders",
  "forms-named.md",
);
const RESULT_CONTRACT = path.join(PLUGIN, "contracts", "coherence-result.json");

const tmp = tempPool();
const makeRepo = repoPool();
const makeStub = stubPool();

const skill = skillLines(SKILL_FILE, {
  parts: { Route: "route.md", Propose: "propose.md" },
});
const { spansOf, only, runLine } = skill;
const skillText = skill.text;

const L = {
  root: () =>
    only((s) => s.startsWith("git rev-parse --show-toplevel"), "root"),
  ref: () =>
    only(
      (s) => s.includes('rev-parse --verify --quiet "<ref>^{commit}"'),
      "ref",
    ),
  originRef: () =>
    only(
      (s) => s.includes('rev-parse --verify --quiet "origin/<ref>^{commit}"'),
      "origin ref",
    ),
  emptyTree: () => only((s) => s.includes("hash-object -t tree"), "empty tree"),
  prView: () =>
    only(
      (s) => s.startsWith("gh pr view") && s.includes("--json number"),
      "pr view",
    ),
  fetchPr: () =>
    only(
      (s) => s.includes("fetch origin") && s.includes("pull/<n>/head"),
      "fetch pr",
    ),
  fetchBase: () =>
    only(
      (s) =>
        s.includes("fetch origin") &&
        s.includes("<baseRefName>") &&
        !s.includes("pull/"),
      "fetch base",
    ),
  runtime: () => only((s) => s.startsWith("node "), "runtime folder"),
  quiet: () =>
    only(
      (s) =>
        s.includes("--quiet") && s.includes('"<range>"') && s.includes("diff"),
      "quiet",
    ),
  write: () =>
    only((s) => s.includes("--output=") && s.includes('"<range>"'), "write"),
  appQuiet: () =>
    only(
      (s) => s.includes("--quiet") && s.includes("<empty tree>"),
      "app quiet",
    ),
  appWrite: () =>
    only(
      (s) => s.includes("--output=") && s.includes("<empty tree>"),
      "app write",
    ),
  log: () => only((s) => s.startsWith('git -C "<root>" log'), "log"),
};

// Runs a skill line in the repo's root with its own `<root>` filled.
const sh = (repo, line, extra = {}, opts = {}) =>
  runLine(
    line,
    { root: repo.root, ...extra },
    { cwd: repo.root, env: repo.env, ...opts },
  );

// main holds src/a.js and docs/notes.md, feat adds src/b.js, and HEAD is on feat.
function fixture() {
  const repo = makeRepo();
  commitFile(repo, "src/a.js", "a1\n");
  commitFile(repo, "docs/notes.md", "notes\n");
  repo.git(["push", "origin", "main"]);
  repo.git(["checkout", "-b", "feat"]);
  commitFile(repo, "src/b.js", "b1\n");
  repo.git(["push", "origin", "feat"]);
  return repo;
}

// The tests that read it move no ref and write no config, so they share one.
let shared;
const sharedFixture = () => (shared ??= fixture());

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
const plainDiff = (repo, range, opts) =>
  diffFile(repo, PLAIN(), { range }, opts);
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
  assert.ok(data.description.includes("coherence or fit review"));
  assert.ok(
    data.description.includes(
      "hands the findings back, files them as issues and opens and merges one convention pull request.",
    ),
  );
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
  assert.doesNotMatch(text, /\bsteps? [0-9]+\b/i);
  const headings = text.split("\n").filter((l) => l.startsWith("#"));
  assert.deepEqual(headings, ["# review", "## Stop rules", "## Loop"]);
  const intro = text.slice(
    text.indexOf("# review"),
    text.indexOf("## Stop rules"),
  );
  assert.equal(
    intro.split(/\n\n/).filter((p) => p.trim()).length,
    2,
    "title and one paragraph",
  );
  assert.deepEqual(skill.loopSteps(), [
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
  ]);
});

test("exactly the ten lines that wait on a human carry the marker, and the nothing-to-review line does not", () => {
  const text = skillText();
  const red = spansOf(text).filter((s) => s.startsWith("🔴 "));
  assert.equal(
    text.split("🔴").length - 1,
    10,
    "every marker is in a stop line or a Propose line",
  );
  assert.equal(red.length, 10);
  const stems = [
    "<url> is open",
    "has no open pull request",
    "is still on chore/propose-<unit>",
    "has files of <proposal base> in the working tree",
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
  const nothing = only(
    (s) => s.startsWith("Nothing to review"),
    "nothing to review",
  );
  assert.ok(!nothing.includes("🔴"));
  assert.ok(
    red
      .find((s) => s.includes("driver.json"))
      .includes("/milestone-bootstrapper:plan"),
  );
});

test("the driver.json line is stated before the argument line, and step 2 comes before step 3", () => {
  const text = skillText();
  assert.ok(
    text.indexOf("driver.json <problem>") <
      text.indexOf("Argument not recognized"),
  );
  assert.ok(text.indexOf("2. **Config.**") < text.indexOf("3. **Classify.**"));
  assert.ok(
    text.indexOf("3. **Classify.**") < text.indexOf("9. **Dispatch.**"),
  );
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
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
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
  for (const s of accepted)
    assert.ok(safe.test(s), `accepts ${JSON.stringify(s)}`);
  for (const s of refused)
    assert.ok(!safe.test(s), `refuses ${JSON.stringify(s)}`);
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
  const sha = commitFile(repo, "src/r.js", "r1\n");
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
  const repo = sharedFixture();
  const out = sh(repo, L.root());
  assert.equal(path.resolve(out.stdout.trim()), repo.root);
});

test("the runtime folder line prints the coherence folder under the root", () => {
  const repo = sharedFixture();
  const folder = folderOf(repo);
  assert.equal(
    folder.replaceAll("\\", "/"),
    path
      .join(repo.root, ".milestone-config", ".runtime", "coherence")
      .replaceAll("\\", "/"),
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
  commitFile(repo, "src/r.js", "r1\n");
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
  commitFile(repo, "src/c.js", "c1\n");
  repo.git(["checkout", "main"]);
  commitFile(repo, "src/m.js", "m1\n");
  for (const [range, ends] of [
    ["main..feat", ["main", "feat"]],
    ["main...feat", ["main", "feat"]],
  ]) {
    for (const end of ends)
      assert.equal(sh(repo, L.ref(), { ref: end }).status, 0, end);
    assert.equal(plainDiff(repo, range), expectedDiff(repo, range), range);
  }
  assert.notEqual(
    expectedDiff(repo, "main..feat"),
    expectedDiff(repo, "main...feat"),
  );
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
  const repo = sharedFixture();
  const written = diffFile(
    repo,
    APP(),
    {
      "empty tree": sh(repo, L.emptyTree()).stdout.trim(),
    },
    { globs: ["src/**", "docs/*.md"] },
  );
  assert.deepEqual(written.split("\n").filter(Boolean).sort(), [
    "docs/notes.md",
    "src/a.js",
    "src/b.js",
  ]);
  assert.ok(!written.includes("README.md"));
});

test("app: a glob that names one file keeps that file only", () => {
  const repo = sharedFixture();
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  const written = diffFile(
    repo,
    APP(),
    { "empty tree": tree },
    { globs: ["README.md"] },
  );
  assert.equal(written, "README.md\n");
});

test("emptiness exits 0 for an empty range and for an app scope that matches no file, and 1 otherwise", () => {
  const repo = fixture();
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  const exit = (line, extra, opts) => sh(repo, line, extra, opts).status;
  assert.equal(exit(L.quiet(), { range: "main...main" }), 0);
  assert.equal(exit(L.quiet(), { range: "main...feat" }), 1);
  assert.equal(
    exit(L.appQuiet(), { "empty tree": tree }, { globs: ["nothing/**"] }),
    0,
  );
  assert.equal(
    exit(
      L.appQuiet(),
      { "empty tree": tree },
      { globs: ["nothing/**", "src/**"] },
    ),
    1,
  );
  const failed = exit(L.quiet(), { range: "no-such-ref...feat" });
  assert.ok(
    ![0, 1].includes(failed),
    `status ${failed} is neither empty nor a change`,
  );
});

test("the log line lists the bodies of the commits that carry a trailer, from the scope base, so a narrowed run keeps the earlier decisions, whatever grep.patternType and log.showSignature hold", () => {
  const repo = fixture();
  repo.git(["config", "grep.patternType", "fixed"]);
  const msg = (body) => ["commit", "--allow-empty", "-m", body];
  repo.git(msg("one\n\nUse a queue because a loop drops jobs.\n\nIssue: #9"));
  const recorded = repo.git(["rev-parse", "HEAD"]).trim();
  repo.git(msg("two\n\nA note that no decision comes with."));
  repo.git(
    msg("three\n\nKeep ids as strings because json drops zeros.\n\nIssue: #10"),
  );
  const out = sh(repo, L.log(), { "scope base": "main", head: "feat" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Use a queue because a loop drops jobs\.$/m);
  assert.match(out.stdout, /^Issue: #9$/m);
  assert.match(out.stdout, /^Keep ids as strings because json drops zeros\.$/m);
  assert.doesNotMatch(out.stdout, /no decision comes with/);
  const narrowed = sh(repo, L.log(), { "scope base": recorded, head: "feat" });
  assert.doesNotMatch(narrowed.stdout, /Use a queue/);
  const step = skill.stepText("Unit and lookup");
  assert.ok(
    step.includes(
      "`<scope base>` is the `<base>` the Resolve the scope step ended with, kept before narrowing changes `<base>`",
    ),
  );
  assert.ok(L.log().includes('"<scope base>..<head>"'));
  assert.ok(
    L.log().includes(
      '--format=%B --no-show-signature --basic-regexp --grep="^Issue: #[0-9]"',
    ),
  );
  assert.ok(
    skill
      .stepText("Earlier write-ups and decided items")
      .includes(
        "The line names its pattern type and drops signatures, because a user's `grep.patternType` can empty it and `log.showSignature` adds text.",
      ),
  );
  assert.ok(
    skill
      .stepText("Earlier write-ups and decided items")
      .includes(
        "the commits that carry the trailer, so the decisions of commits a narrowed run skips stay and a commit with no trailer blends into no other",
      ),
  );
});

test("a local integration branch behind origin is replaced by origin/<integrationBranch>, and one ahead of it or with no remote is kept", () => {
  const ib = only(
    (s) =>
      s.includes("merge-base --is-ancestor") &&
      s.includes("<integrationBranch>"),
    "integration ancestor",
  );
  assert.equal(
    ib,
    'git -C "<root>" merge-base --is-ancestor "<integrationBranch>" "origin/<integrationBranch>"',
  );
  const status = (repo) => sh(repo, ib, { integrationBranch: "main" }).status;
  const repo = fixture();
  assert.equal(status(repo), 0, "equal");
  repo.git(["checkout", "main"]);
  const old = repo.git(["rev-parse", "HEAD"]).trim();
  commitFile(repo, "src/n.js", "n\n");
  repo.git(["push", "origin", "main"]);
  repo.git(["checkout", "feat"]);
  repo.git(["branch", "-f", "main", old]);
  assert.equal(status(repo), 0, "behind");
  repo.git(["checkout", "main"]);
  commitFile(repo, "src/ahead.js", "a\n");
  assert.equal(status(repo), 1, "ahead");
  repo.git(["remote", "remove", "origin"]);
  assert.deepEqual(
    [sh(repo, L.originRef(), { ref: "main" }).status, status(repo)],
    [1, 128],
  );
  const step = skill.stepText("Resolve the scope");
  for (const words of [
    "call the name that resolved `<ib>`. When the local name and `origin/<integrationBranch>` both resolve and the line below exits 0, `<ib>` is `origin/<integrationBranch>`, because a local branch behind its remote would put the other commits into the diff. Exit 1 keeps the local name and any other exit stops with the failed-command line.",
    "No argument: resolve `integrationBranch` as above and take `<range>` as `<ib>...HEAD`",
    "Resolve `integrationBranch` as above. Take `<range>` as `<ib>...<ref>`",
  ]) {
    assert.ok(step.includes(words), words);
  }
});

test("the fetch set is stated once and both fetched names pass it, and the stop rule names only the scopes cut from integrationBranch", () => {
  const set = regexFrom("^[A-Za-z0-9._][A-Za-z0-9._/-]*$");
  for (const s of ["main", "release/1.2", "a-b", ".x", "_y"])
    assert.ok(set.test(s), s);
  for (const s of ["", "-x", "a:b", "^a", "a b", "/a", "a~1", "a@{u}", "a\nb"])
    assert.ok(!set.test(s), JSON.stringify(s));
  const text = skillText();
  assert.equal(
    text.split("`git fetch` reads `:` and `^` in a name as a refspec").length -
      1,
    1,
  );
  assert.ok(
    skill
      .stepText("Resolve the scope")
      .includes("`baseRefName` must pass the fetch set"),
  );
  assert.ok(
    skill
      .stepText("Propose")
      .includes("an `integrationBranch` outside the fetch set"),
  );
  assert.ok(
    text.includes(
      "For no argument and a branch, an `integrationBranch` that is outside the safe set or does not resolve stops with this line, because only those scopes are cut from it, and a range never resolves it",
    ),
  );
  assert.ok(
    skill
      .stepText("Propose")
      .includes(
        "the Resolve the scope step does not check `integrationBranch` for `app`, a range and a pull request, and a range never resolves it",
      ),
  );
});

test("a resolve line whose output is not hex, or that exits 128, does not resolve, and the pattern is stated once in the Resolve step", () => {
  const repo = fixture();
  const hexSource = only((s) => s.startsWith("^[0-9a-f]{40}"), "hex pattern");
  assert.ok(spansOf(skill.stepText("Resolve the scope")).includes(hexSource));
  const hex = new RegExp(hexSource);
  const sha = sh(repo, L.ref(), { ref: "feat" }).stdout.trim();
  assert.ok(hex.test(sha));
  const caret = sh(repo, L.ref(), { ref: "^feat" });
  assert.equal(caret.status, 0);
  assert.ok(!hex.test(caret.stdout.trim()), caret.stdout);
  const range = sh(repo, L.ref(), { ref: "^main..HEAD" });
  assert.ok(!hex.test(range.stdout.trim()), range.stdout);
  const step = skill.stepText("Resolve the scope");
  assert.ok(
    step.includes(
      "A ref resolves with the first line below, then with the second when the first does not resolve, and the name that resolved is the name used afterwards. A line resolves when it exits 0 and prints a sha that matches the pattern below, so an output outside the pattern and an exit of 128 do not resolve, because `^feature` and `^a..HEAD` print a rev-list word or fail and fit no form. The pattern is stated once, below the lines.",
    ),
  );
  assert.ok(
    skill
      .stepText("Unit and lookup")
      .includes(
        "A recorded sha that does not match the pattern of the Resolve the scope step counts as a missing line",
      ),
  );
});

test("an empty end of a range is written as HEAD in the range, because git reads .. alone as a path", () => {
  const repo = fixture();
  assert.ok(![0, 1].includes(sh(repo, L.quiet(), { range: ".." }).status));
  assert.equal(sh(repo, L.quiet(), { range: "HEAD..HEAD" }).status, 0);
  assert.ok(
    skill
      .stepText("Resolve the scope")
      .includes(
        "An empty end is `HEAD`, and `<range>` is written with `HEAD` in its place, because git reads `..` alone as a path",
      ),
  );
});

test("the diff lines carry core.quotePath=false, so a path that is not ASCII is written as it is", () => {
  const repo = fixture();
  const name = "src/é.js";
  commitFile(repo, name, "e\n");
  for (const line of [L.write(), L.appWrite(), L.appQuiet()])
    assert.ok(line.includes("-c core.quotePath=false"), line);
  const written = plainDiff(repo, "main...feat");
  assert.ok(written.includes(name), written);
  assert.doesNotMatch(written, /\\303/);
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  const names = diffFile(
    repo,
    APP(),
    { "empty tree": tree },
    { globs: ["src/**"] },
  );
  assert.ok(names.split("\n").includes(name), names);
});

test(
  "a configured textconv or submodule log does not replace the change: the four diff lines keep the text, and quiet exits 1 under both",
  {
    skip:
      process.platform === "win32" &&
      "the textconv command is a POSIX shell line",
  },
  () => {
    for (const line of [L.quiet(), L.write(), L.appQuiet(), L.appWrite()])
      assert.ok(
        line.includes("--no-ext-diff --no-textconv --submodule=short"),
        line,
      );
    assert.ok(
      skill
        .stepText("Diff file")
        .includes(
          "`--no-color` keeps the file plain text, `--no-textconv` and `--submodule=short` keep the change where a configured textconv or submodule log replaces it,",
        ),
    );
    const repo = fixture();
    fs.mkdirSync(path.join(repo.root, ".git", "info"), { recursive: true });
    fs.writeFileSync(
      path.join(repo.root, ".git", "info", "attributes"),
      "*.js diff=same\n",
    );
    repo.git(["config", "diff.same.textconv", "echo same #"]);
    const first = commitFile(repo, "src/t.js", "one\n");
    commitFile(repo, "src/t.js", "two\n");
    const range = `${first}..HEAD`;
    const written = plainDiff(repo, range);
    assert.match(written, /^-one$/m);
    assert.match(written, /^\+two$/m);
    const tree = sh(repo, L.emptyTree()).stdout.trim();
    const names = diffFile(
      repo,
      APP(),
      { "empty tree": tree },
      { globs: ["src/**"] },
    );
    assert.ok(names.split("\n").includes("src/t.js"), names);

    repo.git(["config", "diff.submodule", "log"]);
    repo.git(["update-index", "--add", "--cacheinfo", `160000,${first},sub`]);
    repo.git(["commit", "-m", "add a gitlink"]);
    const link = plainDiff(repo, "HEAD~1..HEAD");
    assert.match(link, /^\+Subproject commit [0-9a-f]{40}$/m);
  },
);

test("a HEAD with no commit does not resolve: the resolve line exits 1 and prints nothing, which is why the step names its own reason", () => {
  const dir = tmp("review-no-commit-");
  git(dir, ["init", "--initial-branch=main"]);
  const out = runLine(
    L.ref(),
    { root: dir, ref: "HEAD" },
    { cwd: dir, env: cleanEnv() },
  );
  assert.equal(out.status, 1);
  assert.equal(out.stdout, "");
  assert.equal(out.stderr, "");
});

test("app with no sourceGlobs entry left stops with the nothing-to-review line, and an empty entry is ignored", () => {
  const repo = fixture();
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  assert.equal(
    sh(repo, L.appQuiet(), { "empty tree": tree }, { globs: [] }).status,
    1,
    "no pathspec lists every file, which is why the step stops first",
  );
  assert.ok(
    skill
      .stepText("Diff file")
      .includes(
        "For `app`, an empty `sourceGlobs` entry is ignored, and with no entry left the run stops with the nothing-to-review line before the lines below, because a diff with no pathspec lists every file.",
      ),
  );
});

test("a single-branch clone fetches the base without origin/<base>, so the resolve of origin/<baseRefName> is what stops it", () => {
  const repo = fixture();
  const dir = path.join(tmp("review-single-"), "clone");
  git(path.dirname(dir), [
    "clone",
    "--no-local",
    "--single-branch",
    "--branch",
    "feat",
    repo.remote,
    dir,
  ]);
  const c = { root: dir, env: repo.env };
  const fetched = sh(c, L.fetchBase(), { baseRefName: "main" });
  assert.equal(fetched.status, 0, fetched.stderr);
  assert.equal(sh(c, L.ref(), { ref: "origin/main" }).status, 1);
  const step = skill.stepText("Resolve the scope");
  assert.ok(
    step.includes(
      "Then `<headRefOid>` and `origin/<baseRefName>` must each resolve with the first resolve line, or the pull request line stops the run",
    ),
  );
});

test("each scope's range, base and head are read out of the Resolve step, and each range runs to the expected files", () => {
  const step = skill.stepText("Resolve the scope");
  const take = (re) => {
    const m = re.exec(step);
    assert.ok(m, String(re));
    return m.slice(1);
  };
  const fill = (template, values) =>
    template.replace(/<([^<>]+)>/g, (whole, name) =>
      name in values ? values[name] : whole,
    );
  const files = (written) =>
    [...written.matchAll(/^diff --git a\/(\S+) b\//gm)].map((m) => m[1]);
  const repo = fixture();
  const feat = repo.git(["rev-parse", "feat"]).trim();

  const noArg = take(
    /No argument: resolve `integrationBranch` as above and take `<range>` as `([^`]+)`, `<base>` as `([^`]+)` and `<head>` as `([^`]+)`\./,
  );
  assert.deepEqual(noArg, ["<ib>...HEAD", "<ib>", "HEAD"]);
  assert.deepEqual(files(plainDiff(repo, fill(noArg[0], { ib: "main" }))), [
    "src/b.js",
  ]);

  const branch = take(
    /Take `<range>` as `(<ib>[^`]+)`, with `<ref>` as the name that resolved, `<base>` as `([^`]+)` and `<head>` as (that name)\./,
  );
  assert.deepEqual(branch, ["<ib>...<ref>", "<ib>", "that name"]);
  repo.git(["checkout", "main"]);
  assert.deepEqual(
    files(plainDiff(repo, fill(branch[0], { ib: "main", ref: "feat" }))),
    ["src/b.js"],
  );

  const open = take(
    /Take `<range>` as `(origin\/[^`]+)`, `<base>` as `([^`]+)` and `<head>` as `([^`]+)`\./,
  );
  assert.deepEqual(open, [
    "origin/<baseRefName>...<headRefOid>",
    "origin/<baseRefName>",
    "<headRefOid>",
  ]);
  assert.deepEqual(
    files(
      plainDiff(repo, fill(open[0], { baseRefName: "main", headRefOid: feat })),
    ),
    ["src/b.js"],
  );

  repo.git(["merge", "--no-ff", "feat", "-m", "merge feat"]);
  const merge = repo.git(["rev-parse", "HEAD"]).trim();
  const merged = take(
    /Take `<range>` as `(<mergeCommit>\^[^`]+)`, `<base>` as `([^`]+)` and `<head>` as `([^`]+)`\./,
  );
  assert.deepEqual(merged, [
    "<mergeCommit>^...<mergeCommit>",
    "<mergeCommit>^",
    "<mergeCommit>",
  ]);
  assert.deepEqual(
    files(plainDiff(repo, fill(merged[0], { mergeCommit: merge }))),
    ["src/b.js"],
  );

  const app = take(
    /`<range>` is `([^`]+)`\. `<head>` is `([^`]+)`, and `<base>` is (not used)\./,
  );
  assert.deepEqual(app, ["<empty tree>..HEAD", "HEAD", "not used"]);
  const tree = sh(repo, L.emptyTree()).stdout.trim();
  const range = fill(app[0], { "empty tree": tree });
  assert.deepEqual(
    repo
      .git(["diff", "--name-only", range, "--", "src", "docs"])
      .split("\n")
      .filter(Boolean)
      .sort(),
    ["docs/notes.md", "src/a.js", "src/b.js"],
  );
});

test("the sha pattern takes 40 and 64 hex digits and nothing between, and the dispatch fence is the brief byte for byte", () => {
  const hex = regexFrom("^[0-9a-f]{40}");
  assert.ok(hex.test("a".repeat(40)));
  assert.ok(hex.test("a".repeat(64)));
  for (const n of [39, 41, 63, 65]) assert.ok(!hex.test("a".repeat(n)), n);
  const fence = skillText().match(/^ *```\n([\s\S]*?)\n *```$/m);
  assert.equal(
    fence[1]
      .split("\n")
      .map((l) => l.replace(/^ {3}/, ""))
      .join("\n"),
    [
      "Diff path: <folder>/range.diff",
      "Head sha: <sha>",
      "Range: <range>",
      "Earlier write-up paths: <paths, or none>",
      "Decided items: <items, or none>",
      "sourceGlobs: <sourceGlobs>",
      "domainSkills: <domainSkills, or none>",
      "Pattern: <pattern, or none>",
    ].join("\n"),
  );
});

test("the clauses that decide a stop, an exit, a form or a list stand in their own words", () => {
  const text = skillText();
  for (const clause of [
    "and never into a command, because it is not a ref or a path",
    "where everything after `app ` is the pattern",
    "exit 0 means no change and stops with the nothing-to-review line, exit 1 means a change, and any other exit stops with the failed-command line",
    "A scope whose diff is empty, which for `app` means `sourceGlobs` match no file, stops with this line, because there is nothing to read",
    "A stop prints its one line and nothing else, and no stop is followed by a dispatch, because the caller reads the line and acts on it",
    "and both end the run before any dispatch, because an agent cannot review a scope that is not resolved",
    "an argument outside it or one that fits no form stops with the no-form line",
    "and a difference stops with the pull request line",
    "with the one in the printed `url`, ignoring case",
    "Earlier write-up paths are every `*.md` directly in `<folder>`, as absolute paths, or `none`",
    "so the decisions of commits a narrowed run skips stay and a commit with no trailer blends into no other, or `none` when there are no such lines, and always `none` for `app`.",
    "Decided items are the lines between each commit's subject and its `Issue: #<n>` trailer",
    "Each end resolves with the first line only, and an end that does not resolve fits no form",
    "the separator is `...` when the text holds one and `..` otherwise, and text with more than one separator fits no form",
    "Exit 1 or 128 reviews the full scope, because 128 means the clone holds no such commit. Any other exit stops with the failed-command line.",
    "After a compaction, read this file and the file of the step in progress again before the next command",
    "In what the Read tool returns, `${CLAUDE_PLUGIN_ROOT}` is the folder two levels above this skill's base directory, because the Read tool substitutes no variable and the shell does not hold it.",
    "A `HEAD` that does not resolve stops with the failed-command line and the reason `HEAD has no commit`, because that line prints no stderr.",
    "`state` is `OPEN`, `CLOSED` or `MERGED`, and any other value stops",
    "A merge commit still missing, or one with no parent, stops with the pull request line.",
    "It exits 0 when the checked-out commit contains `<sha>` and 1 when it does not, and any other exit stops with the failed-command line.",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
});

test("the pull request stop rule names a head or a base that is not in the clone after the fetch", () => {
  assert.ok(
    skillText().includes(
      "or whose head or base is not in the clone after the fetch stops with this line naming the reason",
    ),
  );
});

test("each sentence of the Route and Propose steps stands once, in the skill and in its part", () => {
  for (const [name, view] of [
    ["skill", skillLines(SKILL_FILE)],
    ["parts", skill],
  ]) {
    for (const step of ["Route", "Propose"]) {
      const sentences = view
        .stepText(step)
        .split(/(?<=[.!?])\s+/)
        .map((s) =>
          s
            .replace(/^(?:\d+\. )?\*\*[^*]+\*\*\s*/, "")
            .replace(/^[-\s]+/, "")
            .trim(),
        )
        .filter((s) => s.length > 20);
      const seen = new Set();
      for (const sentence of sentences) {
        assert.ok(!seen.has(sentence), `${name} ${step}: ${sentence}`);
        seen.add(sentence);
      }
    }
  }
});

test("the milestone number is the captured digits without leading zeros, in the unit, the gh line and the file", () => {
  assert.ok(
    skill
      .stepText("Unit and lookup")
      .includes("with the captured digits without leading zeros as the number"),
  );
  assert.ok(
    skill
      .stepText("Route")
      .includes(
        "`<number>` is the captured digits without leading zeros, in the unit, the `gh api` line and the file",
      ),
  );
});

test("the body text rule is one stop rule that the Route and Propose steps use", () => {
  const text = skillText();
  const rule =
    "- Agent text that enters an issue or pull request body is made inert, because GitHub would notify a person or link and close an issue: in the Summary and Acceptance lines of an issue and in the heading, rule and sites lines of a proposal body, outside a code span, every `&` is written `&amp;` first, because GitHub reads an entity such as `&num;12` as its character before it links or notifies, and then an `@` before a letter or digit, a `#` before a digit, the `-` of a `GH-` in any case before a digit and the `:` of a `://` carry `<!-- -->` behind them, because GitHub shows the marks as text inside a code span. Every citation, in the Design line of an issue and in the citation line of a proposal body too, is in a code span whose backtick run is one longer than the longest run in the citation, with one space inside each end, because a shorter run would end the span inside the citation.";
  assert.equal(text.split(rule).length - 1, 1);
  assert.ok(text.indexOf(rule) < text.indexOf("## Loop"));
  for (const step of ["Route", "Propose"])
    assert.ok(skill.stepText(step).includes("the body text stop rule"), step);
  assert.ok(
    skill
      .stepText("Route")
      .includes(
        "read with `<!-- -->` removed from the line before it is compared, and then with `&amp;` read as `&`, because the body text stop rule puts both into Summary lines",
      ),
  );
});

test("the data rule is stated once: placeholders in double quotes after the safe set, a glob only in its single quotes", () => {
  const text = skillText();
  const once = (needle) =>
    assert.equal(text.split(needle).length - 1, 1, needle);
  once("An argument, `integrationBranch` and a `gh` field are data.");
  once(
    "A `sourceGlobs` entry enters a command only inside the single quotes of its `':(glob)<glob>'` word",
  );
  once("an entry that holds a single quote stops with the failed-command line");
  once("holds a single quote");
  once(
    "`<root>`, `<folder>`, `<sha>`, `<tree>` and `<empty tree>` are outputs of this skill's own commands",
  );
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
    assert.ok(
      out.stderr.split("\n")[0].length > 0,
      "a first stderr line to quote",
    );
  }
});

const FIELDS =
  "number,state,url,baseRefName,headRefName,headRefOid,isCrossRepository,mergeCommit";

function prView(n, body) {
  return {
    match: ["pr", "view", String(n), "--json", FIELDS],
    stdout: JSON.stringify(body),
  };
}

test(
  "the pull request read line is the one argv gh is called with",
  { skip: ghSkip },
  () => {
    const repo = fixture();
    const body = {
      number: 7,
      state: "OPEN",
      url: "https://github.com/o/r/pull/7",
      baseRefName: "main",
      headRefName: "feat",
      headRefOid: "a".repeat(40),
      mergeCommit: null,
    };
    const stub = makeStub([prView(7, body)]);
    const out = sh(repo, L.prView(), { n: "7" }, { gh: stub });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), body);
    assert.deepEqual(stub.argv(), [["pr", "view", "7", "--json", FIELDS]]);
  },
);

test(
  "a failed gh exits nonzero with its first stderr line for the pull request line",
  { skip: ghSkip },
  () => {
    const repo = fixture();
    const stub = makeStub([
      {
        match: ["pr", "view", "7"],
        stderr: "GraphQL: Could not resolve to a PullRequest\n",
        status: 1,
      },
    ]);
    const out = sh(repo, L.prView(), { n: "7" }, { gh: stub });
    assert.equal(out.status, 1);
    assert.equal(
      out.stderr.split("\n")[0],
      "GraphQL: Could not resolve to a PullRequest",
    );
    assert.match(
      only((s) => s.startsWith("🔴 PR "), "pr line"),
      /^🔴 PR <n> cannot be reviewed: <reason>\.$/,
    );
  },
);

test(
  "an open pull request's head is fetched into the clone, and a head still missing after the fetch does not resolve",
  { skip: ghSkip },
  () => {
    const repo = fixture();
    repo.git(["checkout", "-b", "pr-head", "main"]);
    const oid = commitFile(repo, "src/pr.js", "p1\n");
    repo.git(["push", "origin", `${oid}:refs/pull/7/head`]);
    const c = clone(repo);
    const body = {
      number: 7,
      state: "OPEN",
      url: "https://github.com/o/r/pull/7",
      baseRefName: "main",
      headRefName: "pr-head",
      headRefOid: oid,
      mergeCommit: null,
    };
    const stub = makeStub([prView(7, body)]);
    assert.equal(
      sh(c, L.ref(), { ref: oid }).status,
      1,
      "the head is not in the clone before the fetch",
    );
    const view = JSON.parse(sh(c, L.prView(), { n: "7" }, { gh: stub }).stdout);
    const fetched = sh(c, L.fetchPr(), {
      baseRefName: view.baseRefName,
      n: "7",
    });
    assert.equal(fetched.status, 0, fetched.stderr);
    assert.equal(sh(c, L.ref(), { ref: view.headRefOid }).stdout.trim(), oid);

    const range = `origin/${view.baseRefName}...${view.headRefOid}`;
    const written = plainDiff(c, range);
    assert.equal(
      written,
      c.git(["diff", "--no-color", "--no-ext-diff", range]),
    );
    assert.match(written, /src\/pr\.js/);

    assert.equal(
      sh(c, L.ref(), { ref: "1234567890abcdef1234567890abcdef12345678" })
        .status,
      1,
    );
  },
);

test(
  "a merged pull request's merge commit is fetched with the base branch when the clone lacks it",
  { skip: ghSkip },
  () => {
    const repo = fixture();
    const c = clone(repo);
    repo.git(["checkout", "main"]);
    repo.git(["merge", "--no-ff", "feat", "-m", "merge feat"]);
    const merge = repo.git(["rev-parse", "HEAD"]).trim();
    repo.git(["push", "origin", "main"]);
    assert.equal(
      sh(c, L.ref(), { ref: merge }).status,
      1,
      "the merge commit is not in the clone yet",
    );
    const fetched = sh(c, L.fetchBase(), { baseRefName: "main" });
    assert.equal(fetched.status, 0, fetched.stderr);
    assert.equal(sh(c, L.ref(), { ref: merge }).stdout.trim(), merge);
    assert.equal(
      sh(c, L.ref(), { ref: `${merge}^` }).stdout.trim(),
      repo.git(["rev-parse", `${merge}^`]).trim(),
    );
    const range = `${merge}^...${merge}`;
    assert.equal(
      plainDiff(c, range),
      c.git(["diff", "--no-color", "--no-ext-diff", range]),
    );
  },
);

test("the dispatch names the agent once and lists the inputs the agent's brief names, one per line, in the same words", () => {
  const text = skillText();
  assert.equal(
    text.split("milestone-coherence-reviewer:coherence-reviewer").length - 1,
    2,
    "intro and dispatch step",
  );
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
  const brief = agent
    .slice(agent.indexOf("## The brief"), agent.indexOf("## Sources"))
    .toLowerCase();
  for (const label of labels)
    assert.ok(brief.includes(label.toLowerCase()), label);
  assert.ok(text.includes("never a second time"));
  for (const words of [
    "each `<plugin>:*` entry of `domainSkills` is replaced by the names it stands for",
    "an entry that stands for none stays as written",
  ]) {
    assert.ok(skill.stepText("Dispatch").includes(words), words);
  }
  assert.equal(
    text.split(
      "names every skill of the session's list that starts with `<plugin>:`",
    ).length - 1,
    1,
    "the meaning of a `<plugin>:*` entry is stated once, in the Config step",
  );
  assert.ok(
    text.includes("Leave out the `Pattern` line for every scope but `app`"),
  );
});

test("the skill holds no size name but drift-trivial, once, and no lens name, which only the agent file describes", () => {
  const contract = JSON.parse(fs.readFileSync(RESULT_CONTRACT, "utf8"));
  const sizes = contract.properties.findings.items.properties.size.enum;
  assert.equal(sizes.length, 4);
  const agent = fs.readFileSync(AGENT_FILE, "utf8");
  const lensSection = agent.slice(
    agent.indexOf("## Lenses"),
    agent.indexOf("## Sizes"),
  );
  const lenses = [...lensSection.matchAll(/^- `([a-z-]+)`:/gm)].map(
    (m) => m[1],
  );
  assert.equal(lenses.length, 6);
  const text = skillText();
  assert.equal(text.split("drift-trivial").length - 1, 1);
  assert.ok(skill.stepText("Route").includes("`drift-trivial`"));
  assert.ok(
    skill
      .stepText("Route")
      .includes("each of the others is a group of its own"),
  );
  for (const name of [...sizes.filter((s) => s !== "drift-trivial"), ...lenses])
    assert.ok(!text.includes(name), name);
});
