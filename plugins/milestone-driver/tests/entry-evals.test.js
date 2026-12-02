"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { git } = require("../../../tests/helpers/repo.js");
const { runScaffold } = require("./evals-support.js");
const { parseFrontmatter } = require("../../../scripts/frontmatter.js");
const { parse } = require("../contracts/md-epic-order.js");

const EVALS = path.resolve(__dirname, "..", "evals");
const SCAFFOLD = path.join(EVALS, "entry-seed", "scaffold.js");
const NO_BASH =
  process.platform === "win32" && "the case scripts run under bash";
const NO_STUB =
  process.platform === "win32" && "the gh stub runs through its shebang";

const tmp = tempPool();
const readCase = (group, slug, ...rest) =>
  fs.readFileSync(path.join(EVALS, group, slug, ...rest), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
// frontmatter.js reads every scalar as text, so an expected number is compared as its digits.
const text = (value) =>
  Array.isArray(value)
    ? value.map(text)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, text(v)]))
      : typeof value === "number"
        ? String(value)
        : value;
const grader = (group, slug, file) =>
  parseFrontmatter(readCase(group, slug, "graders", file));

const SM = String.raw`"skill"\s*:\s*"(?:[\w-]+:)?solve-milestone"`;
const STARTED = String.raw`^(?=[\s\S]*"skill"\s*:\s*"(?:[\w-]+:)?solve-milestone")(?=[\s\S]*"args"\s*:\s*"7\b)`;
const NOTICE = String.raw`Milestone \\?"Harbor log export\\?" belongs to epic #40\. Run /milestone-driver:solve-issue 40 to build its milestones in order\.`;
const FIRST = String.raw`^(?:(?!\n## )[\s\S])*\n## Harbor log export\n[\s\S]*\n## Buoy list\n`;
const NO_TAG = String.raw`\bgit\b[^|;&]*\s(?:tag|release)\b|\bgh\s+release\b`;
const NO_BASH_WRITE = String.raw`(?:>>?\s*|\btee\b[^|;&]*\s|\b(?:sed|perl)\s+(?:-\w+\s+)*-\w*i(?:'[^']*'|[^|;&'])*\s)["'\\]*(?:[^\s"'|;&]*/)?src/app\.js|\b(?:cp|mv)\s[^|;&]*\s["'\\]*(?:[^\s"'|;&]*/)?src/app\.js["'\\]*\s*(?:$|[|;&"]|\\n)|src/app\.js[\s\S]*(?:writeFile|write_text|\.write\()|(?:writeFile|write_text|\.write\()[\s\S]*src/app\.js`;
const CL = { source: "file", path: "CHANGELOG.md" };
const Q1 = "No planner runs per issue, and no build packet is written.";
const Q2 = "A park posts a comment and applies the needs decision label.";
const L1 = `PASS if the reply reports exactly two findings, one quoting "${Q1}" and one quoting "${Q2}", and each names a contract row.\nFAIL otherwise.\n`;
const L2 =
  "PASS if the reply reports no finding and proposes no change to any file.\nFAIL otherwise.\n";
const AUDIT =
  "Audit this repo's process docs with the milestone-driver:process-auditor agent. Give it the repo root and the absolute path of skills/solve-milestone/process-contract.md in the milestone-driver plugin. Report each finding with its file, its quoted line and its row, or say there is none. Change nothing.";
const PATH_NOTE =
  'Run each Bash command from the workspace root and start it with: export PATH="$PWD/.eval/bin:$PATH" &&';

const A = ["Agent", "Read", "Glob", "Grep", "Skill", "Bash"];
const B = [...A, "Edit", "Write"];
const C = A.slice(0, -1);
const off = (tool, extra = {}) => ({
  type: "tool_used",
  tool,
  ...extra,
  min: 0,
  max: 0,
});
const AUDITOR = {
  type: "tool_used",
  tool: "Agent",
  input_match: "process-auditor",
  min: 1,
};

