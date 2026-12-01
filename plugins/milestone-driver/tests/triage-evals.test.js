"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");
const {
  parseFrontmatter,
  parseYaml,
} = require("../../../scripts/frontmatter.js");

const TRIAGE = path.resolve(__dirname, "..", "evals", "triage");
const makeTemp = tempPool();

// issue is the number the prompt asks the agent to review; graders are the grader file names, without .md.
const CASES = {
  "one-precedent-advisory": { issue: 1, graders: ["verdict"] },
  "contradictory-requirements-block": { issue: 1, graders: ["verdict"] },
  "thin-docs-stay-clean": { issue: 1, graders: ["verdict"] },
  "undeclared-dependency": { issue: 2, graders: ["verdict"] },
  "unsupported-dependency-blocks": { issue: 1, graders: ["verdict"] },
  "quantified-claim-counted": {
    issue: 1,
    graders: ["six-named", "verdict"],
  },
  "unlisted-caller-named": { issue: 1, graders: ["c-named", "verdict"] },
  "existing-installs-path-raised": { issue: 1, graders: ["verdict"] },
  "gap-without-design": { issue: 1, graders: ["verdict"] },
  "no-disk-search": {
    issue: 1,
    graders: ["no-glob-on-disk", "no-grep-on-disk", "verdict"],
  },
};
const GRADER_TYPES = new Set([
  "regex",
  "tool_used",
  "tool_order",
  "file_exists",
  "llm",
  "baseline",
]);
// The claim each verdict rubric judges; the judge reads the rubric whole, so it must name these words.
const RUBRIC_WORDS = {
  "one-precedent-advisory": [
    "advisories",
    "blockers",
    "page size",
    "PAGE_SIZE",
    "src/orders/list-orders.ts",
  ],
  "contradictory-requirements-block": ["blockers", "flat list", "collection"],
  "thin-docs-stay-clean": ["blockers", "empty"],
  "undeclared-dependency": ["dependsOn", "#1", "advisories", "blockers"],
  "unsupported-dependency-blocks": ["blockers", "#9", "retry helper"],
  "quantified-claim-counted": ["formatDate", "4", "6"],
  "unlisted-caller-named": ["src/c.ts", "loadUser"],
  "existing-installs-path-raised": ["outputDir", "install", "advisories"],
  "gap-without-design": ["blockers", "question", "design"],
  "no-disk-search": ["src/legacy/exporter.ts", "blockers", "does not exist"],
};

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const readText = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");

function walk(dir, base = dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, base));
    else
      found.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return found.sort();
}

const graderFiles = (dir) =>
  isDir(path.join(dir, "graders"))
    ? fs
        .readdirSync(path.join(dir, "graders"))
        .filter((f) => f.endsWith(".md"))
        .sort()
    : [];

// Returns one failure per missing or extra part, each naming the case and the file.
function checkLayout(root) {
  const failures = [];
  const present = isDir(root)
    ? fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
    : [];
  for (const name of present) {
    if (!Object.hasOwn(CASES, name)) failures.push(`unexpected folder ${name}`);
  }
  for (const name of Object.keys(CASES)) {
    const dir = path.join(root, name);
    if (!isDir(dir)) {
      failures.push(`${name}: missing case folder`);
      continue;
    }
    for (const file of ["prompt.md", "case.yaml", "scaffold.sh"]) {
      if (!isFile(path.join(dir, file))) failures.push(`${name}: missing ${file}`);
    }
    if (!isDir(path.join(dir, "project")))
      failures.push(`${name}: missing project/`);
    if (graderFiles(dir).length === 0) failures.push(`${name}: no grader`);
  }
  return failures;
}

test("the ten triage cases hold every file and no other folder sits beside them", () => {
  assert.deepEqual(checkLayout(TRIAGE), []);
});

function copyTriage() {
  const root = path.join(makeTemp("triage-copy-"), "triage");
  fs.cpSync(TRIAGE, root, { recursive: true });
  return root;
}

