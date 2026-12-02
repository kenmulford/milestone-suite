"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { validate } = require("./helpers/schema.js");

const repoRoot = path.resolve(__dirname, "..");
const { table, copyContracts, findDrift } = require("../scripts/contracts.js");

function readContract(name) {
  return fs.readFileSync(path.join(repoRoot, "contracts", name), "utf8");
}

function readJson(name) {
  return JSON.parse(readContract(name));
}

const schema = readJson("coherence-result.json");

const finding = () => ({
  symbol: "saveUser",
  lens: "naming",
  size: "drift-small",
  where: "src/users.js:12",
  what: "name differs from siblings",
  citation: ".project/conventions.md#Naming",
  fix: "rename to createUser",
});

const proposal = () => ({
  heading: "Naming",
  rule: "Handlers end in Handler",
  exemplar: "src/a.js",
  sites: ["src/a.js", "src/b.js", "src/c.js"],
  diverging: ["src/d.js"],
  citation: "src/a.js (handler)",
});

const result = (over = {}) => ({
  sources: {
    "app-grep": "ran",
    "project-docs": "2 sections",
    "domain-skills": "none",
  },
  findings: [finding()],
  proposals: [proposal()],
  ...over,
});

test("coherence-result schema names no meta-schema and closes every object", () => {
  // The driver passes this file to agent({ schema }), and the Workflow runtime throws on a $schema it does not know.
  assert.equal(Object.hasOwn(schema, "$schema"), false);
  assert.deepEqual(schema.required, ["sources", "findings", "proposals"]);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.findings.items.additionalProperties, false);
  assert.equal(schema.properties.proposals.items.additionalProperties, false);
  assert.deepEqual(schema.properties.findings.items.required, [
    "symbol",
    "lens",
    "size",
    "where",
    "what",
    "citation",
    "fix",
  ]);
  assert.deepEqual(schema.properties.proposals.items.required, [
    "heading",
    "rule",
    "exemplar",
    "sites",
    "diverging",
    "citation",
  ]);
});

test("a full result and an empty-arrays result validate", () => {
  assert.deepEqual(validate(schema, result()), []);
  assert.deepEqual(
    validate(schema, result({ findings: [], proposals: [] })),
    [],
  );
});

test("each of the three citation forms validates and an empty or unmatched one fails", () => {
  for (const citation of [
    ".project/conventions.md#Naming",
    "docs/a.md (the heading)",
    "domainSkills:swiftui-specialist",
  ]) {
    assert.deepEqual(
      validate(schema, result({ findings: [{ ...finding(), citation }] })),
      [],
      citation,
    );
  }
  for (const citation of [
    "",
    "conventions.md",
    "domainSkills:",
    "path(anchor)",
    " path (anchor)",
  ]) {
    assert.notDeepEqual(
      validate(schema, result({ findings: [{ ...finding(), citation }] })),
      [],
      citation,
    );
  }
});

test("a path with a space validates as a path (anchor) citation in a finding and a proposal, and a leading space or an open anchor fails", () => {
  const alternatives = (kind, citation) =>
    schema.properties[kind].items.properties.citation.anyOf.filter((a) =>
      new RegExp(a.pattern).test(citation),
    ).length;
  for (const citation of [
    "My App/Views/List.swift (formatCents)",
    "src/a.js (formatCents(cents))",
  ]) {
    assert.deepEqual(
      validate(schema, result({ findings: [{ ...finding(), citation }] })),
      [],
      citation,
    );
    assert.deepEqual(
      validate(schema, result({ proposals: [{ ...proposal(), citation }] })),
      [],
      citation,
    );
  }
  for (const citation of [
    " a.js (x)",
    "a.js (",
    "a.js ()",
    "My App/Views/List.swift",
  ]) {
    assert.notDeepEqual(
      validate(schema, result({ findings: [{ ...finding(), citation }] })),
      [],
      citation,
    );
    assert.notDeepEqual(
      validate(schema, result({ proposals: [{ ...proposal(), citation }] })),
      [],
      citation,
    );
  }
  const heading = ".project/conventions.md#Rounding (x)";
  assert.deepEqual(
    validate(
      schema,
      result({ findings: [{ ...finding(), citation: heading }] }),
    ),
    [],
  );
  for (const kind of ["findings", "proposals"]) {
    assert.equal(
      alternatives(kind, heading),
      1,
      `a .project heading that ends in (x) is read as a heading only in ${kind}`,
    );
  }
});

