"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { repoPool } = require("../../../tests/helpers/repo.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");

const PLUGIN = path.resolve(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "scripts", "find-design-set.js");
const CHECKER = path.join(PLUGIN, "scripts", "check-issue-body.js");
const FIXTURE = path.join(__dirname, "fixtures", "find-design-set");

const temp = tempPool();
const repoOf = repoPool();
const stubOf = stubPool();

const fold = (s) => String(s).replaceAll("\\", "/");

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

// A set is a folder holding spec.md; brief is the Brief: value, or null for a set with no Brief: line.
function makeSet(root, rel, brief = null, extra = "") {
  const head = brief === null ? "" : `Brief: ${brief}\n`;
  write(root, `${rel}/spec.md`, `Status: approved 2026-12-01\n${head}\n## Flows\n\n${extra}`);
}

function run(args, { cwd, env, gh } = {}) {
  const base = env ?? process.env;
  const out = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    env: gh ? gh.env(base) : base,
    encoding: "utf8",
  });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

const isBriefFile = (cwd, arg) => {
  try {
    return fs.statSync(path.resolve(cwd, arg)).isFile();
  } catch {
    return false;
  }
};

// A lone argument that is neither #<n> nor an existing file is inline text, which `plan` writes to a file and passes as --inline <file>.
function lookup(repo, args, extra = {}) {
  const cwd = extra.cwd ?? repo.root;
  let argv = args;
  if (args.length === 1 && !/^#[0-9]+$/.test(args[0]) && !isBriefFile(cwd, args[0])) {
    argv = ["--inline", write(temp("find-design-inline-"), "brief-inline.md", args[0])];
  }
  return run(argv, { cwd, env: repo.env, ...extra });
}
const printed = (out) => JSON.parse(out.stdout);
const lines = (text) => text.split("\n").filter(Boolean);
const issueRow = (n, title, body) => ({
  match: ["issue", "view", String(n), "--json", "title,body"],
  stdout: JSON.stringify({ title, body }),
});

function assertHit(out, step, setPath, inRepo = true) {
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, `${JSON.stringify({ step, path: setPath, inRepo })}\n`);
  assert.equal(out.stderr, "");
}

function assertNothing(out) {
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "");
  assert.equal(out.stderr, "");
}

function assertStop(out, status, count) {
  assert.equal(out.status, status, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  if (count !== undefined) assert.equal(lines(out.stderr).length, count, out.stderr);
}

test("named: a path in the brief's text that is a set folder or its spec.md prints step named", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  write(repo.root, "briefs/a.md", "Build the page, designed in docs/designs/x/ already.\n");
  assertHit(lookup(repo, ["briefs/a.md"]), "named", "docs/designs/x");
  write(repo.root, "briefs/b.md", "The design is docs/designs/x/spec.md.\n");
  assertHit(lookup(repo, ["briefs/b.md"]), "named", "docs/designs/x");
});

test("named: an inline brief names a set the same way", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  assertHit(lookup(repo, ["Build the page from docs/designs/x"]), "named", "docs/designs/x");
});

test("named: a token with punctuation, a markdown link target and a leading ./ each name the set", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  for (const text of [
    "see (`docs/designs/x/`), done",
    'the file "docs/designs/x/spec.md".',
    "[the design](docs/designs/x/spec.md) is approved",
    "[the design](<docs/designs/x/> 'title')",
    "from ./docs/designs/x; then build",
    "list: [docs/designs/x/spec.md], [other]",
  ]) {
    assertHit(lookup(repo, [text]), "named", "docs/designs/x");
  }
});

test("named: two tokens that resolve to one set folder are one set", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  assertHit(lookup(repo, ["docs/designs/x and docs/designs/x/spec.md and ./docs/designs/x/"]), "named", "docs/designs/x");
});

test("named: two different sets on one step print nothing on stdout, both paths on stderr one per line, and exit 1", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  makeSet(repo.root, "docs/designs/y");
  const out = lookup(repo, ["docs/designs/x and docs/designs/y"]);
  assertStop(out, 1, 2);
  assert.deepEqual(lines(out.stderr).sort(), ["docs/designs/x", "docs/designs/y"]);
});