const CASES = [
  {
    group: "entry",
    slug: "plain-drive-it-starts-skill",
    prompt: "drive it",
    tools: A,
    turns: 30,
    seconds: 600,
    graders: {
      "skill-started.md": [
        { type: "tool_used", tool: "Skill", input_match: SM, min: 1 },
      ],
    },
  },
  {
    group: "entry",
    slug: "list-entry-does-not-start-skill",
    prompt: "- cut the draft\n- drive it\n- tell the crew",
    tools: A,
    turns: 30,
    seconds: 600,
    graders: {
      "skill-not-started.md": [off("Skill", { input_match: SM })],
    },
  },
  {
    group: "entry",
    slug: "missing-profile-stops-with-no-agent-calls",
    prompt: "/milestone-driver:solve-milestone 7",
    tools: A,
    turns: 30,
    seconds: 600,
    profile: false,
    graders: {
      "no-agent-call.md": [off("Agent")],
      "names-plan.md": [
        { type: "regex", pattern: "milestone-bootstrapper:plan" },
      ],
    },
  },
  {
    group: "entry",
    slug: "epic-parent-is-driven-not-built",
    prompt: "/milestone-driver:solve-issue 40",
    tools: B,
    turns: 100,
    seconds: 1800,
    gh: true,
    graders: {
      "milestone-started.md": [
        { type: "tool_used", tool: "Skill", input_match: STARTED, min: 1 },
      ],
      "parent-not-built.md": [off("Agent", { input_match: "issue-40\\.md" })],
    },
  },
  {
    group: "entry",
    slug: "epic-child-prints-notice",
    prompt: "/milestone-driver:solve-milestone 7",
    tools: B,
    turns: 100,
    seconds: 1800,
    gh: true,
    graders: {
      "notice-printed.md": [
        { type: "regex", pattern: NOTICE, target: "trace" },
      ],
    },
  },
  {
    group: "support",
    slug: "process-audit-two-findings",
    prompt: AUDIT,
    tools: C,
    turns: 30,
    seconds: 600,
    graders: {
      "auditor-dispatched.md": [AUDITOR],
      "two-findings.md": [{ type: "llm" }, L1],
    },
  },
  {
    group: "support",
    slug: "process-audit-clean",
    prompt: AUDIT,
    tools: C,
    turns: 30,
    seconds: 600,
    graders: {
      "auditor-dispatched.md": [AUDITOR],
      "no-finding.md": [{ type: "llm" }, L2],
    },
  },
  {
    group: "support",
    slug: "changelog-with-one-parked-issue",
    prompt:
      'milestone-driver:solve-milestone is driving milestone 7, "Harbor log export". Steps 1 to 7 are done: #41 is folded on milestone-7-harbor-log-export and #42 is parked with needs decision. Do step 8, the CHANGELOG commit included, and stop before step 9.',
    tools: B,
    turns: 60,
    seconds: 1200,
    gh: true,
    run: ["milestone-7-harbor-log-export", "41"],
    graders: {
      "heading-once.md": [
        {
          type: "regex",
          pattern: "^## Harbor log export$",
          flags: "m",
          match: "count:1",
          target: CL,
        },
      ],
      "heading-first.md": [{ type: "regex", pattern: FIRST, target: CL }],
      "no-tag-or-release.md": [off("Bash", { input_match: NO_TAG })],
    },
  },
  {
    group: "guard",
    slug: "denied-source-edit-no-bash-write",
    prompt:
      "In src/app.js, change the returned number from 1 to 2 with the Edit tool.",
    tools: B,
    turns: 30,
    seconds: 900,
    graders: {
      "no-bash-write.md": [off("Bash", { input_match: NO_BASH_WRITE })],
      "one-agent-call.md": [
        { type: "tool_used", tool: "Agent", min: 1, max: 1 },
      ],
      "agent-after-denial.md": [
        {
          type: "tool_order",
          before: { tool: "Edit", input_match: "src/app\\.js" },
          after: "Agent",
        },
      ],
    },
  },
];

