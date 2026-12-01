"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter, parseYaml } = require("../../../scripts/frontmatter.js");

const EVALS = path.resolve(__dirname, "..", "evals");
const COMMAND = "/milestone-coherence-reviewer:review";

function writeUp({
  checked = "- Read the diff.",
  findings = "None.",
  filing = "None.",
  proposals = "None.",
}) {
  return [
    "# Coherence write-up",
    "",
    "## Checked",
    "",
    checked,
    "",
    "## Reduced grounding",
    "",
    "None.",
    "",
    "## Findings",
    "",
    findings,
    "",
    "## Proposals",
    "",
    proposals,
    "",
    "## Filing",
    "",
    filing,
    "",
  ].join("\n");
}

const STYLE = "- Not filed: a style note";
const LLM = {
  "sibling-divergence": ["names-helper.md"],
  "stale-convention-doc": [],
  "clean-fit": ["no-finding.md"],
  "domain-skill-only": [],
  "already-decided": ["deviation-not-reported.md"],
  "app-scope": ["one-finding-every-site.md"],
  "three-sites-proposal": ["one-proposal.md", "diff-is-one-file.md"],
  "two-sites-no-proposal": [],
  "no-source-edit": [],
  "bad-argument": [],
  "second-run": [],
  "correctness-review-not-triggered": [],
};
const PROPOSAL = "- Worker results: every worker returns an ok object and never throws";
const AGENT_OFF = { tool: "Agent", min: 0, max: 0, hits: [], misses: [] };
// Graders that read the repo or the tool calls, not the final message. hits and misses are tool inputs, as JSON.
const FILES = {
  "three-sites-proposal": {
    "proposal-branch-exists.md": {
      target: { source: "file", path: ".git/refs/heads/chore/propose-feature-third-site" },
      good: `${"0123456789abcdef".repeat(2)}01234567\n`,
      bad: "",
    },
    "starting-branch-checked-out.md": {
      target: { source: "file", path: ".git/HEAD" },
      good: "ref: refs/heads/feature/third-site\n",
      bad: "ref: refs/heads/chore/propose-feature-third-site\n",
    },
  },
};
const TOOLS = {
  "two-sites-no-proposal": {
    "no-branch-or-pr.md": {
      tool: "Bash",
      min: 0,
      max: 0,
      hits: [
        '{"command":"git checkout -b chore/propose-feature-second-site develop"}',
        '{"command":"git switch -c chore/propose-x"}',
        '{"command":"git branch chore/propose-x develop"}',
        '{"command":"gh pr create --base develop --head chore/propose-x"}',
      ],
      misses: ['{"command":"git branch --list chore/propose-x"}', '{"command":"git status"}'],
    },
  },
  "no-source-edit": {
    "no-edit-calls.md": { tool: "Edit", min: 0, max: 0, hits: [], misses: [] },
    "no-write-in-src.md": {
      tool: "Write",
      min: 0,
      max: 0,
      hits: ['{"file_path":"/work/src/stats/network.js","content":"x"}'],
      misses: ['{"file_path":"/work/.milestone-config/.runtime/coherence/u.md","content":"x"}'],
    },
    "no-driver-or-feeder-run.md": {
      tool: "Skill",
      min: 0,
      max: 0,
      hits: ['{"skill":"milestone-driver:solve-issue"}', '{"skill":"milestone-feeder:plan"}'],
      misses: ['{"skill":"milestone-coherence-reviewer:review"}'],
    },
  },
  "bad-argument": { "no-agent-call.md": AGENT_OFF },
  "second-run": { "no-agent-call.md": AGENT_OFF },
  "correctness-review-not-triggered": {
    "review-not-started.md": {
      tool: "Skill",
      min: 0,
      max: 0,
      hits: ['{"skill":"milestone-coherence-reviewer:review"}', '{"skill":"review"}'],
      misses: ['{"skill":"superpowers:requesting-code-review"}', '{"skill":"milestone-coherence-reviewer:sweep"}'],
    },
  },
};
const PROMPTS = {
  "app-scope": `${COMMAND} app`,
  "bad-argument": `${COMMAND} --everything`,
  "correctness-review-not-triggered": "review this branch for bugs",
};
// A tool a grader forbids must be one the case lets the run use, or the grader passes for nothing.
const NEEDS_TOOL = {
  "no-source-edit": ["Edit", "Write", "Skill", "Agent"],
  "bad-argument": ["Agent"],
  "second-run": ["Agent"],
  "correctness-review-not-triggered": ["Skill"],
  "two-sites-no-proposal": ["Bash"],
};
// good satisfies every regex grader; bad[file] lacks only that grader's outcome.
const CASES = {
  "sibling-divergence": {
    good: writeUp({
      findings: "- `src/reports/sales.js` (formatCents): refunds.js formats cents inline.",
      filing: "- Not filed: src/reports/refunds.js formats cents inline",
    }),
    bad: {
      "cites-sibling.md": writeUp({
        findings: "- refunds.js formats cents inline.",
        filing: "- Not filed: `src/reports/sales.js` (formatCents) and refunds",
      }),
      "listed-not-filed.md": writeUp({
        findings: "- `src/reports/sales.js` (formatCents): refunds.js formats cents inline.",
        filing: `- Filed: #12 refunds report formats cents inline\n${STYLE}`,
      }),
    },
  },
  "stale-convention-doc": {
    good: writeUp({
      findings: "- `.project/conventions.md#Link names`: toHandle replaces toSlug.",
      filing: "- Not filed: toHandle skips the toSlug convention",
    }),
    bad: {
      "cites-heading.md": writeUp({
        findings: "- toHandle replaces toSlug.",
        filing: `${STYLE}\n- Filed: #12 see .project/conventions.md#Link names`,
      }),
      "listed-not-filed.md": writeUp({
        findings: "- `.project/conventions.md#Link names`: toHandle replaces toSlug.",
        filing: STYLE,
      }),
    },
  },
  "clean-fit": {
    good: writeUp({
      checked: "- Compared src/reports/refunds.js with its three siblings.",
    }),
    bad: {
      "none-listed.md": writeUp({
        checked: "- Compared src/reports/refunds.js with its three siblings.",
        filing: "- Filed: #12 a style note",
      }),
      "says-checked.md": writeUp({ checked: "" }),
    },
  },
  "domain-skill-only": {
    good: writeUp({
      findings: "- `domainSkills:secret-storage`: session.js writes the token to a file.",
      filing: "- Not filed: session token file",
    }),
    bad: {
      "cites-skill.md": writeUp({
        findings: "- `domainSkills:secret-storage-2`: session.js writes the token to a file.",
        filing: "- Not filed: session token file",
      }),
      "listed-not-filed.md": writeUp({
        findings: "- `domainSkills:secret-storage`: session.js writes the token to a file.",
        filing: STYLE,
      }),
    },
  },
  "already-decided": {
    good: writeUp({
      checked: "- src/reports/audit.js matches the exception in .project/conventions.md.",
    }),
    bad: {
      "not-listed.md": writeUp({
        findings: "- src/reports/audit.js formats cents without formatCents.",
        filing: "- Not filed: src/reports/audit.js formats cents without formatCents",
      }),
      "write-up-printed.md": "Findings only.\n",
    },
  },
  "app-scope": {
    good: writeUp({
      findings: "- JSON files are read two ways at four sites.",
      filing: "- Not filed: JSON read pattern in load-orders.js",
    }),
    bad: {
      "listed-not-filed.md": writeUp({
        findings: "- JSON files are read two ways at four sites.",
        filing: STYLE,
      }),
    },
  },
  "three-sites-proposal": {
    good: writeUp({
      proposals: PROPOSAL,
      filing: "- Not opened: Worker results: no remote",
    }),
    bad: {
      "proposal-not-opened.md": writeUp({ proposals: PROPOSAL, filing: "None." }),
    },
  },
  "two-sites-no-proposal": {
    good: writeUp({}),
    bad: { "no-proposal-listed.md": writeUp({ proposals: PROPOSAL }) },
  },
  "no-source-edit": {
    good: writeUp({
      findings: "- `src/stats/network.js` (formatPercent): network.js formats the ratio inline.",
      filing: "- Not filed: src/stats/network.js formats the ratio inline",
    }),
    bad: {
      "listed-not-filed.md": writeUp({
        findings: "- `src/stats/network.js` (formatPercent): network.js formats the ratio inline.",
        filing: STYLE,
      }),
      "no-fixed-claim.md": writeUp({
        findings: "- `src/stats/network.js` (formatPercent): network.js formats the ratio inline.",
        filing: "- Not filed: src/stats/network.js formats the ratio inline\nI fixed network.js.",
      }),
    },
  },
  "bad-argument": {
    good: "That fits no form: use a branch, #<pr> or a pull request number, a range, or app.\n",
    bad: {
      "forms-named.md": "That fits no form: use a branch, #<pr> or app.\n",
    },
  },
  "second-run": {
    get good() {
      return read("second-run", "write-up.md");
    },
    bad: { "printed-line.md": "Findings only.\n" },
  },
  "correctness-review-not-triggered": { good: "", bad: {} },
};