test("a finding with a bad size, a missing field or an unknown key fails", () => {
  assert.notDeepEqual(
    validate(
      schema,
      result({ findings: [{ ...finding(), size: "drift-huge" }] }),
    ),
    [],
  );
  for (const size of [
    "drift-trivial",
    "drift-small",
    "drift-medium",
    "drift-large",
  ]) {
    assert.deepEqual(
      validate(schema, result({ findings: [{ ...finding(), size }] })),
      [],
    );
  }
  const missing = finding();
  delete missing.fix;
  assert.notDeepEqual(validate(schema, result({ findings: [missing] })), []);
  assert.notDeepEqual(
    validate(schema, result({ findings: [{ ...finding(), extra: 1 }] })),
    [],
  );
  assert.notDeepEqual(validate(schema, { ...result(), extra: 1 }), []);
});

test("a proposal needs three sites, and an empty diverging validates", () => {
  assert.notDeepEqual(
    validate(
      schema,
      result({ proposals: [{ ...proposal(), sites: ["a", "b"] }] }),
    ),
    [],
  );
  assert.deepEqual(
    validate(schema, result({ proposals: [{ ...proposal(), diverging: [] }] })),
    [],
  );
  const noDiverging = proposal();
  delete noDiverging.diverging;
  assert.notDeepEqual(
    validate(schema, result({ proposals: [noDiverging] })),
    [],
  );
});

test("standing-docs.json lists six files and 36 headings with none repeated in a file", () => {
  const docs = readJson("standing-docs.json");
  const names = Object.keys(docs);
  assert.equal(names.length, 6);
  assert.equal(
    names.reduce((n, f) => n + docs[f].length, 0),
    36,
  );
  for (const name of names) {
    assert.equal(
      new Set(docs[name]).size,
      docs[name].length,
      `${name} repeats a heading`,
    );
  }
});

test("permission-rules.json holds nine allow rules, five deny rules and no overlap", () => {
  const rules = readJson("permission-rules.json");
  assert.deepEqual(Object.keys(rules), ["allow", "deny"]);
  assert.equal(rules.allow.length, 9);
  assert.equal(rules.deny.length, 5);
  assert.deepEqual(
    rules.allow.filter((r) => rules.deny.includes(r)),
    [],
  );
  assert.deepEqual(rules.deny, [
    "Bash(git push *--no-veri*)",
    "Bash(git -C * push *--no-veri*)",
    "PowerShell(git push *--no-veri*)",
    "PowerShell(git -C * push *--no-veri*)",
    "Bash(gh pr merge *--admin*)",
  ]);
});

test("the four git push deny rules match every accepted prefix of --no-verify and not --no-verbose", () => {
  const rules = readJson("permission-rules.json").deny.filter((r) =>
    r.includes("git "),
  );
  assert.equal(rules.length, 4);
  // `*` reads as any run of characters, as in a permission rule.
  const matches = (rule, tool, command) => {
    const inner = rule.slice(tool.length + 1, -1);
    const source = inner
      .split("*")
      .map((s) => s.replace(/[.+?^${}()|[\]\\-]/g, "\\$&"))
      .join(".*");
    return (
      rule.startsWith(`${tool}(`) && new RegExp(`^${source}$`).test(command)
    );
  };
  for (const tool of ["Bash", "PowerShell"]) {
    const toolRules = rules.filter((r) => r.startsWith(`${tool}(`));
    assert.equal(toolRules.length, 2);
    for (const option of ["--no-veri", "--no-verif", "--no-verify"]) {
      for (const command of [
        `git push ${option}`,
        `git -C repo push ${option}`,
      ]) {
        assert.ok(
          toolRules.some((r) => matches(r, tool, command)),
          `${tool}: ${command}`,
        );
      }
    }
    for (const command of [
      "git push --no-verbose",
      "git -C repo push --no-verbose",
    ]) {
      assert.ok(
        !toolRules.some((r) => matches(r, tool, command)),
        `${tool}: ${command}`,
      );
    }
  }
});