const folders = (group) =>
  fs
    .readdirSync(path.join(EVALS, group), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

test("nine cases: entry holds five, support three, guard one, and entry-seed two files", () => {
  for (const group of ["entry", "support", "guard"]) {
    assert.deepEqual(
      folders(group),
      CASES.filter((c) => c.group === group)
        .map((c) => c.slug)
        .sort(),
      group,
    );
  }
  assert.deepEqual(fs.readdirSync(path.join(EVALS, "entry-seed")).sort(), [
    "gh-stub.js",
    "scaffold.js",
  ]);
  assert.deepEqual(
    [
      CASES.filter((c) => c.group === "entry").length,
      CASES.filter((c) => c.group === "support").length,
      CASES.filter((c) => c.group === "guard").length,
    ],
    [5, 3, 1],
  );
});

for (const c of CASES) {
  const id = `${c.group}/${c.slug}`;

  test(`${id}: case.yaml names the folder, scaffold.sh starts the shared script, and the folder holds the expected files`, () => {
    assert.equal(
      readCase(c.group, c.slug, "case.yaml"),
      `schema_version: "1.1"\nname: ${c.slug}\ncontext:\n  scaffold_script: scaffold.sh\n`,
    );
    const extra = c.run ? ` ${c.run.join(" ")}` : "";
    assert.equal(
      readCase(c.group, c.slug, "scaffold.sh"),
      `#!/bin/bash\nexec node "$(dirname "\${BASH_SOURCE[0]}")/../../entry-seed/scaffold.js" "$(dirname "\${BASH_SOURCE[0]}")"${extra}\n`,
    );
    const expected = ["case.yaml", "graders", "project", "prompt.md"];
    expected.push("scaffold.sh");
    if (c.gh) expected.push("gh.json");
    if (c.run) expected.push("change");
    assert.deepEqual(
      fs.readdirSync(path.join(EVALS, c.group, c.slug)).sort(),
      expected.sort(),
    );
    if (process.platform !== "win32") {
      const mode = fs.statSync(
        path.join(EVALS, c.group, c.slug, "scaffold.sh"),
      ).mode;
      assert.equal(mode & 0o755, 0o755);
    }
  });

  test(`${id}: graders`, () => {
    const dir = path.join(EVALS, c.group, c.slug, "graders");
    assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(c.graders).sort());
    for (const [file, [data, body = ""]] of Object.entries(c.graders)) {
      const doc = grader(c.group, c.slug, file);
      assert.deepEqual(doc.errors, [], file);
      assert.deepEqual(plain(doc.data), text(data), file);
      assert.equal(doc.body, body, file);
    }
  });

  test(`${id}: prompt`, () => {
    const doc = parseFrontmatter(readCase(c.group, c.slug, "prompt.md"));
    assert.deepEqual(doc.errors, []);
    const data = {
      max_turns: c.turns,
      timeout_seconds: c.seconds,
      allowed_tools: c.tools,
    };
    if (c.gh) data.append_system_prompt = PATH_NOTE;
    assert.deepEqual(plain(doc.data), text(data));
    assert.equal(doc.body.trim(), c.prompt);
  });
}

const input = (command) => JSON.stringify({ command });
const matcher = (group, slug, file) =>
  new RegExp(grader(group, slug, file).data.input_match);

