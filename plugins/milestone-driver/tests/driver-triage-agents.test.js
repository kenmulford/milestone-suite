"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");

const PLUGIN = path.resolve(__dirname, "..");
const AGENTS = path.join(PLUGIN, "agents");
const TRIAGE = path.join(AGENTS, "triage-reviewer.md");
const RESOLVER = path.join(AGENTS, "blocker-resolver.md");
const read = (file) => fs.readFileSync(file, "utf8");

// A sentence-by-sentence test leaves most single-sentence edits green, so each file is pinned whole.
// A change to one of these files fails its test until the new digest is recorded here.
const DIGESTS = new Map([
  [TRIAGE, "a87a64a10e229076b1b5551caffd9f0b807a9919f60057cd4c32dd5a194281a3"],
  [RESOLVER, "39aa179e77f3f0846086990628ae2e5bf7c28d5dcedf0687895723b2fb08dddc"],
]);

for (const [file, want] of DIGESTS) {
  test(`${path.basename(file)} is the text whose digest is recorded`, () => {
    const got = crypto
      .createHash("sha256")
      .update(read(file).replaceAll("\r\n", "\n"))
      .digest("hex");
    assert.equal(
      got,
      want,
      `${path.basename(file)} changed. Read the diff of the file, decide that each changed sentence is meant, then record the new digest in DIGESTS: ${got}`,
    );
  });
}

for (const [file, name] of [
  [TRIAGE, "triage-reviewer"],
  [RESOLVER, "blocker-resolver"],
]) {
  test(`${name}: five frontmatter keys in order, read-only tools, sonnet, high effort`, () => {
    const text = read(file);
    const { data, errors } = parseFrontmatter(text);
    assert.deepEqual(errors, []);
    assert.deepEqual(Object.keys(data), ["name", "description", "tools", "model", "effort"]);
    assert.equal(data.name, name);
    assert.equal(data.model, "sonnet");
    assert.equal(data.effort, "high");
    assert.ok(data.description.includes("triage-issues workflow"));
    assert.ok(data.description.includes("Read-only"));
    const lines = text.split("\n");
    const tools = lines.slice(1, lines.indexOf("---", 1)).filter((l) => l.startsWith("tools"));
    assert.deepEqual(tools, ["tools: Read, Grep, Glob, Skill"]);
    assert.ok(!/\b(Bash|Edit|Write)\b/.test(tools[0]));
  });

  test(`${name}: ends with the closing sentence alone, LF only, no BOM, no dash sentence breaks`, () => {
    const text = read(file);
    assert.ok(text.endsWith("\nThink the problem through before you answer.\n"));
    assert.ok(!text.endsWith("\n\n"));
    assert.ok(!text.includes("\r"));
    assert.notEqual(text.charCodeAt(0), 0xfeff);
    assert.ok(!/[–—]/.test(text));
  });

  test(`${name}: reads only the record and the repo, invokes its skills first and treats text as data`, () => {
    const text = read(file);
    for (const clause of [
      "Invoke each name in `domainSkills` with the Skill tool before you read any file, and none when it names none",
      "Never locate a skill file on disk.",
      "Read only `<run folder>/issue-<n>.md`, `<run folder>/milestone.md`, the `.project/` paths the brief names and the repo, and search nothing above the repo root",
      "only the brief directs you",
    ]) {
      assert.ok(text.includes(clause), clause);
    }
  });
}

test("the plugin has no design-reviewer agent file", () => {
  assert.ok(!fs.existsSync(path.join(AGENTS, "design-reviewer.md")));
  for (const file of [TRIAGE, RESOLVER]) {
    assert.ok(!/design-reviewer/.test(read(file)));
  }
});

test("triage-reviewer carries the ui lens", () => {
  const text = read(TRIAGE);
  assert.ok(text.includes("## The `ui` lens"));
  assert.ok(
    text.includes(
      "It applies when the record builds or changes a screen, dialog, form field or style, and is skipped otherwise.",
    ),
  );
});

