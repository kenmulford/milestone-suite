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
const PROFILE = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**", "*.js"], testDestinations: { Tablet: { cmd: "node -v" } } };
fs.mkdirSync(path.join(REAL, ".milestone-config"), { recursive: true });
fs.writeFileSync(path.join(REAL, ".milestone-config", "driver.json"), JSON.stringify(PROFILE));
// The run branch log is read as origin/<integrationBranch>..<run branch>.
repo.git(["update-ref", "refs/remotes/origin/main", "main"]);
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

test("write: a hand-check criteria entry is recorded open with mustFix false, and an important one keeps mustFix true", () => {
  const s = scenario();
  const hand = { severity: "hand-check", where: "/x/issue-1.md (a device check)", text: "A person checks it on a device" };
  const unmet = { severity: "important", where: "/x/issue-1.md (a toggle)", text: "unmet" };
  const value = { review: { findings: [], helpers: [], criteria: [hand, unmet] }, coherence: null, notices: [] };
  const r = write(s, value);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(fs.readFileSync(path.join(s.folder, "finish.json"), "utf8"));
  assert.deepEqual(out.findings, [
    finding("criteria-1", "criteria", "hand-check", hand.where, hand.text, false),
    finding("criteria-2", "criteria", "important", unmet.where, unmet.text, true),
  ]);
  assert.equal(r.json.mustFix, 1);
  const only = write(s, { ...value, review: { findings: [], helpers: [], criteria: [hand] } });
  assert.equal(only.status, 0, only.stdout + only.stderr);
  assert.deepEqual([only.json.findings, only.json.mustFix], [1, 0]);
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
    "a pre_existing criteria entry": mut((v) => (v.review.criteria[0].severity = "pre_existing")),
    "a criteria entry with no severity": mut((v) => delete v.review.criteria[0].severity),
    "a hand-check findings entry": mut((v) => (v.review.findings[0].severity = "hand-check")),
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
  // A write-up is stamped only when finish.json records a coherence run.
  if (!fs.existsSync(finishPath(s))) putFinish(s, FILE([], { coherence: { findings: [], proposals: [] } }));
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

test("stamp: a finish.json that is not JSON or not the known shape is a stop that names the file, and the write-up stays", () => {
  const sha = "a".repeat(40);
  const writeUp = `# Coherence: U\n\nReviewed: ${sha}\nTree: ${sha}\n\n## Findings\n\nNone.\n`;
  const known = { commit: sha, tree: sha, round: 1, findings: [], coherence: { findings: [], proposals: [] }, notices: [] };
  const cases = { "not JSON": "{ nope", "an array": "[]", "wrong keys": JSON.stringify({ commit: sha }), "an extra key": JSON.stringify({ ...known, extra: 1 }) };
  for (const [name, finish] of Object.entries(cases)) {
    const s = scenario();
    put(s, writeUp);
    putFinish(s, finish);
    const r = stamp(s);
    assert.equal(r.status, 1, name);
    assert.deepEqual(Object.keys(r.json), ["stop"], name);
    assert.match(r.json.stop, /^finish\.json is /, name);
    assert.equal(bytes(s), writeUp, name);
  }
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

// ---- update

const FIND = (id, extra = {}) => ({ id, source: "review", severity: "important", where: "src/a.js", text: `text of ${id}`, mustFix: true, state: "open", ...extra });
const FILE = (findings, extra = {}) => ({ commit: "a".repeat(40), tree: "b".repeat(40), round: 1, findings, coherence: null, notices: ["n"], ...extra });
const finishPath = (s) => path.join(s.folder, "finish.json");
const putFinish = (s, file) => fs.writeFileSync(finishPath(s), typeof file === "string" ? file : `${JSON.stringify(file, null, 2)}\n`);
const finishText = (s) => fs.readFileSync(finishPath(s), "utf8");
const inFile = (name, value) => {
  const file = path.join(temp("finish-in-"), name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const update = (s, answers, introduced, round = 2, extra = []) =>
  finish("update", "--run", s.branch, "--round", String(round), "--answers", inFile("answers.json", answers), "--introduced", inFile("introduced.json", introduced), "--repo", REAL, ...extra);

function stops(s, answers, introduced, pattern, round = 2) {
  const before = picture(s);
  const r = update(s, answers, introduced, round);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(Object.keys(r.json), ["stop"]);
  assert.match(r.json.stop, pattern);
  assert.ok(!/[\r\n]/.test(r.json.stop));
  assert.deepEqual(picture(s), before);
}

test("update: sets each answered state, appends each introduced entry, moves round, commit and tree, and stamps the write-up", () => {
  const s = scenario();
  const coherence = { findings: [], proposals: [] };
  putFinish(s, FILE([FIND("review-1"), FIND("criteria-1", { source: "criteria" }), FIND("coherence-1", { severity: "drift-small", mustFix: false })], { coherence }));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  const r = update(s, [{ id: "review-1", state: "fixed" }, { id: "criteria-1", state: "open" }, { id: "gate-unit", state: "fixed" }], [{ where: "src/new.js:4", text: "a new bug" }, { where: "src/new.js:9", text: "another" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.json, { commit: headSha(), tree: treeSha(), round: 2, finish: finishPath(s), writeUp: writeUpOf(s), answered: 3 - 1, introduced: 2 });
  const want = {
    commit: headSha(),
    tree: treeSha(),
    round: 2,
    findings: [
      FIND("review-1", { state: "fixed" }),
      FIND("criteria-1", { source: "criteria" }),
      FIND("coherence-1", { severity: "drift-small", mustFix: false }),
      FIND("verify-2-1", { where: "src/new.js:4", text: "a new bug" }),
      FIND("verify-2-2", { where: "src/new.js:9", text: "another" }),
    ],
    coherence,
    notices: ["n"],
  };
  assert.equal(finishText(s), `${JSON.stringify(want, null, 2)}\n`);
  assert.equal(bytes(s), STAMPED(s.unit, headSha(), treeSha(), "\n"));
});

const conflictCommit = (id, n = 12) => repo.git(["commit", "--allow-empty", "-m", `fix: round\n\nConflict: ${id} (#${n} "the criterion words")`]);

test("update: a decision answer is written as the state decision, keeps mustFix, and a finish.json that holds one is read again", () => {
  const s = scenario();
  conflictCommit("review-1");
  putFinish(s, FILE([FIND("review-1"), FIND("review-2")]));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  const r = update(s, [{ id: "review-1", state: "decision" }, { id: "review-2", state: "fixed" }], []);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.answered, 2);
  const want = { ...FILE([FIND("review-1", { state: "decision" }), FIND("review-2", { state: "fixed" })]), commit: headSha(), tree: treeSha(), round: 2 };
  assert.equal(finishText(s), `${JSON.stringify(want, null, 2)}\n`);
  const again = update(s, [{ id: "review-2", state: "open" }], [], 3);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(JSON.parse(finishText(s)).findings.map((f) => f.state), ["decision", "open"]);
});

test("update: a decision answer whose id has no Conflict: line in the run branch log is written open, and a line of another id or another run branch does not count", () => {
  const s = scenario();
  conflictCommit("review-2");
  const other = scenario();
  conflictCommit("review-1");
  repo.git(["switch", s.branch]);
  putFinish(s, FILE([FIND("review-1"), FIND("review-2"), FIND("review-3")]));
  const r = update(s, [{ id: "review-1", state: "decision" }, { id: "review-2", state: "decision" }, { id: "review-3", state: "fixed" }], []);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.answered, 3);
  assert.deepEqual(JSON.parse(finishText(s)).findings.map((f) => [f.id, f.state, f.mustFix]), [["review-1", "open", true], ["review-2", "decision", true], ["review-3", "fixed", true]]);
  assert.ok(other.branch !== s.branch);
});

test("update: a Conflict: line written before the fix round, by an earlier commit of the run branch, counts", () => {
  const s = scenario();
  conflictCommit("review-1", 3);
  fs.writeFileSync(path.join(REAL, `g${s.n}.txt`), "g\n");
  repo.git(["add", `g${s.n}.txt`]);
  repo.git(["commit", "-m", "later"]);
  putFinish(s, FILE([FIND("review-1")]));
  assert.equal(update(s, [{ id: "review-1", state: "decision" }], []).status, 0);
  assert.equal(JSON.parse(finishText(s)).findings[0].state, "decision");
});

test("update: a second run on one input leaves both files byte-identical, and an empty answer and introduced list only moves the head", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")]));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\r\n"));
  const answers = [{ id: "review-1", state: "fixed" }];
  const introduced = [{ where: "w", text: "t" }];
  const first = update(s, answers, introduced);
  assert.equal(first.status, 0, first.stdout);
  const after = picture(s);
  const second = update(s, answers, introduced);
  assert.equal(second.stdout, first.stdout);
  assert.deepEqual(picture(s), after);

  const e = scenario();
  const file = FILE([FIND("review-1")]);
  putFinish(e, file);
  assert.equal(update(e, [], [], 1).status, 0);
  assert.equal(finishText(e), `${JSON.stringify({ ...file, commit: headSha(), tree: treeSha() }, null, 2)}\n`);
});

test("update: an introduced entry already held with the same where and text is set open with mustFix true unless an answer names it, and one with other text stops", () => {
  const s = scenario();
  const held = FIND("verify-2-1", { where: "w", text: "t", state: "fixed", mustFix: false });
  putFinish(s, FILE([FIND("review-1"), held], { round: 2 }));
  const introduced = [{ where: "w", text: "t" }, { where: "w2", text: "t2" }];
  const r = update(s, [], introduced);
  assert.equal(r.status, 0, r.stdout);
  const written = JSON.parse(finishText(s));
  assert.deepEqual(written.findings, [FIND("review-1"), { ...held, state: "open", mustFix: true }, FIND("verify-2-2", { where: "w2", text: "t2" })]);
  const after = picture(s);
  const text = finishText(s);
  assert.equal(update(s, [], introduced).status, 0);
  assert.equal(finishText(s), text);
  assert.deepEqual(picture(s), after);

  const named = scenario();
  putFinish(named, FILE([FIND("review-1"), held], { round: 2 }));
  assert.equal(update(named, [{ id: "verify-2-1", state: "fixed" }], [{ where: "w", text: "t" }]).status, 0);
  assert.deepEqual(JSON.parse(finishText(named)).findings, [FIND("review-1"), held]);
  stops(s, [], [{ where: "w", text: "other" }], /verify-2-1 with other text/);
  stops(s, [], [{ where: "other", text: "t" }], /verify-2-1 with other text/);
});

test("update: a round equal to the file's is allowed and a lower one stops as stale, writing nothing", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")], { round: 3 }));
  stops(s, [{ id: "review-1", state: "fixed" }], [], /stale/, 2);
  assert.equal(update(s, [{ id: "review-1", state: "fixed" }], [], 3).status, 0);
  assert.equal(JSON.parse(finishText(s)).round, 3);
  assert.equal(update(s, [], [], 4).status, 0);
  assert.equal(JSON.parse(finishText(s)).round, 4);
});

test("update: no write-up is no error and none is created", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")]));
  const r = update(s, [{ id: "review-1", state: "fixed" }], []);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.json.writeUp, null);
  assert.ok(!fs.existsSync(writeUpOf(s)));
  assert.equal(JSON.parse(finishText(s)).findings[0].state, "fixed");
});

