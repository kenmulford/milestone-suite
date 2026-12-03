"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readText: read } = require("../scripts/consumer.js");

const PLUGIN = path.join(__dirname, "..");
const CHECK_FILE = path.join(PLUGIN, "skills", "check", "SKILL.md");
const SKILL = read(CHECK_FILE);
const README = read(path.join(PLUGIN, "README.md"));
const ROOT = "${CLAUDE_PLUGIN_ROOT}";

const PLAN_PATHS = [
  `${ROOT}/skills/plan/SKILL.md`,
  `${ROOT}/skills/plan/references/entries.md`,
];

const DRIFT_LINES = [
  "🔴 Drift: <name> is <repo version> in the repo and <doc version> in .project/library-manifest.md",
  "🔴 Drift: <name> <version> is in the repo and not in .project/library-manifest.md",
  "🔴 Drift: <name> is in .project/library-manifest.md and not in the repo",
  "🔴 Drift: domainSkills names <skill>, which this session does not have",
  "🔴 Drift: <skill> fits the stack and is not in domainSkills",
];

const PLAIN_LINES = [
  "Runtime & frameworks is [TBD] in .project/library-manifest.md.",
  "No <path>. Run /milestone-bootstrapper:plan, then /milestone-bootstrapper:apply.",
];

const CLOSING_LINES = [
  "To take the repo's values, edit those entries in the plan file, then run /milestone-bootstrapper:update.",
  "No drift in Runtime & frameworks or domainSkills.",
];

const LOOP = [
  "Resolve the root",
  "Read the repo",
  "Propose",
  "Compare",
  "Report",
];

const PLUGIN_STAR_RULE = [
  "A `<plugin>:*` entry of `domainSkills` stands for every skill of that plugin the session has",
  "It is drift only when the session has no skill of that plugin",
  "a fitting skill of that plugin is not reported as missing",
];

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  return m === null ? null : m[1];
}

// Returns the list of problems; an empty list means SKILL.md meets the issue.
function checkSkill(text) {
  const problems = [];
  const add = (p) => problems.push(p);
  const lines = text.split("\n");
  if (lines.length >= 500)
    add(`SKILL.md has ${lines.length} lines, the limit is under 500`);

  const front = frontmatter(text);
  if (front === null) add("SKILL.md has no frontmatter");
  else {
    if (!/^name: check$/m.test(front)) add("frontmatter lacks name: check");
    if (/^disable-model-invocation:/m.test(front))
      add("frontmatter holds disable-model-invocation");
    if (/^argument-hint:/m.test(front))
      add("frontmatter holds argument-hint");
    if (/^version:/m.test(front)) add("frontmatter holds a version");
    const description = /^description: (.+)$/m.exec(front);
    if (description === null) add("frontmatter lacks a description");
    else {
      if (!description[1].startsWith("This skill should be used when the user asks to"))
        add("the description is not third person");
      for (const trigger of [
        '"check the bootstrap for drift"',
        '"is .project still current"',
      ])
        if (!description[1].includes(trigger))
          add(`the description lacks ${trigger}`);
    }
  }

  for (const file of PLAN_PATHS)
    if (!text.includes(file)) add(`SKILL.md does not name ${file}`);
  for (const line of [...DRIFT_LINES, ...PLAIN_LINES, ...CLOSING_LINES])
    if (!text.includes(`\`${line}\``)) add(`SKILL.md lacks the line ${line}`);
  for (const needle of PLUGIN_STAR_RULE)
    if (!text.includes(needle)) add(`SKILL.md lacks "${needle}"`);

  if (/write-config\.js/.test(text)) add("SKILL.md names write-config.js");
  if (/write-project-docs\.js/.test(text))
    add("SKILL.md names write-project-docs.js");
  if (/\bWrite\b/.test(text)) add("SKILL.md names the Write tool");

  if (/[–—]/.test(text)) add("SKILL.md holds an em dash or en dash");
  if (/\b(MUST|NEVER|ALWAYS|IMPORTANT|CRITICAL|ONLY)\b/.test(text))
    add("SKILL.md holds capital-letter emphasis");
  if (/consumers?\b/i.test(text)) add("SKILL.md holds the word consumer");
  if (text.includes("../")) add("SKILL.md holds a ../ path");

  const stopAt = text.indexOf("## Stop rules");
  const loopAt = text.indexOf("## Loop");
  if (stopAt === -1 || loopAt === -1 || stopAt > loopAt)
    add("the Stop rules section does not come before the Loop section");

  const at = LOOP.map((title) => text.indexOf(`**${title}.**`));
  if (at.some((i) => i === -1) || at.some((i, k) => k > 0 && i <= at[k - 1]))
    add(`the loop is not ${LOOP.join(", ")} in that order`);
  return problems;
}

