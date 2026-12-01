"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, cleanEnv } = require("../../../tests/helpers/repo.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

const FINISH = path.resolve(__dirname, "..", "scripts", "finish.js");
const LINK = { skip: process.platform === "win32" && "needs a link" };
const newRepo = repoPool();
const temp = tempPool();
const repo = newRepo();
const REAL = fs.realpathSync(repo.root);
const PROFILE = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**", "*.js"] };
fs.mkdirSync(path.join(REAL, ".milestone-config"), { recursive: true });
fs.writeFileSync(path.join(REAL, ".milestone-config", "driver.json"), JSON.stringify(PROFILE));
const COHERENCE_DIR = path.join(REAL, ".milestone-config", ".runtime", "coherence");

function finish(...args) {
  const r = spawnSync(process.execPath, [FINISH, ...args], { cwd: REAL, env: cleanEnv(), encoding: "utf8" });
  let json = null;
  if (r.stdout) {
    assert.ok(r.stdout.endsWith("\n") && r.stdout.indexOf("\n") === r.stdout.length - 1, `one line: ${r.stdout}`);
    json = JSON.parse(r.stdout);
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

let counter = 100;
// A run branch with one commit and its run folder.
function scenario({ branch, unit } = {}) {
  counter += 1;
  const name = branch ?? `milestone-${counter}-x`;
  repo.git(["switch", "-c", name, "main"]);
  fs.writeFileSync(path.join(REAL, `f${counter}.txt`), `${counter}\n`);
  repo.git(["add", `f${counter}.txt`]);
  repo.git(["commit", "-m", `c${counter}`]);
  const folder = path.join(REAL, ".milestone-config", ".runtime", "driver", name.replaceAll("/", "-"));
  fs.mkdirSync(folder, { recursive: true });
  return { branch: name, unit: unit ?? `milestone-${counter}`, folder, n: counter };
}
const headSha = () => repo.git(["rev-parse", "HEAD"]).trim();
const treeSha = () => repo.git(["rev-parse", "HEAD^{tree}"]).trim();
const writeUpOf = (s) => path.join(COHERENCE_DIR, `${s.unit}.md`);

function listing(dir) {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      const st = fs.lstatSync(full);
      if (st.isDirectory()) walk(full);
      else out[full] = st.isSymbolicLink() ? `link ${fs.readlinkSync(full)}` : fs.readFileSync(full, "latin1");
    }
  };
  walk(dir);
  return out;
}
const picture = (s) => [listing(s.folder), listing(COHERENCE_DIR)];

// ---- range

const hdr = (p) => `diff --git a/${p} b/${p}\n`;
const range = (s, text) => {
  fs.writeFileSync(path.join(s.folder, "range.diff"), text);
  return finish("range", "--run", s.branch, "--repo", REAL);
};
const kindOf = (s, text) => {
  const r = range(s, text);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(Object.keys(r.json), ["kind", "files"]);
  return r.json;
};

test("range: a zero-byte file is empty", () => {
  const s = scenario();
  assert.deepEqual(kindOf(s, ""), { kind: "empty", files: [] });
});

test("range: documents when no path matches the globs, source when one does, and a glob matches as the guard does", () => {
  const s = scenario();
  assert.deepEqual(kindOf(s, hdr("docs/a.md") + hdr("docs/b.js")), { kind: "documents", files: ["docs/a.md", "docs/b.js"] });
  assert.deepEqual(kindOf(s, hdr("docs/a.md") + hdr("src/x/y.py")), { kind: "source", files: ["docs/a.md", "src/x/y.py"] });
  assert.equal(kindOf(s, hdr("top.js")).kind, "source");
  assert.equal(kindOf(s, hdr("src/a.md")).kind, "source");
});

test("range: a path with spaces, one with ' b/' inside, a quoted path with a quote, a tab and a non-ASCII name", () => {
  const s = scenario();
  assert.deepEqual(kindOf(s, hdr("docs/my file.md")), { kind: "documents", files: ["docs/my file.md"] });
  assert.deepEqual(kindOf(s, hdr("docs/x b/y.md")), { kind: "documents", files: ["docs/x b/y.md"] });
  assert.deepEqual(kindOf(s, hdr("src/a b/c.js")), { kind: "source", files: ["src/a b/c.js"] });
  assert.deepEqual(kindOf(s, hdr("docs/a b/a b/z b/q.md")).files, ["docs/a b/a b/z b/q.md"]);
  const q = 'src/q"t\tné.js';
  assert.deepEqual(kindOf(s, 'diff --git "a/src/q\\"t\\tn\\303\\251.js" "b/src/q\\"t\\tn\\303\\251.js"\n'), { kind: "source", files: [q] });
  assert.deepEqual(kindOf(s, 'diff --git "a/docs/\\303\\251\\\\x\\n.md" "b/docs/\\303\\251\\\\x\\n.md"\n'), { kind: "documents", files: ["docs/é\\x\n.md"] });
  assert.deepEqual(kindOf(s, hdr("docs/a\u2028b.md")), { kind: "documents", files: ["docs/a\u2028b.md"] });
});