test("update: an id that is not in finish.json, an unknown state, two answers of one id and a malformed answer each stop and write nothing", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1"), FIND("review-2")]));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  stops(s, [{ id: "review-9", state: "fixed" }], [], /review-9, which finish.json does not hold/);
  stops(s, [{ id: "review-1", state: "fixed" }, { id: "review-9", state: "fixed" }], [], /review-9/);
  stops(s, [{ id: "review-1", state: "done" }], [], /unknown state/);
  stops(s, [{ id: "review-1" }], [], /unknown state/);
  stops(s, [{ id: "review-1", state: "fixed" }, { id: "review-2", state: "fixed" }, { id: "review-1", state: "open" }], [], /two answers for review-1/);
  stops(s, [{ id: "", state: "fixed" }], [], /needs an id/);
  stops(s, [{ state: "fixed" }], [], /needs an id/);
  stops(s, [null], [], /needs an id/);
  stops(s, { id: "review-1", state: "fixed" }, [], /JSON array/);
  stops(s, [{ id: "gate-unit", state: "nope" }], [], /unknown state/);
});

test("update: a gate answer names no finding and is skipped, even twice and even when finish.json holds no such id", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")]));
  const r = update(s, [{ id: "gate-unit", state: "fixed" }, { id: "gate-unit", state: "open" }, { id: "gate-e2e", state: "fixed" }], []);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.json.answered, 0);
  assert.deepEqual(JSON.parse(finishText(s)).findings, [FIND("review-1")]);
});

