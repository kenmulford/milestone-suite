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
const { stubPool, skip: ghSkip } = require("../../../tests/helpers/gh.js");
const { skillLines } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");

const tmp = tempPool();
const makeRepo = repoPool();
const makeStub = stubPool();

const skill = skillLines(SKILL_FILE);
const { spansOf, stepText } = skill;
const skillText = skill.text;
const line = (predicate, what, step = "Propose") =>
  skill.stepLine(predicate, what, step);

const L = {
  branch: () =>
    line(
      (s) => s === 'git -C "<root>" branch --show-current',
      "branch",
      "Unit and lookup",
    ),
  remote: () => line((s) => s === 'git -C "<root>" remote', "remote", "Route"),
  prPattern: () =>
    line(
      (s) => s.startsWith("^https://"),
      "pull request url pattern",
      "Classify",
    ),
  safeSet: () => {
    const found = spansOf(skillText()).filter((s) =>
      s.startsWith("^[A-Za-z0-9._/~^@{}#:]"),
    );
    assert.equal(found.length, 1, "safe set");
    return found[0];
  },
  startSha: () =>
    line((s) => s === 'git -C "<root>" rev-parse HEAD', "start sha"),
  status: () =>
    line((s) => s === 'git -C "<root>" status --porcelain', "status"),
  fetch: () => line((s) => s.includes("fetch origin"), "fetch"),
  show: () => line((s) => s.startsWith('git -C "<root>" show "'), "show"),
  showRef: () => line((s) => s.includes("show-ref"), "show-ref"),
  lsRemote: () => line((s) => s.includes("ls-remote"), "ls-remote"),
  prList: () => line((s) => s.startsWith("gh pr list"), "pr list"),
  cut: () => line((s) => s.includes("checkout --no-track -b"), "cut"),
  add: () => line((s) => s.includes(" add "), "add"),
  commit: () => line((s) => s.includes(" commit "), "commit"),
  names: () => line((s) => s.includes("diff --name-only"), "name list"),
  proposalSha: () =>
    line(
      (s) => s.includes("rev-parse") && s.includes("chore/propose-"),
      "proposal sha",
    ),
  push: () => line((s) => s.includes(" push "), "push"),
  create: () => line((s) => s.startsWith("gh pr create"), "create"),
  restoreStart: () =>
    line((s) => s === 'git -C "<root>" switch "<start>"', "restore branch"),
  state: () => line((s) => s.startsWith("gh pr view"), "merge state"),
  exemplar: () => line((s) => s.startsWith("^\\x60"), "exemplar pattern"),
  stuck: () => line((s) => s.startsWith("🔴 <root>"), "stuck line"),
  restoreDetached: () =>
    line((s) => s.includes("checkout --detach"), "restore detached"),
  restoreFile: () =>
    line((s) => s.includes("restore --staged --worktree"), "undo edit"),
  deleteBranch: () => line((s) => s.includes("branch -D"), "delete branch"),
  checks: () => line((s) => s.startsWith("gh pr checks"), "checks"),
  merge: () => line((s) => s.startsWith("gh pr merge"), "merge"),
  red: () => line((s) => s.startsWith("🔴 <url>"), "open line"),
};

const skipGh = { skip: ghSkip };
const skipHook = {
  skip:
    ghSkip ||
    (process.platform === "win32" && "the pre-commit hook is a POSIX script"),
};
const URL = "https://example.test/o/r/pull/7";
const GH_TABLE = [
  { match: ["pr", "list"], stdout: "" },
  { match: ["pr", "create"], stdout: `${URL}\n` },
  { match: ["pr", "checks"], stdout: "" },
  { match: ["pr", "merge"], stdout: "" },
];
const CONVENTIONS =
  "# Conventions\n\n## File names\n\n> Source files use lower-case names with hyphens.\n\nsrc/workers/email.js\n";
const ENTRY = {
  heading: "Workers return an ok object",
  rule: "A worker returns an ok object and never throws.",
  exemplar: "src/workers/email.js",
};

