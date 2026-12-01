"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readText: read } = require("../scripts/consumer.js");

const PLUGIN = path.join(__dirname, "..");
const PLAN_DIR = path.join(PLUGIN, "skills", "plan");
const EVALS = path.join(PLUGIN, "evals");

function readJson(name) {
  return JSON.parse(read(path.join(PLUGIN, "contracts", name)));
}

const CONFIG_FILES = ["driver.json", "feeder.json", "designer.json"];
const SCHEMAS = Object.fromEntries(
  CONFIG_FILES.map((file) => {
    const schema = readJson(file.replace(".json", ".schema.json"));
    return [
      file,
      {
        keys: Object.keys(schema.keys),
        retired: Object.keys(schema.retired),
      },
    ];
  }),
);
const DOCS = readJson("standing-docs.json");
const SETUP_ENTRIES = [
  "labels",
  "branches",
  "ci",
  "claude-md-pointer",
  ".worktreeinclude",
];

const CONTRACT = { schemas: SCHEMAS, docs: DOCS, setup: SETUP_ENTRIES };

// ---- entries.md ----

const FIRST_CELL_CODE = /^`([^`]+)`$/;

function splitRow(line) {
  const cells = [];
  let cur = "";
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (body[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += body[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

// The id of a row is its group plus its first cell, so a key shared by two schemas needs two rows.
function entryIds(contract) {
  const ids = new Map();
  for (const [file, { keys, retired }] of Object.entries(contract.schemas)) {
    for (const key of keys) ids.set(`${file}:${key}`, "live");
    for (const key of retired) {
      if (!ids.has(`${file}:${key}`)) ids.set(`${file}:${key}`, "retired");
    }
  }
  for (const [doc, headings] of Object.entries(contract.docs)) {
    for (const heading of headings) ids.set(`${doc}#${heading}`, "live");
  }
  for (const name of contract.setup) ids.set(`setup:${name}`, "live");
  return ids;
}

function groupId(title, contract) {
  if (Object.hasOwn(contract.schemas, title)) return { kind: "config", title };
  if (Object.hasOwn(contract.docs, title)) return { kind: "doc", title };
  return { kind: "setup", title };
}

// Returns the list of problems; an empty list means entries.md is complete and has no stray row.
function checkEntries(text, contract) {
  const problems = [];
  const known = entryIds(contract);
  const seen = new Map();
  let group = null;
  let header = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const h2 = /^## (.+)$/.exec(line);
    if (h2) {
      group = groupId(h2[1].trim(), contract);
      header = null;
      continue;
    }
    if (!line.startsWith("|") || group === null) continue;
    const cells = splitRow(line);
    if (header === null) {
      header = cells;
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const code = FIRST_CELL_CODE.exec(cells[0]);
    if (!code) {
      problems.push(`first cell is not a code span: ${cells[0]}`);
      continue;
    }
    const name = code[1];
    let id;
    if (group.kind === "config") id = `${group.title}:${name}`;
    else if (group.kind === "doc") id = `${group.title}#${name}`;
    else id = `setup:${name}`;
    if (cells.length !== header.length)
      problems.push(
        `row ${id} has ${cells.length} cells, the header has ${header.length}`,
      );
    seen.set(id, (seen.get(id) || 0) + 1);
  }
  for (const [id, count] of seen) {
    const state = known.get(id);
    if (state === undefined)
      problems.push(`row names ${id}, which is not a key or heading`);
    else if (state === "retired") problems.push(`row names retired key ${id}`);
    else if (count > 1) problems.push(`${count} rows for ${id}`);
  }
  for (const [id, state] of known) {
    if (state === "live" && !seen.has(id)) problems.push(`no row for ${id}`);
  }
  return problems;
}

const ENTRIES = read(path.join(PLAN_DIR, "entries.md"));

test("every heading of the six standing docs is unique across the docs", () => {
  const all = Object.values(DOCS).flat();
  assert.equal(all.length, 36);
  assert.equal(new Set(all).size, 36);
});

test("entries.md holds exactly one row for every key, heading and setup entry", () => {
  assert.deepEqual(checkEntries(ENTRIES, CONTRACT), []);
});