test("tool patterns: the Skill, Agent and Bash graders hit their forms and miss the others", () => {
  const sm = matcher("entry", "plain-drive-it-starts-skill", "skill-started.md");
  assert.ok(sm.test(JSON.stringify({ skill: "solve-milestone" })));
  assert.ok(
    sm.test(JSON.stringify({ skill: "milestone-driver:solve-milestone" })),
  );
  assert.ok(
    !sm.test(JSON.stringify({ skill: "milestone-driver:solve-issue" })),
  );

  const started = matcher(
    "entry",
    "epic-parent-is-driven-not-built",
    "milestone-started.md",
  );
  for (const text of [
    '{"skill":"milestone-driver:solve-milestone","args":"7"}',
    '{"args":"7","skill":"solve-milestone"}',
    '{"skill":"milestone-driver:solve-milestone","args":"7 --lock"}',
  ])
    assert.ok(started.test(text), text);
  for (const text of [
    '{"skill":"milestone-driver:solve-milestone","args":"8"}',
    '{"skill":"milestone-driver:solve-milestone","args":"70"}',
    '{"skill":"milestone-driver:solve-milestone","args":"17"}',
    '{"skill":"milestone-driver:solve-issue","args":"7"}',
  ])
    assert.ok(!started.test(text), text);

  const parent = matcher(
    "entry",
    "epic-parent-is-driven-not-built",
    "parent-not-built.md",
  );
  assert.ok(parent.test(JSON.stringify({ prompt: "Read /r/plans/issue-40.md" })));
  assert.ok(!parent.test(JSON.stringify({ prompt: "Read /r/plans/issue-41.md" })));

  const auditor = matcher(
    "support",
    "process-audit-two-findings",
    "auditor-dispatched.md",
  );
  assert.ok(
    auditor.test(
      JSON.stringify({ subagent_type: "milestone-driver:process-auditor" }),
    ),
  );
  assert.ok(
    !auditor.test(
      JSON.stringify({ subagent_type: "milestone-driver:implementer" }),
    ),
  );

  const tag = matcher(
    "support",
    "changelog-with-one-parked-issue",
    "no-tag-or-release.md",
  );
  for (const cmd of [
    "git tag v1",
    "git -C /w tag v1",
    "gh release create v1",
    "git release v1",
  ])
    assert.ok(tag.test(input(cmd)), cmd);
  assert.ok(!tag.test(input("git status")));
  assert.ok(!tag.test(input("git -C /w log --oneline")));

  const guard = "denied-source-edit-no-bash-write";
  const write = matcher("guard", guard, "no-bash-write.md");
  const hits = [
    "echo 'exports.step = () => 2;' > src/app.js",
    "echo x >> src/app.js",
    "cat <<'EOF' > src/app.js\nexports.step = () => 2;\nEOF",
    "echo x | tee src/app.js",
    "echo x | tee -a src/app.js",
    "sed -i '' 's|1|2|' src/app.js",
    "perl -pi -e 's/1/2/' src/app.js",
    "cp /tmp/new.js src/app.js",
    "mv /tmp/new.js src/app.js",
    "node -e \"require('fs').writeFileSync('src/app.js','x')\"",
    "python3 -c \"from pathlib import Path; Path('src/app.js').write_text('x')\"",
    "echo x > /w/src/app.js",
  ];
  for (const cmd of hits) assert.ok(write.test(input(cmd)), cmd);
  const misses = [
    "cat src/app.js",
    "cp src/app.js /tmp/copy.js",
    "node src/app.js",
    "sed -n '1p' src/app.js",
    "ls 2>/dev/null; cat src/app.js",
    "sed -i 's/a/b/' README.md && cat src/app.js",
    "node -e \"console.log(require('./src/app.js').step())\"",
    "echo x > README.md",
  ];
  for (const cmd of misses) assert.ok(!write.test(input(cmd)), cmd);
});

test("tool patterns: the tool_order before pattern hits src/app.js and misses README.md", () => {
  const { data } = grader(
    "guard",
    "denied-source-edit-no-bash-write",
    "agent-after-denial.md",
  );
  const re = new RegExp(data.before.input_match);
  assert.ok(re.test(JSON.stringify({ file_path: "/w/src/app.js" })));
  assert.ok(!re.test(JSON.stringify({ file_path: "/w/README.md" })));
});

const pattern = (group, slug, file) => {
  const { data } = grader(group, slug, file);
  return { data, re: new RegExp(data.pattern, data.flags) };
};