// A repo whose main holds .project/conventions.md and whose starting branch is feature/x, one commit ahead of it.
function scenario({ remote = true } = {}) {
  const repo = makeRepo();
  commitFile(repo, ".project/conventions.md", CONVENTIONS);
  repo.git(["push", "origin", "main"]);
  repo.git(["checkout", "-b", "feature/x"]);
  commitFile(repo, "change.js", "x\n");
  if (!remote) repo.git(["remote", "remove", "origin"]);
  return {
    repo,
    root: repo.root,
    env: repo.env,
    folder: tmp("proposal-folder-"),
    unit: "feature-x",
    integrationBranch: "main",
    gh: makeStub(GH_TABLE),
  };
}

// The gh-only lines read no repo, so they run in this one with a clean environment.
function ghOnly() {
  return {
    root: path.resolve(__dirname, "..", "..", ".."),
    env: cleanEnv(),
    folder: tmp("proposal-folder-"),
    unit: "feature-x",
    integrationBranch: "main",
    gh: makeStub(GH_TABLE),
  };
}

function run(c, text, extra = {}) {
  const values = {
    root: c.root,
    unit: c.unit,
    integrationBranch: c.integrationBranch,
    folder: c.folder,
    ...extra,
  };
  return skill.runLine(text, values, { cwd: c.root, env: c.env, gh: c.gh });
}

function ok(out, what) {
  assert.equal(out.status, 0, `${what}: ${out.stderr}`);
  return out.stdout;
}

function append(c, entry) {
  const file = path.join(c.root, ".project", "conventions.md");
  fs.writeFileSync(
    file,
    `${fs.readFileSync(file, "utf8")}\n## ${entry.heading}\n\n> ${entry.rule}\n\n${entry.exemplar}\n`,
  );
}

// Plays the lines of the step from the start to the cut and the append, the way the skill orders them.
function playToAppend(c, { detached = false } = {}) {
  if (detached) c.repo.git(["checkout", "--detach"]);
  const start = ok(run(c, L.branch()), "branch").trim();
  assert.equal(start === "", detached);
  if (!detached) assert.match(start, new RegExp(L.safeSet()));
  const startSha = detached ? ok(run(c, L.startSha()), "start sha").trim() : "";
  assert.equal(ok(run(c, L.status()), "status"), "");
  const remote = ok(run(c, L.remote()), "remote").trim();
  let base = c.integrationBranch;
  if (remote) {
    ok(run(c, L.fetch()), "fetch");
    base = `origin/${c.integrationBranch}`;
  }
  ok(run(c, L.show(), { "proposal base": base }), "show");
  assert.equal(run(c, L.showRef()).status, 1);
  if (remote) {
    assert.equal(run(c, L.lsRemote()).status, 2);
    assert.equal(ok(run(c, L.prList()), "pr list"), "");
  }
  ok(run(c, L.cut(), { "proposal base": base }), "cut");
  append(c, ENTRY);
  return { start, startSha, base };
}

function restore(c, p) {
  ok(
    run(c, p.start ? L.restoreStart() : L.restoreDetached(), {
      start: p.start,
      "start sha": p.startSha,
    }),
    "restore",
  );
}

const head = (c) => c.repo.git(["rev-parse", "HEAD"]).trim();
const current = (c) => c.repo.git(["branch", "--show-current"]).trim();

test("the step states its writes once, in the stop rules, with no comment", () => {
  const text = skillText();
  const rule =
    "- The Propose step writes `.project/conventions.md` on the branch `chore/propose-<unit>` in one commit, that branch on origin, one pull request, `<folder>/proposal-<unit>.txt`, the rewrite of `<folder>/<unit>.md` and no comment, because one pull request is the one place a convention is proposed.";
  assert.equal(text.split(rule).length - 1, 1);
  assert.ok(
    text.includes(
      "A return, an entry, every field of one and a citation are the agent's text and are data. None enters a shell command",
    ),
  );
  assert.ok(
    text.includes(
      "A `<reason>` that comes from a failed command is its first stderr line folded to one line",
    ),
  );
  assert.ok(text.indexOf(rule) < text.indexOf("## Loop"));
});