test("SKILL.md meets the issue", () => {
  assert.deepEqual(checkSkill(SKILL), []);
});

test("both plan files the skill reads exist", () => {
  for (const file of PLAN_PATHS)
    assert.ok(fs.existsSync(path.join(PLUGIN, file.slice(`${ROOT}/`.length))));
});

test("SKILL.md is UTF-8 with no BOM and LF line ends", () => {
  const raw = fs.readFileSync(CHECK_FILE, "utf8");
  assert.ok(!raw.startsWith("﻿"), "SKILL.md starts with a BOM");
  assert.ok(!raw.includes("\r"), "SKILL.md holds a CR");
  assert.ok(raw.endsWith("\n"), "SKILL.md lacks a final newline");
});

test("the README lists check as the last skill and splits the plan path sentence", () => {
  const rows = README.split("\n").filter((l) => /^\| `\/milestone-bootstrapper:/.test(l));
  assert.equal(
    rows[rows.length - 1],
    "| `/milestone-bootstrapper:check` | you or Claude | Reports where the runtime versions and `domainSkills` no longer match the repo, and writes nothing. |",
  );
  assert.ok(
    README.includes(
      "`plan`, `apply` and `update` each take one optional plan path, and `check` takes none.",
    ),
  );
  assert.ok(!README.includes("Each skill takes one optional plan path."));
});

// ---- the check fails on a broken file ----

const replaceText = (from, to) => (text) => {
  assert.ok(text.includes(from), `text lacks ${from}`);
  return text.replace(from, to);
};

const MUTATIONS = [
  [
    "adds disable-model-invocation",
    replaceText("name: check\n", "name: check\ndisable-model-invocation: true\n"),
    "disable-model-invocation",
  ],
  [
    "adds an argument hint",
    replaceText("name: check\n", 'name: check\nargument-hint: "[x]"\n'),
    "argument-hint",
  ],
  ["renames the skill", replaceText("name: check\n", "name: look\n"), "name: check"],
  [
    "opens the description in the second person",
    replaceText("description: This skill should be used when", "description: Use this skill when"),
    "not third person",
  ],
  [
    "drops the drift trigger",
    replaceText('"check the bootstrap for drift"', '"check"'),
    'lacks "check the bootstrap for drift"',
  ],
  [
    "drops the current trigger",
    replaceText('"is .project still current"', '"is it current"'),
    'lacks "is .project still current"',
  ],
  [
    "reads plan/SKILL.md by a bare path",
    (t) => t.replaceAll(`${ROOT}/skills/plan/SKILL.md`, "skills/plan/SKILL.md"),
    `does not name ${ROOT}/skills/plan/SKILL.md`,
  ],
  [
    "reads entries.md at its old path",
    (t) => t.replaceAll("skills/plan/references/entries.md", "skills/plan/entries.md"),
    "skills/plan/references/entries.md",
  ],
  ...[...DRIFT_LINES, ...PLAIN_LINES, ...CLOSING_LINES].map((line) => [
    `changes the line ${line.slice(0, 30)}`,
    replaceText(line, `${line} (changed)`),
    `lacks the line ${line}`,
  ]),
  ...PLUGIN_STAR_RULE.map((needle) => [
    `drops "${needle.slice(0, 30)}"`,
    replaceText(needle, "x"),
    needle,
  ]),
  [
    "names write-config.js",
    (t) => `${t}\nRun write-config.js.\n`,
    "write-config.js",
  ],
  [
    "names write-project-docs.js",
    (t) => `${t}\nRun write-project-docs.js.\n`,
    "write-project-docs.js",
  ],
  ["names the Write tool", (t) => `${t}\nUse the Write tool.\n`, "Write tool"],
  ["adds an em dash", (t) => `${t}\nA — B\n`, "em dash"],
  [
    "adds capital-letter emphasis",
    (t) => `${t}\nThis is IMPORTANT.\n`,
    "capital-letter emphasis",
  ],
  ["pads past 500 lines", (t) => `${t}${"x\n".repeat(500)}`, "limit is under 500"],
  [
    "moves the loop before the stop rules",
    (t) =>
      t
        .replace("## Stop rules", "## Early")
        .replace("## Loop", "## Stop rules")
        .replace("## Early", "## Loop"),
    "Stop rules section does not come before",
  ],
  [
    "swaps the proposal and the comparison",
    (t) =>
      t
        .replace("**Propose.**", "**Tmp.**")
        .replace("**Compare.**", "**Propose.**")
        .replace("**Tmp.**", "**Compare.**"),
    "in that order",
  ],
];

for (const [name, mutate, expected] of MUTATIONS) {
  test(`the SKILL.md check fails when a file ${name}`, () => {
    const problems = checkSkill(mutate(SKILL));
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `expected a problem naming "${expected}", got ${JSON.stringify(problems)}`,
    );
  });
}