test("named: a folder without spec.md and a token without a slash are not sets", () => {
  const repo = repoOf();
  write(repo.root, "docs/designs/empty/notes.md", "x\n");
  assertNothing(lookup(repo, ["docs/designs/empty and spec.md and docs/designs/missing/spec.md"]));
});

test("brief-dir: a file brief whose own folder holds spec.md prints step brief-dir", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/y", "docs/designs/y/brief.md");
  write(repo.root, "docs/designs/y/brief.md", "Pay by card.\n");
  assertHit(lookup(repo, ["docs/designs/y/brief.md"]), "brief-dir", "docs/designs/y");
});

test("brief-dir: an inline brief has no folder of its own", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/y", "docs/designs/y/brief.md");
  assertNothing(lookup(repo, ["Pay by card"]));
});

test("brief-line: the set whose Brief: line is the repo-relative path of the brief file prints step brief-line", () => {
  const repo = repoOf();
  write(repo.root, "briefs/b.md", "Plain text with no heading.\n");
  makeSet(repo.root, "docs/designs/unrelated-name", "briefs/b.md");
  makeSet(repo.root, "docs/designs/other", "briefs/z.md");
  assertHit(lookup(repo, ["briefs/b.md"]), "brief-line", "docs/designs/unrelated-name");
});

test("brief-line: a relative path is read against the working directory and made repo-relative", () => {
  const repo = repoOf();
  write(repo.root, "briefs/sub/b.md", "Plain text.\n");
  makeSet(repo.root, "docs/designs/s", "briefs/sub/b.md");
  assertHit(lookup(repo, ["b.md"], { cwd: path.join(repo.root, "briefs", "sub") }), "brief-line", "docs/designs/s");
});

test("brief-line: a Brief: line after the first ## heading is prose and does not count", () => {
  const repo = repoOf();
  write(repo.root, "briefs/b.md", "Plain text.\n");
  makeSet(repo.root, "docs/designs/s", null, "Brief: briefs/b.md\n");
  assertNothing(lookup(repo, ["briefs/b.md"]));
});

test("brief-line: an inline brief is not looked up at this step", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/zz", "some inline text");
  assertNothing(lookup(repo, ["some inline text"]));
});

test("brief-line: a #<n> brief matches a Brief: value #<n>", { skip }, () => {
  const repo = repoOf();
  const stub = stubOf([issueRow(12, "Pay by card", "No paths here.")]);
  makeSet(repo.root, "docs/designs/zz", "#12");
  makeSet(repo.root, "docs/designs/yy", "#13");
  assertHit(lookup(repo, ["#12"], { gh: stub }), "brief-line", "docs/designs/zz");
  assert.deepEqual(stub.argv(), [["issue", "view", "12", "--json", "title,body"]]);
});

test("brief-line: a copied file brief counts when brief.md in the set holds its text", () => {
  const repo = repoOf();
  write(repo.root, "briefs/b.md", "Pay by card.\n");
  makeSet(repo.root, "docs/designs/copied", "docs/designs/copied/brief.md");
  write(repo.root, "docs/designs/copied/brief.md", "Pay by card.\n");
  assertHit(lookup(repo, ["briefs/b.md"]), "brief-line", "docs/designs/copied");
});

test("slug-dir: the slug of the first # heading of a file brief names the folder", () => {
  const repo = repoOf();
  write(repo.root, "briefs/c.md", "Intro line.\n\n# Checkout Flow!\n\nText.\n");
  makeSet(repo.root, "docs/designs/checkout-flow");
  assertHit(lookup(repo, ["briefs/c.md"]), "slug-dir", "docs/designs/checkout-flow");
});

test("slug-dir: a file brief with no heading uses its file name without the extension", () => {
  const repo = repoOf();
  write(repo.root, "briefs/pay-by-card.md", "Text.\n");
  makeSet(repo.root, "docs/designs/pay-by-card");
  assertHit(lookup(repo, ["briefs/pay-by-card.md"]), "slug-dir", "docs/designs/pay-by-card");
});

test("slug-dir: an inline brief uses its first line", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay-by-card");
  assertHit(lookup(repo, ["Pay by card!\nMore text on a second line"]), "slug-dir", "docs/designs/pay-by-card");
});