test("update: a merge- answer is skipped after its shape check and not counted, and any other unknown id still stops", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1"), FIND("review-2")]));
  const r = update(s, [{ id: "review-1", state: "fixed" }, { id: "merge-1", state: "open" }, { id: "merge-1", state: "fixed" }, { id: "gate-unit", state: "fixed" }], []);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.json.answered, 1);
  assert.deepEqual(JSON.parse(finishText(s)).findings, [FIND("review-1", { state: "fixed" }), FIND("review-2")]);
  for (const id of ["merger-1", "Merge-1", "xmerge-1", "merge1", "mergE-1", "merge", "review-9"]) {
    stops(s, [{ id, state: "fixed" }], [], /which finish.json does not hold/);
  }
  stops(s, [{ id: "merge-1", state: "done" }], [], /unknown state/);
  stops(s, [{ id: "merge-1" }], [], /unknown state/);
  stops(s, [{ id: "merge-2", state: "fixed" }, { id: "review-9", state: "fixed" }], [], /review-9/);
});

test("update: a ci- answer is skipped after its shape check and not counted, like a gate- or merge- one", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1"), FIND("review-2")]));
  const r = update(s, [{ id: "review-1", state: "fixed" }, { id: "ci-12", state: "open" }, { id: "ci-12", state: "fixed" }], []);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.json.answered, 1);
  assert.deepEqual(JSON.parse(finishText(s)).findings, [FIND("review-1", { state: "fixed" }), FIND("review-2")]);
  stops(s, [{ id: "ci-12", state: "done" }], [], /unknown state/);
  stops(s, [{ id: "ci-12" }], [], /unknown state/);
  stops(s, [{ id: "xci-12", state: "fixed" }], [], /which finish.json does not hold/);
});

test("update: a finding of finish.json whose id starts with gate-, merge- or ci- is a stop, never skipped silently", () => {
  for (const id of ["gate-unit", "merge-1", "gate-", "merge-x", "ci-12", "ci-"]) {
    const s = scenario();
    putFinish(s, FILE([FIND("review-1"), FIND(id)]));
    put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
    stops(s, [{ id: "review-1", state: "fixed" }], [], /reserved prefix/);
    stops(s, [{ id, state: "fixed" }], [], /reserved prefix/);
  }
  const s = scenario();
  putFinish(s, FILE([FIND("review-1"), FIND("merger-1"), FIND("gateway")]));
  assert.equal(update(s, [{ id: "merger-1", state: "fixed" }], []).status, 0);
});

test("update: an introduced entry without text or where, or of the wrong type, stops and writes nothing", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")]));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  for (const bad of [[{ where: "w" }], [{ text: "t" }], [{ where: "w", text: " \n " }], [{ where: "", text: "t" }], [{ where: "w", text: 4 }], [null], ["x"], [{ where: "w", text: "t" }, {}], { where: "w", text: "t" }]) {
    stops(s, [{ id: "review-1", state: "fixed" }], bad, /--introduced/);
  }
});

test("update: a finish.json that is not the known shape stops and writes nothing", () => {
  const good = FILE([FIND("review-1")]);
  const cases = {
    "a missing key": (() => { const f = { ...good }; delete f.notices; return f; })(),
    "an extra key": { ...good, extra: 1 },
    "a bad commit": { ...good, commit: "abc" },
    "a round of 0": { ...good, round: 0 },
    "a round as text": { ...good, round: "1" },
    "findings as an object": { ...good, findings: {} },
    "a finding with an unknown state": { ...good, findings: [FIND("review-1", { state: "done" })] },
    "a finding without mustFix": { ...good, findings: [(() => { const f = FIND("review-1"); delete f.mustFix; return f; })()] },
    "a finding with an extra key": { ...good, findings: [FIND("review-1", { extra: true })] },
    "a finding with a numeric id": { ...good, findings: [FIND(1)] },
    "a repeated id": { ...good, findings: [FIND("review-1"), FIND("review-1")] },
    "a coherence that is a string": { ...good, coherence: "x" },
    "notices that are not strings": { ...good, notices: [1] },
    "an array": [],
    "null": null,
  };
  for (const [name, file] of Object.entries(cases)) {
    const s = scenario();
    putFinish(s, file);
    put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
    stops(s, [{ id: "review-1", state: "fixed" }], [], /known shape/);
    assert.ok(true, name);
  }
  const s = scenario();
  putFinish(s, "not json");
  stops(s, [], [], /finish.json is not JSON/);
  putFinish(s, "");
  stops(s, [], [], /finish.json is not JSON/);
  fs.unlinkSync(finishPath(s));
  stops(s, [], [], /finish.json is missing/);
});

