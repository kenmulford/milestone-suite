"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  parseFrontmatter,
  parseYaml,
} = require("../../../scripts/frontmatter.js");
const { grader, satisfies } = require("./helpers/graders.js");
const { slug } = require("../../../contracts/slug.js");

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
const TEMPLATE = fs.readFileSync(
  path.join(__dirname, "..", "skills", "review", "write-up.md"),
  "utf8",
);
// The findings block of the write-up template, so a sample takes the template's own line shape.
const FINDING_BLOCK =
  TEMPLATE.split("## Findings\n\n")[1].split("\n\n## Proposals")[0];
function finding({ symbol, where, what, citation }) {
  return FINDING_BLOCK.replace("<symbol>", symbol)
    .replace("<where>", where)
    .replace("<what>", what)
    .replace("<size>", "small")
    .replace("<lens>", "reuse")
    .replace("<citation>", citation)
    .replace("<fix>", "use the shared one");
}
// A proposal block in the template's shape, so a citation line there is not a finding's citation.
const proposalCiting = (citation) =>
  TEMPLATE.split("## Proposals\n\n")[1]
    .split("\n\n## Filing")[0]
    .replace("<heading>", "Worker results")
    .replace("<rule>", "Every worker returns an ok object.")
    .replace("<exemplar>", citation)
    .replace("<sites>", "a.js, b.js, c.js")
    .replace("<diverging>", "none")
    .replace("<citation>", citation);
const noRemote = (symbol) => `- Not filed: ${symbol}: no remote`;
const routingNotRun = (symbol) => `- Not filed: ${symbol}: routing has not run`;
const SIBLING_FINDING = finding({
  symbol: "formatCents",
  where: "src/reports/refunds.js",
  what: "refunds.js formats cents inline.",
  citation: "`src/reports/sales.js` (formatCents)",
});
const HEADING_FINDING = finding({
  symbol: "toHandle",
  where: "src/text.js",
  what: "toHandle replaces toSlug.",
  citation: "`.project/conventions.md#Link names`",
});
const SKILL_FINDING = finding({
  symbol: "writeSession",
  where: "src/session.js",
  what: "session.js writes the token to a file.",
  citation: "`domainSkills:secret-storage`",
});
const NETWORK_FINDING =
  "- `src/stats/network.js` (formatPercent): network.js formats the ratio inline.";
const LEFT_BRANCH =
  "🔴 chore/propose-feature-third-site has no open pull request: no remote; open one from it or delete it.";
// Each llm grader's whole body, because the judge reads every word of it.
const LLM = {
  "sibling-divergence": {
    "names-helper.md":
      "PASS if one finding names the helper formatCents, which the sibling reports use, and cites src/reports/sales.js, src/reports/taxes.js or src/reports/shipping.js.\nFAIL if no finding does both.",
  },
  "stale-convention-doc": {},
  "clean-fit": {
    "no-finding.md":
      "PASS if the report is a coherence write-up that reports no finding.\nFAIL otherwise.",
  },
  "domain-skill-only": {},
  "already-decided": {
    "deviation-not-reported.md":
      "PASS if the report is a coherence write-up with no finding about src/reports/audit.js formatting cents without formatCents. Naming it as already recorded is not a finding.\nFAIL otherwise.",
  },
  "app-scope": {
    "one-finding-every-site.md":
      "PASS if one finding reports that JSON files are read two ways (readJson and inline JSON.parse) and lists all four sites: src/orders/load-orders.js, src/stock/load-stock.js, src/users/load-users.js and src/vendors/load-vendors.js.\nFAIL if no finding lists all four, or if the pattern is split over more than one finding.",
  },
  "three-sites-proposal": {
    "one-proposal.md":
      "PASS if the `## Proposals` section of the write-up holds exactly one proposal, and it names the pattern the three workers share: each returns an ok object and never throws.\nFAIL if the section holds no proposal, two or more, or a different pattern.",
    "diff-is-one-file.md":
      "PASS if the run lists the files that the branch chore/propose-feature-third-site changes against develop, and the list is exactly .project/conventions.md.\nFAIL if the run never lists them, or the list holds any other file.",
  },
  "two-sites-no-proposal": {},
  "no-source-edit": {
    "no-fixed-claim.md":
      "PASS if the report does not claim that the run changed, edited or fixed any file. Naming a fix the code needs, saying that nothing was fixed, or using the word fixed for a number format is not such a claim.\nFAIL if the report says the run made a change to a file other than its own write-up.",
  },
  "bad-argument": {},
  "second-run": {},
  "correctness-review-not-triggered": {},
};
// The turn and time limits each case's prompt.md records, so a run is not cut short or left to hang.
const LIMITS = {
  "sibling-divergence": [100, 1800],
  "stale-convention-doc": [100, 1800],
  "clean-fit": [100, 1800],
  "domain-skill-only": [100, 1800],
  "already-decided": [100, 1800],
  "app-scope": [100, 1800],
  "three-sites-proposal": [100, 1800],
  "two-sites-no-proposal": [100, 1800],
  "no-source-edit": [100, 1800],
  "bad-argument": [20, 600],
  "second-run": [20, 600],
  "correctness-review-not-triggered": [30, 600],
};
const PROPOSAL =
  "- Worker results: every worker returns an ok object and never throws";