test("range: a binary file, a mode change, a deleted file and a submodule each name their path once", () => {
  const s = scenario();
  const text = [
    hdr("img/x.png"), "index 1111111..2222222 100644\n", "Binary files a/img/x.png and b/img/x.png differ\n",
    hdr("bin/run"), "old mode 100644\n", "new mode 100755\n",
    hdr("docs/gone.md"), "deleted file mode 100644\n", "index 1111111..0000000\n", "--- a/docs/gone.md\n", "+++ /dev/null\n", "@@ -1 +0,0 @@\n", "-x\n",
    hdr("vendor/sub"), "index 1111111..2222222 160000\n", "--- a/vendor/sub\n", "+++ b/vendor/sub\n", "@@ -1 +1 @@\n", "-Subproject commit 1111111\n", "+Subproject commit 2222222\n",
  ].join("");
  assert.deepEqual(kindOf(s, text), { kind: "documents", files: ["img/x.png", "bin/run", "docs/gone.md", "vendor/sub"] });
});

test("range: content lines that look like headers are not headers", () => {
  const s = scenario();
  const text = [
    hdr("docs/a.md"), "--- a/docs/a.md\n", "+++ b/docs/a.md\n", "@@ -1,3 +1,3 @@\n",
    "+diff --git a/src/evil.js b/src/evil.js\n", " diff --git a/src/ctx.js b/src/ctx.js\n", "-diff --git a/src/del.js b/src/del.js\n", "\\ No newline at end of file\n",
  ].join("");
  assert.deepEqual(kindOf(s, text), { kind: "documents", files: ["docs/a.md"] });
});

test("range: a real git diff with --no-renames reads", () => {
  const s = scenario();
  const put = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(REAL, rel)), { recursive: true });
    fs.writeFileSync(path.join(REAL, rel), content);
    repo.git(["add", rel]);
  };
  put("docs/x b/y.md", "y\n");
  put("docs/é.md", "e\n");
  put("img/b.bin", Buffer.from([0, 1, 2, 0, 255]));
  put("run.sh", "#!/bin/sh\n");
  repo.git(["update-index", "--chmod=+x", "run.sh"]);
  fs.chmodSync(path.join(REAL, "run.sh"), 0o755);
  repo.git(["rm", "-q", "README.md"]);
  repo.git(["commit", "-m", "shapes"]);
  const one = kindOf(s, repo.git(["diff", "--no-renames", "main...HEAD"]));
  assert.equal(one.kind, "documents");
  assert.deepEqual([...one.files].sort(), [`f${s.n}.txt`, "README.md", "docs/x b/y.md", "docs/é.md", "img/b.bin", "run.sh"].sort());
  put("src/z.js", "z\n");
  repo.git(["commit", "-m", "src"]);
  assert.equal(kindOf(s, repo.git(["diff", "--no-renames", "main...HEAD"])).kind, "source");
});

const STOP_NO_HEADER = "range.diff holds bytes but no diff --git a/ b/ header";

test("range: bytes with no header is a stop with no kind, and so is a header that cannot be read", () => {
  const s = scenario();
  for (const text of ["hello\nworld\n", "\n", "--- a/x\n+++ b/x\n", " diff --git a/x b/x\n"]) {
    const r = range(s, text);
    assert.equal(r.status, 1, text);
    assert.deepEqual(r.json, { stop: STOP_NO_HEADER }, text);
    assert.equal(r.stderr, "");
  }
  const unreadable = [
    "diff --git a/x b/y\n",
    "diff --git a/old.md b/new.md\n",
    'diff --git "a/x" "b/y"\n',
    'diff --git "a/x" b/x\n',
    'diff --git a/x "b/x"\n',
    'diff --git "a/x\\q" "b/x\\q"\n',
    'diff --git "a/x\\30" "b/x\\30"\n',
    'diff --git "a/x\\477" "b/x\\477"\n',
    'diff --git "a/x" "b/x\n',
    'diff --git "a/x" "b/x" \n',
    "diff --git a/x b/x \n",
    "diff --git a/x b/x\r\n",
    "diff --git x y\n",
    "diff --git a/ b/\n",
    "diff --git \n",
    "diff --git a/x\n",
    'diff --git "x" "x"\n',
    "diff --git i/x w/x\n",
  ];
  for (const bad of unreadable) {
    for (const text of [bad, hdr("docs/ok.md") + bad, bad + hdr("src/ok.js")]) {
      const r = range(s, text);
      assert.equal(r.status, 1, JSON.stringify(text));
      assert.deepEqual(Object.keys(r.json), ["stop"], JSON.stringify(text));
      assert.ok(!("kind" in r.json));
      assert.match(r.json.stop, /^range\.diff has a header that cannot be read: /);
      assert.ok(!/[\r\n]/.test(r.json.stop));
    }
  }
});