test("update: a missing or non-JSON input file stops, a missing flag is {error}, and nothing is written", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")]));
  const good = inFile("ok.json", "[]");
  const before = picture(s);
  const missing = path.join(temp("finish-none-"), "none.json");
  const stop = (answers, introduced) => finish("update", "--run", s.branch, "--round", "2", "--answers", answers, "--introduced", introduced, "--repo", REAL);
  for (const [a, i] of [[missing, good], [good, missing], [inFile("x.json", "{"), good], [good, inFile("y.json", "")]]) {
    const r = stop(a, i);
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(Object.keys(r.json), ["stop"]);
  }
  const usage = [
    ["update", "--run", s.branch, "--round", "2", "--introduced", good, "--repo", REAL],
    ["update", "--run", s.branch, "--round", "2", "--answers", good, "--repo", REAL],
    ["update", "--run", s.branch, "--answers", good, "--introduced", good, "--repo", REAL],
    ["update", "--run", s.branch, "--round", "0", "--answers", good, "--introduced", good, "--repo", REAL],
    ["update", "--run", s.branch, "--round", "1.5", "--answers", good, "--introduced", good, "--repo", REAL],
    ["update", "--run", "main", "--round", "2", "--answers", good, "--introduced", good, "--repo", REAL],
    ["update", "--run", s.branch, "--round", "2", "--answers", good, "--introduced", good, "--repo", REAL, "--bogus", "1"],
  ];
  for (const argv of usage) {
    const r = finish(...argv);
    assert.equal(r.status, 2, argv.join(" "));
    assert.deepEqual(Object.keys(r.json), ["error"]);
  }
  assert.deepEqual(picture(s), before);
});

test("update: a HEAD that is not the run branch, or a detached one, stops and writes neither file", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")]));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  repo.git(["switch", "--detach"]);
  stops(s, [{ id: "review-1", state: "fixed" }], [{ where: "w", text: "t" }], /detached/);
  repo.git(["switch", "-c", `${s.branch}-2`]);
  stops(s, [{ id: "review-1", state: "fixed" }], [], /HEAD is not the run branch/);
  repo.git(["switch", s.branch]);
  assert.equal(update(s, [{ id: "review-1", state: "fixed" }], []).status, 0);
});

test("update: finish.json and the write-up move together: a write-up that cannot be stamped leaves finish.json as it was", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1")], { coherence: { findings: [], proposals: [] } }));
  put(s, "# Coherence: U\n\n## Findings\n");
  stops(s, [{ id: "review-1", state: "fixed" }], [], /Reviewed: or Tree: line/);
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  fs.unlinkSync(writeUpOf(s));
  fs.mkdirSync(writeUpOf(s));
  stops(s, [{ id: "review-1", state: "fixed" }], [], /write-up/);
});

test("update: a finish.json, an input file or a write-up that is a link stops", LINK, () => {
  const s = scenario();
  const real = path.join(temp("finish-link-"), "finish.json");
  fs.writeFileSync(real, `${JSON.stringify(FILE([FIND("review-1")]), null, 2)}\n`);
  fs.symlinkSync(real, finishPath(s));
  stops(s, [{ id: "review-1", state: "fixed" }], [], /not a regular file/);
  fs.unlinkSync(finishPath(s));
  putFinish(s, FILE([FIND("review-1")], { coherence: { findings: [], proposals: [] } }));
  const target = inFile("t.json", "[]");
  const link = path.join(temp("finish-link-"), "a.json");
  fs.symlinkSync(target, link);
  const r = finish("update", "--run", s.branch, "--round", "2", "--answers", link, "--introduced", target, "--repo", REAL);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.json.stop, /--answers/);
  const out = path.join(temp("finish-link-"), "t.md");
  fs.writeFileSync(out, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  fs.mkdirSync(COHERENCE_DIR, { recursive: true });
  fs.symlinkSync(out, writeUpOf(s));
  stops(s, [{ id: "review-1", state: "fixed" }], [], /must not be a link/);
  fs.unlinkSync(writeUpOf(s));
});

test("update: a run folder that is missing is a stop", () => {
  const s = scenario();
  fs.rmSync(s.folder, { recursive: true });
  const r = update(s, [], []);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.json.stop, /run folder/);
});

// ---- update --record

const issueAt = (s, n = 12, tail = "") => `${path.join(s.folder, `issue-${n}.md`)}${tail}`;
const OLD_WORDS = "old words of the criterion";
// A finding about a criterion whose opening words were OLD_WORDS, in an issue file whose criterion now reads differently.
const heldAt = (s, n = 12, anchor = OLD_WORDS) => issueAt(s, n, ` (${anchor})`);
const issueBody = (s, n = 12, text = `# #${n} t\n\n## Acceptance criteria\n- [ ] the new words of the criterion\n`) => fs.writeFileSync(issueAt(s, n), text);
const restatedAt = (s) => path.join(s.folder, "restated.json");
const record = (s, answers, round = 1, extra = []) =>
  finish("update", "--record", "--run", s.branch, "--round", String(round), "--answers", inFile("answers.json", answers), "--repo", REAL, ...extra);