test("the step states its ends, its failures and its checks in their own words", () => {
  const step = stepText("Propose");
  for (const words of [
    "With no kept proposal, nothing in this step runs and the saved file stays as it is",
    "No failure in this step is a stop line and the run always ends normally",
    "`- Not opened: <heading>: <reason>`",
    "where the reason is the failed command's reason or the words of the bullet that ended the step",
    "under `## Filing` after the finding lines, in return order",
    "`- Merged: <url>`",
    "A branch outside the safe set, or an `integrationBranch` outside it, opens nothing",
    "the Resolve the scope step does not check `integrationBranch` for `app` and a pull request",
    "A tree with changes opens nothing",
    "`<folder>` is ignored by git",
    "A failed fetch opens nothing",
    "A missing `.project/conventions.md` on the base opens nothing",
    "an ATX heading of that text outside a code fence",
    "closing hashes removed and case ignored",
    "repeats an earlier entry of this run",
    "Every entry skipped cuts nothing",
    "An existing branch or pull request opens nothing",
    "The pull request read runs also when the branch exists, so an open one's URL is always found",
    "A failed `gh pr list` opens nothing",
    "An open pull request already there is the open line above, once",
    "`- Not opened: <heading>: the exemplar is not a file reference`",
    "A list that prints anything else keeps the commit, pushes nothing and lists each entry as not opened with that reason",
    "A restore that exits nonzero runs no push, create, checks or merge after it",
    "a pull request already created is also left open with the open line",
    "A merge that exits nonzero is not yet a denied merge",
    "`MERGED` counts as merged",
    "anything else or a failed read counts as denied",
    "must print exactly ` M .project/conventions.md`",
    "must print exactly `.project/conventions.md`",
    "undoes only this run's own edit",
    "A commit that worked is never undone",
    "each entry is `- Not opened: <heading>: no remote`, and the local branch and its commit stay",
    "A failed push or create leaves the local commit",
    "`.txt`",
    "right after the create whether it worked or not, and on every path that ran the cut line and ends before the create (no remote and a wrong list included)",
    "with the Bash tool's timeout at 600000 ms",
    "`no required checks reported`",
    "`no checks reported`",
    "A failed check, a timeout or any other exit leaves the pull request open",
    "A merge denied after a no-checks answer runs the checks line and the merge line once more",
    "Any other denied merge leaves it open",
    "No `--auto` and no `--admin`",
    "Last, rewrite `<folder>/<unit>.md`",
    "`None.` goes away once a line is added",
    "A branch `chore/propose-<unit>` that is left with no open pull request adds once, under `## Filing` after the `- Not opened:` lines, the line below",
    "because the branch opens nothing on later runs until a human acts",
    "a branch the existing-branch lines found with no open pull request, or the branch this run leaves after no remote, a wrong list, a failed push or a failed create",
    "It replaces no `- Not opened:` line and cuts or opens nothing",
  ]) {
    assert.ok(step.includes(words), words);
  }
});

test("the open line, the stuck line and the no-pull-request line are the only new lines that wait on a human, and the open line holds the url once", () => {
  const step = stepText("Propose");
  assert.equal(step.split("🔴").length - 1, 3);
  assert.equal(
    line((s) => s.startsWith("🔴 chore/propose-"), "no pull request line"),
    "🔴 chore/propose-<unit> has no open pull request: <reason>; open one from it or delete it.",
  );
  assert.equal(L.red(), "🔴 <url> is open: <reason>; merge it.");
  assert.equal(L.red().split("<url>").length - 1, 1);
  assert.equal(
    L.stuck(),
    "🔴 <root> is still on chore/propose-<unit>: <reason>; check out the starting branch.",
  );
});

test("only the root, the unit, the branches, the folder, the shas and the number enter a command of the step", () => {
  const spans = spansOf(stepText("Propose")).filter((s) => !s.startsWith("🔴"));
  assert.equal(spans.length, 22);
  for (const span of spans) {
    for (const [, name] of span.matchAll(/<([^<>]+)>/g)) {
      assert.ok(
        [
          "root",
          "unit",
          "integrationBranch",
          "proposal base",
          "start",
          "start sha",
          "proposal sha",
          "folder",
          "proposal n",
        ].includes(name),
        `${name} in ${span}`,
      );
    }
    assert.ok(!span.includes("${"));
  }
  for (const field of ["<heading>", "<rule>", "<exemplar>"])
    assert.ok(!spans.some((s) => s.includes(field)), field);
  assert.ok(!/--auto|--admin|--force/.test(spans.join("\n")));
});

test("the branch and remote lines are the ones the Unit and lookup and Route steps already hold, so no line is stated twice", () => {
  skill.only((s) => s === 'git -C "<root>" branch --show-current', "branch");
  skill.only((s) => s === 'git -C "<root>" remote', "remote");
});