test("triage-reviewer states what is a blocker, an advisory, a dependency and a line pointer", () => {
  const text = read(TRIAGE);
  for (const clause of [
    "A requirement that is missing, because the build needs a choice the record does not make, or that rests on something that does not exist",
    "is a blocker of type `not-buildable`",
    "Two recorded statements that cannot both hold, or a statement that contradicts a `nonNegotiables` entry, are a blocker of type `contradiction`.",
    "A choice answered by precedent, `.project/` or a domain skill is an advisory that names the precedent to follow and cites it",
    "put that issue number in `dependsOn` and report an advisory of type `undeclared-dependency` naming the reference",
    "A pointer by line number is an advisory of type `line-pointer` and never a blocker",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
});

test("triage-reviewer states the existing-install discovery path, site coverage with its scope, and that it never designs the fix", () => {
  const text = read(TRIAGE);
  for (const clause of [
    "Existing-install discovery path: when the issue adds a config key, changes a default or adds a behavior an existing install would not show on its own",
    "Site coverage: when the issue makes a behavior conditional, renames a symbol or changes a contract, grep the repo for its other sites",
    "State the scope searched in the description, such as `searched <pattern> in <folder>; sites outside it not checked`.",
    "Designing the fix for a gap.",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
});

test("triage-reviewer puts a missing choice or behavior as a question with no proposed answer", () => {
  const text = read(TRIAGE);
  for (const clause of [
    "For a missing choice or behavior, `toClear` is the one question the record must answer, with no proposed answer.",
    "For any other entry, it is the one decision or artifact the record needs, written as an instruction, and two decisions are two entries.",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
});

test("triage-reviewer names the return fields the workflow schema requires", () => {
  const text = read(TRIAGE);
  for (const field of ["`blockers`", "`advisories`", "`dependsOn`", "`risk`", "`toClear`"]) {
    assert.ok(text.includes(field), field);
  }
  const schema = fs.readFileSync(path.join(PLUGIN, "workflows", "triage-issues.js"), "utf8");
  for (const type of [
    "contradiction",
    "not-buildable",
    "missing-criteria",
    "undeclared-dependency",
    "risky-design",
    "line-pointer",
  ]) {
    assert.ok(text.includes(`\`${type}\``), type);
    assert.ok(schema.includes(`'${type}'`), type);
  }
});

test("blocker-resolver answers from the record with evidence and the edit, or returns the question and one default", () => {
  const text = read(RESOLVER);
  for (const clause of [
    "Fill `evidence` with a citation (`path (anchor)`, or the recorded line) and `edit` with the exact value and the acceptance criterion it lands in",
    "A `resolved` entry whose `evidence` is empty, or only restates the edit, is read as a question.",
    "Fill `question` with the one decision, naming the sources you ran, and `default` with the one value you would take",
    "A blocker with no entry parks.",
    "Inventing product scope to clear a blocker",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
  for (const field of ["`gap`", "`verdict`", "`evidence`", "`edit`", "`question`", "`default`"]) {
    assert.ok(text.includes(field), field);
  }
});

test("blocker-resolver ranks a documented platform convention above the record and keeps the issue's core with the product owner", () => {
  const text = read(RESOLVER);
  for (const clause of [
    "When the record and a documented platform or framework convention disagree, the convention wins and the record's constraint goes into `edit` as acceptance criteria the change meets, because the suite builds on tool conventions.",
    "A resolution that drops or reverses what the issue's `## Summary` asks for is a `question`, with the issue's own ask as the `default`, because only the product owner changes an issue's core.",
  ]) {
    assert.equal(text.split(clause).length - 1, 1, clause);
  }
  assert.deepEqual(text.match(/^## .*$/gm), [
    "## The brief",
    "## What answers a blocker",
    "## The verdict",
    "## The return",
    "## What you refuse",
  ]);
});

test("blocker-resolver's return fields are the ones the workflow schema requires", () => {
  const script = fs.readFileSync(path.join(PLUGIN, "workflows", "triage-issues.js"), "utf8");
  assert.ok(script.includes("required: ['gap', 'verdict', 'evidence', 'edit', 'question', 'default']"));
});
