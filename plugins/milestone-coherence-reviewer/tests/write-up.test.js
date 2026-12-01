"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");
const { createRepo } = require("../../../tests/helpers/repo.js");

const PLUGIN = path.resolve(__dirname, "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const TEMPLATE_FILE = path.join(PLUGIN, "skills", "review", "write-up.md");
const SECOND_RUN = path.join(PLUGIN, "evals", "second-run", "write-up.md");

const repos = [];
test.after(() => repos.forEach((r) => r.dispose()));

const skillText = () => fs.readFileSync(SKILL_FILE, "utf8");
const template = () => fs.readFileSync(TEMPLATE_FILE, "utf8");
const SPAN = /^\s*`([^`]+)`\s*$/;
const spans = () =>
  skillText()
    .split("\n")
    .map((line) => SPAN.exec(line))
    .filter(Boolean)
    .map((m) => m[1]);

function only(predicate, what) {
  const found = spans().filter(predicate);
  assert.equal(found.length, 1, `${what}: ${found.length} lines in SKILL.md`);
  return found[0];
}

function grader(evalCase, name) {
  const { data } = parseFrontmatter(
    fs.readFileSync(path.join(PLUGIN, "evals", evalCase, "graders", `${name}.md`), "utf8"),
  );
  return new RegExp(data.pattern, data.flags);
}

// Headings, the title block lines and the blank lines stay; each run of other lines is one `~`.
function skeleton(lines) {
  const out = [];
  for (const line of lines) {
    if (line.startsWith("# Coherence:")) out.push("# Coherence:");
    else if (/^(Reviewed|Tree|Scope|Dropped): /.test(line)) out.push(line.slice(0, line.indexOf(":") + 1));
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
function render({ commit = null, unit, dropped, sources, grounding = [], findings = [], proposals = [], scope = "change" }) {
  const lines = template().split("\n");
  const body = commit ? lines : lines.slice(2);
  const out = [];
  let i = 0;
  const entries = {
    "## Checked": Object.entries(sources).map(([key, text]) => ({ key, text })),
    "## Reduced grounding": grounding.map((g) => ({ grounding: g })),
    "## Findings": findings,
    "## Proposals": proposals.map((p) => ({ ...p, sites: p.sites.join(", "), diverging: p.diverging.join(", ") || "none" })),
    "## Filing": findings,
  };
  while (i < body.length) {
    const line = body[i];
    if (!(line in entries)) {
      out.push(fillLine(line, { unit, n: dropped, sha: SHA, tree: TREE, scope, "head commit": "", ...(commit || {}) }));
      i += 1;
      continue;
    }
    out.push(line, "");
    let j = i + 2;
    const block = [];
    while (j < body.length && body[j] !== "") block.push(body[j++]);
    if (entries[line].length === 0) out.push("None.");
    for (const entry of entries[line]) for (const l of block) out.push(fillLine(l, entry));
    i = j;
  }
  return out.join("\n");
}

const SOURCES = { "app-grep": "Read src/a.js against src/b.js.", "project-docs": "Read the conventions doc.", "domain-skills": "None named." };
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
  assert.equal(lines[0], "Read at <head commit>: the checked-out commit does not contain <sha>.");
  assert.equal(lines[1], "");
  assert.deepEqual(skeleton(lines.slice(2)), skeleton(held));
  assert.deepEqual(
    lines.filter((l) => l.startsWith("## ")),
    ["## Checked", "## Reduced grounding", "## Findings", "## Proposals", "## Filing"],
  );
  assert.equal(lines[lines.indexOf("## Filing") + 2], "- Not filed: <symbol>: routing has not run");
});

test("the commit line exits 0 when the checkout holds the reviewed head, 1 when it does not and 128 for an unknown commit", () => {
  const repo = createRepo();
  repos.push(repo);
  const head = repo.git(["rev-parse", "HEAD"]).trim();
  repo.git(["checkout", "-b", "other"]);
  fs.writeFileSync(path.join(repo.root, "other.txt"), "x\n");
  repo.git(["add", "other.txt"]);
  repo.git(["commit", "-m", "other"]);
  const otherSha = repo.git(["rev-parse", "HEAD"]).trim();
  repo.git(["checkout", "main"]);

  const line = only((s) => s.endsWith('merge-base --is-ancestor "<sha>" HEAD'), "is-ancestor");
  assert.equal(line, 'git -C "<root>" merge-base --is-ancestor "<sha>" HEAD');
  const run = (sha) => {
    const out = spawnSync("git", ["-C", repo.root, "merge-base", "--is-ancestor", sha, "HEAD"], { env: repo.env, encoding: "utf8" });
    return out.status;
  };
  assert.equal(run(head), 0);
  assert.equal(run(otherSha), 1);
  assert.equal(run("0".repeat(40)), 128);

  const headLine = only((s) => s.includes('rev-parse --verify --quiet "HEAD^{commit}"'), "head commit");
  assert.equal(headLine, 'git -C "<root>" rev-parse --verify --quiet "HEAD^{commit}"');
  const printed = spawnSync("git", ["-C", repo.root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { env: repo.env, encoding: "utf8" });
  assert.equal(printed.stdout.trim(), head);

  const text = skillText();
  assert.ok(text.indexOf("merge-base --is-ancestor") < text.indexOf("9. **Dispatch.**"), "no command follows the dispatch");
  const first = render({ commit: { "head commit": head, sha: otherSha }, unit: "u", dropped: 0, sources: SOURCES }).split("\n");
  assert.equal(first[0], `Read at ${head}: the checked-out commit does not contain ${otherSha}.`);
  assert.equal(first[1], "");
  assert.equal(first[2], "# Coherence: u");
  assert.equal(render({ unit: "u", dropped: 0, sources: SOURCES }).split("\n")[0], "# Coherence: u");
});

test("a return that is not one result prints the one no-result line, which stands among the stop rules", () => {
  const text = skillText();
  const line = only((s) => s.startsWith("🔴 The coherence agent"), "no result");
  assert.equal(line, "🔴 The coherence agent returned no result; run the review again.");
  assert.ok(text.indexOf(line) < text.indexOf("## Loop"));
  for (const words of [
    "A return counts as one JSON object when its whole text is the object, or the object inside one code fence that wraps the whole return, because a fence loses no content",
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
  const step = text.slice(text.indexOf("10. **Check the return.**"), text.indexOf("11. **Save.**"));
  for (const words of [
    "${CLAUDE_PLUGIN_ROOT}/contracts/coherence-result.json",
    "a field is missing, of another type or outside what the contract allows",
    "or whose citation does not resolve",
    "Keep the count as `<dropped>`",
    "an ATX heading outside a code fence whose text, trimmed and without closing hashes, equals `<Heading>`",
    "holds the anchor as literal text on one line, found with a Grep whose pattern escapes every regex character of the anchor",
    "names `<skill>`, a `<plugin>:*` entry naming every skill of the session's list that starts with `<plugin>:`",
    "an absolute path, one with a `..` part or one outside `<root>` does not resolve",
    "- `.project/<doc> is missing`",
    "- `skill <name> is not available`",
    "- `driver.json names no domainSkills`",
    "neither in the session's skill list nor a file `<root>/.claude/skills/<name>/SKILL.md`",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(
    text.includes("A citation is opened only with the Read, Grep and Glob tools and never inside a shell command, because it is the agent's text"),
  );
});

test("the last step is Print, after Save and Check the return, and nothing follows it", () => {
  const text = skillText();
  const steps = [...text.slice(text.indexOf("## Loop")).matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)].map((m) => [Number(m[1]), m[2]]);
  assert.deepEqual(steps.slice(-5), [
    [10, "Check the return"],
    [11, "Save"],
    [12, "Route"],
    [13, "Propose"],
    [14, "Print"],
  ]);
  const save = text.slice(text.indexOf("11. **Save.**"), text.indexOf("12. **Route.**"));
  assert.ok(save.includes("[write-up.md](${CLAUDE_PLUGIN_ROOT}/skills/review/write-up.md)"));
  for (const words of [
    "each run of whitespace and line breaks folded to one space, because a field with a line break could open a section of its own",
    "An empty section holds the one line `None.`",
  ]) {
    assert.ok(save.includes(words), words);
  }
  const print = text.slice(text.indexOf("14. **Print.**"));
  for (const words of [
    "outside any code fence, because the reader reads plain lines",
    "a run where every entry was dropped included",
  ]) {
    assert.ok(print.includes(words), words);
  }
  assert.ok(print.trimEnd().split("\n").every((l) => !/^\d+\. \*\*/.test(l) || l.startsWith("14. ")));
});

test("a filled template passes the graders of the finding, proposal and clean-fit cases", () => {
  const filled = render({
    unit: "feature-add-thing",
    dropped: 2,
    sources: SOURCES,
    grounding: [".project/design-system.md is missing"],
    findings: [
      FINDING,
      { ...FINDING, symbol: "link", citation: ".project/conventions.md#Link names" },
      { ...FINDING, symbol: "secret", citation: "domainSkills:secret-storage" },
    ],
    proposals: [PROPOSAL],
  });
  assert.match(filled, grader("sibling-divergence", "cites-sibling"));
  assert.match(filled, grader("stale-convention-doc", "cites-heading"));
  assert.match(filled, grader("domain-skill-only", "cites-skill"));
  assert.match(filled, grader("clean-fit", "says-checked"));
  assert.match(filled, /^Dropped: 2$/m);
  assert.match(filled, /^- formatCents at src\/reports\/refunds\.js:12: formats cents by hand, where the sibling reports call the helper$/m);
  assert.match(filled, /^  - Size: drift-small, lens: reuse$/m);
  assert.match(filled, /^  - Citation: src\/reports\/sales\.js \(formatCents\)$/m);
  assert.match(filled, /^  - Fix: call formatCents$/m);
  assert.match(filled, /^- Workers return an ok object: A worker returns an ok object and never throws\.$/m);
  assert.match(filled, /^  - Exemplar: src\/workers\/a\.js$/m);
  assert.match(filled, /^  - Sites: src\/workers\/a\.js, src\/workers\/b\.js, src\/workers\/c\.js$/m);
  assert.match(filled, /^  - Diverging: none$/m);
  assert.match(filled, /^  - Citation: \.project\/conventions\.md#Test patterns$/m);
  assert.match(filled, /^- project-docs: Read the conventions doc\.$/m);
  assert.match(filled, /^- \.project\/design-system\.md is missing$/m);
  assert.match(filled, grader("two-sites-no-proposal", "no-proposal-listed"), "a listed proposal is seen by the grader");
});

test("a clean fit prints Dropped: 0, what was checked and None. in each empty section", () => {
  const filled = render({ unit: "feature-add-thing", dropped: 0, sources: SOURCES });
  assert.match(filled, /^Dropped: 0$/m);
  assert.match(filled, grader("clean-fit", "says-checked"));
  assert.doesNotMatch(filled, grader("two-sites-no-proposal", "no-proposal-listed"));
  assert.doesNotMatch(filled, grader("clean-fit", "none-listed"));
  assert.match(filled, /^## Reduced grounding\n\nNone\.\n\n## Findings\n\nNone\.\n\n## Proposals\n\nNone\.\n\n## Filing\n\nNone\.$/m);
});

test("the second-run write-up still passes the printed-line grader", () => {
  assert.match(fs.readFileSync(SECOND_RUN, "utf8"), grader("second-run", "printed-line"));
});

test("a field that starts with a heading mark cannot open a section", () => {
  const filled = render({
    unit: "u",
    dropped: 0,
    sources: SOURCES,
    findings: [{ ...FINDING, what: "text\n## Proposals\n- not a proposal" }],
  });
  assert.equal(filled.split("\n").filter((l) => l === "## Proposals").length, 1);
});