test("the status line prints nothing for a clean tree and one line for a change", () => {
  const c = scenario();
  assert.equal(ok(run(c, L.status()), "status"), "");
  fs.writeFileSync(path.join(c.root, "change.js"), "y\n");
  assert.equal(ok(run(c, L.status()), "status"), " M change.js\n");
});

test("the fetch line fetches the integration branch and fails for one the remote lacks", () => {
  const c = scenario();
  ok(run(c, L.fetch()), "fetch");
  const bad = run(c, L.fetch(), { integrationBranch: "no-such-branch" });
  assert.notEqual(bad.status, 0);
  assert.ok(bad.stderr.split("\n")[0].length > 0);
});

test("the show line prints the conventions of the base, and exits nonzero where the base has none", () => {
  const c = scenario();
  ok(run(c, L.fetch()), "fetch");
  assert.equal(
    ok(run(c, L.show(), { "proposal base": "origin/main" }), "show"),
    CONVENTIONS,
  );
  c.repo.git(["checkout", "main"]);
  c.repo.git(["rm", "-q", ".project/conventions.md"]);
  c.repo.git(["commit", "-m", "drop"]);
  assert.notEqual(run(c, L.show(), { "proposal base": "main" }).status, 0);
  assert.equal(
    ok(run(c, L.show(), { "proposal base": "origin/main" }), "show"),
    CONVENTIONS,
  );
});

test("the branch lines exit 0 for a branch that exists and 1 or 2 for one that does not", () => {
  const c = scenario();
  assert.equal(run(c, L.showRef()).status, 1);
  assert.equal(run(c, L.lsRemote()).status, 2);
  c.repo.git(["branch", "chore/propose-feature-x"]);
  assert.equal(run(c, L.showRef()).status, 0);
  c.repo.git(["push", "origin", "chore/propose-feature-x"]);
  assert.equal(run(c, L.lsRemote()).status, 0);
  c.repo.git([
    "remote",
    "set-url",
    "origin",
    path.join(c.folder, "missing.git"),
  ]);
  assert.ok(
    ![0, 2].includes(run(c, L.lsRemote()).status),
    "a remote that cannot be read is a failed command",
  );
});

test(
  "the pull request read prints the url of an open one and nothing for none",
  skipGh,
  () => {
    const c = ghOnly();
    assert.equal(ok(run(c, L.prList()), "pr list"), "");
    const open = ghOnly();
    open.gh = makeStub([{ match: ["pr", "list"], stdout: `${URL}\n` }]);
    assert.equal(ok(run(open, L.prList()), "pr list").trim(), URL);
    assert.deepEqual(open.gh.argv()[0], [
      "pr",
      "list",
      "--head",
      "chore/propose-feature-x",
      "--state",
      "open",
      "--json",
      "url",
      "--jq",
      ".[0].url // empty",
    ]);
    const failed = ghOnly();
    failed.gh = makeStub([
      { match: ["pr", "list"], status: 1, stderr: "gh: not logged in\nmore\n" },
    ]);
    const out = run(failed, L.prList());
    assert.equal(out.status, 1);
    assert.equal(out.stderr.split("\n")[0], "gh: not logged in");
  },
);

test(
  "the create line passes the title and the body file as one word each, and its url matches the pull request pattern",
  skipGh,
  () => {
    const c = ghOnly();
    const out = run(c, L.create());
    assert.equal(ok(out, "create").trim(), URL);
    assert.deepEqual(c.gh.argv()[0], [
      "pr",
      "create",
      "--base",
      "main",
      "--head",
      "chore/propose-feature-x",
      "--title",
      "docs: propose conventions from feature-x",
      "--body-file",
      path.join(c.folder, "proposal-feature-x.txt"),
    ]);
    const pattern = new RegExp(L.prPattern());
    assert.equal(pattern.exec(URL)[3], "7");
    assert.equal(pattern.exec("--web"), null);
    assert.equal(pattern.exec(`${URL}\nextra`), null);
  },
);