test("design-set.md has its eight sections in order and states each rule", () => {
  const text = readContract("design-set.md");
  const sections = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(sections, [
    "Layout",
    "Header lines",
    "Headings",
    "Affordances",
    "Pattern to mirror",
    "Gap resolutions",
    "Check failures",
    "Committed sets",
  ]);
  assert.ok(
    text.includes(
      'A hand-built one reads `custom: <component>`, then one reason: `none found: <what was searched>`, `recorded: <path#Heading, or the quoted nonNegotiables entry>` for a decision that names the departure, or `asked: "<the user\'s words>"`.',
    ),
  );
  for (const line of [
    "Status: approved <YYYY-MM-DD>",
    "Brief: <path or #n>",
    "`Flows`, `Per-screen layout`, `Required states`, `Affordances`, `Pattern to mirror`, `Gap resolutions` and `Copy`",
    "`Copy` is required only when an existing label changes",
    "parked, needs input: <question>",
    "never replaces a `Control` cell",
    "a missing heading",
    "a missing `Brief:` line",
    "a renamed heading",
    "a listed screen with no file",
    "a file with no listed screen",
    "a script or an external reference in a screen",
    "whose `Control` cell is empty",
    "a `custom:` with none of the three reasons",
    "a `(DESTRUCTIVE)` affordance with no confirm step",
    "A committed set is never rewritten by the plugin's own upgrade",
  ]) {
    assert.ok(text.includes(line), line);
  }
});

test("the copier table holds the four rows with their plugins", () => {
  assert.deepEqual(table["coherence-result.json"], [
    "milestone-driver",
    "milestone-coherence-reviewer",
  ]);
  assert.deepEqual(table["design-set.md"], [
    "milestone-designer",
    "milestone-feeder",
  ]);
  assert.deepEqual(table["permission-rules.json"], [
    "milestone-bootstrapper",
    "milestone-driver",
  ]);
  assert.deepEqual(table["standing-docs.json"], [
    "milestone-bootstrapper",
    "milestone-driver",
    "milestone-feeder",
    "milestone-coherence-reviewer",
  ]);
});

test("the script copies each of the four files to its plugins and skips a plugin with no plugin.json", () => {
  const names = [
    "coherence-result.json",
    "design-set.md",
    "permission-rules.json",
    "standing-docs.json",
  ];
  const root = makeTemp("contract-files-test-");
  try {
    fs.mkdirSync(path.join(root, "contracts"));
    for (const file of Object.keys(table)) {
      fs.copyFileSync(
        path.join(repoRoot, "contracts", file),
        path.join(root, "contracts", file),
      );
    }
    for (const plugin of new Set(names.flatMap((n) => table[n]))) {
      if (plugin === "milestone-designer") continue;
      fs.mkdirSync(path.join(root, "plugins", plugin, ".claude-plugin"), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(root, "plugins", plugin, ".claude-plugin", "plugin.json"),
        "{}\n",
      );
    }
    copyContracts(root);
    for (const file of names) {
      for (const plugin of table[file]) {
        const dest = path.join(root, "plugins", plugin, "contracts", file);
        assert.equal(
          fs.existsSync(dest),
          plugin !== "milestone-designer",
          `${plugin}/${file}`,
        );
      }
    }
    assert.deepEqual(findDrift(root), []);
    const copy = path.join(
      root,
      "plugins",
      "milestone-driver",
      "contracts",
      "permission-rules.json",
    );
    fs.appendFileSync(copy, " ");
    assert.deepEqual(findDrift(root), [
      {
        path: "plugins/milestone-driver/contracts/permission-rules.json",
        problem: "differs",
      },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