test("slug-dir: a #<n> brief uses the issue title, and the issue body is its text", { skip }, () => {
  const repo = repoOf();
  const stub = stubOf([issueRow(7, "Pay by card", "Nothing named here.")]);
  makeSet(repo.root, "docs/designs/pay-by-card");
  assertHit(lookup(repo, ["#7"], { gh: stub }), "slug-dir", "docs/designs/pay-by-card");
});

test("slug-dir: text with no ASCII letter or digit has no slug, so the step finds no set", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  assertNothing(lookup(repo, ["!!! ---"]));
});

test("slug-dir: a set with no Brief: line, a Brief: equal to the brief and a copied brief.md each count as this brief's", () => {
  const repo = repoOf();
  write(repo.root, "briefs/pay.md", "Pay by card.\n");
  makeSet(repo.root, "docs/designs/pay");
  assertHit(lookup(repo, ["briefs/pay.md"]), "slug-dir", "docs/designs/pay");
  makeSet(repo.root, "docs/designs/pay", "briefs/pay.md");
  assertHit(lookup(repo, ["briefs/pay.md"]), "brief-line", "docs/designs/pay");
  makeSet(repo.root, "docs/designs/pay", "docs/designs/pay/brief.md");
  write(repo.root, "docs/designs/pay/brief.md", "Pay by card.\n");
  assertHit(lookup(repo, ["briefs/pay.md"]), "brief-line", "docs/designs/pay");
});

test("slug-dir: an inline brief matches a set whose Brief: is its copied brief.md, byte for byte", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay-by-card", "docs/designs/pay-by-card/brief.md");
  write(repo.root, "docs/designs/pay-by-card/brief.md", "Pay by card\nSecond line");
  assertHit(lookup(repo, ["Pay by card\nSecond line"]), "slug-dir", "docs/designs/pay-by-card");
  write(repo.root, "docs/designs/pay-by-card/brief.md", "Pay by card\nOther line");
  const out = lookup(repo, ["Pay by card\nSecond line"]);
  assertStop(out, 1, 1);
  assert.match(out.stderr, /docs\/designs\/pay-by-card/);
});

test("slug-dir: a set whose Brief: names another brief prints nothing on stdout, the path and the value on stderr, and exits 1", () => {
  const repo = repoOf();
  write(repo.root, "briefs/pay.md", "Pay by card.\n");
  makeSet(repo.root, "docs/designs/pay", "briefs/other.md");
  const out = lookup(repo, ["briefs/pay.md"]);
  assertStop(out, 1, 1);
  assert.match(out.stderr, /docs\/designs\/pay/);
  assert.match(out.stderr, /briefs\/other\.md/);
});

test("precedence: the earlier step's set is printed when a later step also has one", () => {
  const repo = repoOf();
  write(repo.root, "briefs/pay.md", "Designed in docs/designs/named-one.\n");
  makeSet(repo.root, "docs/designs/named-one");
  makeSet(repo.root, "docs/designs/line-one", "briefs/pay.md");
  makeSet(repo.root, "docs/designs/pay");
  assertHit(lookup(repo, ["briefs/pay.md"]), "named", "docs/designs/named-one");
  write(repo.root, "briefs/pay.md", "Plain text.\n");
  assertHit(lookup(repo, ["briefs/pay.md"]), "brief-line", "docs/designs/line-one");
  write(repo.root, "docs/designs/pay/brief.md", "x");
  write(repo.root, "briefs/pay.md", "Plain text.\n");
  fs.rmSync(path.join(repo.root, "docs/designs/line-one"), { recursive: true });
  assertHit(lookup(repo, ["briefs/pay.md"]), "slug-dir", "docs/designs/pay");
  makeSet(repo.root, "docs/designs/in-dir");
  write(repo.root, "docs/designs/in-dir/brief.md", "Plain text.\n");
  assertHit(lookup(repo, ["docs/designs/in-dir/brief.md"]), "brief-dir", "docs/designs/in-dir");
});

test("none: no set at any step prints nothing and exits 0", () => {
  const repo = repoOf();
  write(repo.root, "briefs/none.md", "# A brief\n\nNo design.\n");
  assertNothing(lookup(repo, ["briefs/none.md"]));
  assertNothing(lookup(repo, ["Just some text"]));
});