test(
  "the checks and merge lines carry the pull request number and the proposal commit, and no auto or admin flag",
  skipGh,
  () => {
    const c = ghOnly();
    c.gh = makeStub([
      {
        match: ["pr", "checks"],
        status: 1,
        stderr: "no required checks reported on the 'x' branch\n",
      },
      { match: ["pr", "merge"], stdout: "" },
    ]);
    const checks = run(c, L.checks(), { "proposal n": "7" });
    assert.equal(checks.status, 1);
    assert.match(checks.stderr, /no required checks reported/);
    ok(
      run(c, L.merge(), { "proposal n": "7", "proposal sha": "a".repeat(40) }),
      "merge",
    );
    assert.deepEqual(c.gh.argv(), [
      ["pr", "checks", "7", "--watch", "--required"],
      [
        "pr",
        "merge",
        "7",
        "--squash",
        "--delete-branch",
        "--match-head-commit",
        "a".repeat(40),
      ],
    ]);
  },
);

test(
  "a denied merge exits nonzero with a first stderr line the step reports",
  skipGh,
  () => {
    const c = ghOnly();
    c.gh = makeStub([
      {
        match: ["pr", "merge"],
        status: 1,
        stderr: "gh: Pull request is not mergeable\nmore\n",
      },
    ]);
    const out = run(c, L.merge(), {
      "proposal n": "7",
      "proposal sha": "b".repeat(40),
    });
    assert.equal(out.status, 1);
    assert.equal(
      out.stderr.split("\n")[0],
      "gh: Pull request is not mergeable",
    );
  },
);

test(
  "sequence: a starting branch, a bare origin, cut, append, commit, list, push, restore and merge leave the starting branch checked out",
  skipGh,
  () => {
    const c = scenario();
    const startSha = head(c);
    const p = playToAppend(c);
    assert.equal(
      ok(run(c, L.status()), "status"),
      " M .project/conventions.md\n",
    );
    ok(run(c, L.add()), "add");
    ok(run(c, L.commit()), "commit");
    assert.equal(
      ok(run(c, L.names(), { "proposal base": p.base }), "names"),
      ".project/conventions.md\n",
    );
    const proposalSha = ok(run(c, L.proposalSha()), "proposal sha").trim();
    assert.match(proposalSha, /^[0-9a-f]{40}$/);
    ok(run(c, L.push()), "push");
    fs.writeFileSync(
      path.join(c.folder, "proposal-feature-x.txt"),
      "Conventions proposed by the coherence review of feature-x.\n",
    );
    const url = ok(run(c, L.create()), "create").trim();
    const n = new RegExp(L.prPattern()).exec(url)[3];
    restore(c, p);
    ok(run(c, L.checks(), { "proposal n": n }), "checks");
    ok(
      run(c, L.merge(), { "proposal n": n, "proposal sha": proposalSha }),
      "merge",
    );

    assert.equal(current(c), "feature/x");
    assert.equal(head(c), startSha);
    assert.equal(
      c.repo.git([
        "diff",
        "--name-only",
        "origin/main",
        "chore/propose-feature-x",
      ]),
      ".project/conventions.md\n",
    );
    assert.equal(
      c.repo
        .git(["log", "-1", "--format=%s", "chore/propose-feature-x"])
        .trim(),
      "docs: propose conventions from feature-x",
    );
    assert.equal(c.repo.git(["status", "--porcelain"]), "");
    assert.equal(run(c, L.lsRemote()).status, 0);
    const file = c.repo.git([
      "show",
      "chore/propose-feature-x:.project/conventions.md",
    ]);
    assert.equal(
      file,
      `${CONVENTIONS}\n## ${ENTRY.heading}\n\n> ${ENTRY.rule}\n\n${ENTRY.exemplar}\n`,
    );
    assert.deepEqual(
      c.gh.argv().map((a) => a.slice(0, 2).join(" ")),
      ["pr list", "pr create", "pr checks", "pr merge"],
    );
  },
);

test("sequence: a detached start is restored by its sha", skipGh, () => {
  const c = scenario();
  const startSha = head(c);
  const p = playToAppend(c, { detached: true });
  assert.equal(p.startSha, startSha);
  ok(run(c, L.add()), "add");
  ok(run(c, L.commit()), "commit");
  assert.equal(
    ok(run(c, L.names(), { "proposal base": p.base }), "names"),
    ".project/conventions.md\n",
  );
  ok(run(c, L.push()), "push");
  ok(run(c, L.create()), "create");
  restore(c, p);
  assert.equal(current(c), "");
  assert.equal(head(c), startSha);
  assert.equal(c.repo.git(["status", "--porcelain"]), "");
});