function recordStops(s, answers, pattern, round = 1, extra = []) {
  const before = picture(s);
  const r = record(s, answers, round, extra);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(Object.keys(r.json), ["stop"]);
  assert.match(r.json.stop, pattern);
  assert.ok(!/[\r\n]/.test(r.json.stop));
  assert.deepEqual(picture(s), before);
}

test("update --record: a fixed answer on an issue-file finding sets it fixed and leaves commit, tree, round, coherence, notices, every other finding and the write-up as they were", () => {
  const s = scenario();
  const coherence = { findings: [], proposals: [] };
  const file = FILE([FIND("review-1", { where: heldAt(s, 12, "AC 3 words") }), FIND("criteria-1", { source: "criteria", where: heldAt(s) }), FIND("review-2")], { coherence });
  issueBody(s);
  putFinish(s, file);
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  const written = bytes(s);
  const r = record(s, [{ id: "review-1", state: "fixed" }, { id: "criteria-1", state: "fixed" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.json, { commit: file.commit, tree: file.tree, round: 1, finish: finishPath(s), writeUp: null, answered: 2, introduced: 0 });
  const want = { ...file, findings: [{ ...file.findings[0], state: "fixed" }, { ...file.findings[1], state: "fixed" }, file.findings[2]] };
  assert.equal(finishText(s), `${JSON.stringify(want, null, 2)}\n`);
  assert.equal(bytes(s), written);

  const again = picture(s);
  const second = record(s, [{ id: "review-1", state: "fixed" }, { id: "criteria-1", state: "fixed" }]);
  assert.equal(second.stdout, r.stdout);
  assert.deepEqual(picture(s), again);
});

test("update --record: commit and tree stay those of finish.json, because no git HEAD is read, even after a later commit or on another branch", () => {
  const s = scenario();
  issueBody(s);
  putFinish(s, FILE([FIND("review-1", { where: heldAt(s) })]));
  fs.writeFileSync(path.join(REAL, `later${s.n}.txt`), "later\n");
  repo.git(["add", `later${s.n}.txt`]);
  repo.git(["commit", "-m", "later"]);
  repo.git(["switch", "--detach"]);
  const r = record(s, [{ id: "review-1", state: "fixed" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.commit, "a".repeat(40));
  assert.equal(r.json.tree, "b".repeat(40));
  assert.notEqual(r.json.commit, headSha());
  repo.git(["switch", s.branch]);
});

test("update --record: an open answer sets a decision finding open whatever its where and changes no other key", () => {
  const s = scenario();
  const file = FILE([FIND("review-1", { state: "decision", mustFix: false }), FIND("review-2", { state: "decision", where: issueAt(s) }), FIND("review-3", { state: "decision" })]);
  putFinish(s, file);
  const r = record(s, [{ id: "review-1", state: "open" }, { id: "review-2", state: "open" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.answered, 2);
  const want = { ...file, findings: [{ ...file.findings[0], state: "open" }, { ...file.findings[1], state: "open" }, file.findings[2]] };
  assert.equal(finishText(s), `${JSON.stringify(want, null, 2)}\n`);
});

test("update --record: an empty answers array leaves finish.json byte-identical and answers 0", () => {
  const s = scenario();
  putFinish(s, JSON.stringify(FILE([FIND("review-1")])));
  const before = picture(s);
  const r = record(s, []);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.answered, 0);
  assert.equal(r.json.introduced, 0);
  assert.deepEqual(picture(s), before);
});

test("update --record: it is a bare flag in any place, and a value, a second one, or a flag that is not update's is a usage error that writes nothing", () => {
  const s = scenario();
  issueBody(s);
  putFinish(s, FILE([FIND("review-1", { where: heldAt(s) })]));
  const answers = inFile("answers.json", [{ id: "review-1", state: "fixed" }]);
  const base = ["--run", s.branch, "--round", "1", "--answers", answers, "--repo", REAL];
  const before = picture(s);
  for (const bad of [
    ["update", "--record=1", ...base],
    ["update", "--record=", ...base],
    ["update", "--record", ...base, "--record"],
    ["update", "--record", "--record", ...base],
    ["update", "--record", ...base, "--record=x"],
    ["range", "--record", "--run", s.branch, "--repo", REAL],
    ["write", "--record", "--run", s.branch, "--round", "1", "--result", answers, "--repo", REAL],
    ["stamp", "--record", "--run", s.branch, "--repo", REAL],
  ]) {
    const r = finish(...bad);
    assert.equal(r.status, 2, bad.join(" "));
    assert.deepEqual(Object.keys(r.json), ["error"], bad.join(" "));
    assert.ok(!/[\r\n]/.test(r.json.error));
  }
  assert.match(finish("range", "--record", "--run", s.branch, "--repo", REAL).json.error, /unknown argument/);
  assert.deepEqual(picture(s), before);
  for (const argv of [
    ["update", ...base, "--record"],
    ["update", "--run", s.branch, "--record", "--round", "1", "--answers", answers, "--repo", REAL],
  ]) {
    const r = finish(...argv);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  assert.equal(JSON.parse(finishText(s)).findings[0].state, "fixed");
});

test("update --record: a fixed answer for a finding whose where is not an issue-<n>.md file of the run folder, followed by a space or the end, is a stop", () => {
  const s = scenario();
  const other = path.join(REAL, ".milestone-config", ".runtime", "driver", "milestone-1-other", "issue-12.md");
  const wheres = [
    "src/a.js",
    "src/a.js:4",
    other,
    path.join(s.folder, "finish.json"),
    path.join(s.folder, "sub", "issue-12.md"),
    issueAt(s, 12, ":3"),
    issueAt(s, 12, ".bak"),
    issueAt(s, 12, "x"),
    issueAt(s, 12, "\n"),
    path.join(s.folder, "issue-0.md"),
    path.join(s.folder, "issue-012.md"),
    path.join(s.folder, "issue-x.md"),
    path.join(s.folder, "issue-.md"),
    `x${issueAt(s)}`,
    `issue-12.md`,
  ];
  putFinish(s, FILE(wheres.map((where, i) => FIND(`review-${i + 1}`, { where }))));
  wheres.forEach((_, i) => recordStops(s, [{ id: `review-${i + 1}`, state: "fixed" }], /issue file/));
});

test("update --record: a fixed answer closes a finding only when the opening words of its criterion are gone from the issue file", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1", { where: heldAt(s) }), FIND("review-2", { where: heldAt(s, 12, "AC 4 stays") })]));
  issueBody(s, 12, "# #12 t\n\n## Acceptance criteria\n- [ ] AC 4 stays, and a typo is fixed\n- [ ] the new words\n");
  recordStops(s, [{ id: "review-2", state: "fixed" }], /review-2, whose criterion still opens with "AC 4 stays" in issue-12\.md/);
  recordStops(s, [{ id: "review-1", state: "fixed" }, { id: "review-2", state: "fixed" }], /review-2/);
  assert.equal(record(s, [{ id: "review-1", state: "fixed" }]).status, 0);
  assert.deepEqual(JSON.parse(finishText(s)).findings.map((f) => f.state), ["fixed", "open"]);
});

test("update --record: a where with no words after the issue file, a missing issue file and the heading of the criteria section close nothing", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1", { where: issueAt(s) }), FIND("review-2", { where: issueAt(s, 13, ` (${OLD_WORDS})`) }), FIND("review-3", { where: heldAt(s, 12, "## Acceptance criteria") }), FIND("review-4", { where: issueAt(s, 12, " ()") })]));
  issueBody(s);
  recordStops(s, [{ id: "review-1", state: "fixed" }], /review-1, whose where names no criterion after the issue file/);
  recordStops(s, [{ id: "review-2", state: "fixed" }], /review-2, whose issue-13\.md is missing/);
  recordStops(s, [{ id: "review-3", state: "fixed" }], /review-3, a finding about a Cause: line or a destination run/);
  recordStops(s, [{ id: "review-4", state: "fixed" }], /review-4, whose where names no criterion after the issue file/);
});

test("update --record: a finding that names a destination of the profile is never closed, and one that names no destination and a criterion that is gone is", () => {
  const s = scenario();
  issueBody(s);
  putFinish(s, FILE([
    FIND("criteria-1", { source: "criteria", where: heldAt(s), text: "The criterion names Tablet and no run of it passed" }),
    FIND("criteria-2", { source: "criteria", where: heldAt(s), text: "The criterion needs a Cause: line in the commit" }),
    FIND("criteria-3", { source: "criteria", where: heldAt(s), text: "The criterion names a table and the branch lacks it" }),
  ]));
  recordStops(s, [{ id: "criteria-1", state: "fixed" }], /criteria-1, a finding about a Cause: line or a destination run/);
  recordStops(s, [{ id: "criteria-2", state: "fixed" }], /criteria-2, a finding about a Cause: line or a destination run/);
  assert.equal(record(s, [{ id: "criteria-3", state: "fixed" }]).status, 0);
  assert.deepEqual(JSON.parse(finishText(s)).findings.map((f) => f.state), ["open", "open", "fixed"]);
});

test("update --record: restated.json is removed after the answers are written, also for an empty answers array, and stays when the call stops", () => {
  const s = scenario();
  issueBody(s);
  putFinish(s, FILE([FIND("review-1", { where: heldAt(s) }), FIND("review-2")]));
  fs.writeFileSync(restatedAt(s), "[12]\n");
  recordStops(s, [{ id: "review-2", state: "fixed" }], /issue file/);
  assert.equal(fs.readFileSync(restatedAt(s), "utf8"), "[12]\n");
  assert.equal(record(s, [{ id: "review-1", state: "fixed" }]).status, 0);
  assert.ok(!fs.existsSync(restatedAt(s)));
  fs.writeFileSync(restatedAt(s), "[12]\n");
  assert.equal(record(s, []).status, 0);
  assert.ok(!fs.existsSync(restatedAt(s)));
  assert.equal(record(s, []).status, 0);
});

test("update --record: an open answer for a finding that is not in state decision is a stop, so a second run of one open answer stops", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1", { state: "decision" }), FIND("review-2"), FIND("review-3", { state: "fixed" })]));
  recordStops(s, [{ id: "review-2", state: "open" }], /decision/);
  recordStops(s, [{ id: "review-3", state: "open" }], /decision/);
  assert.equal(record(s, [{ id: "review-1", state: "open" }]).status, 0);
  recordStops(s, [{ id: "review-1", state: "open" }], /decision/);
});

test("update --record: a decision answer, a gate-, merge- or ci- id, an unknown id and two answers for one id are each a stop", () => {
  const s = scenario();
  putFinish(s, FILE([FIND("review-1", { where: issueAt(s) }), FIND("review-2", { state: "decision" })]));
  recordStops(s, [{ id: "review-1", state: "decision" }], /fixed or open/);
  for (const id of ["gate-unit", "merge-1", "ci-12"]) {
    recordStops(s, [{ id, state: "fixed" }], /gate-, merge- or ci-/);
    recordStops(s, [{ id, state: "open" }], /gate-, merge- or ci-/);
  }
  recordStops(s, [{ id: "review-9", state: "fixed" }], /review-9, which finish.json does not hold/);
  recordStops(s, [{ id: "review-1", state: "fixed" }, { id: "review-1", state: "fixed" }], /two answers for review-1/);
  recordStops(s, [{ id: "review-2", state: "open" }, { id: "review-2", state: "open" }], /two answers for review-2/);
  recordStops(s, [{ id: "review-1", state: "done" }], /unknown state/);
  recordStops(s, [{ id: "", state: "fixed" }], /needs an id/);
  recordStops(s, { id: "review-1", state: "fixed" }, /JSON array/);
});

test("update --record: --introduced given is a stop before any input file is read, and a --round other than that of finish.json is a stop", () => {
  const s = scenario();
  issueBody(s);
  putFinish(s, FILE([FIND("review-1", { where: heldAt(s) })], { round: 3 }));
  const answers = [{ id: "review-1", state: "fixed" }];
  recordStops(s, answers, /--introduced cannot be given with --record/, 3, ["--introduced", inFile("introduced.json", [])]);
  const before = picture(s);
  const missing = path.join(temp("finish-none-"), "none.json");
  const r = finish("update", "--record", "--run", s.branch, "--round", "3", "--answers", inFile("a.json", answers), "--introduced", missing, "--repo", REAL);
  assert.equal(r.status, 1);
  assert.match(r.json.stop, /--introduced cannot be given with --record/);
  assert.deepEqual(picture(s), before);
  recordStops(s, answers, /round/, 4);
  recordStops(s, answers, /round/, 2);
  recordStops(s, answers, /round/, 1);
  assert.equal(record(s, answers, 3).status, 0);
});

test("update --record: one bad answer in a list leaves finish.json and the write-up unchanged", () => {
  const s = scenario();
  issueBody(s);
  putFinish(s, FILE([FIND("review-1", { where: heldAt(s) }), FIND("review-2"), FIND("review-3", { state: "decision" })], { coherence: { findings: [], proposals: [] } }));
  put(s, STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n"));
  recordStops(s, [{ id: "review-1", state: "fixed" }, { id: "review-3", state: "open" }, { id: "review-2", state: "fixed" }], /issue file/);
  recordStops(s, [{ id: "review-1", state: "fixed" }, { id: "review-2", state: "open" }], /decision/);
  recordStops(s, [{ id: "review-3", state: "open" }, { id: "review-9", state: "fixed" }], /review-9/);
});

test("update --record: a finish.json that is missing, not JSON or not the known shape, and a run folder that is missing, each stop", () => {
  const s = scenario();
  putFinish(s, "not json");
  recordStops(s, [], /finish.json is not JSON/);
  putFinish(s, { ...FILE([FIND("review-1")]), extra: 1 });
  recordStops(s, [], /known shape/);
  fs.unlinkSync(finishPath(s));
  recordStops(s, [], /finish.json is missing/);
  fs.rmSync(s.folder, { recursive: true });
  const r = record(s, []);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.json.stop, /run folder/);
});

test("update --record: a finish.json that is a link stops", LINK, () => {
  const s = scenario();
  const real = path.join(temp("finish-link-"), "finish.json");
  fs.writeFileSync(real, `${JSON.stringify(FILE([FIND("review-1", { where: issueAt(s) })]), null, 2)}\n`);
  fs.symlinkSync(real, finishPath(s));
  recordStops(s, [{ id: "review-1", state: "fixed" }], /not a regular file/);
});

test("update --record: the usage comment lists it with its flags and COMMANDS.update names record", () => {
  const text = fs.readFileSync(FINISH, "utf8");
  const head = text.slice(0, text.indexOf('const fs = require("node:fs")'));
  assert.match(head, /update --record --run <branch> --round <k> --answers <file> --repo <dir>/);
  assert.match(text, /update: \[[^\]]*"record"[^\]]*\]/);
});

// ---- light

const OPTIONS = { light: true, until: "merge", keepOpen: false, reason: "a small change" };
const optionsPath = (s) => path.join(s.folder, "options.json");
const putOptions = (s, value = OPTIONS) => fs.writeFileSync(optionsPath(s), typeof value === "string" ? value : JSON.stringify(value));
const light = (s, extra = []) => finish("light", "--run", s.branch, "--repo", REAL, ...extra);
const LIGHT_FILE = () => ({ commit: headSha(), tree: treeSha(), round: 1, findings: [], coherence: null, notices: ["Light run: a small change. No triage, code review or full test suite ran."] });

function lightStops(s, pattern, label) {
  const before = picture(s);
  const r = light(s);
  assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
  assert.deepEqual(Object.keys(r.json), ["stop"], label);
  assert.match(r.json.stop, pattern, label);
  assert.ok(!/[\r\n]/.test(r.json.stop), label);
  assert.deepEqual(picture(s), before, label);
}

test("light: finish.json holds exactly the expected bytes and the line printed names it", () => {
  const s = scenario();
  putOptions(s);
  const r = light(s);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stderr, "");
  const want = { commit: headSha(), tree: treeSha(), round: 1, finish: finishPath(s), writeUp: null, findings: 0, mustFix: 0 };
  assert.equal(r.stdout, `${JSON.stringify(want)}\n`);
  assert.equal(finishText(s), `${JSON.stringify(LIGHT_FILE(), null, 2)}\n`);
  assert.ok(!fs.existsSync(writeUpOf(s)));
});