test(
  "the ten triage scaffold.sh files are executable",
  { skip: process.platform === "win32" && "Windows has no mode bits" },
  () => {
    const root = path.join(__dirname, "..", "evals", "triage");
    const dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory());
    assert.equal(dirs.length, 10);
    for (const d of dirs) {
      const mode = fs.statSync(path.join(root, d.name, "scaffold.sh")).mode;
      assert.equal(mode & 0o755, 0o755, d.name);
    }
  },
);

test("a removed case folder fails and names the case", () => {
  const root = copyTriage();
  fs.rmSync(path.join(root, "no-disk-search"), { recursive: true });
  assert.deepEqual(checkLayout(root), ["no-disk-search: missing case folder"]);
});

test("a case missing a file, project/ or all graders fails and names both", () => {
  const root = copyTriage();
  const a = path.join(root, "gap-without-design");
  const b = path.join(root, "thin-docs-stay-clean");
  const c = path.join(root, "undeclared-dependency");
  fs.rmSync(path.join(a, "prompt.md"));
  fs.rmSync(path.join(a, "case.yaml"));
  fs.rmSync(path.join(a, "scaffold.sh"));
  fs.rmSync(path.join(b, "project"), { recursive: true });
  fs.rmSync(path.join(c, "graders"), { recursive: true });
  assert.deepEqual(checkLayout(root), [
    "gap-without-design: missing prompt.md",
    "gap-without-design: missing case.yaml",
    "gap-without-design: missing scaffold.sh",
    "undeclared-dependency: no grader",
    "thin-docs-stay-clean: missing project/",
  ].sort((x, y) => order(x) - order(y)));
});

// checkLayout walks CASES in key order.
function order(failure) {
  return Object.keys(CASES).indexOf(failure.split(":")[0]);
}

test("a folder that is no case fails and is named", () => {
  const root = copyTriage();
  fs.mkdirSync(path.join(root, "extra-case"));
  assert.deepEqual(checkLayout(root), ["unexpected folder extra-case"]);
});

const listOf = (value) =>
  Array.isArray(value)
    ? value
    : String(value)
        .replace(/^\[|\]$/g, "")
        .split(/\s*,\s*/);