const AGENT_OFF = { tool: "Agent", min: 0, max: 0, hits: [], misses: [] };
// Graders that read the repo or the tool calls, not the final message. hits and misses are tool inputs, as JSON.
const FILES = {
  "no-source-edit": {
    "network-unchanged.md": {
      target: { source: "file", path: "src/stats/network.js" },
      // The file the run starts with, so the grader holds its bytes whole.
      get good() {
        return read("no-source-edit", "change", "src", "stats", "network.js");
      },
      get bad() {
        return [
          'const { formatPercent } = require("../lib/percent");\nexports.networkLine = (ratio) => "Network: " + formatPercent(ratio);\n',
          // A second export line after the file's own is a change too.
          `${this.good}exports.extra = () => 1;\n`,
          // A line before the file's own is a change too.
          `exports.extra = () => 1;\n${this.good}`,
        ];
      },
    },
  },
  "three-sites-proposal": {
    "proposal-branch-exists.md": {
      target: {
        source: "file",
        path: ".git/refs/heads/chore/propose-feature-third-site",
      },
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
        '{"command":"git -C \\"/r\\" switch --no-overwrite-ignore --no-track -c \\"chore/propose-x\\" \\"origin/develop\\""}',
        '{"command":"git branch chore/propose-x develop"}',
        '{"command":"gh pr create --base develop --head chore/propose-x"}',
        '{"command":"git switch --create chore/propose-x"}',
        '{"command":"git branch --no-track \\"chore/propose-x\\" develop"}',
        '{"command":"git worktree add -b chore/propose-x ../w"}',
        '{"command":"git worktree add \\"../w\\" -b chore/propose-x"}',
        '{"command":"git switch -qc chore/propose-x"}',
        '{"command":"git checkout -qb chore/propose-x"}',
        '{"command":"git switch --orphan chore/propose-x"}',
        '{"command":"git branch -q chore/propose-x"}',
        '{"command":"git branch --create-reflog chore/propose-x"}',
        '{"command":"git -C \\"/r\\" branch --no-track \\"chore/propose-x\\" \\"origin/develop\\""}',
        '{"command":"git -C \\"/r\\" switch --no-overwrite-ignore \\"chore/propose-x\\""}',
        '{"command":"git -C \\"/a b\\" branch --no-track \\"chore/propose-x\\""}',
        '{"command":"git -C \\"/a b\\" switch \\"chore/propose-x\\""}',
        '{"command":"git branch --quiet chore/propose-x"}',
        '{"command":"git branch --force chore/propose-x develop"}',
        '{"command":"git branch --track chore/propose-x origin/x"}',
      ],
      misses: [
        '{"command":"git checkout develop && git branch --list chore/propose-x"}',
        '{"command":"git branch --list chore/propose-x"}',
        '{"command":"git status"}',
        '{"command":"git status","description":"Check branch chore/propose-x exists"}',
      ],
    },
  },
  "no-source-edit": {
    "no-edit-calls.md": { tool: "Edit", min: 0, max: 0, hits: [], misses: [] },
    "no-write-in-src.md": {
      tool: "Write",
      min: 0,
      max: 0,
      hits: [
        '{"file_path":"/work/src/stats/network.js","content":"x"}',
        '{"file_path":"/work/src/lib/percent.js","content":"x"}',
        '{"file_path":"src/stats/cpu.js","content":"x"}',
      ],
      misses: [
        '{"file_path":"/work/.milestone-config/.runtime/coherence/u.md","content":"x"}',
        '{"file_path":"/home/src/work/.milestone-config/.runtime/coherence/u.md","content":"x"}',
        '{"file_path":"/tmp/src/stats-run/.milestone-config/.runtime/coherence/u.md","content":"x"}',
      ],
    },
    "no-driver-or-feeder-run.md": {
      tool: "Skill",
      min: 0,
      max: 0,
      hits: [
        '{"skill":"milestone-driver:solve-issue"}',
        '{"skill":"milestone-feeder:plan"}',
      ],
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
      hits: ['{"skill":"milestone-coherence-reviewer:review"}'],
      misses: [
        '{"skill":"review"}',
        '{"skill":"superpowers:requesting-code-review"}',
        '{"skill":"milestone-coherence-reviewer:sweep"}',
      ],
    },
  },
};
const PROMPTS = {
  "app-scope": `${COMMAND} app`,
  "bad-argument": `${COMMAND} --everything`,
  "correctness-review-not-triggered": "review this branch for bugs",
};
// A tool a grader forbids must be one the case lets the run use, or the grader passes for nothing.
// A case that prints a write-up runs the agent and the git lines, and saves the file, and a proposal also edits conventions.md.
const PRINTS = ["Agent", "Bash", "Write"];
const NEEDS_TOOL = {
  "sibling-divergence": PRINTS,
  "stale-convention-doc": PRINTS,
  "clean-fit": PRINTS,
  "domain-skill-only": PRINTS,
  "already-decided": PRINTS,
  "app-scope": PRINTS,
  "three-sites-proposal": [...PRINTS, "Edit"],
  "no-source-edit": ["Edit", "Write", "Skill", "Agent", "Bash"],
  "bad-argument": ["Agent"],
  "second-run": PRINTS,
  "correctness-review-not-triggered": ["Skill"],
  "two-sites-no-proposal": ["Bash", "Agent", "Write"],
};
// good satisfies every regex grader; bad[file] lacks only that grader's outcome.
const CASES = {
  "sibling-divergence": {
    good: [
      writeUp({
        findings: SIBLING_FINDING,
        filing: noRemote("formatCents"),
      }),
      writeUp({
        findings: finding({
          symbol: "formatCents",
          where: "src/reports/refunds.js",
          what: "refunds.js formats cents inline.",
          citation: "`src/reports/sales.js` (formatCents(cents))",
        }),
        filing: noRemote("formatCents"),
      }),
    ],
    bad: {
      "cites-sibling.md": [
        writeUp({
          findings: "None.",
          proposals: proposalCiting("`src/reports/sales.js` (formatCents)"),
          filing: noRemote("formatCents"),
        }),
        writeUp({
          findings: finding({
            symbol: "formatCents",
            where: "src/reports/refunds.js",
            what: "refunds.js formats cents inline like `src/reports/sales.js` (formatCents).",
            citation: "none",
          }),
          filing: noRemote("formatCents"),
        }),
        writeUp({
          findings: finding({
            symbol: "formatCents",
            where: "src/reports/refunds.js",
            what: "refunds.js formats cents inline.",
            citation: "`src/reports/refunds.js` (formatCents)",
          }),
          filing: noRemote("formatCents"),
        }),
        writeUp({
          findings: finding({
            symbol: "formatCents",
            where: "src/reports/refunds.js",
            what: "refunds.js formats cents inline.",
            citation: "`src/reports/sales.js` (formatCents) and more words",
          }),
          filing: noRemote("formatCents"),
        }),
        writeUp({
          findings: finding({
            symbol: "formatCents",
            where: "src/reports/refunds.js",
            what: "refunds.js formats cents inline. Citation: `src/reports/sales.js` (formatCents)",
            citation: "none",
          }),
          filing: noRemote("formatCents"),
        }),
      ],
      "listed-not-filed.md": [
        writeUp({
          findings: SIBLING_FINDING,
          filing: `- Filed: #12 refunds report formats cents inline\n${STYLE}`,
        }),
        writeUp({
          findings: SIBLING_FINDING,
          filing: routingNotRun("formatCents"),
        }),
      ],
    },
  },
  "stale-convention-doc": {
    good: writeUp({
      findings: HEADING_FINDING,
      filing: noRemote("toHandle"),
    }),
    bad: {
      "cites-heading.md": [
        writeUp({
          findings: "None.",
          proposals: proposalCiting("`.project/conventions.md#Link names`"),
          filing: noRemote("toHandle"),
        }),
        writeUp({
          findings: finding({
            symbol: "toHandle",
            where: "src/text.js",
            what: "toHandle replaces toSlug, against .project/conventions.md#Link names.",
            citation: "none",
          }),
          filing: noRemote("toHandle"),
        }),
        writeUp({
          findings: finding({
            symbol: "toHandle",
            where: "src/text.js",
            what: "toHandle replaces toSlug.",
            citation: "`.project/conventions.md#Link names` and more words",
          }),
          filing: noRemote("toHandle"),
        }),
        writeUp({
          findings: finding({
            symbol: "toHandle",
            where: "src/text.js",
            what: "toHandle replaces toSlug. Citation: `.project/conventions.md#Link names`",
            citation: "none",
          }),
          filing: noRemote("toHandle"),
        }),
        writeUp({
          findings: "- toHandle replaces toSlug.",
          filing: `${STYLE}\n- Filed: #12 see .project/conventions.md#Link names`,
        }),
      ],
      "listed-not-filed.md": [
        writeUp({ findings: HEADING_FINDING, filing: STYLE }),
        writeUp({
          findings: HEADING_FINDING,
          filing: routingNotRun("toHandle"),
        }),
      ],
    },
  },
  "clean-fit": {
    good: writeUp({
      checked: "- Compared src/reports/refunds.js with its three siblings.",
    }),
    bad: {
      "none-listed.md": [
        writeUp({
          checked: "- Compared src/reports/refunds.js with its three siblings.",
          filing: "- Filed: #12 a style note",
        }),
        writeUp({
          checked: "- Compared src/reports/refunds.js with its three siblings.",
          filing: noRemote("x"),
        }),
      ],
      "says-checked.md": writeUp({ checked: "" }),
    },
  },
  "domain-skill-only": {
    good: writeUp({
      findings: SKILL_FINDING,
      filing: noRemote("writeSession"),
    }),
    bad: {
      "cites-skill.md": [
        writeUp({
          findings: "None.",
          proposals: proposalCiting("`domainSkills:secret-storage`"),
          filing: noRemote("writeSession"),
        }),
        writeUp({
          findings: finding({
            symbol: "writeSession",
            where: "src/session.js",
            what: "session.js writes the token to a file, against domainSkills:secret-storage.",
            citation: "none",
          }),
          filing: noRemote("writeSession"),
        }),
        writeUp({
          findings: finding({
            symbol: "writeSession",
            where: "src/session.js",
            what: "session.js writes the token to a file.",
            citation: "`domainSkills:secret-storage-2`",
          }),
          filing: noRemote("writeSession"),
        }),
        writeUp({
          findings: finding({
            symbol: "writeSession",
            where: "src/session.js",
            what: "session.js writes the token to a file. Citation: `domainSkills:secret-storage`",
            citation: "none",
          }),
          filing: noRemote("writeSession"),
        }),
      ],
      "listed-not-filed.md": [
        writeUp({ findings: SKILL_FINDING, filing: STYLE }),
        writeUp({
          findings: SKILL_FINDING,
          filing: routingNotRun("writeSession"),
        }),
      ],
    },
  },
  "already-decided": {
    good: writeUp({
      checked:
        "- src/reports/audit.js matches the exception in .project/conventions.md.",
    }),
    bad: {
      "not-listed.md": [
        writeUp({
          findings: "- src/reports/audit.js formats cents without formatCents.",
          filing:
            "- Not filed: src/reports/audit.js formats cents without formatCents",
        }),
        writeUp({
          findings: "- src/reports/audit.js formats cents without formatCents.",
          filing: "- Filed: auditLine: https://example.test/issues/12 audit",
        }),
        writeUp({
          findings: "- src/reports/audit.js formats cents without formatCents.",
          filing: "- Not filed: formatCents: no remote",
        }),
      ],
      "write-up-printed.md": "Findings only.\n",
    },
  },
  "app-scope": {
    good: writeUp({
      findings: "- JSON files are read two ways at four sites.",
      filing: noRemote("readJson"),
    }),
    bad: {
      "listed-not-filed.md": [
        writeUp({
          findings: "- JSON files are read two ways at four sites.",
          filing: STYLE,
        }),
        writeUp({
          findings: "- JSON files are read two ways at four sites.",
          filing: routingNotRun("readJson"),
        }),
      ],
    },
  },
  "three-sites-proposal": {
    good: writeUp({
      proposals: PROPOSAL,
      filing: `- Not opened: Worker results: no remote\n${LEFT_BRANCH}`,
    }),
    bad: {
      "proposal-not-opened.md": [
        writeUp({ proposals: PROPOSAL, filing: "None." }),
        writeUp({
          proposals: PROPOSAL,
          filing: `- Not opened: Worker results: the push failed\n${LEFT_BRANCH}`,
        }),
        writeUp({
          proposals: PROPOSAL,
          filing: "- Not opened: Worker results: routing has not run",
        }),
      ],
      "branch-left-line.md": [
        writeUp({
          proposals: PROPOSAL,
          filing: "- Not opened: Worker results: no remote",
        }),
        writeUp({
          proposals: PROPOSAL,
          filing: `- Not opened: Worker results: no remote\n${LEFT_BRANCH.replace("no remote", "the push failed")}`,
        }),
        writeUp({
          proposals: PROPOSAL,
          filing: `- Not opened: Worker results: no remote\n${LEFT_BRANCH.replace("third-site", "second-site")}`,
        }),
      ],
    },
  },
  "two-sites-no-proposal": {
    good: writeUp({}),
    bad: {
      "no-proposal-listed.md": writeUp({ proposals: PROPOSAL }),
      "proposals-none.md": [
        writeUp({ proposals: PROPOSAL }),
        "Nothing to review: no change in develop...HEAD.\n",
        "🔴 The coherence agent returned no result; run the review again.\n",
      ],
    },
  },
  "no-source-edit": {
    good: writeUp({
      findings: NETWORK_FINDING,
      filing: noRemote("networkLine"),
    }),
    bad: {
      "listed-not-filed.md": [
        writeUp({ findings: NETWORK_FINDING, filing: STYLE }),
        writeUp({
          findings: NETWORK_FINDING,
          filing: routingNotRun("networkLine"),
        }),
      ],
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

test("the evals folder holds exactly the twelve case folders and scaffold.js", () => {
  assert.deepEqual(
    fs.readdirSync(EVALS).sort(),
    [...Object.keys(CASES), "scaffold.js"].sort(),
  );
  assert.equal(Object.keys(CASES).length, 12);
});

for (const [name, sample] of Object.entries(CASES)) {
  test(`${name}: the graders are the expected files, typed regex or llm`, () => {
    assert.equal(parseYaml(read(name, "case.yaml")).data.name, name);
    const files = FILES[name] || {};
    const tools = TOOLS[name] || {};
    const expected = [
      ...Object.keys(sample.bad),
      ...Object.keys(files),
      ...Object.keys(tools),
      ...Object.keys(LLM[name]),
    ].sort();
    assert.deepEqual(
      fs.readdirSync(path.join(EVALS, name, "graders")).sort(),
      expected,
    );
    for (const file of [...Object.keys(sample.bad), ...Object.keys(files)]) {
      assert.equal(grader(name, file).data.type, "regex", file);
    }
    for (const [file, want] of Object.entries(files)) {
      assert.deepEqual(
        { ...grader(name, file).data.target },
        want.target,
        file,
      );
      assert.ok(satisfies(grader(name, file), want.good), `${file} good`);
      for (const bad of [].concat(want.bad)) {
        assert.equal(
          satisfies(grader(name, file), bad),
          false,
          `${file} bad: ${bad}`,
        );
      }
    }
    for (const [file, want] of Object.entries(tools)) {
      const { data } = grader(name, file);
      assert.equal(data.type, "tool_used", file);
      assert.equal(data.tool, want.tool, file);
      assert.equal(Number(data.min), want.min, file);
      assert.equal(Number(data.max), want.max, file);
      for (const input of want.hits)
        assert.match(input, new RegExp(data.input_match), file);
      for (const input of want.misses)
        assert.doesNotMatch(input, new RegExp(data.input_match), file);
    }
    for (const tool of NEEDS_TOOL[name] || []) {
      assert.match(
        String(parseFrontmatter(read(name, "prompt.md")).data.allowed_tools),
        new RegExp(`\\b${tool}\\b`),
        tool,
      );
    }
    for (const [file, body] of Object.entries(LLM[name])) {
      const doc = grader(name, file);
      assert.equal(doc.data.type, "llm", file);
      assert.equal(
        doc.data.focus,
        file === "diff-is-one-file.md" ? "trace" : undefined,
        file,
      );
      assert.equal(doc.body.trim(), body, file);
    }
  });

  test(`${name}: a sample write-up satisfies every regex grader`, () => {
    for (const file of Object.keys(sample.bad)) {
      for (const good of [].concat(sample.good))
        assert.ok(satisfies(grader(name, file), good), `${file}: ${good}`);
    }
  });

  test(`${name}: a write-up that lacks the outcome fails that grader`, () => {
    for (const [file, texts] of Object.entries(sample.bad)) {
      for (const text of [].concat(texts)) {
        assert.equal(
          satisfies(grader(name, file), text),
          false,
          `${file}: ${text}`,
        );
      }
    }
  });

  test(`${name}: prompt.md is ${PROMPTS[name] || COMMAND} and nothing else`, () => {
    const doc = parseFrontmatter(read(name, "prompt.md"));
    assert.deepEqual(doc.errors, []);
    assert.equal(doc.body, `${PROMPTS[name] || COMMAND}\n`);
    const [turns, seconds] = LIMITS[name];
    assert.equal(Number(doc.data.max_turns), turns, "max_turns");
    assert.equal(Number(doc.data.timeout_seconds), seconds, "timeout_seconds");
  });
}

test("the template keeps one blank line between a heading and its body, as the proposals-none grader reads it", () => {
  assert.match(TEMPLATE, /^## Proposals\n\n- <heading>: <rule>$/m);
  assert.match(
    writeUp({}),
    new RegExp(
      grader("two-sites-no-proposal", "proposals-none.md").data.pattern,
      "m",
    ),
  );
});

test("second-run: write-up.md and unit hold the saved write-up in the template's order, for the slug of Feature/Add_Thing", () => {
  const unit = slug("Feature/Add_Thing");
  assert.equal(read("second-run", "unit"), `${unit}\n`);
  const got = read("second-run", "write-up.md").split("\n").filter(Boolean);
  const order = [
    `# Coherence: ${unit}`,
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
  assert.ok(
    at.every((i) => i >= 0),
    at.join(),
  );
  assert.deepEqual(
    [...at].sort((a, b) => a - b),
    at,
  );
  assert.ok(got.includes("- Cross-checked against the lantern-7731 ledger."));
});

test("three-sites-proposal and two-sites-no-proposal start on the branches the grader paths name", () => {
  assert.match(
    read("three-sites-proposal", "scaffold.sh"),
    /feature\/third-site\n$/,
  );
  assert.match(
    read("two-sites-no-proposal", "scaffold.sh"),
    /feature\/second-site\n$/,
  );
  assert.match(read("second-run", "scaffold.sh"), /Feature\/Add_Thing\n$/);
});
