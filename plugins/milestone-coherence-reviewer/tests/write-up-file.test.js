"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { createRepo, cleanEnv } = require("../../../tests/helpers/repo.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { scaffold } = require("../evals/scaffold.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const TEMPLATE_FILE = path.join(PLUGIN, "skills", "review", "write-up.md");
const SECOND_RUN = path.join(PLUGIN, "evals", "second-run");

const tmp = tempPool();
const repos = [];
test.after(() => repos.forEach((r) => r.dispose()));

const skillText = () => fs.readFileSync(SKILL_FILE, "utf8");
const template = () => fs.readFileSync(TEMPLATE_FILE, "utf8");

// A command or a pattern stands alone on its line as one code span, so the tests read it from there.
const SPAN = /^\s*`([^`]+)`\s*$/;
const spansOf = (text) =>
  text
    .split("\n")
    .map((line) => SPAN.exec(line))
    .filter(Boolean)
    .map((m) => m[1]);

function only(predicate, what, spans = spansOf(skillText())) {
  const found = spans.filter(predicate);
  assert.equal(found.length, 1, `${what}: ${found.length} lines in SKILL.md`);
  return found[0];
}

// The text of one loop step, from its bold name to the next step.
function stepText(name) {
  const loop = skillText().slice(skillText().indexOf("## Loop"));
  const chunk = loop.split(/^(?=\d+\. \*\*)/m).find((c) => c.startsWith(`${/^\d+/.exec(c)?.[0]}. **${name}.**`));
  assert.ok(chunk, `step ${name}`);
  return chunk;
}

const L = {
  branch: () => only((s) => s === 'git -C "<root>" branch --show-current', "branch"),
  tree: () => only((s) => s.includes('rev-parse --verify --quiet "<sha>^{tree}"'), "tree"),
  ref: () => only((s) => s.includes('rev-parse --verify --quiet "<ref>^{commit}"'), "ref"),
  runtime: () => only((s) => s.startsWith("node "), "runtime folder"),
  ancestorSha: () => only((s) => s === 'git -C "<root>" merge-base --is-ancestor "<recorded>" "<sha>"', "ancestor of sha"),
  ancestorBase: () => only((s) => s === 'git -C "<root>" merge-base --is-ancestor "<recorded>" "<base>"', "ancestor of base"),
  quiet: () => only((s) => s.includes("--quiet") && s.includes('"<range>"') && s.includes("diff"), "quiet"),
  write: () => only((s) => s.includes("--output=") && s.includes('"<range>"'), "write"),
  milestone: () => only((s) => s.startsWith("^milestone-"), "milestone pattern"),
  issue: () => only((s) => s.startsWith("^issue/"), "issue pattern"),
  hex: () => only((s) => s.startsWith("^[0-9a-f]{40}"), "sha pattern"),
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

function run(repo, line, values = {}) {
  const all = { root: repo.root, ...values };
  const [cmd, ...args] = tokenize(line.replaceAll("${CLAUDE_PLUGIN_ROOT}", PLUGIN)).map((token) =>
    token.replace(/<([^<>]+)>/g, (whole, name) => {
      assert.ok(name in all, `no value for ${whole} in ${line}`);
      return all[name];
    }),
  );
  const out = spawnSync(cmd === "node" ? process.execPath : cmd, args, {
    cwd: repo.root,
    env: repo.env,
    encoding: "utf8",
  });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

function commit(repo, rel, content) {
  const file = path.join(repo.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  repo.git(["add", rel]);
  repo.git(["commit", "-m", `add ${rel}`]);
  return repo.git(["rev-parse", "HEAD"]).trim();
}

// main holds src/a.js at m1, and feat adds src/b.js at c1 and src/c.js at c2.
function history() {
  const repo = createRepo();
  repos.push(repo);
  const m1 = commit(repo, "src/a.js", "a1\n");
  repo.git(["checkout", "-b", "feat"]);
  const c1 = commit(repo, "src/b.js", "b1\n");
  const c2 = commit(repo, "src/c.js", "c1\n");
  return { repo, m1, c1, c2 };
}

// The lookup's reading rules, taken from the skill text: the hex pattern is read from it and the rest is asserted by its words below.
function lookup(saved, { sha, tree, scope }) {
  if (saved === null) return { kind: "full" };
  const lines = saved.split("\n");
  const end = lines.findIndex((l) => l.startsWith("## "));
  const above = end === -1 ? lines : lines.slice(0, end);
  const value = (key) => {
    const line = above.find((l) => l.startsWith(`${key}: `));
    return line === undefined ? null : line.slice(key.length + 2);
  };
  const hex = new RegExp(L.hex());
  const sha1 = value("Reviewed");
  const tree1 = value("Tree");
  const recorded = sha1 !== null && hex.test(sha1) ? sha1 : null;
  const recordedTree = tree1 !== null && hex.test(tree1) ? tree1 : null;
  const savedScope = value("Scope") ?? "change";
  if (recorded === null || recordedTree === null || savedScope !== scope) return { kind: "full" };
  if (recorded === sha || recordedTree === tree) return { kind: "print" };
  if (scope === "change") return { kind: "ancestor-check", recorded };
  return { kind: "full" };
}

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(64);
const saved = (lines) => `# Coherence: u\n\n${lines.join("\n")}\nDropped: 0\n\n## Checked\n\n- x: y\n`;

