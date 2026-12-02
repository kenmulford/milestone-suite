"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  cleanEnv,
  commitFile,
  repoPool,
} = require("../../../tests/helpers/repo.js");
const { skillLines } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { scaffold } = require("./fixtures/live-check/scaffold.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const SECOND_RUN = path.join(__dirname, "fixtures", "live-check", "second-run");

const tmp = tempPool();
const makeRepo = repoPool();

const skill = skillLines(SKILL_FILE, {
  parts: { Route: "route.md", Propose: "propose.md" },
});
const { only, stepText } = skill;
const skillText = skill.text;

const L = {
  branch: () =>
    only((s) => s === 'git -C "<root>" branch --show-current', "branch"),
  tree: () =>
    only(
      (s) => s.includes('rev-parse --verify --quiet "<sha>^{tree}"'),
      "tree",
    ),
  ref: () =>
    only(
      (s) => s.includes('rev-parse --verify --quiet "<ref>^{commit}"'),
      "ref",
    ),
  runtime: () => only((s) => s.startsWith("node "), "runtime folder"),
  ancestorSha: () =>
    only(
      (s) =>
        s === 'git -C "<root>" merge-base --is-ancestor "<recorded>" "<sha>"',
      "ancestor of sha",
    ),
  ancestorBase: () =>
    only(
      (s) =>
        s === 'git -C "<root>" merge-base --is-ancestor "<recorded>" "<base>"',
      "ancestor of base",
    ),
  merges: () =>
    only(
      (s) =>
        s ===
        'git -C "<root>" rev-list --merges --max-count=1 "<recorded>..<sha>"',
      "merges in the newer commits",
    ),
  quiet: () =>
    only(
      (s) =>
        s.includes("--quiet") && s.includes('"<range>"') && s.includes("diff"),
      "quiet",
    ),
  write: () =>
    only((s) => s.includes("--output=") && s.includes('"<range>"'), "write"),
  milestone: () =>
    only((s) => s.startsWith("^milestone-"), "milestone pattern"),
  issue: () => only((s) => s.startsWith("^issue/"), "issue pattern"),
  hex: () => only((s) => s.startsWith("^[0-9a-f]{40}"), "sha pattern"),
};

function run(repo, line, values = {}) {
  return skill.runLine(
    line,
    { root: repo.root, ...values },
    { cwd: repo.root, env: repo.env },
  );
}

let shared;
// main holds src/a.js at m1, and feat adds src/b.js at c1 and src/c.js at c2.
function history() {
  const repo = makeRepo();
  const m1 = commitFile(repo, "src/a.js", "a1\n");
  repo.git(["checkout", "-b", "feat"]);
  const c1 = commitFile(repo, "src/b.js", "b1\n");
  const c2 = commitFile(repo, "src/c.js", "c1\n");
  return { repo, m1, c1, c2 };
}

// The tests that read it move no ref, so they share one.
const sharedHistory = () => (shared ??= history());

const A = "a".repeat(40);
const C = "c".repeat(64);

test("a recorded commit that is an ancestor narrows on exit 1 of the base line and stays full on exit 0, in the step's words", () => {
  assert.ok(
    skill
      .stepText("Unit and lookup")
      .includes(
        "Exit 1 narrows and any other exit stops with the failed-command line.",
      ),
  );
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
  assert.ok(
    step.includes("`milestone-<number>`") && step.includes("`issue-<n>`"),
  );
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
  assert.deepEqual(
    [run(repo, L.branch()).status, run(repo, L.branch()).stdout.trim()],
    [0, "feat"],
  );
  repo.git(["checkout", "--detach", c2]);
  const out = run(repo, L.branch());
  assert.deepEqual([out.status, out.stdout], [0, ""]);
});

test("the tree line prints the tree of the commit and exits 1 for a commit that is not there", () => {
  const { repo, c2 } = sharedHistory();
  const out = run(repo, L.tree(), { sha: c2 });
  assert.deepEqual(
    [out.status, out.stdout.trim()],
    [0, repo.git(["rev-parse", `${c2}^{tree}`]).trim()],
  );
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
});

test("the lookup reads a line only above the first heading, a sha only as 40 or 64 lowercase hex, and a missing scope as change", () => {
  const step = stepText("Unit and lookup");
  for (const words of [
    "Read `<folder>/<unit>.md` with the Read tool.",
    "`Reviewed:`, `Tree:` and `Scope:` count only when they stand at the start of a line above the first `## ` heading",
    "A recorded sha that does not match the pattern of the Resolve the scope step counts as a missing line",
    "A file with no `Scope:` line counts as scope `change`",
  ]) {
    assert.ok(step.includes(words), words);
  }
  const hex = new RegExp(L.hex());
  for (const ok of [A, C]) assert.ok(hex.test(ok), ok);
  for (const bad of [
    "a".repeat(39),
    "a".repeat(41),
    "a".repeat(63),
    "A".repeat(40),
    `${A}\n`,
    "-x",
    `${A} `,
    "g".repeat(40),
  ]) {
    assert.ok(!hex.test(bad), JSON.stringify(bad));
  }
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
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  for (const words of [
    "Exit 1 or 128 reviews the full scope",
    "Any other exit stops with the failed-command line",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(
    step.indexOf(L.ancestorSha()) >
      step.indexOf("`<scope>` is `change` and the line below exits 0"),
  );
  for (const words of [
    "narrow, unless the line after it prints a sha",
    "A printed sha reviews the full scope",
    "a merge brings other changes into the diff and they are not this change's drift",
    "A nonzero exit stops with the failed-command line",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(step.indexOf(L.merges()) > step.indexOf(L.ancestorSha()));
  assert.ok(step.indexOf(L.merges()) < step.indexOf(L.ancestorBase()));
});

test("the merge line prints a sha when the newer commits hold a merge and nothing when they are linear", () => {
  const repo = makeRepo();
  commitFile(repo, "src/a.js", "a1\n");
  repo.git(["checkout", "-b", "feat"]);
  const recorded = commitFile(repo, "src/b.js", "b1\n");
  const linear = commitFile(repo, "src/c.js", "c1\n");
  const quiet = run(repo, L.merges(), { recorded, sha: linear });
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.equal(quiet.stdout, "");

  repo.git(["checkout", "main"]);
  commitFile(repo, "src/m.js", "m1\n");
  repo.git(["checkout", "feat"]);
  repo.git(["merge", "--no-ff", "--no-edit", "main"]);
  const merged = repo.git(["rev-parse", "HEAD"]).trim();
  const found = run(repo, L.merges(), { recorded, sha: merged });
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout.trim(), merged);
  assert.notEqual(
    run(repo, L.merges(), { recorded: "0".repeat(40), sha: merged }).status,
    0,
  );
});

test("a pull request from a fork is pr-<n> whatever its branch is named, and the rule stands above the driver-branch bullet", () => {
  const step = stepText("Unit and lookup");
  const fork =
    "A pull request whose `isCrossRepository` is `true` is `pr-<n>`, because anyone can name a fork's branch";
  assert.ok(step.includes(fork));
  assert.ok(step.indexOf(fork) < step.indexOf(L.milestone()));
  assert.ok(
    stepText("Resolve the scope").includes(
      "headRefOid,isCrossRepository,mergeCommit",
    ),
  );
});

test("the ancestor lines exit 0 for an ancestor, 1 for a commit that is not and 128 for no commit of the clone", () => {
  const { repo, c1, c2 } = sharedHistory();
  const none = "0".repeat(40);
  const sha = (recorded, to) =>
    run(repo, L.ancestorSha(), { recorded, sha: to }).status;
  const base = (recorded, to) =>
    run(repo, L.ancestorBase(), { recorded, base: to }).status;
  assert.deepEqual([sha(c1, c2), sha(c2, c1), sha(none, c2)], [0, 1, 128]);
  assert.deepEqual(
    [base(c1, "main"), base(c2, "main"), base(none, "main")],
    [1, 1, 128],
  );
});

test("narrowing diffs only the newer commits, and a recorded commit already on the base keeps the full range", () => {
  const { repo, m1, c1, c2 } = sharedHistory();
  const folder = run(repo, L.runtime()).stdout.trim();
  const diff = (range) => {
    const values = { folder, range };
    assert.equal(run(repo, L.quiet(), values).status, 1);
    assert.equal(run(repo, L.write(), values).status, 0);
    return fs.readFileSync(path.join(folder, "range.diff"), "utf8");
  };
  const step = stepText("Unit and lookup");
  assert.ok(
    step.includes("`<recorded>..<sha>`") &&
      step.includes("`<base>` as `<recorded>`"),
  );
  assert.ok(
    step.includes(
      "unless the line below exits 0, where the full scope is already narrower than the recorded commit",
    ),
  );

  assert.equal(run(repo, L.ancestorSha(), { recorded: c1, sha: c2 }).status, 0);
  assert.equal(
    run(repo, L.ancestorBase(), { recorded: c1, base: "main" }).status,
    1,
  );
  const narrowed = diff(`${c1}..${c2}`);
  assert.match(narrowed, /src\/c\.js/);
  assert.doesNotMatch(narrowed, /src\/b\.js/);

  assert.equal(run(repo, L.ancestorSha(), { recorded: m1, sha: c2 }).status, 0);
  assert.equal(
    run(repo, L.ancestorBase(), { recorded: m1, base: "main" }).status,
    0,
  );
  const full = diff("main...feat");
  assert.match(full, /src\/b\.js/);
  assert.match(full, /src\/c\.js/);
});

test("the runtime line removes a 31-day-old file, keeps a 1-day-old file and the unit file, and leaves git status empty", () => {
  const repo = makeRepo();
  const folder = run(repo, L.runtime()).stdout.trim();
  assert.equal(
    folder.replaceAll("\\", "/"),
    path
      .join(repo.root, ".milestone-config", ".runtime", "coherence")
      .replaceAll("\\", "/"),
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
  const above = file.split("\n\n## ")[0].split("\n");
  assert.ok(above.includes(`Reviewed: ${sha}`));
  assert.ok(above.includes(`Tree: ${tree}`));
  assert.ok(above.includes("Scope: change"));
});

test("the skill writes no memory, no vault and no comment, and only the write-up and the diff file up to the save", () => {
  const text = skillText();
  const rule =
    "The steps up to the Save step write no memory, no vault and no comment, and no file but `<folder>/range.diff` and `<folder>/<unit>.md`, because the write-up file is the one record of a review. A step after the Save step states its own writes.";
  assert.equal(text.split(rule).length - 1, 1);
  assert.ok(text.indexOf(rule) < text.indexOf("## Loop"));
});

test("the data rule keeps headRefName out of every command and names the tree as a command output", () => {
  const text = skillText();
  assert.equal(text.split("which enters no command").length - 1, 1);
  assert.ok(
    text.includes(
      "`<root>`, `<folder>`, `<sha>`, `<tree>` and `<empty tree>` are outputs of this skill's own commands",
    ),
  );
});