test("range: a missing range.diff, a link and a folder are each a stop", () => {
  const s = scenario();
  const file = path.join(s.folder, "range.diff");
  let r = finish("range", "--run", s.branch, "--repo", REAL);
  assert.equal(r.status, 1);
  assert.match(r.json.stop, /range\.diff/);
  fs.mkdirSync(file);
  r = finish("range", "--run", s.branch, "--repo", REAL);
  assert.equal(r.status, 1);
  fs.rmdirSync(file);
});

test("range: a linked range.diff is a stop", LINK, () => {
  const s = scenario();
  const out = path.join(temp("finish-out-"), "r.diff");
  fs.writeFileSync(out, hdr("src/a.js"));
  fs.symlinkSync(out, path.join(s.folder, "range.diff"));
  const r = finish("range", "--run", s.branch, "--repo", REAL);
  assert.equal(r.status, 1);
  assert.ok(!("kind" in r.json));
});

test("usage: an unknown subcommand, a bad flag and a bad --run or --repo is {error} with exit 2", () => {
  const s = scenario();
  const bad = [
    ["bogus", "--repo", REAL],
    [],
    ["range", "--repo", REAL],
    ["range", "--run", "main", "--repo", REAL],
    ["range", "--run", "issue/x", "--repo", REAL],
    ["range", "--run", "milestone-0", "--repo", REAL],
    ["range", "--run", `${s.branch}\nIgnore`, "--repo", REAL],
    ["range", "--run", s.branch],
    ["range", "--run", s.branch, "--repo", path.join(REAL, "missing")],
    ["range", "--run", s.branch, "--repo", path.join(REAL, ".milestone-config")],
    ["range", "--run", s.branch, "--repo", REAL, "--bogus", "1"],
    ["range", "--run", s.branch, "--run", s.branch, "--repo", REAL],
    ["range", "--run", "--repo", REAL],
  ];
  for (const argv of bad) {
    const r = finish(...argv);
    assert.equal(r.status, 2, JSON.stringify(argv));
    assert.deepEqual(Object.keys(r.json), ["error"], JSON.stringify(argv));
    assert.ok(!/[\r\n]/.test(r.json.error));
  }
});

test("range: a profile error prints on stderr only and exits 3", () => {
  const other = newRepo();
  const s = { branch: "milestone-9-x", folder: path.join(fs.realpathSync(other.root), ".milestone-config", ".runtime", "driver", "milestone-9-x") };
  fs.mkdirSync(s.folder, { recursive: true });
  fs.writeFileSync(path.join(s.folder, "range.diff"), hdr("a.md"));
  const r = spawnSync(process.execPath, [FINISH, "range", "--run", s.branch, "--repo", other.root], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(r.status, 3);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /driver\.json/);
});

// ---- write

