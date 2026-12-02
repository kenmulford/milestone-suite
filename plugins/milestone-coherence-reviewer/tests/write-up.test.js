"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { repoPool } = require("../../../tests/helpers/repo.js");
const { skillLines } = require("../../../tests/helpers/skill-lines.js");
const { slug } = require("../../../contracts/slug.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const TEMPLATE_FILE = path.join(PLUGIN, "skills", "review", "write-up.md");
const SECOND_RUN = path.join(
  __dirname,
  "fixtures",
  "live-check",
  "second-run",
  "write-up.md",
);

const makeRepo = repoPool();

const skill = skillLines(SKILL_FILE, {
  parts: { Route: "route.md", Propose: "propose.md" },
});
const { only } = skill;
const skillText = skill.text;
const template = () => fs.readFileSync(TEMPLATE_FILE, "utf8");

// What a review of each case prints: a cited sibling, a cited heading, a cited domain skill, a filled Checked section, a listed proposal, a Filing line, and the line the second-run write-up holds.
const CITES_SIBLING =
  /^## Findings[ \t]*$(?:(?!^## )[\s\S])*?^  - Citation: `?src\/reports\/(?:sales|taxes|shipping)\.js`? \([^\n]+\)`?$/m;
const CITES_HEADING =
  /^## Findings[ \t]*$(?:(?!^## )[\s\S])*?^  - Citation: `?\.project\/conventions\.md#Link names`?$/m;
const CITES_SKILL =
  /^## Findings[ \t]*$(?:(?!^## )[\s\S])*?^  - Citation: `?domainSkills:secret-storage`?$/m;
const SAYS_CHECKED = /^## Checked[ \t]*\n(?:[ \t]*\n)*(?!#)\S/m;
const PROPOSAL_LISTED = /^## Proposals\n(?:[ \t]*\n)*[ \t]*(?:- |\d+\. |### )/m;
const FILING_LINE = /^- (?:Not filed|Filed): /m;
const PRINTED_LINE = /^- Cross-checked against the lantern-7731 ledger\.$/m;

// Headings, the title block lines and the blank lines stay; each run of other lines is one `~`.
function skeleton(lines) {
  const out = [];
  for (const line of lines) {
    if (line.startsWith("# Coherence:")) out.push("# Coherence:");
    else if (/^(Reviewed|Tree|Scope|Dropped): /.test(line))
      out.push(line.slice(0, line.indexOf(":") + 1));
    else if (line === "" || line.startsWith("#")) out.push(line);
    else if (out[out.length - 1] !== "~") out.push("~");
  }
  return out;
}

const fold = (value) => String(value).replace(/\s+/g, " ").trim();
const fillLine = (line, values) =>
  line.replace(/<([^<>]+)>/g, (whole, name) => {
    assert.ok(name in values, `no value for ${whole}`);
    return fold(values[name]);
  });

const SHA = "a".repeat(40);
const TREE = "b".repeat(40);

// Fills the template the way the Save step words it: a block per entry, `None.` for an empty section.
function render({
  commit = null,
  unit,
  dropped,
  sources,
  grounding = [],
  findings = [],
  proposals = [],
  scope = "change",
}) {
  const lines = template().split("\n");
  const body = commit ? lines : lines.slice(2);
  const out = [];
  let i = 0;
  const entries = {
    "## Checked": Object.entries(sources).map(([key, text]) => ({ key, text })),
    "## Reduced grounding": grounding.map((g) => ({ grounding: g })),
    "## Findings": findings,
    "## Proposals": proposals.map((p) => ({
      ...p,
      sites: p.sites.join(", "),
      diverging: p.diverging.join(", ") || "none",
    })),
    "## Filing": findings,
  };
  while (i < body.length) {
    const line = body[i];
    if (!(line in entries)) {
      out.push(
        fillLine(line, {
          unit,
          n: dropped,
          sha: SHA,
          tree: TREE,
          scope,
          "head commit": "",
          ...(commit || {}),
        }),
      );
      i += 1;
      continue;
    }
    out.push(line, "");
    let j = i + 2;
    const block = [];
    while (j < body.length && body[j] !== "") block.push(body[j++]);
    if (entries[line].length === 0) out.push("None.");
    for (const entry of entries[line])
      for (const l of block) out.push(fillLine(l, entry));
    i = j;
  }
  return out.join("\n");
}

const SOURCES = {
  "app-grep": "Read src/a.js against src/b.js.",
  "project-docs": "Read the conventions doc.",
  "domain-skills": "None named.",
};
const FINDING = {
  symbol: "formatCents",
  lens: "reuse",
  size: "drift-small",
  where: "src/reports/refunds.js:12",
  what: "formats cents by hand,\nwhere the sibling reports call the helper",
  citation: "src/reports/sales.js (formatCents)",
  fix: "call formatCents",
};
const PROPOSAL = {
  heading: "Workers return an ok object",
  rule: "A worker returns an ok object and never throws.",
  exemplar: "src/workers/a.js",
  sites: ["src/workers/a.js", "src/workers/b.js", "src/workers/c.js"],
  diverging: [],
  citation: ".project/conventions.md#Test patterns",
};

test("the Save and Check the return steps state, in their own words, when the first line stays, what a dropped entry leaves, what resolves and what is listed", () => {
  const text = skillText();
  for (const clause of [
    "The first line and the blank line after it stay only when the `merge-base` line of the Resolve the scope step exited 1, with `<head commit>` and `<sha>` from that step, and are removed otherwise.",
    "A dropped entry and its citation appear nowhere.",
    "`<unit>`, `<tree>` and `<scope>` are from the Unit and lookup step and `<n>` is `<dropped>`.",
    "`domainSkills:<skill>` resolves when `domainSkills` from the Config step names `<skill>`.",
    "`driver.json names no domainSkills`, when `domainSkills` is `none`",
    "`## Checked` holds one item `- <key>: <text>` per key of `sources` whose value is a string, in the order returned.",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
});

test("the template is plain markdown with one Dropped line of its own, no code fence and no BOM", () => {
  const text = template();
  assert.ok(!text.includes("```"));
  assert.ok(!text.includes("\r"));
  assert.ok(!text.startsWith("﻿"));
  assert.ok(text.endsWith("\n"));
  const lines = text.split("\n");
  const at = lines.indexOf("Dropped: <n>");
  assert.ok(at > 0);
  assert.equal(lines.filter((l) => l.startsWith("Dropped:")).length, 1);
  assert.equal(
    lines.filter((l) => /^(Reviewed|Tree|Scope): /.test(l)).length,
    3,
  );
  assert.deepEqual(lines.slice(at - 5, at + 2), [
    "# Coherence: <unit>",
    "",
    "Reviewed: <sha>",
    "Tree: <tree>",
    "Scope: <scope>",
    "Dropped: <n>",
    "",
  ]);
});

test("the template's lines and order equal the second-run write-up without its values", () => {
  const held = fs.readFileSync(SECOND_RUN, "utf8").split("\n");
  const lines = template().split("\n");
  assert.equal(
    lines[0],
    "Read at <head commit>: the checked-out commit does not contain <sha>.",
  );
  assert.equal(lines[1], "");
  assert.deepEqual(skeleton(lines.slice(2)), skeleton(held));
  assert.deepEqual(
    lines.filter((l) => l.startsWith("## ")),
    [
      "## Checked",
      "## Reduced grounding",
      "## Findings",
      "## Proposals",
      "## Filing",
    ],
  );
  assert.equal(
    lines[lines.indexOf("## Filing") + 2],
    "- Not filed: <symbol>: routing has not run",
  );
});

test("the commit line exits 0 when the checkout holds the reviewed head, 1 when it does not and 128 for an unknown commit", () => {
  const repo = makeRepo();
  const head = repo.git(["rev-parse", "HEAD"]).trim();
  repo.git(["checkout", "-b", "other"]);
  fs.writeFileSync(path.join(repo.root, "other.txt"), "x\n");
  repo.git(["add", "other.txt"]);
  repo.git(["commit", "-m", "other"]);
  const otherSha = repo.git(["rev-parse", "HEAD"]).trim();
  repo.git(["checkout", "main"]);

  const at = { cwd: repo.root, env: repo.env };
  const line = only(
    (s) => s.endsWith('merge-base --is-ancestor "<sha>" HEAD'),
    "is-ancestor",
  );
  const status = (sha) =>
    skill.runLine(line, { root: repo.root, sha }, at).status;
  assert.equal(status(head), 0);
  assert.equal(status(otherSha), 1);
  assert.equal(status("0".repeat(40)), 128);

  const headLine = only(
    (s) => s.includes('rev-parse --verify --quiet "HEAD^{commit}"'),
    "head commit",
  );
  assert.equal(
    skill.runLine(headLine, { root: repo.root }, at).stdout.trim(),
    head,
  );

  const text = skillText();
  assert.ok(
    text.indexOf("merge-base --is-ancestor") < text.indexOf("9. **Dispatch.**"),
    "no command follows the dispatch",
  );
});

test("a return that is not one result prints the one no-result line, which stands among the stop rules", () => {
  const text = skillText();
  const line = only((s) => s.startsWith("🔴 The coherence agent"), "no result");
  assert.equal(
    line,
    "🔴 The coherence agent returned no result; run the review again.",
  );
  assert.ok(text.indexOf(line) < text.indexOf("## Loop"));
  for (const words of [
    "A return counts as one JSON object when its whole text is the object, or the object inside one code fence that wraps the whole return",
    "and when `sources` is an object and `findings` and `proposals` are arrays",
    "Any other text, the agent's no-diff-path line included, is not one",
    "ends the run with the line below and nothing else printed or saved",
    "the agent is never dispatched again",
    "a return the skill repaired or guessed would put invented findings in a write-up",
  ]) {
    assert.ok(text.includes(words), words);
  }
});

test("the return step drops and counts an entry that misses the contract or whose citation does not resolve", () => {
  const text = skillText();
  const step = text.slice(
    text.indexOf("10. **Check the return.**"),
    text.indexOf("11. **Save.**"),
  );
  for (const words of [
    "${CLAUDE_PLUGIN_ROOT}/contracts/coherence-result.json",
    "a field is missing, of another type or outside what the contract allows",
    "or whose citation does not resolve",
    "Keep the count as `<dropped>`",
    "an ATX heading outside a code fence whose text, trimmed and without closing hashes, equals `<Heading>`",
    "holds the anchor as literal text on one line, found with a Grep whose pattern escapes every regex character of the anchor",
    "an absolute path, one with a `..` part or one outside `<root>` does not resolve",
    "- `.project/<doc> is missing`",
    "- `skill <name> is not available`",
    "- `driver.json names no domainSkills`",
    "neither in the session's skill list nor a file `<root>/.claude/skills/<name>/SKILL.md`",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(
    text.includes(
      "A citation is opened only with the Read, Grep and Glob tools.",
    ),
  );
});

test("the config step defines a plugin wildcard entry once, and the return step relies on it", () => {
  assert.ok(
    skill
      .stepText("Config")
      .includes(
        "A `<plugin>:*` entry names every skill of the session's list that starts with `<plugin>:`",
      ),
  );
});

test("the last step is Print, after Save and Check the return, and nothing follows it", () => {
  const text = skillText();
  assert.deepEqual(skill.loopSteps().slice(-5), [
    [10, "Check the return"],
    [11, "Save"],
    [12, "Route"],
    [13, "Propose"],
    [14, "Print"],
  ]);
  const save = text.slice(
    text.indexOf("11. **Save.**"),
    text.indexOf("12. **Route.**"),
  );
  assert.ok(
    save.includes(
      "[write-up.md](${CLAUDE_PLUGIN_ROOT}/skills/review/write-up.md)",
    ),
  );
  for (const words of [
    "each run of whitespace and line breaks folded to one space",
    "An empty section holds the one line `None.`",
    "`<folder>/<unit>.md` with the Write tool, never Edit and never a shell command",
    "It overwrites any file there",
    "`## Filing` holds one line `- Not filed: <symbol>: routing has not run` per kept finding, or `None.` when there are none",
  ]) {
    assert.ok(save.includes(words), words);
  }
  const print = text.slice(text.indexOf("14. **Print.**"));
  for (const words of [
    "outside any code fence",
    "a run where every entry was dropped included",
    "Print the text of `<folder>/<unit>.md` as last written, unchanged",
  ]) {
    assert.ok(print.includes(words), words);
  }
  assert.ok(
    print
      .trimEnd()
      .split("\n")
      .every((l) => !/^\d+\. \*\*/.test(l) || l.startsWith("14. ")),
  );
});

test("a filled template holds the citations, the Checked section and the proposal of the finding and proposal cases", () => {
  const filled = render({
    unit: "feature-add-thing",
    dropped: 2,
    sources: SOURCES,
    grounding: [".project/design-system.md is missing"],
    findings: [
      FINDING,
      {
        ...FINDING,
        symbol: "link",
        citation: ".project/conventions.md#Link names",
      },
      { ...FINDING, symbol: "secret", citation: "domainSkills:secret-storage" },
    ],
    proposals: [PROPOSAL],
  });
  assert.match(filled, CITES_SIBLING);
  assert.match(filled, CITES_HEADING);
  assert.match(filled, CITES_SKILL);
  assert.match(filled, SAYS_CHECKED);
  assert.match(filled, PROPOSAL_LISTED, "a listed proposal is not seen");
});

test("a clean fit holds a filled Checked section, no proposal and no Filing line", () => {
  const filled = render({
    unit: "feature-add-thing",
    dropped: 0,
    sources: SOURCES,
  });
  assert.match(filled, SAYS_CHECKED);
  assert.doesNotMatch(filled, PROPOSAL_LISTED);
  assert.doesNotMatch(filled, FILING_LINE);
});

test("the second-run write-up holds its cross-checked line", () => {
  assert.match(fs.readFileSync(SECOND_RUN, "utf8"), PRINTED_LINE);
});

test("the template keeps one blank line between the Proposals heading and its entry line", () => {
  assert.match(template(), /^## Proposals\n\n- <heading>: <rule>$/m);
});

test("second-run: write-up.md and unit hold the saved write-up in the template's order, for the slug of Feature/Add_Thing", () => {
  const unit = slug("Feature/Add_Thing");
  assert.equal(
    fs.readFileSync(path.join(path.dirname(SECOND_RUN), "unit"), "utf8"),
    `${unit}\n`,
  );
  const got = fs.readFileSync(SECOND_RUN, "utf8").split("\n").filter(Boolean);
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
});