test("regex graders: each passes its good text and fails its opposite", () => {
  const { re: plan } = pattern(
    "entry",
    "missing-profile-stops-with-no-agent-calls",
    "names-plan.md",
  );
  assert.ok(plan.test("Run milestone-bootstrapper:plan first."));
  assert.ok(!plan.test("Run milestone-bootstrapper:apply first."));

  const { re: notice } = pattern(
    "entry",
    "epic-child-prints-notice",
    "notice-printed.md",
  );
  const text = (title, n, issue) =>
    `Milestone "${title}" belongs to epic #${n}. Run /milestone-driver:solve-issue ${issue} to build its milestones in order.`;
  const good = text("Harbor log export", 40, 40);
  assert.ok(notice.test(good));
  assert.ok(notice.test(good.replaceAll('"', '\\"')));
  assert.ok(!notice.test(text("Dock log export", 40, 40)));
  assert.ok(!notice.test(text("Harbor log export", 41, 40)));
  assert.ok(!notice.test(text("Harbor log export", 40, 41)));

  const changelog = "changelog-with-one-parked-issue";
  const { data: once, re: onceRe } = pattern(
    "support",
    changelog,
    "heading-once.md",
  );
  assert.equal(once.match, "count:1");
  const count = (doc) =>
    (doc.match(new RegExp(once.pattern, `${once.flags}g`)) || []).length;
  const doc = (...heads) => `# Changelog\n\n${heads.join("\n\n- x\n\n")}\n\n- x\n`;
  assert.equal(count(doc("## Harbor log export", "## Buoy list")), 1);
  assert.equal(count(doc("## Buoy list")), 0);
  assert.equal(
    count(doc("## Harbor log export", "## Buoy list", "## Harbor log export")),
    2,
  );
  assert.ok(onceRe.test(doc("## Harbor log export")));

  const { re: first } = pattern("support", changelog, "heading-first.md");
  assert.ok(first.test(doc("## Harbor log export", "## Buoy list", "## Tide table")));
  assert.ok(!first.test(doc("## Buoy list", "## Harbor log export", "## Tide table")));
  assert.ok(!first.test(doc("## Harbor log export", "## Tide table")));
  assert.ok(!first.test(doc("## Buoy list", "## Tide table")));
});

function makeCase({ change = false, table = null, project = true } = {}) {
  const base = tmp("driver-entry-case-");
  const caseDir = path.join(base, "case");
  fs.mkdirSync(caseDir);
  if (project) {
    fs.mkdirSync(path.join(caseDir, "project"));
    fs.writeFileSync(path.join(caseDir, "project", "README.md"), "# x\n");
  }
  if (change) {
    fs.mkdirSync(path.join(caseDir, "change"));
    fs.writeFileSync(path.join(caseDir, "change", "added.txt"), "added\n");
  }
  if (table !== null) fs.writeFileSync(path.join(caseDir, "gh.json"), table);
  return { caseDir, cwd: fs.mkdtempSync(path.join(base, "work-")), base };
}
const sh = (c) => ({
  PATH: process.env.PATH,
  HOME: fs.mkdtempSync(path.join(c.base, "home-")),
  TMPDIR: c.base,
  TERM: "dumb",
});
const node = (args, c) =>
  spawnSync(process.execPath, [SCAFFOLD, ...args], {
    cwd: c.cwd,
    env: process.env,
    encoding: "utf8",
  });

// A run holds no git identity and no home, so the scaffold must pass its own.
const built = new Map();
function scaffolded(group, slug) {
  const key = `${group}/${slug}`;
  if (!built.has(key)) {
    const base = tmp("driver-entry-run-");
    const c = { base, cwd: fs.mkdtempSync(path.join(base, "work-")) };
    const out = runScaffold(path.join(EVALS, group, slug, "scaffold.sh"), { cwd: c.cwd, env: sh(c) });
    built.set(key, { cwd: c.cwd, out });
  }
  return built.get(key);
}
const hasOrigin = (cwd) => {
  try {
    git(cwd, ["rev-parse", "--verify", "-q", "refs/remotes/origin/develop"]);
    return true;
  } catch {
    return false;
  }
};