test("light: it replaces an earlier finish.json and leaves an earlier write-up as it was", () => {
  const s = scenario();
  putOptions(s);
  putFinish(s, FILE([FIND("review-1", { state: "fixed" })], { round: 3, coherence: { findings: [], proposals: [] } }));
  const text = STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n");
  put(s, text);
  const r = light(s);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.writeUp, null);
  assert.equal(finishText(s), `${JSON.stringify(LIGHT_FILE(), null, 2)}\n`);
  assert.equal(bytes(s), text);
});

test("light: an earlier finish.json with an open must-fix or a decision finding stops and writes nothing, and any other finding is replaced", () => {
  const s = scenario();
  putOptions(s);
  assert.equal(light(s).status, 0);
  const u = update(s, [{ id: "gate-unit", state: "fixed" }], [{ where: "src/a.js:1", text: "a new bug" }]);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  lightStops(s, /verify-2-1.*without --light/, "a must-fix finding of the verify review");

  putFinish(s, FILE([FIND("review-1", { state: "fixed" }), FIND("verify-2-1", { state: "decision" })], { round: 2 }));
  lightStops(s, /verify-2-1.*without --light/, "a decision finding");

  putFinish(s, FILE([FIND("review-1", { state: "fixed" }), FIND("helpers-1", { severity: "minor", mustFix: false })], { round: 2 }));
  const r = light(s);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(finishText(s), `${JSON.stringify(LIGHT_FILE(), null, 2)}\n`);
});