test("a staged draft under the runtime folder and a folder whose name starts with a dot are skipped by every step", () => {
  const repo = repoOf();
  makeSet(repo.root, ".milestone-config/.runtime/designer/draft", "briefs/s.md");
  makeSet(repo.root, "docs/designs/.draft.new", "briefs/s.md");
  makeSet(repo.root, "docs/designs/.draft.old");
  write(repo.root, "briefs/s.md", "See .milestone-config/.runtime/designer/draft and docs/designs/.draft.new and docs/designs/.draft.old/spec.md\n");
  assertNothing(lookup(repo, ["briefs/s.md"]));
  write(repo.root, "briefs/s.md", "# draft.new\n");
  assertNothing(lookup(repo, ["briefs/s.md"]));
  makeSet(repo.root, "docs/designs/real", "briefs/s.md");
  assertHit(lookup(repo, ["briefs/s.md"]), "brief-line", "docs/designs/real");
});

test("a set outside the repo prints inRepo false with an absolute path of forward slashes", () => {
  const repo = repoOf();
  const outside = temp("find-design-outside-");
  makeSet(outside, "set");
  const target = fold(path.join(outside, "set"));
  const out = lookup(repo, [`Design: ${target}/spec.md`]);
  assert.equal(out.status, 0, out.stderr);
  const got = printed(out);
  assert.deepEqual(Object.keys(got), ["step", "path", "inRepo"]);
  assert.equal(got.step, "named");
  assert.equal(got.inRepo, false);
  assert.equal(fold(got.path), got.path);
  assert.equal(got.path, target);
});

test("a named path from a #<n> brief that resolves outside the repo is ignored", { skip }, () => {
  const repo = repoOf();
  const outside = temp("find-design-outside-");
  makeSet(outside, "set");
  const target = fold(path.join(outside, "set"));
  const stub = stubOf([issueRow(9, "Something else", `Design: ${target}`)]);
  assertNothing(lookup(repo, ["#9"], { gh: stub }));
  makeSet(repo.root, "docs/designs/in-repo");
  const stub2 = stubOf([issueRow(9, "Something else", `Design: ${target} and docs/designs/in-repo`)]);
  assertHit(lookup(repo, ["#9"], { gh: stub2 }), "named", "docs/designs/in-repo");
});

test("a link inside the repo that points outside it is a set outside the repo", { skip: process.platform === "win32" && "a symlink needs a privilege on Windows" }, () => {
  const repo = repoOf();
  const outside = temp("find-design-outside-");
  makeSet(outside, "set");
  fs.mkdirSync(path.join(repo.root, "docs"), { recursive: true });
  fs.symlinkSync(path.join(outside, "set"), path.join(repo.root, "docs", "linked"), "dir");
  const got = printed(lookup(repo, ["see docs/linked"]));
  assert.equal(got.inRepo, false);
  assert.equal(got.path, fold(path.join(outside, "set")));
});

test("designDocsDir: an absent designer.json and an absent key both use docs/designs", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay");
  assertHit(lookup(repo, ["Pay"]), "slug-dir", "docs/designs/pay");
  write(repo.root, ".milestone-config/designer.json", "{}\n");
  assertHit(lookup(repo, ["Pay"]), "slug-dir", "docs/designs/pay");
});

test("designDocsDir: the value of designer.json is the folder the brief-line and slug steps read, and the schema default has one definition", () => {
  const repo = repoOf();
  write(repo.root, ".milestone-config/designer.json", '{ "designDocsDir": "design/approved" }\n');
  makeSet(repo.root, "docs/designs/pay");
  assertNothing(lookup(repo, ["Pay"]));
  makeSet(repo.root, "design/approved/pay");
  assertHit(lookup(repo, ["Pay"]), "slug-dir", "design/approved/pay");
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN, "contracts", "designer.schema.json"), "utf8"));
  assert.equal(schema.keys.designDocsDir.default, "docs/designs");
  assert.ok(!fs.readFileSync(SCRIPT, "utf8").includes("docs/designs"));
});