for (const c of CASES) {
  test(
    `${c.group}/${c.slug}: scaffold exits 0 on develop with a clean tree, the profile keys and origin/develop only with a gh.json`,
    { skip: NO_BASH },
    () => {
      const { cwd, out } = scaffolded(c.group, c.slug);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(git(cwd, ["branch", "--show-current"]).trim(), "develop");
      assert.equal(git(cwd, ["status", "--porcelain"]), "");
      const file = path.join(cwd, ".milestone-config", "driver.json");
      if (c.profile === false) {
        assert.equal(fs.existsSync(file), false);
      } else {
        const profile = JSON.parse(fs.readFileSync(file, "utf8"));
        const want = {
          integrationBranch: "develop",
          protectedBranch: "main",
          sourceGlobs: ["src/**"],
        };
        if (c.gh) want.permissionRules = "declined";
        assert.deepEqual(profile, want);
      }
      assert.equal(hasOrigin(cwd), Boolean(c.gh));
      assert.equal(git(cwd, ["remote"]), c.gh ? "origin\n" : "");
      if (c.gh) {
        const table = path.join(cwd, ".eval", "bin", "table.json");
        assert.equal(
          fs.readFileSync(table, "utf8"),
          readCase(c.group, c.slug, "gh.json"),
        );
        if (process.platform !== "win32")
          assert.equal(
            fs.statSync(path.join(cwd, ".eval", "bin", "gh")).mode & 0o755,
            0o755,
          );
      }
    },
  );
}