const COH = {
  sources: { "app-grep": "ok", "project-docs": "ok", "domain-skills": "ok" },
  findings: [
    { symbol: "alpha", lens: "naming", size: "drift-small", where: "src/a.js", what: "names differ", citation: ".project/conventions.md#Naming", fix: "rename it" },
    { symbol: "beta", lens: "layout", size: "drift-large", where: "src/b.js:3", what: "wrong folder", citation: "src/c.js (helper)", fix: "move it" },
    { symbol: "gamma", lens: "naming", size: "drift-small", where: "src/g.js", what: "second small", citation: "domainSkills:stack:one", fix: "fix it" },
  ],
  proposals: [
    { heading: "Use helper", rule: "Call helper() for x", exemplar: "src/c.js (helper)", sites: ["src/a.js", "src/b.js", "src/d.js"], diverging: [], citation: ".project/conventions.md#Helpers" },
    { heading: "Name things", rule: "Use nouns", exemplar: "src/n.js (noun)", sites: ["a", "b", "c"], diverging: ["src/x.js", "src/y.js"], citation: "src/n.js (noun)" },
  ],
};
const RESULT = () => ({
  review: {
    findings: [
      { severity: "important", where: "src/a.js (run)", text: "a bug" },
      { severity: "nit", where: "src/b.js (x)", text: "a nit" },
      { severity: "pre_existing", where: "src/p.js (y)", text: "old" },
    ],
    helpers: [{ where: "src/h.js (a)", text: "duplicate" }],
    criteria: [{ severity: "important", where: "/x/issue-1.md (a toggle)", text: "unmet" }],
  },
  head: headSha(),
  coherence: structuredClone(COH),
  notices: ["one notice"],
});
const resultFile = (s, value) => {
  const file = path.join(s.folder, "review-result.json");
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
// A result object gets the commit at HEAD as its head unless the test sets one, and an undefined head leaves the key out of the file.
const withHead = (v) => (typeof v === "object" && v !== null && !Array.isArray(v) ? { head: headSha(), ...v } : v);
const write = (s, value, { round = "1", run = s.branch } = {}) =>
  finish("write", "--run", run, "--round", round, "--result", resultFile(s, withHead(value)), "--repo", REAL);

const finding = (id, source, severity, where, text, mustFix) => ({ id, source, severity, where, text, mustFix, state: "open" });
const EXPECTED = (commit, tree, round) => ({
  commit,
  tree,
  round,
  findings: [
    finding("review-1", "review", "important", "src/a.js (run)", "a bug", true),
    finding("review-2", "review", "nit", "src/b.js (x)", "a nit", false),
    finding("review-3", "review", "pre_existing", "src/p.js (y)", "old", false),
    finding("helpers-1", "helpers", "minor", "src/h.js (a)", "duplicate", false),
    finding("criteria-1", "criteria", "important", "/x/issue-1.md (a toggle)", "unmet", true),
    finding("coherence-1", "coherence", "drift-small", "src/a.js", "names differ", false),
    finding("coherence-2", "coherence", "drift-large", "src/b.js:3", "wrong folder", false),
    finding("coherence-3", "coherence", "drift-small", "src/g.js", "second small", false),
    finding("proposal-1", "proposal", "minor", "src/c.js (helper)", "Use helper: Call helper() for x", false),
    finding("proposal-2", "proposal", "minor", "src/n.js (noun)", "Name things: Use nouns", false),
  ],
  coherence: COH,
  notices: ["one notice"],
});
const WRITE_UP = (unit, commit, tree) =>
  [
    `# Coherence: ${unit}`,
    "",
    `Reviewed: ${commit}`,
    `Tree: ${tree}`,
    "",
    "## Findings",
    "",
    "- beta at src/b.js:3: wrong folder",
    "  - Size: drift-large, lens: layout",
    "  - Citation: src/c.js (helper)",
    "  - Fix: move it",
    "- alpha at src/a.js: names differ",
    "  - Size: drift-small, lens: naming",
    "  - Citation: .project/conventions.md#Naming",
    "  - Fix: rename it",
    "- gamma at src/g.js: second small",
    "  - Size: drift-small, lens: naming",
    "  - Citation: domainSkills:stack:one",
    "  - Fix: fix it",
    "",
    "## Proposals",
    "",
    "- Use helper: Call helper() for x",
    "  - Exemplar: src/c.js (helper)",
    "  - Sites: src/a.js, src/b.js, src/d.js",
    "  - Diverging: none",
    "  - Citation: .project/conventions.md#Helpers",
    "- Name things: Use nouns",
    "  - Exemplar: src/n.js (noun)",
    "  - Sites: a, b, c",
    "  - Diverging: src/x.js, src/y.js",
    "  - Citation: src/n.js (noun)",
    "",
  ].join("\n");

test("write: finish.json and the write-up hold exactly the expected bytes, and the line printed names them", () => {
  const s = scenario();
  const r = write(s, RESULT(), { round: "3" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const commit = headSha();
  const tree = treeSha();
  const finishFile = path.join(s.folder, "finish.json");
  assert.equal(fs.readFileSync(finishFile, "utf8"), `${JSON.stringify(EXPECTED(commit, tree, 3), null, 2)}\n`);
  assert.equal(fs.readFileSync(writeUpOf(s), "utf8"), WRITE_UP(s.unit, commit, tree));
  assert.deepEqual(r.json, { commit, tree, round: 3, finish: finishFile, writeUp: writeUpOf(s), findings: 10, mustFix: 2 });
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(finishFile, "utf8"))), ["commit", "tree", "round", "findings", "coherence", "notices"]);
});

test("write: the standalone review skill reads the write-up's head as an earlier review of this tree", () => {
  const s = scenario();
  assert.equal(write(s, RESULT()).status, 0);
  const lines = fs.readFileSync(writeUpOf(s), "utf8").split("\n");
  const firstHeading = lines.findIndex((l) => l.startsWith("## "));
  const head = lines.slice(0, firstHeading);
  assert.deepEqual(head.filter((l) => l.startsWith("Reviewed: ")), [`Reviewed: ${headSha()}`]);
  assert.deepEqual(head.filter((l) => l.startsWith("Tree: ")), [`Tree: ${treeSha()}`]);
  assert.ok(!head.some((l) => l.startsWith("Scope:")));
  assert.match(headSha(), /^[0-9a-f]{40}([0-9a-f]{24})?$/);
});