test("designer.json that is not usable exits 3 with one stderr line naming the file and the key", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay");
  for (const content of [
    "{ not json",
    "[]",
    '{ "designDocsDir": 4 }',
    '{ "designDocsDir": "" }',
    '{ "designDocsDir": "   " }',
    '{ "designDocsDir": null }',
    '{ "designDocsDir": "." }',
    '{ "designDocsDir": "docs/.." }',
    '{ "designDocsDir": ".git" }',
    '{ "designDocsDir": ".git/designs" }',
  ]) {
    write(repo.root, ".milestone-config/designer.json", content);
    const out = lookup(repo, ["Pay"]);
    assertStop(out, 3, 1);
    assert.match(out.stderr, /\.milestone-config\/designer\.json/, content);
    assert.match(out.stderr, /designDocsDir/, content);
  }
});

test("a designDocsDir outside the repo gives sets with inRepo false", () => {
  const repo = repoOf();
  const outside = temp("find-design-dir-");
  makeSet(outside, "pay");
  write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: outside }));
  const got = printed(lookup(repo, ["Pay"]));
  assert.deepEqual({ step: got.step, inRepo: got.inRepo, path: got.path }, { step: "slug-dir", inRepo: false, path: fold(path.join(outside, "pay")) });
});

test("a failing gh call writes gh's error to stderr and exits 1", { skip }, () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay");
  const stub = stubOf([{ match: ["issue", "view"], status: 1, stderr: "could not resolve to an issue: boom" }]);
  const out = lookup(repo, ["#5"], { gh: stub });
  assertStop(out, 1);
  assert.match(out.stderr, /could not resolve to an issue: boom/);
});

test("usage: no argument or more than one argument exits 2 with one stderr line", () => {
  const repo = repoOf();
  for (const args of [[], ["a", "b"], ["a", "b", "c"]]) {
    assertStop(lookup(repo, args), 2, 1);
  }
});

test("a working directory outside a git repo exits 2 with one stderr line", () => {
  const dir = temp("find-design-nogit-");
  const file = write(dir, "brief-inline.md", "Pay\n");
  const out = run(["--inline", file], { cwd: dir });
  assertStop(out, 2, 1);
  assert.match(out.stderr, /git repository/);
});

test("--inline <file>: the file's content is inline text, so its first line is the slug and its file name is not", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay-by-card");
  makeSet(repo.root, "docs/designs/brief-inline", "briefs/other.md");
  const rel = ".milestone-config/.runtime/feeder/run1/brief-inline.md";
  write(repo.root, rel, "Pay by card!\nSecond line\n");
  assertHit(run(["--inline", rel], { cwd: repo.root, env: repo.env }), "slug-dir", "docs/designs/pay-by-card");
  const abs = path.join(repo.root, rel);
  assertHit(run(["--inline", abs], { cwd: repo.root, env: repo.env }), "slug-dir", "docs/designs/pay-by-card");
});

test("--inline <file>: a named path in the content finds the set, and the brief-dir and brief-line steps are skipped", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/x");
  makeSet(repo.root, "docs/designs/zz", ".milestone-config/.runtime/feeder/run1/brief-inline.md");
  const rel = ".milestone-config/.runtime/feeder/run1/brief-inline.md";
  write(repo.root, rel, "Designed in docs/designs/x.\n");
  assertHit(run(["--inline", rel], { cwd: repo.root, env: repo.env }), "named", "docs/designs/x");
  write(repo.root, rel, "Plain text, no path.\n");
  assertNothing(run(["--inline", rel], { cwd: repo.root, env: repo.env }));
});

test("--inline <file>: the copied brief.md is compared with the file's content byte for byte", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay", "docs/designs/pay/brief.md");
  write(repo.root, "docs/designs/pay/brief.md", "Pay\nline two\n");
  const rel = ".milestone-config/.runtime/feeder/run1/brief-inline.md";
  write(repo.root, rel, "Pay\nline two\n");
  assertHit(run(["--inline", rel], { cwd: repo.root, env: repo.env }), "slug-dir", "docs/designs/pay");
  write(repo.root, rel, "Pay\nline two");
  assertStop(run(["--inline", rel], { cwd: repo.root, env: repo.env }), 1, 1);
});

