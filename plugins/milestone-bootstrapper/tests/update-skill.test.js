"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readText: read } = require("../scripts/consumer.js");
const { scan } = require("../scripts/write-project-docs.js");

const PLUGIN = path.join(__dirname, "..");
const UPDATE_DIR = path.join(PLUGIN, "skills", "update");

const SKILL = read(path.join(UPDATE_DIR, "SKILL.md"));
const STEPS = read(
  path.join(PLUGIN, "skills", "apply", "references", "steps.md"),
);
const APPLY = read(path.join(PLUGIN, "skills", "apply", "SKILL.md"));
const ROOT = "${CLAUDE_PLUGIN_ROOT}";

const LOOP = [
  "Resolve the root and the plan path",
  "Read the plan",
  "Probe `gh`",
  "Diff pass",
  "Live-only list",
  "Ask",
  "Write",
  "Report",
];

// The plugin root sentence of the three skills, one needle per clause.
const ROOT_NEEDLES = [
  "The plugin root is `${CLAUDE_PLUGIN_ROOT}`",
  "as the variable CLAUDE_PLUGIN_ROOT, which the shell does not hold",
  "only a SKILL.md is substituted",
  "in every command and every read",
];

// Needles of the loop items that name a rule, by the item's title. Each is unique in SKILL.md.
const LOOP_RULES = [
  [
    "Resolve the root and the plan path",
    [
      "Exit 128 with `not a git repository` on stderr means the working directory is the root",
      "any other exit ends the run with its stderr line",
      "and refuse a bad path as it does.",
    ],
  ],
  [
    "Ask",
    [
      "With no change in the diff, ask nothing, make 0 writes and go to the report, and print `No changes: every step matches the plan.`",
      "unless a step or a branch was",
      "`not read` or `skipped`, because then not every step was compared",
    ],
  ],
  [
    "Diff pass",
    [
      "A `labels: live-only not read` line of step 3 does not count as a step that was `not read`, because an all-`none` section has no change to compare",
    ],
  ],
  [
    "Probe `gh`",
    [
      "A gated step whose gate applies and that has rows to preview and `gh` missing or signed out prints one line in place of its diff",
      "A gated step whose gate applies and that has rows to preview, in a repo with no git remote, prints `🔴 <step> skipped: the repo has no git remote; add one, then run update again` and makes no `gh` call",
      "`labels: live-only not read, the repo has no git remote`",
    ],
  ],
  [
    "Diff pass",
    [
      "A `driver.json` value that a `captured` plan row sets is the value that the branches, protection and CI previews use, because the configs step has not set it yet",
      "A `ci.yml` that the CI preview creates counts as generated for the protection preview, and the CLAUDE.md block counts the docs that the docs step seeds, because none of them exists on disk yet",
      "except in docs, which always runs as steps.md says",
      "a `none` block that holds text is a fill",
      "an absent doc is a seed whatever the states",
      "With the configs preview `not read`, print `skipped` for branches, CI and protection in place of their diff, because step 7 does not run them.",
    ],
  ],
  [
    "Write",
    [
      "in the map format and file naming of steps.md",
      "A step whose preview is no change runs nothing.",
      "A step, or a branch of the protection step, whose preview is `not read` is not run, because the owner never saw what it would write",
      "the branches step is not run when either of its names is `not read`, because `provision-branches.js` takes both from driver.json",
      "protection then passes `--only` for the other branch when its row is `captured` and its preview was read, and otherwise does not run",
      "a protection branch shown as `create with the branches step` is `not read` when the branches step is not run, because that branch is never made",
      "When the configs preview is `not read`, branches, CI and protection are not run either, because they read `driver.json`",
      "the report gives each `skipped` with that reason",
    ],
  ],
  [
    "Report",
    [
      "a missing git remote",
      "a folder that is no git repository",
      "a `not read` preview with its line",
      "(step 4 of `apply` says when)",
      "a CI exit 4",
      "a protection `skipped, <reason>` line",
      "and so is the CLAUDE.md pointer answered no",
    ],
  ],
];

// The description is third person with the quoted trigger phrase, as plugin skills are written; update stays user-invoked only.
const DESCRIPTION_OPENING = "This skill should be used when the user asks to";
const DESCRIPTION_NEEDLES = [
  '"/milestone-bootstrapper:update"',
  "after /milestone-bootstrapper:plan wrote the plan",
  "before writing anything",
  "deletes nothing",
];