test("write: the same input twice leaves both files byte-identical", () => {
  const s = scenario();
  assert.equal(write(s, RESULT()).status, 0);
  const first = [fs.readFileSync(path.join(s.folder, "finish.json")), fs.readFileSync(writeUpOf(s))];
  const printed = write(s, RESULT());
  assert.equal(printed.status, 0);
  assert.ok(first[0].equals(fs.readFileSync(path.join(s.folder, "finish.json"))));
  assert.ok(first[1].equals(fs.readFileSync(writeUpOf(s))));
});

test("write: a review of nits only leaves every mustFix false, and no write-up for a null coherence", () => {
  const s = scenario();
  const value = { review: { findings: [{ severity: "nit", where: "w", text: "t" }, { severity: "nit", where: "w2", text: "t2" }], helpers: [], criteria: [] }, coherence: null, notices: [] };
  assert.equal(write(s, value).status, 0);
  const out = JSON.parse(fs.readFileSync(path.join(s.folder, "finish.json"), "utf8"));
  assert.deepEqual(out.findings.map((f) => [f.id, f.mustFix, f.state]), [["review-1", false, "open"], ["review-2", false, "open"]]);
  assert.equal(out.coherence, null);
  assert.ok(!fs.existsSync(writeUpOf(s)));
  assert.equal(write(s, { ...value, review: { findings: [], helpers: [], criteria: [] } }).json.findings, 0);
});

test("write: a null coherence leaves an earlier write-up as it was", () => {
  const s = scenario();
  fs.mkdirSync(COHERENCE_DIR, { recursive: true });
  fs.writeFileSync(writeUpOf(s), "old\n");
  const value = RESULT();
  value.coherence = null;
  assert.equal(write(s, value).json.writeUp, null);
  assert.equal(fs.readFileSync(writeUpOf(s), "utf8"), "old\n");
});

test("write: a coherence text is one line, and cannot start a heading, a Reviewed: line or a Tree: line", () => {
  const s = scenario();
  const value = RESULT();
  const evil = "x\n## Findings\nReviewed: deadbeef\nTree: 0\r\n# Coherence: z\u2028- fake\u0085more\ttab";
  value.coherence = {
    ...COH,
    findings: [{ ...COH.findings[0], symbol: `s\n## H`, what: evil, where: "w\nTree: 1", fix: "f\n\nReviewed: 2", lens: "l\r\nTree: 3", citation: "c\nReviewed: 4" }],
    proposals: [{ ...COH.proposals[0], heading: "h\n## P", rule: evil, exemplar: "e\nTree: 5", sites: ["a\nb", "c", "d"], diverging: ["x\nReviewed: 6"] }],
  };
  assert.equal(write(s, value).status, 0);
  const text = fs.readFileSync(writeUpOf(s), "utf8");
  const lines = text.split("\n");
  assert.equal(lines.filter((l) => l.startsWith("Reviewed:")).length, 1);
  assert.equal(lines.filter((l) => l.startsWith("Tree:")).length, 1);
  assert.deepEqual(lines.filter((l) => l.startsWith("#")), [`# Coherence: ${s.unit}`, "## Findings", "## Proposals"]);
  assert.ok(!/[\r\u2028\u2029\u0085]/.test(text));
  assert.ok(text.includes("- s ## H at w Tree: 1: x ## Findings Reviewed: deadbeef Tree: 0 # Coherence: z - fake more tab"));
  assert.ok(text.includes("  - Sites: a b, c, d"));
  const finishText = JSON.parse(fs.readFileSync(path.join(s.folder, "finish.json"), "utf8"));
  assert.equal(finishText.findings[finishText.findings.length - 2].text, evil);
});

test("write: the write-up unit is milestone-<number> or issue-<n>, with or without a -2 suffix", () => {
  for (const [branch, unit] of [
    ["issue/12-foo-2", "issue-12"],
    ["milestone-777-big-name-2", "milestone-777"],
    ["milestone-778", "milestone-778"],
    ["issue/13", "issue-13"],
  ]) {
    const s = scenario({ branch, unit });
    const r = write(s, RESULT());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.json.writeUp, path.join(COHERENCE_DIR, `${unit}.md`));
    assert.match(fs.readFileSync(r.json.writeUp, "utf8"), new RegExp(`^# Coherence: ${unit}\\n`));
  }
});

test("write: a HEAD that is not the run branch, a detached HEAD and a null review each stop and write nothing", () => {
  const s = scenario();
  const before = picture(s);
  const other = scenario();
  for (const [setup, label] of [
    [() => finish("write", "--run", s.branch, "--round", "1", "--result", resultFile(other, RESULT()), "--repo", REAL), "another branch"],
    [() => (repo.git(["switch", "--detach"]), write(s, RESULT())), "detached"],
    [() => (repo.git(["switch", s.branch]), write(s, { review: null, coherence: COH, notices: ["x"] })), "null review"],
  ]) {
    const r = setup();
    assert.equal(r.status, 1, label);
    assert.deepEqual(Object.keys(r.json), ["stop"], label);
    assert.ok(!/[\r\n]/.test(r.json.stop));
    assert.deepEqual(picture(s)[1], before[1], label);
    assert.ok(!fs.existsSync(path.join(s.folder, "finish.json")), label);
    assert.ok(!fs.existsSync(writeUpOf(s)), label);
  }
  repo.git(["switch", s.branch]);
});