test("light: update then records a fix round in that finish.json, and stamp stamps nothing", () => {
  const s = scenario();
  putOptions(s);
  assert.equal(light(s).status, 0);
  const u = update(s, [{ id: "gate-unit", state: "fixed" }], [{ where: "src/a.js:1", text: "a new bug" }]);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const file = JSON.parse(finishText(s));
  assert.equal(file.round, 2);
  assert.deepEqual(file.findings, [FIND("verify-2-1", { where: "src/a.js:1", text: "a new bug" })]);
  assert.deepEqual(file.notices, LIGHT_FILE().notices);
  const r = stamp(s);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.json, { stamped: false, writeUp: null });
});

test("light: an options.json that is missing, not JSON, not light or with no reason text stops and writes nothing", () => {
  const cases = {
    missing: () => {},
    "a folder at its name": (s) => fs.mkdirSync(optionsPath(s)),
    "not JSON": (s) => putOptions(s, "{ nope"),
    "not an object": (s) => putOptions(s, "true"),
    "light false": (s) => putOptions(s, { ...OPTIONS, light: false }),
    "light as a string": (s) => putOptions(s, { ...OPTIONS, light: "true" }),
    "no reason": (s) => putOptions(s, { light: true }),
    "a null reason": (s) => putOptions(s, { ...OPTIONS, reason: null }),
    "a blank reason": (s) => putOptions(s, { ...OPTIONS, reason: " \n " }),
    "a reason that is no string": (s) => putOptions(s, { ...OPTIONS, reason: 7 }),
  };
  for (const [name, make] of Object.entries(cases)) {
    const s = scenario();
    make(s);
    lightStops(s, /options\.json/, name);
  }
});