const hasNode = (line) => /(^|[\s`])node\s/.test(line);
const headings = (text) => scan(text.split("\n")).headings.map((h) => h.text);

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  return m === null ? null : m[1];
}

function styleProblems(name, text) {
  const problems = [];
  if (/[–—]/.test(text)) problems.push(`${name}: holds an em dash or en dash`);
  if (/\b(MUST|NEVER|ALWAYS|IMPORTANT|CRITICAL|ONLY)\b/.test(text))
    problems.push(`${name}: holds capital-letter emphasis`);
  if (/^## Unreleased/m.test(text))
    problems.push(`${name}: holds a ## Unreleased heading`);
  if (/\b\d+\.\d+\.\d+\b/.test(text)) problems.push(`${name}: holds a version`);
  if (/consumers?\b/i.test(text))
    problems.push(`${name}: holds the word consumer`);
  if (text.includes("../")) problems.push(`${name}: holds a ../ path`);
  return problems;
}

// Each numbered item of the loop with the bullets under it, as one string.
function loopItems(text) {
  const items = [];
  for (const line of text.slice(text.indexOf("## Loop")).split("\n")) {
    if (/^\d+\. /.test(line)) items.push(line);
    else if (items.length > 0 && line.startsWith("   "))
      items[items.length - 1] += `\n${line}`;
  }
  return items;
}

const itemAt = (items, title) =>
  items.findIndex((l) => l.includes(`**${title}.**`));

// Returns the list of problems; an empty list means SKILL.md meets the issue.
function checkSkill(text, steps) {
  const problems = [];
  const add = (p) => problems.push(p);
  const lines = text.split("\n");
  if (lines.length >= 500)
    add(`SKILL.md has ${lines.length} lines, the limit is under 500`);

  const front = frontmatter(text);
  if (front === null) add("SKILL.md has no frontmatter");
  else {
    if (!/^name: update$/m.test(front)) add("frontmatter lacks name: update");
    const description = /^description: (.+)$/m.exec(front);
    if (description === null) add("frontmatter lacks a description");
    else {
      if (!description[1].startsWith(DESCRIPTION_OPENING))
        add(`the description does not open with ${DESCRIPTION_OPENING}`);
      for (const needle of DESCRIPTION_NEEDLES)
        if (!description[1].includes(needle))
          add(`the description lacks "${needle}"`);
    }
    if (!/^argument-hint: "\[plan path\]"$/m.test(front))
      add('frontmatter lacks argument-hint: "[plan path]"');
    if (!/^disable-model-invocation: true$/m.test(front))
      add("frontmatter lacks disable-model-invocation: true");
    if (/^version:/m.test(front)) add("frontmatter holds a version");
  }
  problems.push(...styleProblems("SKILL.md", text));

  const names = headings(text);
  if (
    names.indexOf("Stop rules") === -1 ||
    names.indexOf("Stop rules") > names.indexOf("Loop")
  )
    add("the Stop rules section does not come before the Loop section");
  const stop = text.slice(
    text.indexOf("## Stop rules"),
    text.indexOf("## Loop"),
  );
  const items = loopItems(text);

  // One place per rule: the skill links the step list and the plan format.
  if (!text.includes(`](${ROOT}/skills/apply/references/steps.md)`))
    add("SKILL.md does not link skills/apply/references/steps.md");
  if (!text.includes(`](${ROOT}/skills/plan/references/plan-template.md)`))
    add("SKILL.md does not link plan-template.md");
  if (
    /^State: /m.test(text) ||
    text.includes("| Entry | State |") ||
    text.includes("### <doc>.md#")
  )
    add("SKILL.md restates the plan format");
  if (/^\s*- Exit \d/m.test(text) || /^\s*- Preview:/m.test(text))
    add("SKILL.md restates an exit map or a preview line");
  const nodes = lines.filter(hasNode);
  const stepNodes = new Set(
    steps
      .split("\n")
      .filter(hasNode)
      .map((l) => l.trim()),
  );
  for (const line of nodes) {
    if (stepNodes.has(line.trim()))
      add(`SKILL.md restates a step command: ${line.trim()}`);
    if (!/node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/[\w-]+\.js"/.test(line))
      add(`a node line lacks the quoted plugin root: ${line.trim()}`);
    if (!/--replace|--unset/.test(line))
      add(
        `a node line is neither the replace nor the unset call: ${line.trim()}`,
      );
    if (/--force|--default-branch/.test(line))
      add(`a node line holds --force or --default-branch: ${line.trim()}`);
  }

  // The order of the loop (rule 2).
  const at = LOOP.map((title) => itemAt(items, title));
  if (at.some((i) => i === -1) || at.some((i, k) => k > 0 && i <= at[k - 1]))
    add(`the loop is not ${LOOP.join(", ")} in that order`);

  // The path, data, quoting, map-file, failed-step and no-commit rules live in apply/SKILL.md, and apply.test.js checks them there.
  for (const [needle, what] of [
    [
      "The path, plan-as-data, quoting, map-file, failed-step and no-commit stop rules of [apply](",
      "the pointer at apply's rules",
    ],
    [
      "and its loop steps 1 to 3 hold here unchanged.",
      "the pointer at apply's loop steps",
    ],
    [
      `Read [plan-template.md](${ROOT}/skills/plan/references/plan-template.md) first, because the allowed character set of the path check lives there`,
      "the read of plan-template.md first",
    ],
    [
      `then apply's SKILL.md and [steps.md](${ROOT}/skills/apply/references/steps.md)`,
      "the read of apply's SKILL.md and steps.md",
    ],
    [`${ROOT}/skills/apply/SKILL.md)`, "the link to apply/SKILL.md"],
    ["No state file is read or written", "the no state file rule"],
    ["counts as a no", "the unanswered question rule"],
    ["starts with 🔴", "the 🔴 line for an open question"],
    ["names its item", "the open question naming its item"],
    ["ends with `?`", "the open question ending with ?"],
    ["`--replace`", "the --replace rule"],
    ["`--unset`", "the --unset rule"],
    ["create-only", "the create-only rule for labels and branches"],
  ])
    if (!stop.includes(needle)) add(`the stop rules lack ${what}`);
  if (
    lines.some((l) => /`(git (add|commit|push)|gh pr (create|merge))/.test(l))
  )
    add("SKILL.md names a commit or pull request command");
  if (/bootstrap-state|\.runtime|state\.json|progress\.json/.test(text))
    add("SKILL.md names a state-file path");

  // The no-plan line, the malformed-plan line and the host rule stand in apply/SKILL.md (checkApplyTexts); these two items point there.
  const planItem = items[itemAt(items, "Read the plan")] || "";
  if (!planItem.includes("as step 2 of `apply` does"))
    add("the plan read lacks the pointer at step 2 of apply");
  if (!planItem.includes("the read rules of the diff pass"))
    add("the plan read lacks the read rules of the diff pass");

  // gh probe and the missing gh line (rule 9).
  const probe = items[itemAt(items, "Probe `gh`")] || "";
  if (!probe.includes("as step 3 of `apply` does"))
    add("the probe item lacks the pointer at step 3 of apply");
  for (const word of [
    "🔴 <step> skipped: gh is missing or signed out; run gh auth login, then run update again",
    "the six local steps",
    "still preview and run",
    "Gate: gh",
    "`labels: live-only not read, gh is missing or signed out; run gh auth login`",
    "with no 🔴",
    "nothing waits on a human",
  ])
    if (!probe.includes(word)) add(`the gh missing rule lacks "${word}"`);

  // Diff pass: reads only, the nine steps, the proposals.
  const diff = items[itemAt(items, "Diff pass")] || "";
  for (const word of [
    "reads only",
    "BOM",
    "CRLF",
    "Preview line",
    "`proposed replace`",
    "`proposed unset`",
    "`[TBD]`",
    "is left and named",
    "any plan row names",
    "A `none` row creates and changes nothing",
    "still run for the live-only list",
    "always runs for the retired keys",
    "previewed heading by heading as steps.md says",
    "no live-only item, so with a `none` row they read nothing",
  ])
    if (!diff.includes(word)) add(`the diff pass lacks "${word}"`);
  if (!/before any write/.test(diff))
    add("the diff pass does not come before any write");

  // Live-only list and no changes (rule 3).
  const live = items[itemAt(items, "Live-only list")] || "";
  for (const word of [
    "one list",
    "left in place",
    "branch",
    "workflow file",
    "is not a change",
  ])
    if (!live.includes(word)) add(`the live-only item lacks "${word}"`);
  const ask = items[itemAt(items, "Ask")] || "";
  for (const word of [
    "`No changes: every step matches the plan.`",
    "0 writes",
    "ask nothing",
  ])
    if (!(live + ask).includes(word))
      add(`the no changes rule lacks "${word}"`);

  // The questions (rule 4) and the permission `declined` rule.
  for (const word of [
    "one yes for the diff as a whole",
    "one question per proposed replace",
    "one question per proposed unset",
    "the heading",
    "the key",
    "CLAUDE.md pointer",
    "permission rules",
    "ask once",
    "never in the diff question",
    "writes outside the plan",
    "`declined, not asked`",
    "`declined`",
    "A no to the diff ends the run with 0 writes",
  ])
    if (!ask.includes(word)) add(`the questions lack "${word}"`);

  // The writes (rules 5 and 6).
  const write = items[itemAt(items, "Write")] || "";
  for (const word of [
    "once per doc without `--replace`",
    "exit 3 and 4",
    "as steps.md says",
    "once more with `--replace`",
    "only the headings answered yes",
    "A no leaves the block as it is",
    "after its own yes",
    "only a key on the `retired` list",
    "never passes `--force` or `--default-branch`",
  ])
    if (!write.includes(word)) add(`the writes lack "${word}"`);
  const replaceLines = nodes.filter(
    (l) => l.includes("write-project-docs.js") && l.includes("--replace"),
  );
  if (
    replaceLines.length !== 1 ||
    !replaceLines[0].includes('--map "<map file>"')
  )
    add("SKILL.md has no single --replace call with a map file");
  const unsetLines = nodes.filter(
    (l) => l.includes("write-config.js") && l.includes("--unset"),
  );
  if (unsetLines.length !== 1 || !unsetLines[0].includes("--unset '<key>'"))
    add("SKILL.md has no single --unset call with a quoted key");

  // Unattended (rule 8).
  const unattended = stop + ask;
  for (const word of ["no writes", "[TBD]"])
    if (!unattended.includes(word)) add(`the unattended rule lacks "${word}"`);
  if (!ask.includes("each open question") || !ask.includes("🔴"))
    add("the questions lack the 🔴 line for each open question");

  // The report.
  const report = items[itemAt(items, "Report")] || "";
  for (const status of [
    "`written`",
    "`unchanged`",
    "`skipped`",
    "`unwritten`",
    "`kept`",
  ])
    if (!report.includes(status)) add(`the report lacks the status ${status}`);

  if (text.includes("a letter, a digit"))
    add("SKILL.md restates the allowed characters of plan-template.md");
  for (const needle of ROOT_NEEDLES)
    if (!text.includes(needle)) add(`the plugin root sentence lacks ${needle}`);
  if (text.indexOf(ROOT_NEEDLES[0]) > text.indexOf("## Loop"))
    add("the plugin root sentence does not come before the loop");
  for (const [title, needles] of LOOP_RULES)
    for (const needle of needles)
      if (!(items[itemAt(items, title)] || "").includes(needle))
        add(`loop step "${title}" lacks ${needle}`);
  return problems;
}

// The texts update takes over from apply: the no-plan line, the malformed-plan line and the host rule. Returns the list of problems.
function checkApplyTexts(apply) {
  const problems = [];
  const add = (p) => problems.push(p);
  const items = loopItems(apply);
  if (
    !apply.includes(
      "`No plan at <path>. Run /milestone-bootstrapper:plan to write one.`",
    )
  )
    add("the no-plan line is missing");
  const planItem = items[itemAt(items, "Read the plan")] || "";
  for (const word of [
    "no `gh` call",
    "no `mkdir`",
    "no write",
    "whole message",
  ])
    if (!planItem.includes(word)) add(`the no-plan item lacks "${word}"`);
  if (!planItem.includes("a `Value` that does not parse as JSON"))
    add("the plan read lacks the malformed Value rule");
  if (!planItem.includes("A first line other than `# Bootstrap plan`"))
    add("the plan read lacks the malformed first line rule");
  if (!planItem.includes("`plan is malformed: <section or row>`"))
    add("the malformed plan line is missing");
  const probe = items[itemAt(items, "Probe `gh`")] || "";
  for (const word of [
    '`gh auth status --hostname "<host>"`',
    "`gh auth status`",
    "made only of letters, digits, `.` and `-`",
  ])
    if (!probe.includes(word)) add(`the probe item lacks ${word}`);
  return problems;
}

// ---- the check accepts the real file ----

test("SKILL.md meets the issue", () => {
  assert.deepEqual(checkSkill(SKILL, STEPS), []);
});

test("apply's SKILL.md holds the no-plan line, the malformed-plan line and the host rule that update points at", () => {
  assert.deepEqual(checkApplyTexts(APPLY), []);
});

// A skill file path is skills/<skill>/<file>.md or skills/<skill>/references/<file>.md.
function missingFiles(text, exists) {
  const missing = [];
  for (const m of text.matchAll(/scripts\/([\w-]+\.js)/g))
    if (!exists(path.join(PLUGIN, "scripts", m[1])))
      missing.push(`${m[1]} is missing`);
  for (const m of text.matchAll(
    /skills\/([\w-]+)\/((?:references\/)?[\w-]+\.md)/g,
  ))
    if (!exists(path.join(PLUGIN, "skills", m[1], m[2])))
      missing.push(`${m[1]}/${m[2]} is missing`);
  return missing;
}

test("every script and contract file the skill names exists", () => {
  assert.deepEqual(missingFiles(SKILL, fs.existsSync), []);
});

test("the existence check resolves a references/ path and fails when that file is missing", () => {
  const template = path.join(
    PLUGIN,
    "skills",
    "plan",
    "references",
    "plan-template.md",
  );
  assert.ok(SKILL.includes(`${ROOT}/skills/plan/references/plan-template.md`));
  assert.deepEqual(
    [...new Set(missingFiles(SKILL, (file) => file !== template))],
    ["plan/references/plan-template.md is missing"],
  );
  assert.deepEqual(
    missingFiles(
      `See ${ROOT}/skills/plan/references/no-such-file.md.`,
      fs.existsSync,
    ),
    ["plan/references/no-such-file.md is missing"],
  );
});

// ---- the check fails on a broken file ----

function lineIndex(text, needle) {
  const at = text.split("\n").findIndex((l) => l.includes(needle));
  assert.notEqual(at, -1, `no line holds ${needle}`);
  return at;
}

const removeLine = (needle) => (text) => {
  const lines = text.split("\n");
  lines.splice(lineIndex(text, needle), 1);
  return lines.join("\n");
};

const replaceText = (from, to) => (text) => {
  assert.ok(text.includes(from), `text lacks ${from}`);
  return text.replace(from, to);
};

// Puts every link to a moved plan file back at the folder it left.
const toOldPath = (text) =>
  text.replaceAll("skills/plan/references/", "skills/plan/");

// Swaps two whole numbered items of the loop.
const swapItems = (a, b) => (text) => {
  const lines = text.split("\n");
  const starts = [];
  lines.forEach((l, i) => {
    if (/^\d+\. /.test(l)) starts.push(i);
  });
  const endOfLoop = lines.findIndex(
    (l, i) => i > starts[starts.length - 1] && l.startsWith("## "),
  );
  const bounds = starts.map((s, k) => [
    s,
    k + 1 < starts.length
      ? starts[k + 1]
      : endOfLoop === -1
        ? lines.length
        : endOfLoop,
  ]);
  const find = (title) =>
    bounds.findIndex(([s]) => lines[s].includes(`**${title}.**`));
  const [i, j] = [find(a), find(b)];
  assert.ok(i >= 0 && j >= 0 && i < j);
  const slice = (k) => lines.slice(bounds[k][0], bounds[k][1]);
  return [
    ...lines.slice(0, bounds[i][0]),
    ...slice(j),
    ...lines.slice(bounds[i][1], bounds[j][0]),
    ...slice(i),
    ...lines.slice(bounds[j][1]),
  ].join("\n");
};

const MUTATIONS = [
  [
    "drops the model-invocation flag",
    removeLine("disable-model-invocation"),
    "disable-model-invocation",
  ],
  [
    "flips the model-invocation flag",
    replaceText(
      "disable-model-invocation: true",
      "disable-model-invocation: false",
    ),
    "disable-model-invocation",
  ],
  [
    "renames the skill",
    replaceText("name: update\n", "name: refresh\n"),
    "name: update",
  ],
  [
    "drops the description",
    removeLine("description:"),
    "frontmatter lacks a description",
  ],
  [
    "empties the description",
    (t) => t.replace(/^description: .+$/m, "description:"),
    "frontmatter lacks a description",
  ],
  [
    "opens the description in the second person",
    replaceText(
      "description: This skill should be used when the user asks to",
      "description: Use this skill when the user asks to",
    ),
    "the description does not open with",
  ],
  [
    "drops the quotes of the trigger phrase",
    replaceText(
      '"/milestone-bootstrapper:update"',
      "/milestone-bootstrapper:update",
    ),
    'the description lacks ""/milestone-bootstrapper:update""',
  ],
  [
    "drops the plan precondition from the description",
    replaceText(
      "after /milestone-bootstrapper:plan wrote the plan",
      "at any time",
    ),
    'the description lacks "after /milestone-bootstrapper:plan wrote the plan"',
  ],
  [
    "drops the preview promise from the description",
    replaceText("before writing anything", "first"),
    'the description lacks "before writing anything"',
  ],
  [
    "drops the no-delete promise from the description",
    replaceText("deletes nothing", "deletes little"),
    'the description lacks "deletes nothing"',
  ],
  ["drops the argument hint", removeLine("argument-hint:"), "argument-hint"],
  [
    "drops the argument hint",
    removeLine("argument-hint:"),
    'lacks argument-hint: "[plan path]"',
  ],
  [
    "adds a version to the frontmatter",
    replaceText("name: update\n", "name: update\nversion: 0.0.0\n"),
    "version",
  ],
  [
    "pads past 500 lines",
    (t) => `${t}${"x\n".repeat(500)}`,
    "limit is under 500",
  ],
  [
    "moves the loop before the stop rules",
    (t) =>
      t
        .replace("## Stop rules", "## Early")
        .replace("## Loop", "## Stop rules")
        .replace("## Early", "## Loop"),
    "Stop rules section does not come before",
  ],
  ["adds an em dash", (t) => `${t}\nA — B\n`, "em dash"],
  [
    "adds capital-letter emphasis",
    (t) => `${t}\nThis is IMPORTANT.\n`,
    "capital-letter emphasis",
  ],
  ["names the word consumer", (t) => `${t}\nA consumer repo.\n`, "consumer"],
  ["uses a ../ link", (t) => `${t}\nSee ../apply/steps.md.\n`, "../ path"],
  [
    "links steps.md by a relative path",
    (t) => t.replaceAll(`](${ROOT}/skills/apply/references/steps.md)`, "](steps.md)"),
    "does not link skills/apply/references/steps.md",
  ],
  [
    "drops the plan-template link",
    (t) =>
      t.replaceAll(
        `](${ROOT}/skills/plan/references/plan-template.md)`,
        "](plan-template.md)",
      ),
    "does not link plan-template.md",
  ],
  [
    "links plan-template.md at its old path",
    toOldPath,
    "does not link plan-template.md",
  ],
  [
    "reads plan-template.md at its old path in the first stop rule",
    replaceText(
      `Read [plan-template.md](${ROOT}/skills/plan/references/plan-template.md) first`,
      toOldPath(
        `Read [plan-template.md](${ROOT}/skills/plan/references/plan-template.md) first`,
      ),
    ),
    "the read of plan-template.md first",
  ],
  [
    "restates the plan format",
    (t) => `${t}\nState: captured\n`,
    "restates the plan format",
  ],
  [
    "restates an exit map",
    (t) => `${t}\n- Exit 3: unchanged\n`,
    "restates an exit map",
  ],
  [
    "restates a step command",
    (t) =>
      `${t}\n${STEPS.split("\n").find((l) => hasNode(l) && l.includes("provision-labels"))}\n`,
    "restates a step command",
  ],
  [
    "adds a node call that is neither replace nor unset",
    (t) =>
      `${t}\nnode "\${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" driver --set 'a=1'\n`,
    "neither the replace nor the unset call",
  ],
  [
    "adds --force to a node line",
    (t) =>
      `${t}\nnode "\${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" driver --unset 'a' --force\n`,
    "--force or --default-branch",
  ],
  [
    "drops the plugin root from the unset call",
    replaceText(
      'node "${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js"',
      "node scripts/write-config.js",
    ),
    "lacks the quoted plugin root",
  ],
  [
    "drops the unset call",
    (t) =>
      t
        .split("\n")
        .filter((l) => !(hasNode(l) && l.includes("--unset")))
        .join("\n"),
    "no single --unset call",
  ],
  [
    "drops the replace call",
    (t) =>
      t
        .split("\n")
        .filter((l) => !(hasNode(l) && l.includes("--replace")))
        .join("\n"),
    "no single --replace call",
  ],
  [
    "drops the map file from the replace call",
    replaceText('--map "<map file>" --replace', "--replace"),
    "no single --replace call",
  ],
  [
    "swaps the plan read and the gh probe",
    swapItems("Read the plan", "Probe `gh`"),
    "in that order",
  ],
  [
    "swaps the diff pass and the questions",
    swapItems("Diff pass", "Ask"),
    "in that order",
  ],
  [
    "swaps the questions and the writes",
    swapItems("Ask", "Write"),
    "in that order",
  ],
  [
    "swaps the live-only list and the diff pass",
    swapItems("Diff pass", "Live-only list"),
    "in that order",
  ],
  [
    "drops the pointer at apply's rules",
    replaceText(
      "The path, plan-as-data, quoting, map-file, failed-step and no-commit stop rules of",
      "The rules of",
    ),
    "pointer at apply's rules",
  ],
  [
    "drops the pointer at apply's loop steps",
    replaceText("hold here unchanged.", "hold here."),
    "pointer at apply's loop steps",
  ],
  [
    "drops the read of apply's SKILL.md and steps.md",
    replaceText("then apply's SKILL.md and", "skip apply's SKILL.md and"),
    "read of apply's SKILL.md and steps.md",
  ],
  [
    "drops the read of plan-template.md first",
    replaceText(
      "because the allowed character set of the path check lives there",
      "because it is short",
    ),
    "read of plan-template.md first",
  ],
  [
    "restates the allowed characters",
    (t) => `${t}\nA name holds a letter, a digit or a dot.\n`,
    "restates the allowed characters",
  ],
  [
    "restates the plan read instead of pointing at apply",
    replaceText("as step 2 of `apply` does", "on its own"),
    "pointer at step 2 of apply",
  ],
  [
    "drops the read rules of the diff pass from the plan read",
    replaceText("the read rules of the diff pass", "no rule"),
    "read rules of the diff pass",
  ],
  [
    "restates the probe instead of pointing at apply",
    replaceText("as step 3 of `apply` does", "on its own"),
    "pointer at step 3 of apply",
  ],
  [
    "links apply by a relative path",
    replaceText(`](${ROOT}/skills/apply/SKILL.md)`, "](../apply/SKILL.md)"),
    "link to apply/SKILL.md",
  ],
  [
    "tells the skill to commit",
    (t) => `${t}\n- Run \`git commit -m x\` last.\n`,
    "commit or pull request command",
  ],
  [
    "drops the no state file rule",
    replaceText("No state file is read or written", "A state is kept"),
    "no state file rule",
  ],
  [
    "names a state file",
    (t) => `${t}\nWrite .milestone-config/bootstrap-state.json.\n`,
    "state-file path",
  ],
  [
    "drops the create-only rule",
    replaceText("create-only", "free"),
    "create-only",
  ],
  [
    "drops the unanswered question rule",
    replaceText("counts as a no", "is skipped"),
    "unanswered question rule",
  ],
  [
    "drops the 🔴 start of an open question",
    replaceText("starts with 🔴", "starts with a word"),
    "🔴 line for an open question",
  ],
  [
    "drops the open question naming its item",
    replaceText("names its item", "names nothing"),
    "naming its item",
  ],
  [
    "drops the open question ending with ?",
    replaceText("ends with `?`", "ends"),
    "ending with ?",
  ],
  [
    "drops the gh auth login line",
    replaceText("run gh auth login", "sign in"),
    "gh missing rule",
  ],
  [
    "drops the local steps rule",
    replaceText("the six local steps", "the steps"),
    "the six local steps",
  ],
  [
    "drops the read-only rule of the diff pass",
    replaceText("reads only", "reads and writes"),
    'diff pass lacks "reads only"',
  ],
  ["drops the BOM rule", replaceText("BOM", "mark"), 'diff pass lacks "BOM"'],
  [
    "drops the CRLF rule",
    replaceText("CRLF", "line ends"),
    'diff pass lacks "CRLF"',
  ],
  [
    "drops the proposed replace",
    replaceText("`proposed replace`", "`replace`"),
    "proposed replace",
  ],
  [
    "drops the proposed unset",
    replaceText("`proposed unset`", "`unset`"),
    "proposed unset",
  ],
  [
    "drops the TBD rule",
    replaceText("is left and named", "is dropped"),
    "is left and named",
  ],
  [
    "drops the none row rule",
    replaceText(
      "A `none` row creates and changes nothing",
      "A `none` row reads nothing",
    ),
    "A `none` row creates and changes nothing",
  ],
  [
    "skips the live-only reads for a none row",
    replaceText("still run for the live-only list", "are skipped"),
    "still run for the live-only list",
  ],
  [
    "skips the retired key read for a none row",
    replaceText("always runs for the retired keys", "runs with the plan"),
    "always runs for the retired keys",
  ],
  [
    "reads docs by section instead of by heading",
    replaceText(
      "previewed heading by heading as steps.md says",
      "skipped when none",
    ),
    "heading by heading",
  ],
  [
    "reads CI for a none row",
    replaceText("they read nothing", "they read the file"),
    "they read nothing",
  ],
  [
    "drops the labels live-only line",
    replaceText(
      "`labels: live-only not read, gh is missing or signed out; run gh auth login`",
      "`labels skipped`",
    ),
    "labels: live-only not read",
  ],
  [
    "gives the labels live-only line a 🔴",
    (t) => t.replaceAll("with no 🔴", "with a 🔴"),
    "with no 🔴",
  ],
  [
    "drops the reason the labels line has no 🔴",
    replaceText("nothing waits on a human", "it is quiet"),
    "nothing waits on a human",
  ],
  [
    "drops the any-row rule for named keys",
    replaceText("any plan row names", "the configs table names"),
    "any plan row names",
  ],
  [
    "lists a branch as live-only",
    replaceText(
      "A branch or a workflow file other than the ones the plan names is not listed",
      "A branch is listed",
    ),
    'live-only item lacks "workflow file"',
  ],
  [
    "makes the live-only list a change",
    replaceText("is not a change", "is a change"),
    "is not a change",
  ],
  [
    "drops the no changes line",
    replaceText("`No changes: every step matches the plan.`", "`Done.`"),
    "no changes rule",
  ],
  [
    "asks after no changes",
    replaceText("ask nothing, make", "ask once, make"),
    "no changes rule",
  ],
  [
    "drops the diff yes",
    replaceText("one yes for the diff as a whole", "no yes"),
    "one yes for the diff as a whole",
  ],
  [
    "drops the per-heading question",
    replaceText(
      "one question per proposed replace",
      "one question for all replaces",
    ),
    "one question per proposed replace",
  ],
  [
    "drops the per-key question",
    replaceText(
      "one question per proposed unset",
      "one question for all unsets",
    ),
    "one question per proposed unset",
  ],
  [
    "asks the pointer and permission rules inside the diff question",
    replaceText("never in the diff question", "in the diff question"),
    "never in the diff question",
  ],
  [
    "drops the declined rule",
    replaceText("`declined, not asked`", "`asked`"),
    "declined, not asked",
  ],
  [
    "writes after a no to the diff",
    replaceText(
      "A no to the diff ends the run with 0 writes",
      "A no to the diff goes on",
    ),
    "A no to the diff ends the run with 0 writes",
  ],
  [
    "runs the docs writer once without a split",
    replaceText("once per doc without `--replace`", "once per doc"),
    "once per doc without `--replace`",
  ],
  [
    "drops the exit 3 and 4 handling",
    replaceText("exit 3 and 4", "exit 1"),
    "exit 3 and 4",
  ],
  [
    "drops the second run with --replace",
    replaceText("once more with `--replace`", "once more"),
    "once more with `--replace`",
  ],
  [
    "maps every heading in the --replace run",
    replaceText("only the headings answered yes", "every heading"),
    "only the headings answered yes",
  ],
  [
    "replaces a block after a no",
    replaceText("A no leaves the block as it is", "A no replaces it"),
    "A no leaves the block as it is",
  ],
  [
    "unsets without a yes",
    replaceText("after its own yes", "at once"),
    "after its own yes",
  ],
  [
    "unsets a key outside the retired list",
    replaceText("only a key on the `retired` list", "any key"),
    "only a key on the `retired` list",
  ],
  [
    "lets the writes pass --force",
    replaceText(
      "never passes `--force` or `--default-branch`",
      "passes `--force`",
    ),
    "never passes",
  ],
  [
    "drops the no-write rule of an unattended run",
    replaceText("no writes", "some writes"),
    "no writes",
  ],
  ["drops a report status", replaceText("`kept`", "`left`"), "status `kept`"],
];

for (const [name, mutate, expected] of MUTATIONS) {
  test(`the SKILL.md check fails when a file ${name}`, () => {
    const problems = checkSkill(mutate(SKILL), STEPS);
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `expected a problem naming "${expected}", got ${JSON.stringify(problems)}`,
    );
  });
}

const APPLY_MUTATIONS = [
  [
    "drops the no-plan line",
    replaceText(
      "`No plan at <path>. Run /milestone-bootstrapper:plan to write one.`",
      "`No plan.`",
    ),
    "no-plan line is missing",
  ],
  [
    "lets the no-plan message make a gh call",
    replaceText("no `gh` call", "a `gh` call"),
    'lacks "no `gh` call"',
  ],
  [
    "lets the no-plan message write",
    replaceText("no write", "a write"),
    'lacks "no write"',
  ],
  [
    "drops the whole message rule",
    replaceText("whole message", "first line"),
    'lacks "whole message"',
  ],
  [
    "drops the JSON parse rule",
    replaceText("a `Value` that does not parse as JSON", "an odd Value"),
    "malformed Value rule",
  ],
  [
    "drops the malformed first line rule",
    replaceText("A first line other than `# Bootstrap plan`", "A first line"),
    "malformed first line rule",
  ],
  [
    "drops the hostname probe",
    replaceText('`gh auth status --hostname "<host>"`', "`gh auth hostname`"),
    "--hostname",
  ],
  [
    "drops the plain probe",
    replaceText("`gh auth status`", "`gh auth`"),
    "`gh auth status`",
  ],
];

for (const [name, mutate, expected] of APPLY_MUTATIONS) {
  test(`the apply text check fails when apply's SKILL.md ${name}`, () => {
    const problems = checkApplyTexts(mutate(APPLY));
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `expected a problem naming "${expected}", got ${JSON.stringify(problems)}`,
    );
  });
}

// Each mutation removes one needle, and the check must name it.
const dropNeedle = (needle) => (text) => {
  assert.equal(text.split(needle).length, 2, `${needle} is not unique`);
  return text.replace(needle, "x");
};

for (const needle of ROOT_NEEDLES) {
  test(`the SKILL.md check fails when the plugin root sentence loses ${needle}`, () => {
    const problems = checkSkill(dropNeedle(needle)(SKILL), STEPS);
    assert.ok(
      problems.some((p) => p.includes("the plugin root sentence lacks")),
      JSON.stringify(problems),
    );
  });
}

test("the SKILL.md check fails when the plugin root sentence stands after the loop", () => {
  const sentence = SKILL.split("\n").find((l) => l.startsWith(ROOT_NEEDLES[0]));
  assert.ok(sentence);
  const moved = `${SKILL.replace(`${sentence}\n\n`, "")}\n${sentence}\n`;
  const problems = checkSkill(moved, STEPS);
  assert.ok(
    problems.some((p) => p.includes("does not come before the loop")),
    JSON.stringify(problems),
  );
});

for (const [title, needles] of LOOP_RULES) {
  for (const needle of needles) {
    test(`the SKILL.md check fails when loop step "${title}" loses ${needle}`, () => {
      const problems = checkSkill(dropNeedle(needle)(SKILL), STEPS);
      assert.ok(
        problems.some((p) =>
          p.includes(`loop step "${title}" lacks ${needle}`),
        ),
        JSON.stringify(problems),
      );
    });
  }
}

test("SKILL.md is UTF-8 with no BOM and LF line ends", () => {
  const raw = fs.readFileSync(path.join(UPDATE_DIR, "SKILL.md"), "utf8");
  assert.ok(!raw.startsWith("\uFEFF"), "SKILL.md starts with a BOM");
  assert.ok(!raw.includes("\r"), "SKILL.md holds a CR");
  assert.ok(raw.endsWith("\n"), "SKILL.md lacks a final newline");
});