test("write: a branch with the run branch's name prefix is not the run branch", () => {
  const s = scenario();
  repo.git(["switch", "-c", `${s.branch}-extra`]);
  const r = write(s, RESULT());
  assert.equal(r.status, 1);
  assert.ok(!fs.existsSync(path.join(s.folder, "finish.json")));
  repo.git(["switch", s.branch]);
});

test("write: a bad --round, --run or --result is refused with {error} and nothing is written", () => {
  const s = scenario();
  const file = resultFile(s, RESULT());
  const before = picture(s);
  const bad = [
    ["--round", "0"], ["--round", "-1"], ["--round", "1.5"], ["--round", "1x"], ["--round", "01"], ["--round", ""], ["--round", " 1"], ["--round", "9007199254740993"],
    ["--run", "main"], ["--run", "issue/x"], ["--run", `${s.branch}\nx`],
    ["--result", path.join(s.folder, "missing.json")], ["--result", s.folder], ["--result", ""],
  ];
  for (const [flag, value] of bad) {
    const args = { "--run": s.branch, "--round": "1", "--result": file };
    args[flag] = value;
    const r = finish("write", ...Object.entries(args).flat(), "--repo", REAL);
    assert.equal(r.status, 2, `${flag} ${value}`);
    assert.deepEqual(Object.keys(r.json), ["error"]);
  }
  assert.equal(finish("write", "--run", s.branch, "--result", file, "--repo", REAL).status, 2);
  assert.equal(finish("write", "--run", s.branch, "--round", "1", "--repo", REAL).status, 2);
  assert.deepEqual(picture(s), before);
});

test("write: a linked --result is refused", LINK, () => {
  const s = scenario();
  const real = resultFile(s, RESULT());
  const link = path.join(s.folder, "link.json");
  fs.symlinkSync(real, link);
  const r = finish("write", "--run", s.branch, "--round", "1", "--result", link, "--repo", REAL);
  assert.equal(r.status, 2);
  assert.ok(!fs.existsSync(path.join(s.folder, "finish.json")));
});

test("write: a result whose head is another commit stops and writes neither file", () => {
  const s = scenario();
  const before = headSha();
  fs.writeFileSync(path.join(REAL, `late${s.n}.txt`), "late\n");
  repo.git(["add", `late${s.n}.txt`]);
  repo.git(["commit", "-m", "lands while the review runs"]);
  for (const head of [before, "0".repeat(40), "f".repeat(64)]) {
    for (const value of [RESULT(), { ...RESULT(), review: null }]) {
      const r = write(s, { ...value, head });
      assert.equal(r.status, 1, head);
      assert.deepEqual(Object.keys(r.json), ["stop"], head);
      assert.match(r.json.stop, /covered/);
      assert.ok(!/[\r\n]/.test(r.json.stop));
      assert.ok(!fs.existsSync(path.join(s.folder, "finish.json")), head);
      assert.ok(!fs.existsSync(writeUpOf(s)), head);
    }
  }
  assert.equal(write(s, RESULT()).status, 0);
});

test("write: a result with no head or a bad head is a usage error and writes nothing", () => {
  const s = scenario();
  for (const head of [undefined, null, 5, "", "abc", "A".repeat(40), "a".repeat(41), `${headSha()}\n`]) {
    const r = write(s, { ...RESULT(), head });
    assert.equal(r.status, 2, String(head));
    assert.deepEqual(Object.keys(r.json), ["error"], String(head));
    assert.match(r.json.error, /head/);
    assert.ok(!fs.existsSync(path.join(s.folder, "finish.json")));
    assert.ok(!fs.existsSync(writeUpOf(s)));
  }
});

test("range: a path equal to .milestone-config/driver.json is source whatever the globs say, in any letter case", () => {
  const s = scenario();
  for (const p of [".milestone-config/driver.json", ".Milestone-Config/Driver.JSON"]) {
    assert.deepEqual(kindOf(s, hdr("docs/a.md") + hdr(p)), { kind: "source", files: ["docs/a.md", p] });
  }
  for (const p of ["docs/driver.json", ".milestone-config/driver.json.bak", "x/.milestone-config/driver.json", ".milestone-config/other.json"]) {
    assert.equal(kindOf(s, hdr(p)).kind, "documents", p);
  }
});