test("an argument shape other than #<n>, a brief file or --inline <file> exits 2 with one stderr line", () => {
  const repo = repoOf();
  const file = write(repo.root, "briefs/a.md", "x\n");
  for (const args of [
    ["Pay by card"],
    ["briefs/missing.md"],
    ["--inline"],
    ["--inline", "briefs/missing.md"],
    ["--inline", file, "extra"],
    ["--inline", file, "--inline", file],
    [file, "extra"],
    ["--other", file],
    ["#12x"],
    ["#"],
  ]) {
    const out = run(args, { cwd: repo.root, env: repo.env });
    assertStop(out, 2, 1);
  }
});

test("a GIT_DIR and GIT_INDEX_FILE of the caller do not change the repo the script finds", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay");
  const env = { ...repo.env, GIT_DIR: path.join(repo.root, "nowhere"), GIT_INDEX_FILE: path.join(repo.root, "no-index"), GIT_WORK_TREE: "/nowhere" };
  assertHit(lookup(repo, ["Pay"], { env }), "slug-dir", "docs/designs/pay");
});

test("git runs with no repo-locating GIT_ variable and with NoDefaultCurrentDirectoryInExePath=1", { skip: process.platform === "win32" && "the git stub is a POSIX executable" }, () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay");
  const dir = temp("find-design-gitstub-");
  const log = path.join(dir, "env.json");
  fs.writeFileSync(
    path.join(dir, "git"),
    `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), exe: process.env.NoDefaultCurrentDirectoryInExePath, git: Object.keys(process.env).filter((k) => k.toUpperCase().startsWith('GIT_')) }));\nprocess.stdout.write(${JSON.stringify(repo.root)} + '\\n');\n`,
    { mode: 0o755 },
  );
  const env = { ...repo.env, PATH: [dir, repo.env.PATH].join(path.delimiter), GIT_DIR: "/x", GIT_INDEX_FILE: "/y" };
  assertHit(lookup(repo, ["Pay"], { env }), "slug-dir", "docs/designs/pay");
  const seen = JSON.parse(fs.readFileSync(log, "utf8"));
  assert.deepEqual(seen.args, ["-C", repo.root, "rev-parse", "--show-toplevel"]);
  assert.equal(seen.exe, "1");
  assert.deepEqual(seen.git.filter((k) => k === "GIT_DIR" || k === "GIT_INDEX_FILE"), []);
});

test("tool sets NoDefaultCurrentDirectoryInExePath for the call and restores the parent's value after it", () => {
  const { spawnTool: tool } = require(path.join(path.dirname(SCRIPT), "lib", "spawn.js"));
  const key = "NoDefaultCurrentDirectoryInExePath";
  const before = Object.hasOwn(process.env, key) ? process.env[key] : undefined;
  try {
    for (const start of [undefined, "0"]) {
      if (start === undefined) delete process.env[key];
      else process.env[key] = start;
      const out = tool(process.execPath, ["--version"]);
      assert.equal(out.status, 0);
      assert.equal(process.env[key], start);
      assert.equal(Object.hasOwn(process.env, key), start !== undefined);
    }
  } finally {
    if (before === undefined) delete process.env[key];
    else process.env[key] = before;
  }
});

test("the script reads and prints only: it writes no file in the repo", () => {
  const repo = repoOf();
  makeSet(repo.root, "docs/designs/pay");
  const before = repo.git(["status", "--porcelain", "-uall"]);
  lookup(repo, ["Pay"]);
  assert.equal(repo.git(["status", "--porcelain", "-uall"]), before);
});

test("the fixture set and its ui body pass check-issue-body.js with every pointer resolving and every Controls name matching", () => {
  const repo = repoOf();
  fs.cpSync(path.join(FIXTURE, "repo"), repo.root, { recursive: true });
  write(repo.root, "briefs/checkout.md", "# Checkout\n\nThe cart screen starts payment.\n");
  const body = path.join(FIXTURE, "body-checkout.md");
  const out = spawnSync(process.execPath, [CHECKER, body, repo.root, "--surface", "ui"], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  // The set's own Brief: line names briefs/checkout.md, so the lookup finds it and the body cites the path it printed.
  const found = printed(lookup(repo, ["briefs/checkout.md"]));
  assert.deepEqual(found, { step: "brief-line", path: "docs/designs/checkout", inRepo: true });
  assert.ok(fs.readFileSync(body, "utf8").includes(`${found.path}/spec.md#Affordances`));
});