test("light: an options.json that is a link stops and writes nothing", LINK, () => {
  const s = scenario();
  const out = path.join(temp("finish-out-"), "options.json");
  fs.writeFileSync(out, JSON.stringify(OPTIONS));
  fs.symlinkSync(out, optionsPath(s));
  lightStops(s, /options\.json/, "a link");
});

test("light: a missing run folder, a detached HEAD and a HEAD that is not the run branch stop and write nothing", () => {
  const s = scenario();
  fs.rmSync(s.folder, { recursive: true });
  lightStops(s, /run folder/, "no run folder");
  assert.ok(!fs.existsSync(s.folder));

  const t = scenario();
  putOptions(t);
  repo.git(["switch", "--detach"]);
  lightStops(t, /detached/, "detached");
  repo.git(["switch", "-c", `${t.branch}-other`]);
  lightStops(t, /not the run branch/, "another branch");
  repo.git(["switch", t.branch]);
});

test("light: a missing or bad --run and a flag other than --run and --repo are {error} with exit 2", () => {
  const s = scenario();
  putOptions(s);
  const before = picture(s);
  for (const [argv, pattern] of [
    [["light", "--repo", REAL], /--run must be a run branch name/],
    [["light", "--run", "main", "--repo", REAL], /--run must be a run branch name/],
    [["light", "--run", "--repo", REAL], /--run needs a value/],
    [["light", "--run", s.branch, "--repo", REAL, "--round", "1"], /unknown argument --round/],
    [["light", "--run", s.branch, "--repo", REAL, "--result", "x.json"], /unknown argument --result/],
    [["light", "--run", s.branch, "--repo", REAL, "--record"], /unknown argument --record/],
  ]) {
    const r = finish(...argv);
    assert.equal(r.status, 2, JSON.stringify(argv));
    assert.deepEqual(Object.keys(r.json), ["error"], JSON.stringify(argv));
    assert.match(r.json.error, pattern, JSON.stringify(argv));
  }
  assert.deepEqual(picture(s), before);
});

test("light: the usage comment lists it with its flags", () => {
  const text = fs.readFileSync(FINISH, "utf8");
  assert.match(text.slice(0, text.indexOf('const fs = require("node:fs")')), /light --run <branch> --repo <dir>/);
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

test("stamp and update leave a write-up as it was when finish.json records no coherence run", () => {
  const s = scenario();
  const text = STAMPED(s.unit, "a".repeat(40), "b".repeat(40), "\n");
  putFinish(s, FILE([FIND("review-1")]));
  fs.mkdirSync(COHERENCE_DIR, { recursive: true });
  fs.writeFileSync(writeUpOf(s), text);
  const r = stamp(s);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.json, { stamped: false, writeUp: null });
  assert.equal(fs.readFileSync(writeUpOf(s), "utf8"), text);
  const u = update(s, [{ id: "review-1", state: "fixed" }], []);
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.equal(u.json.writeUp, null);
  assert.equal(JSON.parse(finishText(s)).findings[0].state, "fixed");
  assert.equal(fs.readFileSync(writeUpOf(s), "utf8"), text);
});