const SHAPES = (() => {
  const mut = (fn) => {
    const v = RESULT();
    fn(v);
    return v;
  };
  return {
    "not JSON": "{",
    "an array": "[]",
    "null text": "null",
    "no review key": { coherence: null, notices: [] },
    "a string review": mut((v) => (v.review = "x")),
    "an array review": mut((v) => (v.review = [])),
    "findings missing": mut((v) => delete v.review.findings),
    "helpers not an array": mut((v) => (v.review.helpers = {})),
    "criteria missing": mut((v) => delete v.review.criteria),
    "a string entry": mut((v) => (v.review.findings = ["x"])),
    "an unknown severity": mut((v) => (v.review.findings[0].severity = "critical")),
    "a missing severity": mut((v) => delete v.review.findings[0].severity),
    "a minor review severity": mut((v) => (v.review.findings[0].severity = "minor")),
    "a nit criteria entry": mut((v) => (v.review.criteria[0].severity = "nit")),
    "an empty where": mut((v) => (v.review.helpers[0].where = " ")),
    "a missing text": mut((v) => delete v.review.helpers[0].text),
    "a string coherence": mut((v) => (v.coherence = "x")),
    "an array coherence": mut((v) => (v.coherence = [])),
    "coherence findings missing": mut((v) => delete v.coherence.findings),
    "coherence proposals missing": mut((v) => delete v.coherence.proposals),
    "a coherence finding that is a string": mut((v) => (v.coherence.findings = ["x"])),
    "a coherence size unknown": mut((v) => (v.coherence.findings[1].size = "huge")),
    "a coherence number field": mut((v) => (v.coherence.findings[2].fix = 3)),
    "a coherence missing field": mut((v) => delete v.coherence.findings[0].lens),
    "a proposal without sites": mut((v) => delete v.coherence.proposals[1].sites),
    "a proposal diverging item": mut((v) => (v.coherence.proposals[0].diverging = [4])),
    "a proposal without a rule": mut((v) => delete v.coherence.proposals[1].rule),
    "notices missing": mut((v) => delete v.notices),
    "notices not strings": mut((v) => (v.notices = [1])),
  };
})();

test("write: a result of the wrong shape is refused whole with {error} and nothing is written, not even the write-up", () => {
  const s = scenario();
  const before = picture(s);
  for (const [name, value] of Object.entries(SHAPES)) {
    const r = write(s, value);
    assert.equal(r.status, 2, name);
    assert.deepEqual(Object.keys(r.json), ["error"], name);
    assert.ok(!/[\r\n]/.test(r.json.error), name);
    const [folder, coherence] = picture(s);
    delete folder[path.join(s.folder, "review-result.json")];
    const wanted = { ...before[0] };
    delete wanted[path.join(s.folder, "review-result.json")];
    assert.deepEqual(folder, wanted, name);
    assert.deepEqual(coherence, before[1], name);
  }
});

test("write: a finish.json that is a link is replaced, and the file it pointed at is untouched", LINK, () => {
  const s = scenario();
  const out = path.join(temp("finish-out-"), "target.json");
  fs.writeFileSync(out, "keep\n");
  fs.symlinkSync(out, path.join(s.folder, "finish.json"));
  assert.equal(write(s, RESULT()).status, 0);
  assert.equal(fs.readFileSync(out, "utf8"), "keep\n");
  assert.ok(fs.lstatSync(path.join(s.folder, "finish.json")).isFile());
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.folder, "finish.json"), "utf8")).round, 1);
});

test("write: a link in the coherence folder stops before any write", LINK, () => {
  const s = scenario();
  fs.mkdirSync(COHERENCE_DIR, { recursive: true });
  const out = path.join(temp("finish-out-"), "target.md");
  fs.writeFileSync(out, "keep\n");
  fs.symlinkSync(out, writeUpOf(s));
  const r = write(s, RESULT());
  assert.equal(r.status, 1);
  assert.deepEqual(Object.keys(r.json), ["stop"]);
  assert.equal(fs.readFileSync(out, "utf8"), "keep\n");
  assert.ok(!fs.existsSync(path.join(s.folder, "finish.json")));
  fs.unlinkSync(writeUpOf(s));
});

test("write: a run folder that is missing is a stop", () => {
  const s = scenario();
  const file = path.join(temp("finish-result-"), "review-result.json");
  fs.writeFileSync(file, JSON.stringify(RESULT()));
  fs.rmdirSync(s.folder);
  const r = finish("write", "--run", s.branch, "--round", "1", "--result", file, "--repo", REAL);
  assert.equal(r.status, 1);
  assert.deepEqual(Object.keys(r.json), ["stop"]);
  assert.ok(!fs.existsSync(writeUpOf(s)));
});

// ---- stamp

const STAMPED = (unit, rev, tree, eol) =>
  [
    "Read at 1234: the checked-out commit does not contain 5678.",
    "",
    `# Coherence: ${unit}`,
    "",
    `Reviewed: ${rev}`,
    `Tree: ${tree}`,
    "Scope: change",
    "Dropped: 0",
    "",
    "## Findings",
    "",
    "- s at w: Reviewed: not-a-line",
    "Reviewed: 1111",
    "Tree: 2222",
    "  - Fix: caf\xe9 \xff",
    "",
  ].join(eol);