test("entries.md has rows for the entries the issue names", () => {
  const ids = new Set(
    ENTRIES.split("\n")
      .filter((l) => l.startsWith("| `"))
      .map((l) => FIRST_CELL_CODE.exec(splitRow(l)[0])[1]),
  );
  for (const name of [
    "labels",
    "branches",
    "ci",
    "protectedBranchProtection",
    "integrationBranchProtection",
    "claude-md-pointer",
    "permissionRules",
    ".worktreeinclude",
  ]) {
    assert.ok(ids.has(name), `no row for ${name}`);
  }
});

test("the labels and permission rules rows point at the plugin contract files", () => {
  assert.match(ENTRIES, /\$\{CLAUDE_PLUGIN_ROOT\}\/contracts\/labels\.json/);
  assert.match(
    ENTRIES,
    /\$\{CLAUDE_PLUGIN_ROOT\}\/contracts\/permission-rules\.json/,
  );
});

test("a retired key has no row, and a key live in one schema is retired in another", () => {
  assert.ok(SCHEMAS["driver.json"].retired.includes("versioning"));
  assert.ok(SCHEMAS["feeder.json"].keys.includes("versioning"));
  assert.ok(!/^\| `integrationProtection` \|/m.test(ENTRIES));
  const withRetired = `${ENTRIES}\n## driver.json\n\n| Entry | Ask | Evidence | Proposal |\n| --- | --- | --- | --- |\n| \`integrationProtection\` | always | x | y |\n`;
  assert.ok(
    checkEntries(withRetired, CONTRACT).some((p) =>
      p.includes("retired key driver.json:integrationProtection"),
    ),
  );
});

test("the checker fails on a removed row, a duplicated row and an added row", () => {
  const lines = ENTRIES.split("\n");
  const at = lines.findIndex((l) => l.startsWith("| `unitTestCmd` |"));
  assert.ok(at > 0);

  const removed = lines.filter((_, i) => i !== at).join("\n");
  assert.deepEqual(checkEntries(removed, CONTRACT), [
    "no row for driver.json:unitTestCmd",
  ]);

  const duplicated = [
    ...lines.slice(0, at + 1),
    lines[at],
    ...lines.slice(at + 1),
  ].join("\n");
  assert.deepEqual(checkEntries(duplicated, CONTRACT), [
    "2 rows for driver.json:unitTestCmd",
  ]);

  const added = [
    ...lines.slice(0, at + 1),
    "| `notAKey` | always | x | y |",
    ...lines.slice(at + 1),
  ].join("\n");
  assert.deepEqual(checkEntries(added, CONTRACT), [
    "row names driver.json:notAKey, which is not a key or heading",
  ]);

  const headingAt = lines.findIndex((l) => l.startsWith("| `Naming` |"));
  assert.ok(headingAt > 0);
  const noHeading = lines.filter((_, i) => i !== headingAt).join("\n");
  assert.deepEqual(checkEntries(noHeading, CONTRACT), [
    "no row for conventions.md#Naming",
  ]);
});

test("a key shared by two schemas needs a row in each", () => {
  const lines = ENTRIES.split("\n");
  const at = lines.findIndex((l) => l.startsWith("| `versioning` |"));
  assert.ok(at > 0);
  const removed = lines.filter((_, i) => i !== at).join("\n");
  assert.deepEqual(checkEntries(removed, CONTRACT), [
    "no row for feeder.json:versioning",
  ]);
});

test("a row with a first cell that is not a code span is reported", () => {
  const bad = ENTRIES.replace("| `stack` |", "| stack |");
  assert.ok(
    checkEntries(bad, CONTRACT).some((p) =>
      p.startsWith("first cell is not a code span"),
    ),
  );
});

test("the checker reads CRLF text", () => {
  assert.deepEqual(checkEntries(ENTRIES.replace(/\n/g, "\r\n"), CONTRACT), []);
});

// ---- SKILL.md ----

const SKILL = read(path.join(PLAN_DIR, "SKILL.md"));