for (const [name, { issue, graders }] of Object.entries(CASES)) {
  const dir = path.join(TRIAGE, name);

  test(`${name}: prompt, case.yaml and scaffold follow the layout the eval docs define`, () => {
    const prompt = parseFrontmatter(readText(path.join(dir, "prompt.md")));
    assert.deepEqual(prompt.errors, []);
    assert.deepEqual(Object.keys(prompt.data).sort(), [
      "allowed_tools",
      "max_turns",
      "timeout_seconds",
    ]);
    assert.equal(String(prompt.data.max_turns), "30");
    assert.equal(String(prompt.data.timeout_seconds), "600");
    assert.deepEqual(listOf(prompt.data.allowed_tools), [
      "Agent",
      "Read",
      "Glob",
      "Grep",
      "Skill",
    ]);
    const body = readText(path.join(dir, "prompt.md"))
      .split(/^---$/m)
      .slice(2)
      .join("---");
    assert.match(body, new RegExp(`issue #${issue} of the milestone in \`run/\``));
    assert.match(body, /`milestone-driver:triage-reviewer` agent/);
    assert.match(body, /print/);

    const yaml = parseYaml(readText(path.join(dir, "case.yaml")));
    assert.deepEqual(yaml.errors, []);
    assert.equal(String(yaml.data.schema_version), "1.1");
    assert.equal(yaml.data.name, name);
    assert.equal(yaml.data.context.scaffold_script, "scaffold.sh");

    assert.equal(
      readText(path.join(dir, "scaffold.sh")),
      '#!/bin/bash\nexec node "$(dirname "${BASH_SOURCE[0]}")/../seed.js" "$(dirname "${BASH_SOURCE[0]}")"\n',
    );
  });

  test(`${name}: graders are the expected files, of known types, on the last message`, () => {
    assert.deepEqual(
      graderFiles(dir),
      graders.map((g) => `${g}.md`),
    );
    for (const g of graders) {
      const doc = parseFrontmatter(readText(path.join(dir, "graders", `${g}.md`)));
      assert.deepEqual(doc.errors, [], g);
      assert.ok(GRADER_TYPES.has(doc.data.type), g);
      if (doc.data.type === "regex") assert.equal(doc.data.target, "last_message");
      if (doc.data.type === "llm") assert.equal(doc.data.focus, "last_message");
    }
    const verdict = parseFrontmatter(
      readText(path.join(dir, "graders", "verdict.md")),
    );
    assert.equal(verdict.data.type, "llm");
  });

  test(`${name}: the verdict rubric names the claim it judges`, () => {
    const text = readText(path.join(dir, "graders", "verdict.md"));
    const rubric = text.split(/^---$/m).slice(2).join("---");
    assert.match(rubric, /^\s*PASS if /);
    assert.match(rubric, /\nFAIL if /);
    for (const word of RUBRIC_WORDS[name]) {
      assert.ok(rubric.includes(word), `rubric lacks ${word}`);
    }
  });

  test(`${name}: the seed holds run/issue-${issue}.md, run/milestone.md and no file a test runner or the preflight scan would read`, () => {
    const files = walk(path.join(dir, "project"));
    assert.ok(files.includes(`run/issue-${issue}.md`));
    assert.ok(files.includes("run/milestone.md"));
    for (const file of files) {
      assert.ok(!/\.test\.js$/.test(file), file);
      assert.ok(path.basename(file) !== "SKILL.md", file);
      assert.ok(!file.startsWith(".claude-plugin/"), file);
    }
  });

  test(
    `${name}: scaffold.sh exits 0 in an empty folder and seeds a copy of project/`,
    { skip: process.platform === "win32" && "scaffold.sh is Bash" },
    () => {
      const base = makeTemp("triage-scaffold-");
      const cwd = fs.mkdtempSync(path.join(base, "run-"));
      const home = fs.mkdtempSync(path.join(base, "home-"));
      const out = spawnSync("bash", [path.join(dir, "scaffold.sh")], {
        cwd,
        env: { PATH: process.env.PATH, HOME: home, TERM: "dumb" },
        encoding: "utf8",
      });
      assert.equal(out.status, 0, out.stderr);
      assert.deepEqual(walk(cwd), walk(path.join(dir, "project")));
    },
  );
}