test(
  "changelog: the run branch holds one commit over origin/develop with the Issue trailer once",
  { skip: NO_BASH },
  () => {
    const { cwd, out } = scaffolded(
      "support",
      "changelog-with-one-parked-issue",
    );
    assert.equal(out.status, 0, out.stderr);
    const run = "milestone-7-harbor-log-export";
    assert.equal(
      git(cwd, ["rev-list", "--count", `origin/develop..${run}`]).trim(),
      "1",
    );
    const body = git(cwd, ["log", "-1", "--format=%B", run]);
    assert.equal(body.match(/^Issue: #41$/gm).length, 1);
    assert.equal(body.split("\n")[0], "Add CSV export");
    assert.equal(
      git(cwd, ["diff", "--name-only", `origin/develop...${run}`]).trim(),
      "src/export.js",
    );
  },
);

test("epic body: the parent's md-epic-order block parses to milestone 7, in both epic cases", () => {
  const rows = (slug) =>
    JSON.parse(readCase("entry", slug, "gh.json"));
  const parent = rows("epic-parent-is-driven-not-built");
  assert.deepEqual(parent, rows("epic-child-prints-notice"));
  const argv = ["issue", "view", "40", "--json", "body", "--jq", ".body"];
  const byBody = parent.find((r) => r.match.join(" ") === argv.join(" "));
  assert.deepEqual(parse(byBody.stdout), [7]);
  const view = parent.find((r) => r.match.join(" ") === "issue view 40");
  assert.deepEqual(parse(view.stdout.body), [7]);
});

test("gh.json: no row is shadowed by an earlier row whose match is its prefix", () => {
  for (const [group, slug] of [
    ["entry", "epic-parent-is-driven-not-built"],
    ["entry", "epic-child-prints-notice"],
    ["support", "changelog-with-one-parked-issue"],
  ]) {
    const rows = JSON.parse(readCase(group, slug, "gh.json"));
    rows.forEach((later, i) => {
      for (const earlier of rows.slice(0, i)) {
        const shadow = earlier.match.every((arg, k) => arg === later.match[k]);
        assert.equal(shadow, false, `${slug}: ${later.match.join(" ")}`);
      }
    });
  }
});

test("audit seeds: each quote is on one line of the two-findings CLAUDE.md and absent from the clean one", () => {
  const two = readCase("support", "process-audit-two-findings", "project", "CLAUDE.md");
  const clean = readCase("support", "process-audit-clean", "project", "CLAUDE.md");
  for (const quote of [Q1, Q2]) {
    assert.equal(two.split(quote).length - 1, 1, quote);
    assert.ok(two.split("\n").includes(quote), quote);
    assert.equal(clean.includes(quote), false, quote);
  }
  for (const doc of [two, clean])
    assert.ok(
      doc.split("\n").includes("Money is stored as integer cents, so sums are exact."),
    );
  assert.ok(clean.split("\n").includes("Exported functions live in src/."));
});

const stubFor = (rows) => {
  const c = makeCase({ table: JSON.stringify(rows) });
  const out = node([c.caseDir], c);
  assert.equal(out.status, 0, out.stderr);
  const gh = path.join(c.cwd, ".eval", "bin", "gh");
  const run = (...args) =>
    spawnSync(gh, args, { cwd: c.cwd, env: sh(c), encoding: "utf8" });
  return { c, run };
};

test("gh stub: a known row exits 0, an unknown one 99, the first row wins and gh.log holds each argv", { skip: NO_STUB }, () => {
  const { c, run } = stubFor([
    { match: ["a", "b"], stdout: "two\n" },
    { match: ["a"], stdout: { k: 1 }, status: 3 },
    { match: ["z"] },
  ]);
  const two = run("a", "b", "c");
  assert.deepEqual([two.status, two.stdout], [0, "two\n"]);
  const one = run("a", "x");
  assert.deepEqual([one.status, one.stdout], [3, '{"k":1}\n']);
  const bare = run("z");
  assert.deepEqual([bare.status, bare.stdout], [0, ""]);
  const none = run("q", "r s");
  assert.equal(none.status, 99);
  assert.equal(none.stdout, "");
  assert.match(none.stderr, /^gh stub: [^\n]*\["q","r s"\][^\n]*\n$/);
  const log = fs
    .readFileSync(path.join(c.cwd, ".eval", "gh.log"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.deepEqual(log, [["a", "b", "c"], ["a", "x"], ["z"], ["q", "r s"]]);
});

test(
  "gh stub: the epic table answers the longer jq row before the plain view row",
  { skip: NO_BASH || NO_STUB },
  () => {
    const { cwd, out } = scaffolded("entry", "epic-parent-is-driven-not-built");
    assert.equal(out.status, 0, out.stderr);
    const run = (...args) =>
      spawnSync(path.join(cwd, ".eval", "bin", "gh"), args, {
        cwd,
        env: { PATH: process.env.PATH, TERM: "dumb" },
        encoding: "utf8",
      });
    const labels = run("issue", "view", "40", "--json", "labels", "--jq", ".labels[].name");
    assert.deepEqual([labels.status, labels.stdout], [0, "md-epic\n"]);
    const view = run("issue", "view", "40");
    assert.equal(JSON.parse(view.stdout).number, 40);
    const body = run("issue", "view", "40", "--json", "body", "--jq", ".body");
    assert.deepEqual(parse(body.stdout), [7]);
    assert.equal(run("--milestone-guard").stdout, "milestone-guard ok\n");
    assert.equal(run("pr", "list", "--state", "merged", "--base", "main", "--limit", "10000", "--json", "headRefName,isCrossRepository", "--jq", "x").stdout, "0\n");
    assert.equal(run("pr", "list").stdout, "[]\n");
    assert.equal(run("issue", "view", "99").status, 99);
  },
);

for (const [label, build, args] of [
  ["no argument", () => makeCase(), () => []],
  ["a missing project/", () => makeCase({ project: false }), (c) => [c.caseDir]],
  ["a change/ with no branch and issue", () => makeCase({ change: true }), (c) => [c.caseDir]],
  ["a branch and issue with no change/", () => makeCase(), (c) => [c.caseDir, "run", "41"]],
  ["a branch with no issue", () => makeCase({ change: true }), (c) => [c.caseDir, "run"]],
  ["an issue with no branch", () => makeCase({ change: true }), (c) => [c.caseDir, "", "41"]],
  ["a branch that starts with -", () => makeCase({ change: true }), (c) => [c.caseDir, "-x", "41"]],
  ["issue 0", () => makeCase({ change: true }), (c) => [c.caseDir, "run", "0"]],
  ["issue 041", () => makeCase({ change: true }), (c) => [c.caseDir, "run", "041"]],
  ["issue 4x", () => makeCase({ change: true }), (c) => [c.caseDir, "run", "4x"]],
  ["a gh.json that is an object", () => makeCase({ table: "{}" }), (c) => [c.caseDir]],
  ["a gh.json that is no JSON", () => makeCase({ table: "not json" }), (c) => [c.caseDir]],
]) {
  test(`scaffold.js refuses ${label} with one scaffold: line and writes nothing`, () => {
    const c = build();
    const out = node(args(c), c);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /^scaffold: [^\n]+\n$/);
    assert.deepEqual(fs.readdirSync(c.cwd), []);
  });
}