test("SKILL.md is under 500 lines and links both files one level deep", () => {
  assert.ok(SKILL.split("\n").length < 500);
  assert.match(SKILL, /\]\(entries\.md\)/);
  assert.match(SKILL, /\]\(plan-template\.md\)/);
});

test("SKILL.md frontmatter names the skill, stays model-invocable and carries the trigger phrases", () => {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(SKILL);
  assert.ok(match, "no frontmatter");
  const front = match[1];
  assert.match(front, /^name: plan$/m);
  assert.ok(!SKILL.includes("disable-model-invocation"));
  assert.match(front, /^description: .+/m);
  for (const phrase of [
    "set this repo up for the milestone suite",
    "bootstrap this repo",
    "plan the bootstrap",
    "create the bootstrap plan",
  ]) {
    assert.ok(front.includes(phrase), `description lacks "${phrase}"`);
  }
  assert.ok(!/milestone-bootstrapper:(?:apply|update)/.test(front));
});

test("SKILL.md names its commands with the plugin root in double quotes", () => {
  assert.match(
    SKILL,
    /"\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/provision-protection\.js" --probe --branch/,
  );
  assert.ok(!/(^|[\s`])scripts\/[\w-]+\.js/.test(SKILL));
});

test("permissionRules is never asked and never offers a declined value", () => {
  const row = ENTRIES.split("\n").find((l) =>
    l.startsWith("| `permissionRules` |"),
  );
  assert.ok(row);
  assert.ok(
    !/captured[^.]*"declined"/.test(row),
    "the row offers captured with a declined value",
  );
  const askStep = SKILL.split("\n").find((l) => l.startsWith("5. **Ask.**"));
  assert.ok(askStep);
  assert.ok(
    !askStep.includes("permissionRules"),
    "step 5 asks about permissionRules",
  );
  assert.ok(
    !TEMPLATE.includes('"declined"'),
    "the template shows a declined value",
  );
});

test("SKILL.md puts no unsafe name in a command and refuses a path that leaves the repo", () => {
  assert.ok(
    SKILL.includes("a letter, a digit, `.`, `_`, `/`, `-`, `+`, `#` or `@`"),
    "the safe-character stop rule is missing",
  );
  const firstRule = SKILL.split("\n").find((l) =>
    l.startsWith("- A plan path outside the repo"),
  );
  assert.ok(firstRule);
  assert.ok(
    firstRule.includes("a `..` part"),
    "the first stop rule does not refuse a `..` part",
  );
  assert.match(SKILL, /link/i);
  assert.match(SKILL, /every command runs from the root/i);
  assert.match(SKILL, /git -C "<root>"/);
});

test("the ignored-file listing prints an ignored folder as one line", () => {
  const command =
    "git ls-files --others --ignored --exclude-standard --directory";
  assert.ok(SKILL.includes(command));
  assert.ok(ENTRIES.includes(command));
});

test("SKILL.md reads the old plan layout and the moved file as prior answers", () => {
  assert.match(SKILL, /## A\. Project docs/);
  assert.match(SKILL, /## B\. Suite-readiness/);
  assert.match(SKILL, /whole-doc row/);
  assert.match(SKILL, /dropped and asked again/);
});

test("the gh line also shows when only the label read finds gh unusable", () => {
  const derive = SKILL.split("\n").find((l) => l.startsWith("7. **Derive"));
  assert.ok(derive);
  assert.match(derive, /step 6 line/);
  assert.match(derive, /not shown yet/);
  const probe = SKILL.split("\n").find((l) => l.startsWith("6. **Probe"));
  assert.ok(
    SKILL.slice(SKILL.indexOf(probe)).includes(
      "🔴 protection probe skipped: gh is missing or signed out; run gh auth login, then run this step again",
    ),
  );
  assert.ok(!/protection probe skipped/.test(derive));
});

test("the no-manifests rule and the when-shown rule are one rule", () => {
  assert.ok(!SKILL.includes("## Rules"));
  assert.ok(
    !/A repo with no manifests[^\n]*\[TBD\] for every entry it does not show/.test(
      SKILL,
    ),
  );
  assert.match(ENTRIES, /`when shown`[^\n]*the key stays absent/);
  assert.match(
    SKILL,
    /nobody answered is `\[TBD\]`[^\n]*written on a repo that shows nothing, as on any other/,
  );
});

// ---- plan-template.md and the plan format ----

const SECTIONS = [
  "docs",
  "configs",
  "labels",
  "branches",
  "CI",
  "protection",
  "CLAUDE.md pointer",
  "permission rules",
  ".worktreeinclude",
];
const STATES = ["captured", "none", "[TBD]"];
const COLUMNS = ["Entry", "State", "Value", "Evidence"];
const CONFIG_COLUMNS = ["File", ...COLUMNS];
const BLOCK_IDS = new Set(
  Object.entries(DOCS).flatMap(([doc, headings]) =>
    headings.map((h) => `${doc}#${h}`),
  ),
);
const SECTION_ENTRIES = {
  labels: ["labels"],
  branches: ["branches"],
  CI: ["ci"],
  protection: ["protectedBranchProtection", "integrationBranchProtection"],
  "CLAUDE.md pointer": ["claude-md-pointer"],
  "permission rules": ["permissionRules"],
  ".worktreeinclude": [".worktreeinclude"],
};
// The step is the whole value of these rows, so a captured one has an empty Value cell.
const STEP_ROWS = new Set([
  "labels",
  "branches",
  "ci",
  "claude-md-pointer",
  "permissionRules",
]);
const OWN_SECTION_KEYS = new Set([
  "protectedBranchProtection",
  "integrationBranchProtection",
  "permissionRules",
]);

// Returns the list of problems. `complete` demands every block and every row; a sample may hold fewer.
function checkPlan(text, { complete }) {
  const problems = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "# Bootstrap plan")
    problems.push("first line is not the title # Bootstrap plan");

  const sections = [];
  let current = null;
  for (const line of lines.slice(1)) {
    const h2 = /^## (.+)$/.exec(line);
    if (h2) {
      current = { title: h2[1], lines: [] };
      sections.push(current);
    } else if (current === null) {
      if (line !== "") problems.push(`text before the first section: ${line}`);
    } else {
      current.lines.push(line);
    }
  }
  const titles = sections.map((s) => s.title);
  const wanted = complete
    ? SECTIONS
    : SECTIONS.filter((s) => titles.includes(s));
  if (
    titles.join("\n") !== wanted.join("\n") ||
    (complete && titles.length !== SECTIONS.length)
  )
    problems.push(
      `sections are ${JSON.stringify(titles)}, not ${JSON.stringify(wanted)} in that order`,
    );

  for (const section of sections) {
    if (section.title === "docs") checkDocs(section.lines, complete, problems);
    else if (section.title === "configs")
      checkTable(section, CONFIG_COLUMNS, complete, problems);
    else if (Object.hasOwn(SECTION_ENTRIES, section.title))
      checkTable(section, COLUMNS, complete, problems);
    else problems.push(`unknown section ${section.title}`);
  }
  return problems;
}

function checkDocs(lines, complete, problems) {
  const blocks = [];
  for (const line of lines) {
    const h3 = /^### (.+)$/.exec(line);
    if (h3 && BLOCK_IDS.has(h3[1])) blocks.push({ id: h3[1], lines: [] });
    else if (blocks.length === 0) {
      if (line !== "")
        problems.push(`docs text before the first block: ${line}`);
    } else blocks[blocks.length - 1].lines.push(line);
  }
  const seen = new Set();
  for (const block of blocks) {
    if (seen.has(block.id)) problems.push(`block ${block.id} appears twice`);
    seen.add(block.id);
    const body = [...block.lines];
    while (body.length && body[body.length - 1] === "") body.pop();
    const state = /^State: (.+)$/.exec(body[0] || "");
    if (!state || !STATES.includes(state[1])) {
      problems.push(
        `block ${block.id} has no State line with one of the three states`,
      );
      continue;
    }
    if (!/^Evidence: \S/.test(body[1] || ""))
      problems.push(`block ${block.id} has no Evidence line`);
    if (body.length > 2 && body[2] !== "")
      problems.push(`block ${block.id} has no blank line after Evidence`);
    const textLines = body.slice(3);
    const hasText = textLines.some((l) => l.trim() !== "");
    if (state[1] === "captured" && !hasText)
      problems.push(`block ${block.id} is captured with no text`);
    if (state[1] === "[TBD]" && hasText)
      problems.push(`block ${block.id} is [TBD] and holds text`);
  }
  if (complete) {
    for (const id of BLOCK_IDS)
      if (!seen.has(id)) problems.push(`no block for ${id}`);
  }
}

function checkTable(section, columns, complete, problems) {
  const rows = section.lines.filter((l) => l !== "");
  const where = section.title;
  for (const line of rows)
    if (!line.startsWith("|"))
      problems.push(`${where}: text outside the table: ${line}`);
  const table = rows.filter((l) => l.startsWith("|"));
  if (table.length === 0) {
    if (complete) problems.push(`${where}: no table`);
    return;
  }
  const header = splitRow(table[0]);
  if (header.join("|") !== columns.join("|"))
    problems.push(`${where}: columns are ${header.join(", ")}`);
  if (!table[1] || !splitRow(table[1]).every((c) => /^-+$/.test(c)))
    problems.push(`${where}: no separator row`);
  const seen = new Set();
  const withFile = columns.length === CONFIG_COLUMNS.length;
  for (const line of table.slice(2)) {
    const cells = splitRow(line);
    if (cells.length !== columns.length) {
      problems.push(
        `${where}: row has ${cells.length} cells, expected ${columns.length}: ${line}`,
      );
      continue;
    }
    const [file, entry, state, value] = withFile ? cells : ["", ...cells];
    const id = withFile ? `${file}:${entry}` : entry;
    if (seen.has(id)) problems.push(`${where}: ${id} appears twice`);
    seen.add(id);
    if ([entry, file].some((c) => c.includes("`")))
      problems.push(`${where}: ${id} has a code span in a name cell`);
    if (withFile) {
      if (!Object.hasOwn(SCHEMAS, file) || !SCHEMAS[file].keys.includes(entry))
        problems.push(`configs: ${id} is not a key of a schema`);
      if (OWN_SECTION_KEYS.has(entry))
        problems.push(`configs: ${id} belongs to its own section`);
    } else if (!SECTION_ENTRIES[where].includes(entry)) {
      problems.push(`${where}: ${entry} is not an entry of this section`);
    }
    if (!STATES.includes(state)) {
      problems.push(`${where}: ${id} has state ${state}`);
      continue;
    }
    if (state !== "captured" && value !== "")
      problems.push(`${where}: ${id} is ${state} with a Value`);
    if (state === "captured" && STEP_ROWS.has(entry)) {
      if (value !== "")
        problems.push(`${where}: ${id} is a step row and holds a Value`);
    } else if (state === "captured" && value === "") {
      problems.push(`${where}: ${id} is captured with an empty Value`);
    } else if (state === "captured") {
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch {
        problems.push(`${where}: ${id} Value is not JSON: ${value}`);
        continue;
      }
      if (
        entry === ".worktreeinclude" &&
        !(Array.isArray(parsed) && parsed.every((s) => typeof s === "string"))
      )
        problems.push(
          `${where}: .worktreeinclude Value is not an array of file names`,
        );
    }
    if (cells[cells.length - 1] === "")
      problems.push(`${where}: ${id} has an empty Evidence cell`);
  }
  if (complete && !withFile) {
    for (const entry of SECTION_ENTRIES[where]) {
      if (!seen.has(entry)) problems.push(`${where}: no row for ${entry}`);
    }
  }
}

const TEMPLATE = read(path.join(PLAN_DIR, "plan-template.md"));

function templateSample() {
  const fence = /```markdown\n([\s\S]*?)\n```/.exec(TEMPLATE);
  assert.ok(fence, "plan-template.md holds no ```markdown sample");
  return fence[1];
}

test("the nine section names appear in plan-template.md in order", () => {
  let from = 0;
  for (const name of SECTIONS) {
    const at = TEMPLATE.indexOf(`\n## ${name}\n`, from);
    assert.ok(at >= 0, `## ${name} is missing or out of order`);
    from = at + 1;
  }
  assert.match(TEMPLATE, /^# Bootstrap plan$/m);
});

test("the sample in plan-template.md parses by the format it defines", () => {
  assert.deepEqual(checkPlan(templateSample(), { complete: false }), []);
});

test("the template sample holds one row of each form", () => {
  const sample = templateSample();
  assert.match(sample, /^\| \S.* \| captured \| \S/m);
  assert.match(sample, /^\| \S.* \| none \| {2}\| \S/m);
  assert.match(sample, /^\| \S.* \| \[TBD\] \| {2}\| \S/m);
  assert.match(sample, /\\\|/);
  assert.match(sample, /^State: none\nEvidence: \S.*\n\nNone\./m);
  assert.match(sample, /^State: none\nEvidence: \S.*\n\n###/m);
});

test("the sample plans under evals parse by the format", () => {
  const found = [];
  for (const dir of fs.readdirSync(EVALS, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = path.join(
      EVALS,
      dir.name,
      "project",
      ".milestone-config",
      "bootstrap-plan.md",
    );
    if (fs.existsSync(file)) found.push(file);
  }
  assert.ok(found.length >= 3, `found ${found.length} sample plans`);
  for (const file of found) {
    assert.deepEqual(checkPlan(read(file), { complete: true }), [], file);
  }
});

test("the plan checker fails on a wrong title, section order, state, column and block", () => {
  const good = read(
    path.join(
      EVALS,
      "fresh-repo-apply",
      "project",
      ".milestone-config",
      "bootstrap-plan.md",
    ),
  );
  assert.deepEqual(checkPlan(good, { complete: true }), []);
  const some = (text, needle) =>
    assert.ok(
      checkPlan(text, { complete: true }).some((p) => p.includes(needle)),
      needle,
    );

  some(good.replace("# Bootstrap plan", "# Plan"), "title");
  some(good.replace("## labels", "## branch labels"), "unknown section");
  some(
    good
      .replace("## labels", "## XX")
      .replace("## branches", "## labels")
      .replace("## XX", "## branches"),
    "sections are",
  );
  some(
    good.replace(
      "| driver.json | integrationBranch | captured |",
      "| driver.json | integrationBranch | maybe |",
    ),
    "state maybe",
  );
  some(good.replace("| File | Entry |", "| Entry | File |"), "columns are");
  some(
    good.replace("### conventions.md#Naming\n", ""),
    "no block for conventions.md#Naming",
  );
  some(good.replace("State: [TBD]\n", "State: pending\n"), "no State line");
  some(good.replace('| "develop" |', "| develop |"), "not JSON");
  some(
    good.replace("| driver.json | sourceGlobs", "| driver.json | notAKey"),
    "not a key of a schema",
  );
  some(
    good.replace("| labels | none |  |", "| labels | none | x |"),
    "none with a Value",
  );
  some(
    good.replace(
      "| permissionRules | none |  | not used here |",
      '| permissionRules | captured | "declined" | x |',
    ),
    "step row and holds a Value",
  );
  assert.ok(
    checkPlan(
      good.replace(
        "## configs\n",
        "### conventions.md#Naming\nState: none\nEvidence: x\n\n## configs\n",
      ),
      { complete: true },
    ).some((p) => p.includes("appears twice")),
  );
});

test("a ### line that is not one of the 36 is part of the block text", () => {
  const plan = [
    "# Bootstrap plan",
    "",
    "## docs",
    "",
    "### conventions.md#Naming",
    "State: captured",
    "Evidence: src/index.js",
    "",
    "Every identifier is camelCase.",
    "",
    "### Notes",
    "Kept in the text.",
    "",
  ].join("\n");
  assert.deepEqual(checkPlan(plan, { complete: false }), []);
});

test("an escaped pipe in a cell reads back as a pipe", () => {
  assert.deepEqual(splitRow("| a \\| b | c |"), ["a | b", "c"]);
  assert.deepEqual(splitRow("| a |  | c |"), ["a", "", "c"]);
});