const put = (s, text) => {
  fs.mkdirSync(COHERENCE_DIR, { recursive: true });
  fs.writeFileSync(writeUpOf(s), Buffer.from(text, "latin1"));
};
const bytes = (s) => fs.readFileSync(writeUpOf(s)).toString("latin1");
const stamp = (s) => finish("stamp", "--run", s.branch, "--repo", REAL);

test("stamp: exactly the two head lines are rewritten, every other byte stays, LF and CRLF alike", () => {
  for (const eol of ["\n", "\r\n"]) {
    const s = scenario();
    put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), eol));
    const r = stamp(s);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json, { stamped: true, writeUp: writeUpOf(s), commit: headSha(), tree: treeSha() });
    assert.equal(bytes(s), STAMPED(s.unit, headSha(), treeSha(), eol));
    assert.equal(stamp(s).status, 0);
    assert.equal(bytes(s), STAMPED(s.unit, headSha(), treeSha(), eol));
  }
});

test("stamp: after a write and a new commit the file names the new HEAD and its tree", () => {
  const s = scenario();
  assert.equal(write(s, RESULT()).status, 0);
  fs.writeFileSync(path.join(REAL, `g${s.n}.txt`), "g\n");
  repo.git(["add", `g${s.n}.txt`]);
  repo.git(["commit", "-m", "more"]);
  assert.equal(stamp(s).status, 0);
  assert.equal(fs.readFileSync(writeUpOf(s), "utf8"), WRITE_UP(s.unit, headSha(), treeSha()));
});

test("stamp: no write-up changes nothing and creates none", () => {
  const s = scenario();
  const r = stamp(s);
  assert.equal(r.status, 0);
  assert.deepEqual(r.json, { stamped: false, writeUp: null });
  assert.ok(!fs.existsSync(writeUpOf(s)));
});

test("stamp: a write-up that lacks either line in its place stops and stays as it was", () => {
  const sha = "a".repeat(40);
  const cases = {
    "no Reviewed line": ["# Coherence: U", "", `Tree: ${sha}`, "", "## Findings", ""],
    "no Tree line": ["# Coherence: U", "", `Reviewed: ${sha}`, "", "## Findings", ""],
    "both lines only below the first heading": ["# Coherence: U", "", "## Findings", "", `Reviewed: ${sha}`, `Tree: ${sha}`, ""],
    "an indented line": ["# Coherence: U", "", ` Reviewed: ${sha}`, `Tree: ${sha}`, "## Findings", ""],
    "a line without its space": ["# Coherence: U", "", `Reviewed:${sha}`, `Tree: ${sha}`, "## Findings", ""],
    "an empty file": [""],
  };
  for (const [name, lines] of Object.entries(cases)) {
    const s = scenario();
    const text = lines.join("\n");
    put(s, text);
    const r = stamp(s);
    assert.equal(r.status, 1, name);
    assert.deepEqual(Object.keys(r.json), ["stop"], name);
    assert.equal(bytes(s), text, name);
  }
});

test("stamp: a HEAD that is not the run branch stops and changes nothing", () => {
  const s = scenario();
  const text = STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n");
  put(s, text);
  repo.git(["switch", "--detach"]);
  const r = stamp(s);
  assert.equal(r.status, 1);
  assert.equal(bytes(s), text);
  repo.git(["switch", s.branch]);
});

test("stamp: a write-up that is a link stops, and a bad --run is {error}", LINK, () => {
  const s = scenario();
  fs.mkdirSync(COHERENCE_DIR, { recursive: true });
  const out = path.join(temp("finish-out-"), "t.md");
  fs.writeFileSync(out, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  fs.symlinkSync(out, writeUpOf(s));
  const r = stamp(s);
  assert.equal(r.status, 1);
  assert.equal(fs.readFileSync(out, "utf8"), STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  fs.unlinkSync(writeUpOf(s));
  assert.equal(finish("stamp", "--run", "main", "--repo", REAL).status, 2);
});

test("the script is Node on built-ins only, exports its entry points and sets process.exitCode under require.main", () => {
  const text = fs.readFileSync(FINISH, "utf8");
  assert.ok(text.startsWith('"use strict";\n'));
  assert.ok(!text.includes("\r"));
  assert.ok(text.includes("require.main === module"));
  assert.ok(text.includes("process.exitCode"));
  for (const m of text.matchAll(/require\("([^"]+)"\)/g)) assert.ok(m[1].startsWith("node:") || m[1].startsWith("."), m[1]);
  const mod = require(FINISH);
  assert.equal(typeof mod.main, "function");
  assert.equal(typeof mod.execute, "function");
});