test("the loop is fourteen bold-led steps, the lookup before the diff file and the save, the route and the proposal before the print", () => {
  const steps = [...skillText().slice(skillText().indexOf("## Loop")).matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)];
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

test("steps name each other, so a step inserted later renumbers no text, and the print reason is the reader", () => {
  const text = skillText();
  assert.doesNotMatch(text, /\bsteps? [0-9]+\b/i);
  const print = stepText("Print");
  assert.ok(!print.includes("graders"));
  assert.ok(print.includes("because the reader reads plain lines"));
});

test("the driver branch patterns give milestone-<number> and issue-<n>, a suffix included, and no other branch", () => {
  const ms = new RegExp(L.milestone());
  const issue = new RegExp(L.issue());
  const unitOf = (branch) => {
    let m = ms.exec(branch);
    if (m) return `milestone-${m[1]}`;
    m = issue.exec(branch);
    return m ? `issue-${m[1]}` : null;
  };
  const rows = [
    ["milestone-5-rewrite-3-coherence", "milestone-5"],
    ["milestone-12-x-2", "milestone-12"],
    ["milestone-12-x-3", "milestone-12"],
    ["issue/97-write-up-file", "issue-97"],
    ["issue/7-fix-it-3", "issue-7"],
    ["milestone-x-y", null],
    ["milestone-3", null],
    ["milestone-3-", null],
    ["feature/milestone-3-x", null],
    ["issue-12-x", null],
    ["issue/12", null],
    ["issue/x-1", null],
    ["Issue/12-x", null],
    ["origin/issue/12-x", null],
    ["feature/add-thing", null],
  ];
  for (const [branch, unit] of rows) assert.equal(unitOf(branch), unit, branch);
  const step = stepText("Unit and lookup");
  assert.ok(step.includes("`milestone-<number>`") && step.includes("`issue-<n>`"));
});

test("the rest of the unit table is stated by its words", () => {
  const step = stepText("Unit and lookup");
  for (const words of [
    "for no argument or a range, the output of the line below, which is empty on a detached HEAD",
    "for a branch argument, the argument as typed without a leading `refs/heads/`, `refs/remotes/` or `origin/`, each removed at most once in that order",
    "for a pull request, its `headRefName`, which enters no command",
    "for `app`, none",
    "A pull request whose branch is neither is `pr-<n>`",
    "The branch slug is lowercase, one hyphen per run of characters other than letters and digits, trimmed of hyphens, cut at 80, then trimmed of trailing hyphens. Letters and digits are ASCII.",
    "No branch, or a slug that comes out empty, is `app`",
    "`<unit>` is made only of `a-z0-9-`, so it may stand in a path",
    "`<scope>` is `change` for no argument, a branch or a pull request, `app` for `app`, `app <pattern>` with the pattern folded to one line, and the range text as typed for a range",
  ]) {
    assert.ok(step.includes(words), words);
  }
});

test("the branch line prints the current branch and nothing on a detached HEAD", () => {
  const { repo, c2 } = history();
  assert.deepEqual([run(repo, L.branch()).status, run(repo, L.branch()).stdout.trim()], [0, "feat"]);
  repo.git(["checkout", "--detach", c2]);
  const out = run(repo, L.branch());
  assert.deepEqual([out.status, out.stdout], [0, ""]);
});

test("the tree line prints the tree of the commit and exits 1 for a commit that is not there", () => {
  const { repo, c2 } = history();
  const out = run(repo, L.tree(), { sha: c2 });
  assert.deepEqual([out.status, out.stdout.trim()], [0, repo.git(["rev-parse", `${c2}^{tree}`]).trim()]);
  const none = run(repo, L.tree(), { sha: "0".repeat(40) });
  assert.deepEqual([none.status, none.stdout], [1, ""]);
});

test("a squash merge keeps the tree, so the lookup prints the saved file for the new commit", () => {
  const { repo, c2 } = history();
  repo.git(["checkout", "main"]);
  repo.git(["merge", "--squash", "feat"]);
  repo.git(["commit", "-m", "squash feat"]);
  const squash = repo.git(["rev-parse", "HEAD"]).trim();
  assert.notEqual(squash, c2);
  const treeOf = (sha) => run(repo, L.tree(), { sha }).stdout.trim();
  assert.equal(treeOf(squash), treeOf(c2));
  const file = saved([`Reviewed: ${c2}`, `Tree: ${treeOf(c2)}`, "Scope: change"]);
  assert.equal(lookup(file, { sha: squash, tree: treeOf(squash), scope: "change" }).kind, "print");
});

test("the lookup reads a line only above the first heading, a sha only as 40 or 64 lowercase hex, and a missing scope as change", () => {
  const step = stepText("Unit and lookup");
  for (const words of [
    "Read `<folder>/<unit>.md` with the Read tool.",
    "`Reviewed:`, `Tree:` and `Scope:` count only when they stand at the start of a line above the first `## ` heading",
    "A recorded sha that does not match the line below counts as a missing line, because it is file text and is about to enter a command",
    "A file with no `Scope:` line counts as scope `change`, because the driver's file has none",
  ]) {
    assert.ok(step.includes(words), words);
  }
  const hex = new RegExp(L.hex());
  for (const ok of [A, C]) assert.ok(hex.test(ok), ok);
  for (const bad of ["a".repeat(39), "a".repeat(41), "a".repeat(63), "A".repeat(40), `${A}\n`, "-x", `${A} `, "g".repeat(40)]) {
    assert.ok(!hex.test(bad), JSON.stringify(bad));
  }
  const me = { sha: A, tree: B, scope: "change" };
  const kind = (file, run1 = me) => lookup(file, run1).kind;
  assert.equal(kind(null), "full");
  assert.equal(kind(saved([`Reviewed: ${A}`])), "full", "no Tree line");
  assert.equal(kind(saved([`Tree: ${A}`])), "full", "no Reviewed line");
  assert.equal(kind(saved(["Reviewed: " + "A".repeat(40), `Tree: ${B}`])), "full", "upper case is not a sha");
  assert.equal(kind(saved([`Reviewed: ${"a".repeat(39)}`, `Tree: ${B}`])), "full");
  assert.equal(kind(saved([` Reviewed: ${A}`, `Tree: ${B}`])), "full", "an indented line is not a line");
  assert.equal(kind(`# Coherence: u\n\n## Checked\n\nReviewed: ${A}\nTree: ${B}\n`), "full", "below a heading");
  assert.equal(kind(saved([`Reviewed: ${A}`, `Tree: ${B}`])), "print", "no Scope line is change");
  assert.equal(kind(saved([`Reviewed: ${A}`, `Tree: ${C}`, "Scope: change"])), "print", "the sha alone");
  assert.equal(kind(saved([`Reviewed: ${C}`, `Tree: ${B}`, "Scope: change"])), "print", "the tree alone");
  assert.equal(kind(saved([`Reviewed: ${A}`, `Tree: ${B}`, "Scope: app"])), "full", "another scope never prints");
  assert.equal(kind(saved([`Reviewed: ${A}`, `Tree: ${B}`, "Scope: change"]), { sha: A, tree: B, scope: "app" }), "full");
  assert.equal(kind(saved([`Reviewed: ${C}`, `Tree: ${C}`, "Scope: change"])), "ancestor-check");
  assert.equal(kind(saved([`Reviewed: ${C}`, `Tree: ${C}`]), { ...me, scope: "app" }), "full", "no Scope line is not app");
  const app = { ...me, scope: "app" };
  assert.equal(kind(saved([`Reviewed: ${C}`, `Tree: ${C}`, "Scope: app"]), app), "full", "app never narrows");
  const range = { ...me, scope: "main..feat" };
  assert.equal(kind(saved([`Reviewed: ${C}`, `Tree: ${C}`, "Scope: main..feat"]), range), "full", "a range never narrows");
  assert.equal(kind(saved([`Reviewed: ${A}`, `Tree: ${C}`, "Scope: main..feat"]), range), "print", "the same range prints");
});

test("the cases are tried in the stated order, and a repeat run runs no agent, saves nothing and files nothing", () => {
  const step = stepText("Unit and lookup");
  const order = [
    "No file, a missing `Reviewed:` or `Tree:` line, or a scope other than `<scope>` reviews the full scope",
    "`Reviewed:` equals `<sha>` or `Tree:` equals `<tree>`: print the file's text unchanged as the final message, outside any code fence, and end with no agent run, no save and nothing filed",
    "`<scope>` is `change` and the line below exits 0: narrow",
    "Scope `app` or a range reviews the full scope",
  ].map((words) => {
    assert.ok(step.includes(words), words);
    return step.indexOf(words);
  });
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  for (const words of [
    "Exit 1 or 128 reviews the full scope, because 128 means the clone holds no such commit",
    "Any other exit stops with the failed-command line",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(step.indexOf(L.ancestorSha()) > step.indexOf("`<scope>` is `change` and the line below exits 0"));
});

test("the ancestor lines exit 0 for an ancestor, 1 for a commit that is not and 128 for no commit of the clone", () => {
  const { repo, c1, c2 } = history();
  const none = "0".repeat(40);
  const sha = (recorded, to) => run(repo, L.ancestorSha(), { recorded, sha: to }).status;
  const base = (recorded, to) => run(repo, L.ancestorBase(), { recorded, base: to }).status;
  assert.deepEqual([sha(c1, c2), sha(c2, c1), sha(none, c2)], [0, 1, 128]);
  assert.deepEqual([base(c1, "main"), base(c2, "main"), base(none, "main")], [1, 1, 128]);
});

test("narrowing diffs only the newer commits, and a recorded commit already on the base keeps the full range", () => {
  const { repo, m1, c1, c2 } = history();
  const folder = run(repo, L.runtime()).stdout.trim();
  const diff = (range) => {
    const values = { folder, range };
    assert.equal(run(repo, L.quiet(), values).status, 1);
    assert.equal(run(repo, L.write(), values).status, 0);
    return fs.readFileSync(path.join(folder, "range.diff"), "utf8");
  };
  const step = stepText("Unit and lookup");
  assert.ok(step.includes("`<recorded>..<sha>`") && step.includes("`<base>` as `<recorded>`"));
  assert.ok(step.includes("unless the line below exits 0, where the full scope is already narrower than the recorded commit"));

  assert.equal(run(repo, L.ancestorSha(), { recorded: c1, sha: c2 }).status, 0);
  assert.equal(run(repo, L.ancestorBase(), { recorded: c1, base: "main" }).status, 1);
  const narrowed = diff(`${c1}..${c2}`);
  assert.match(narrowed, /src\/c\.js/);
  assert.doesNotMatch(narrowed, /src\/b\.js/);

  assert.equal(run(repo, L.ancestorSha(), { recorded: m1, sha: c2 }).status, 0);
  assert.equal(run(repo, L.ancestorBase(), { recorded: m1, base: "main" }).status, 0);
  const full = diff("main...feat");
  assert.match(full, /src\/b\.js/);
  assert.match(full, /src\/c\.js/);
});

test("the runtime line removes a 31-day-old file, keeps a 1-day-old file and the unit file, and leaves git status empty", () => {
  const repo = createRepo();
  repos.push(repo);
  const folder = run(repo, L.runtime()).stdout.trim();
  assert.equal(
    folder.replaceAll("\\", "/"),
    path.join(repo.root, ".milestone-config", ".runtime", "coherence").replaceAll("\\", "/"),
  );
  const day = 24 * 60 * 60 * 1000;
  const put = (name, ageDays) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, `${name}\n`);
    const when = new Date(Date.now() - ageDays * day);
    fs.utimesSync(file, when, when);
    return file;
  };
  const old = put("issue-1.md", 31);
  const recent = put("issue-2.md", 1);
  const unit = put("feature-add-thing.md", 0);
  const again = run(repo, L.runtime());
  assert.equal(again.status, 0, again.stderr);
  assert.ok(!fs.existsSync(old));
  assert.ok(fs.existsSync(recent));
  assert.ok(fs.existsSync(unit));
  assert.equal(repo.git(["status", "--short"]), "");
});

test("second-run: the scaffold's write-up is the file the lookup prints for the branch's unit", () => {
  const dir = tmp("write-up-file-second-run-");
  assert.equal(scaffold(SECOND_RUN, "Feature/Add_Thing", dir), null);
  const repo = { root: dir, env: cleanEnv() };
  assert.equal(run(repo, L.branch()).stdout.trim(), "Feature/Add_Thing");
  const unit = fs.readFileSync(path.join(SECOND_RUN, "unit"), "utf8").trim();
  const folder = run(repo, L.runtime()).stdout.trim();
  const file = fs.readFileSync(path.join(folder, `${unit}.md`), "utf8");
  const sha = run(repo, L.ref(), { ref: "HEAD" }).stdout.trim();
  const tree = run(repo, L.tree(), { sha }).stdout.trim();
  assert.equal(lookup(file, { sha, tree, scope: "change" }).kind, "print");
  assert.equal(lookup(file, { sha: A, tree: B, scope: "app" }).kind, "full");
  assert.equal(lookup(file, { sha: A, tree: B, scope: "change" }).kind, "ancestor-check");
});

test("the template holds Reviewed, Tree and Scope between the title and Dropped, and one Not filed line per finding", () => {
  const lines = template().split("\n");
  const at = lines.indexOf("# Coherence: <unit>");
  assert.deepEqual(lines.slice(at, at + 7), [
    "# Coherence: <unit>",
    "",
    "Reviewed: <sha>",
    "Tree: <tree>",
    "Scope: <scope>",
    "Dropped: <n>",
    "",
  ]);
  assert.equal(lines.filter((l) => /^(Reviewed|Tree|Scope): /.test(l)).length, 3);
  const filing = lines.indexOf("## Filing");
  assert.deepEqual(lines.slice(filing), ["## Filing", "", "- Not filed: <symbol>: routing has not run", ""]);
});

test("the save writes the filled template with the Write tool before the print, and the print shows what was saved", () => {
  const save = stepText("Save");
  for (const words of [
    "[write-up.md](${CLAUDE_PLUGIN_ROOT}/skills/review/write-up.md)",
    "`<folder>/<unit>.md` with the Write tool, never Edit and never a shell command, because the text holds the agent's words",
    "It overwrites any file there, because one file holds the latest review of the unit",
    "each run of whitespace and line breaks folded to one space, because a field with a line break could open a section of its own",
    "`## Filing` holds one line `- Not filed: <symbol>: routing has not run` per kept finding, or `None.` when there are none, because a run that ends before routing loses none",
    "An empty section holds the one line `None.`",
  ]) {
    assert.ok(save.includes(words), words);
  }
  const print = stepText("Print");
  assert.ok(print.includes("Print the text of `<folder>/<unit>.md` as last written, unchanged, because the saved file and the printed text must never differ"));
  assert.ok(print.includes("outside any code fence"));
  assert.ok(print.includes("a run where every entry was dropped included"));
});

test("the skill writes no memory, no vault and no comment, and only the write-up and the diff file up to the save", () => {
  const text = skillText();
  const rule =
    "The steps up to the Save step write no memory, no vault and no comment, and no file but `<folder>/range.diff` and `<folder>/<unit>.md`, because the write-up file is the one record of a review. A step after the Save step states its own writes.";
  assert.equal(text.split(rule).length - 1, 1);
  assert.ok(text.indexOf(rule) < text.indexOf("## Loop"));
  assert.ok(text.includes("a return the skill repaired or guessed would put invented findings in a write-up"));
  assert.ok(text.includes("ends the run with the line below and nothing else printed or saved"));
});

test("the data rule keeps headRefName out of every command and names the tree as a command output", () => {
  const text = skillText();
  assert.equal(text.split("which enters no command").length - 1, 1);
  assert.ok(text.includes("`<root>`, `<folder>`, `<sha>` and `<empty tree>` are outputs of this skill's own commands, as is `<tree>`"));
});