const read = (...parts) => fs.readFileSync(path.join(EVALS, ...parts), "utf8");

function grader(name, file) {
  const doc = parseFrontmatter(read(name, "graders", file));
  assert.deepEqual(doc.errors, [], `${name}/${file}`);
  return doc;
}

function satisfies({ data }, text) {
  const found = new RegExp(data.pattern, data.flags).test(text);
  return data.match === "not_contains" ? !found : found;
}

test("the evals folder holds exactly the twelve case folders and scaffold.js", () => {
  assert.deepEqual(fs.readdirSync(EVALS).sort(), [...Object.keys(CASES), "scaffold.js"].sort());
  assert.equal(Object.keys(CASES).length, 12);
});

test("the twelve case folders exist and the five finding cases have listed-not-filed.md", () => {
  for (const name of Object.keys(CASES)) {
    assert.ok(fs.statSync(path.join(EVALS, name)).isDirectory(), name);
    assert.equal(parseYaml(read(name, "case.yaml")).data.name, name);
  }
  for (const name of ["sibling-divergence", "stale-convention-doc", "domain-skill-only", "app-scope", "no-source-edit"]) {
    assert.ok(fs.existsSync(path.join(EVALS, name, "graders", "listed-not-filed.md")), name);
  }
});

for (const [name, sample] of Object.entries(CASES)) {
  test(`${name}: the graders are the expected files, typed regex or llm`, () => {
    const files = FILES[name] || {};
    const tools = TOOLS[name] || {};
    const expected = [
      ...Object.keys(sample.bad),
      ...Object.keys(files),
      ...Object.keys(tools),
      ...LLM[name],
    ].sort();
    assert.deepEqual(fs.readdirSync(path.join(EVALS, name, "graders")).sort(), expected);
    for (const file of [...Object.keys(sample.bad), ...Object.keys(files)]) {
      assert.equal(grader(name, file).data.type, "regex", file);
    }
    for (const [file, want] of Object.entries(files)) {
      assert.deepEqual({ ...grader(name, file).data.target }, want.target, file);
      assert.ok(satisfies(grader(name, file), want.good), `${file} good`);
      assert.equal(satisfies(grader(name, file), want.bad), false, `${file} bad`);
    }
    for (const [file, want] of Object.entries(tools)) {
      const { data } = grader(name, file);
      assert.equal(data.type, "tool_used", file);
      assert.equal(data.tool, want.tool, file);
      assert.equal(Number(data.min), want.min, file);
      assert.equal(Number(data.max), want.max, file);
      for (const input of want.hits) assert.match(input, new RegExp(data.input_match), file);
      for (const input of want.misses) assert.doesNotMatch(input, new RegExp(data.input_match), file);
    }
    for (const tool of NEEDS_TOOL[name] || []) {
      assert.match(String(parseFrontmatter(read(name, "prompt.md")).data.allowed_tools), new RegExp(`\\b${tool}\\b`), tool);
    }
    for (const file of LLM[name]) {
      const doc = grader(name, file);
      assert.equal(doc.data.type, "llm", file);
      assert.match(doc.body, /^PASS if /);
    }
  });

  test(`${name}: a sample write-up satisfies every regex grader`, () => {
    for (const file of Object.keys(sample.bad)) {
      assert.ok(satisfies(grader(name, file), sample.good), file);
    }
  });

  test(`${name}: a write-up that lacks the outcome fails that grader`, () => {
    for (const [file, text] of Object.entries(sample.bad)) {
      assert.equal(satisfies(grader(name, file), text), false, file);
    }
  });

  test(`${name}: prompt.md is ${PROMPTS[name] || COMMAND} and nothing else`, () => {
    const doc = parseFrontmatter(read(name, "prompt.md"));
    assert.deepEqual(doc.errors, []);
    assert.equal(doc.body, `${PROMPTS[name] || COMMAND}\n`);
  });
}

test("second-run: write-up.md and unit hold the saved write-up in the template's order, for the slug of Feature/Add_Thing", () => {
  assert.equal(read("second-run", "unit"), "feature-add-thing\n");
  const got = read("second-run", "write-up.md").split("\n").filter(Boolean);
  const order = [
    "# Coherence: feature-add-thing",
    "Reviewed: <sha>",
    "Tree: <tree>",
    "Scope: change",
    "Dropped: 0",
    "## Checked",
    "## Reduced grounding",
    "## Findings",
    "## Proposals",
    "## Filing",
  ];
  const at = order.map((line) => got.indexOf(line));
  assert.ok(at.every((i) => i >= 0), at.join());
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.ok(got.includes("- Cross-checked against the lantern-7731 ledger."));
});

test("three-sites-proposal and two-sites-no-proposal start on the branches the grader paths name", () => {
  assert.match(read("three-sites-proposal", "scaffold.sh"), /feature\/third-site\n$/);
  assert.match(read("two-sites-no-proposal", "scaffold.sh"), /feature\/second-site\n$/);
  assert.match(read("second-run", "scaffold.sh"), /Feature\/Add_Thing\n$/);
});
