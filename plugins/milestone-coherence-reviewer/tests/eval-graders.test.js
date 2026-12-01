"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter, parseYaml } = require("../../../scripts/frontmatter.js");

const EVALS = path.resolve(__dirname, "..", "evals");
const COMMAND = "/milestone-coherence-reviewer:review";

function writeUp({ checked = "- Read the diff.", findings = "None.", filing = "None." }) {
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
    "None.",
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

test("the six case folders exist and the four finding cases have listed-not-filed.md", () => {
  for (const name of Object.keys(CASES)) {
    assert.ok(fs.statSync(path.join(EVALS, name)).isDirectory(), name);
    assert.equal(parseYaml(read(name, "case.yaml")).data.name, name);
  }
  for (const name of ["sibling-divergence", "stale-convention-doc", "domain-skill-only", "app-scope"]) {
    assert.ok(fs.existsSync(path.join(EVALS, name, "graders", "listed-not-filed.md")), name);
  }
});

for (const [name, sample] of Object.entries(CASES)) {
  test(`${name}: the graders are the expected files, typed regex or llm`, () => {
    const expected = [...Object.keys(sample.bad), ...LLM[name]].sort();
    assert.deepEqual(fs.readdirSync(path.join(EVALS, name, "graders")).sort(), expected);
    for (const file of Object.keys(sample.bad)) {
      assert.equal(grader(name, file).data.type, "regex", file);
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

  test(`${name}: prompt.md is the review command${name === "app-scope" ? " plus app" : ""} and nothing else`, () => {
    const doc = parseFrontmatter(read(name, "prompt.md"));
    assert.deepEqual(doc.errors, []);
    assert.equal(doc.body, `${COMMAND}${name === "app-scope" ? " app" : ""}\n`);
  });
}