test(
  "sequence: a failure before the commit leaves a clean tree, the starting branch and no proposal branch",
  skipHook,
  () => {
    const c = scenario();
    const startSha = head(c);
    const hook = path.join(c.root, ".git", "hooks", "pre-commit");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, "#!/bin/sh\necho hook refused >&2\nexit 1\n", {
      mode: 0o755,
    });
    const p = playToAppend(c);
    assert.equal(
      ok(run(c, L.status()), "status"),
      " M .project/conventions.md\n",
    );
    ok(run(c, L.add()), "add");
    const failed = run(c, L.commit());
    assert.notEqual(failed.status, 0);
    ok(run(c, L.restoreFile()), "undo edit");
    ok(run(c, L.restoreStart(), { start: p.start }), "restore");
    ok(run(c, L.deleteBranch()), "delete branch");

    assert.equal(c.repo.git(["status", "--porcelain"]), "");
    assert.equal(current(c), "feature/x");
    assert.equal(head(c), startSha);
    assert.equal(run(c, L.showRef()).status, 1);
    assert.deepEqual(
      c.gh.argv().map((a) => a.slice(0, 2).join(" ")),
      ["pr list"],
    );
  },
);

test(
  "sequence: with no remote the commit stays on the local branch, no gh line runs and the starting branch is checked out",
  skipGh,
  () => {
    const c = scenario({ remote: false });
    const startSha = head(c);
    const p = playToAppend(c);
    assert.equal(p.base, "main");
    ok(run(c, L.add()), "add");
    ok(run(c, L.commit()), "commit");
    assert.equal(
      ok(run(c, L.names(), { "proposal base": p.base }), "names"),
      ".project/conventions.md\n",
    );
    restore(c, p);

    assert.equal(current(c), "feature/x");
    assert.equal(head(c), startSha);
    assert.equal(run(c, L.showRef()).status, 0);
    assert.equal(
      c.repo.git(["diff", "--name-only", "main", "chore/propose-feature-x"]),
      ".project/conventions.md\n",
    );
    assert.deepEqual(c.gh.calls(), []);
  },
);

test("the restore line switches to the starting branch even when a file has the branch's name", () => {
  const c = scenario();
  commitFile(c.repo, "notes", "n\n");
  c.repo.git(["branch", "notes"]);
  c.repo.git(["checkout", "--detach"]);
  ok(run(c, L.restoreStart(), { start: "notes" }), "restore");
  assert.equal(current(c), "notes");
});

test("a restore that exits nonzero gives the stuck line a first stderr line to report", () => {
  const c = scenario();
  const out = run(c, L.restoreStart(), { start: "no-such-branch" });
  assert.notEqual(out.status, 0);
  assert.ok(out.stderr.split("\n")[0].length > 0);
  assert.equal(current(c), "feature/x");
});

test(
  "a merge that exits nonzero is read back through the state line, where MERGED is merged and a failed read is denied",
  skipGh,
  () => {
    const c = ghOnly();
    c.gh = makeStub([
      {
        match: ["pr", "merge"],
        status: 1,
        stderr: "gh: failed to delete branch\n",
      },
      { match: ["pr", "view"], stdout: "MERGED\n" },
    ]);
    assert.equal(
      run(c, L.merge(), { "proposal n": "7", "proposal sha": "a".repeat(40) })
        .status,
      1,
    );
    assert.equal(
      ok(run(c, L.state(), { "proposal n": "7" }), "state").trim(),
      "MERGED",
    );
    assert.deepEqual(c.gh.argv()[1], [
      "pr",
      "view",
      "7",
      "--json",
      "state",
      "--jq",
      ".state",
    ]);
    const denied = ghOnly();
    denied.gh = makeStub([
      { match: ["pr", "view"], status: 1, stderr: "gh: boom\n" },
    ]);
    assert.equal(run(denied, L.state(), { "proposal n": "7" }).status, 1);
  },
);

test("an exemplar passes the pattern only when it starts as a file reference", () => {
  const pattern = new RegExp(L.exemplar());
  for (const fine of ["src/a.js (x)", "`src/a.js`", "src/workers/email.js"])
    assert.match(fine, pattern, fine);
  for (const bad of ["## Own section", "```", "> x", "<!-- x", ""])
    assert.doesNotMatch(bad, pattern, bad);
});