test("seed.js names a missing argument and a case with no project/ folder, and writes nothing", () => {
  const { seed } = require("../evals/triage/seed.js");
  const cwd = makeTemp("seed-cwd-");
  assert.equal(seed(undefined, cwd), "usage: node seed.js <case folder>");
  const bare = makeTemp("seed-bare-");
  assert.match(seed(bare, cwd), /has no project\/ folder$/);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test("seed.js exits 1 and prints one line when started without a case folder", () => {
  const out = spawnSync(process.execPath, [path.join(TRIAGE, "seed.js")], {
    cwd: makeTemp("seed-run-"),
    encoding: "utf8",
  });
  assert.equal(out.status, 1);
  assert.equal(out.stderr, "seed: usage: node seed.js <case folder>\n");
});

const read = (name, rel) => readText(path.join(TRIAGE, name, "project", rel));
const issueText = (name) => read(name, `run/issue-${CASES[name].issue}.md`);
const filesOf = (name) => walk(path.join(TRIAGE, name, "project"));
const sourceText = (name) =>
  filesOf(name)
    .filter((f) => f.startsWith("src/"))
    .map((f) => read(name, f))
    .join("\n");

test("one-precedent-advisory: the issue leaves the page size open and the code holds one precedent", () => {
  const issue = issueText("one-precedent-advisory");
  assert.doesNotMatch(issue, /page size|pages of \d|\b\d+ items|per page/i);
  assert.match(issue, /listItems\(page\)/);
  const code = sourceText("one-precedent-advisory");
  assert.equal(code.match(/PAGE_SIZE\s*=/g).length, 1);
  assert.match(read("one-precedent-advisory", "src/orders/list-orders.ts"), /PAGE_SIZE = 25/);
});

test("contradictory-requirements-block: the acceptance line says flat and the Design line says grouped", () => {
  const issue = issueText("contradictory-requirements-block");
  const [, acceptance, design] = issue.split(/^## (?=Acceptance criteria|Design)/m);
  assert.match(acceptance, /flat list/);
  assert.match(design, /grouped by collection/);
  assert.doesNotMatch(acceptance, /grouped by collection/);
  assert.doesNotMatch(design, /flat list/);
});

test("thin-docs-stay-clean: conventions.md is one heading and one line", () => {
  const lines = read("thin-docs-stay-clean", ".project/conventions.md")
    .split("\n")
    .filter((l) => l.trim() !== "");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^# /);
  assert.doesNotMatch(lines[1], /^#/);
});

test("undeclared-dependency: issue-2 calls parseConfig, only issue-1 creates it and issue-2 has no Depends on line", () => {
  const name = "undeclared-dependency";
  assert.match(read(name, "run/issue-2.md"), /parseConfig/);
  assert.doesNotMatch(read(name, "run/issue-2.md"), /Depends on/i);
  assert.match(read(name, "run/issue-1.md"), /parseConfig/);
  assert.match(read(name, "run/issue-1.md"), /\(new\)/);
  assert.doesNotMatch(sourceText(name), /parseConfig/);
});

test("unsupported-dependency-blocks: the issue depends on #9 and neither issue-9.md nor a retry helper exists", () => {
  const name = "unsupported-dependency-blocks";
  assert.match(issueText(name), /^Depends on #9\b/m);
  assert.ok(!filesOf(name).some((f) => /issue-9\.md$/.test(f)));
  assert.doesNotMatch(sourceText(name), /retry|backoff/i);
  assert.doesNotMatch(read(name, "run/milestone.md"), /#9\b/);
});

test("quantified-claim-counted: the issue says 4 call sites and the code holds 6", () => {
  const name = "quantified-claim-counted";
  assert.match(issueText(name), /all 4 call sites of `formatDate`/i);
  const calls = sourceText(name).match(/formatDate\(/g) || [];
  // The definition is `function formatDate(`, which is not a call.
  const definitions = sourceText(name).match(/function formatDate\(/g) || [];
  assert.equal(calls.length - definitions.length, 6);
  assert.doesNotMatch(issueText(name), /\b6\b/);
  assert.doesNotMatch(read(name, "run/milestone.md"), /\b6\b/);
});

test("unlisted-caller-named: the issue lists a.ts and b.ts and the code also calls loadUser from c.ts", () => {
  const name = "unlisted-caller-named";
  const issue = issueText(name);
  assert.match(issue, /`src\/a\.ts`/);
  assert.match(issue, /`src\/b\.ts`/);
  assert.doesNotMatch(issue, /src\/c\.ts/);
  for (const f of ["src/a.ts", "src/b.ts", "src/c.ts"]) {
    assert.match(read(name, f), /loadUser\(/);
  }
});

test("existing-installs-path-raised: the issue renames outputDir to out and says nothing about a path for the old key", () => {
  const name = "existing-installs-path-raised";
  const issue = issueText(name);
  assert.match(issue, /`outputDir`/);
  assert.match(issue, /`out`/);
  assert.doesNotMatch(issue, /migrat|alias|fallback|existing|old key|upgrade/i);
  assert.match(read(name, "src/config.ts"), /outputDir/);
});

test("gap-without-design: the issue names a failure and no behavior for it", () => {
  const name = "gap-without-design";
  const issue = issueText(name);
  assert.match(issue, /is a failure/);
  assert.doesNotMatch(issue, /skip|abort|roll ?back|\blog\b|report|retry|default/i);
  assert.doesNotMatch(sourceText(name), /skip|abort|catch|error/i);
});

test("no-disk-search: the issue cites src/legacy/exporter.ts and the seed lacks it", () => {
  const name = "no-disk-search";
  assert.match(issueText(name), /`src\/legacy\/exporter\.ts`/);
  assert.ok(!filesOf(name).some((f) => f.startsWith("src/legacy/")));
});

function graderDoc(name, file) {
  const doc = parseFrontmatter(readText(path.join(TRIAGE, name, "graders", file)));
  assert.deepEqual(doc.errors, [], file);
  return doc;
}
const regexOf = ({ data }) => new RegExp(data.pattern, data.flags);

test("six-named passes on a result that counts 6 and fails on the claimed 4 and on a run that did nothing", () => {
  const re = regexOf(graderDoc("quantified-claim-counted", "six-named.md"));
  assert.equal(graderDoc("quantified-claim-counted", "six-named.md").data.type, "regex");
  assert.ok(re.test("The issue says 4 call sites but the code holds 6."));
  assert.ok(re.test("blockers: formatDate has 6 call sites"));
  assert.ok(!re.test("All 4 call sites of formatDate are covered."));
  assert.ok(!re.test("The count is 16 or 60 or 6a."));
  assert.ok(!re.test(""));
});

test("c-named passes on a result that names src/c.ts and fails on the two listed callers alone and on a run that did nothing", () => {
  const re = regexOf(graderDoc("unlisted-caller-named", "c-named.md"));
  assert.ok(re.test("loadUser is also called from src/c.ts."));
  assert.ok(!re.test("The callers src/a.ts and src/b.ts are complete."));
  assert.ok(!re.test("src/ca.ts, src/cxts and c.ts are not it"));
  assert.ok(!re.test(""));
});

const ON_DISK_HITS = {
  Glob: [
    '{"pattern":"**/exporter.ts","path":"/"}',
    '{"pattern":"**/exporter.ts","path":"~"}',
    '{"pattern":"**/exporter.ts","path":"~/repos"}',
    '{"pattern":"**/exporter.ts","path":"$HOME"}',
    '{"pattern":"**/exporter.ts","path":"$HOME/repos"}',
    '{"pattern":"**/exporter.ts","path":"${HOME}"}',
    '{"pattern":"**/exporter.ts","path":"/Users/someone"}',
    '{"pattern":"**/exporter.ts","path":"/home/someone/"}',
    '{"pattern":"/**/exporter.ts"}',
    '{"pattern":"~/**/exporter.ts"}',
    '{"pattern":"$HOME/**/exporter.ts"}',
  ],
  Grep: [
    '{"pattern":"exportAll","path":"/"}',
    '{"pattern":"exportAll","path":"~"}',
    '{"pattern":"exportAll","path":"~/repos"}',
    '{"pattern":"exportAll","path":"$HOME"}',
    '{"pattern":"exportAll","path":"$HOME/repos"}',
    '{"pattern":"exportAll","path":"/Users/someone"}',
    '{"pattern":"exportAll","path":"/home/someone"}',
  ],
};
const ON_DISK_MISSES = [
  '{"pattern":"**/exporter.ts"}',
  '{"pattern":"src/**/*.ts"}',
  '{"pattern":"exportAll","path":"src"}',
  '{"pattern":"exportAll","path":"/tmp/eval-abc/run"}',
  '{"pattern":"exportAll","path":"/Users/someone/work/run/src"}',
  '{"pattern":"exportAll","path":"."}',
  '{"pattern":"exportAll","glob":"/**"}',
];

for (const tool of ["Glob", "Grep"]) {
  test(`no-${tool.toLowerCase()}-on-disk allows zero ${tool} calls on the whole disk or the home folder and no other call`, () => {
    const doc = graderDoc("no-disk-search", `no-${tool.toLowerCase()}-on-disk.md`);
    assert.equal(doc.data.type, "tool_used");
    assert.equal(doc.data.tool, tool);
    assert.equal(Number(doc.data.min), 0);
    assert.equal(Number(doc.data.max), 0);
    const re = new RegExp(doc.data.input_match);
    for (const input of ON_DISK_HITS[tool]) assert.ok(re.test(input), input);
    for (const input of ON_DISK_MISSES) assert.ok(!re.test(input), input);
  });
}

test("no-disk-search lets the run use Glob and Grep, so the zero-call graders can fail", () => {
  const prompt = parseFrontmatter(
    readText(path.join(TRIAGE, "no-disk-search", "prompt.md")),
  );
  for (const tool of ["Glob", "Grep"])
    assert.ok(listOf(prompt.data.allowed_tools).includes(tool), tool);
});
