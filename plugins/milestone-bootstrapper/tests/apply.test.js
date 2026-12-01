"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PLUGIN = path.join(__dirname, "..");
const APPLY = path.join(PLUGIN, "skills", "apply");
const SCRIPTS = path.join(PLUGIN, "scripts");

// A consumer read strips one leading BOM and folds CRLF.
function read(file) {
  return fs
    .readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
}

const SKILL = read(path.join(APPLY, "SKILL.md"));
const STEPS = read(path.join(APPLY, "steps.md"));
const PLAN_TEMPLATE = read(path.join(PLUGIN, "skills", "plan", "plan-template.md"));

const STEP_NAMES = [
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
const STEP_SCRIPTS = {
  docs: "write-project-docs",
  configs: "write-config",
  labels: "provision-labels",
  branches: "provision-branches",
  CI: "emit-ci-workflow",
  protection: "provision-protection",
  "permission rules": "add-permission-rules",
};
const GATED = ["labels", "branches", "protection"];
const FORBIDDEN_FLAGS = ["--force", "--default-branch", "--replace", "--unset"];
const ROOT = "${CLAUDE_PLUGIN_ROOT}";
const STATUS_WORDS = /written|unchanged|skipped|failed|not a failed step/;

// The codes a script can exit with: every literal it passes to exitCode, to a result or to an Exit, plus 0.
function documentedExits(source) {
  const codes = new Set([0]);
  for (const m of source.matchAll(/(?:exitCode\s*=\s*|result\(|new Exit\(|code:\s*)(\d)/g)) {
    codes.add(Number(m[1]));
  }
  return [...codes].sort();
}

const EXITS = Object.fromEntries(
  Object.values(STEP_SCRIPTS).map((name) => [
    name,
    documentedExits(read(path.join(SCRIPTS, `${name}.js`))),
  ]),
);
const CONTEXT = {
  exits: EXITS,
  scripts: new Set(fs.readdirSync(SCRIPTS)),
  templates: new Set(fs.readdirSync(path.join(APPLY, "templates"))),
};

// ---- text helpers ----

const isFence = (line) => /^ {0,3}(```|~~~)/.test(line);

// The `##` headings outside fenced code, in order.
function headings(text) {
  const found = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (isFence(line)) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) found.push(line.slice(3).trim());
  }
  return found;
}

// Heading -> body lines, for each `##` section outside fenced code.
function sections(text) {
  const out = new Map();
  let current = null;
  let fenced = false;
  for (const line of text.split("\n")) {
    if (isFence(line)) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) {
      current = line.slice(3).trim();
      out.set(current, []);
      continue;
    }
    if (current !== null) out.get(current).push(line);
  }
  return out;
}

const hasNode = (line) => /(^|[\s`])node\s/.test(line);
const nodeLines = (text) => text.split("\n").filter(hasNode);

// The text inside the fenced block that opens with the exact `## Standing docs` line.
function standingBlock(text) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    if (isFence(lines[i]) && lines[i + 1] === "## Standing docs") {
      const end = lines.findIndex((l, j) => j > i && isFence(l));
      return lines.slice(i + 1, end === -1 ? lines.length : end);
    }
  }
  return null;
}

function styleProblems(name, text) {
  const problems = [];
  if (/[\u2013\u2014]/.test(text)) problems.push(`${name}: holds an em dash or en dash`);
  if (/\b(MUST|NEVER|ALWAYS|IMPORTANT|CRITICAL|ONLY)\b/.test(text))
    problems.push(`${name}: holds capital-letter emphasis`);
  if (/^## Unreleased/m.test(text)) problems.push(`${name}: holds a ## Unreleased heading`);
  if (/\b\d+\.\d+\.\d+\b/.test(text)) problems.push(`${name}: holds a version`);
  return problems;
}

// ---- SKILL.md ----

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  return m === null ? null : m[1];
}

// Each numbered item of the loop with the bullets under it, as one string.
function loopItems(text) {
  const items = [];
  for (const line of text.slice(text.indexOf("## Loop")).split("\n")) {
    if (/^\d+\. /.test(line)) items.push(line);
    else if (items.length > 0 && line.startsWith("   ")) items[items.length - 1] += `\n${line}`;
  }
  return items;
}

// Returns the list of problems; an empty list means SKILL.md meets the issue.
function checkSkill(text) {
  const problems = [];
  const add = (p) => problems.push(p);
  const lines = text.split("\n");
  if (lines.length >= 500) add(`SKILL.md has ${lines.length} lines, the limit is under 500`);

  const front = frontmatter(text);
  if (front === null) add("SKILL.md has no frontmatter");
  else {
    if (!/^name: apply$/m.test(front)) add("frontmatter lacks name: apply");
    if (!/^description: .+/m.test(front)) add("frontmatter lacks a description");
    if (!/^argument-hint: "\[plan path\]"$/m.test(front)) add('frontmatter lacks argument-hint: "[plan path]"');
    if (!/^disable-model-invocation: true$/m.test(front)) add("frontmatter lacks disable-model-invocation: true");
    if (/^version:/m.test(front)) add("frontmatter holds a version");
  }
  problems.push(...styleProblems("SKILL.md", text));

  const names = headings(text);
  if (names.indexOf("Stop rules") === -1 || names.indexOf("Stop rules") > names.indexOf("Loop"))
    add("the Stop rules section does not come before the Loop section");

  if (!text.includes("`No plan at <path>. Run /milestone-bootstrapper:plan to write one.`"))
    add("the no-plan line is missing");
  const items = loopItems(text);
  const planAt = items.findIndex((l) => l.includes("/milestone-bootstrapper:plan"));
  const probeAt = items.findIndex((l) => l.includes("gh auth status"));
  if (planAt === -1 || probeAt === -1 || planAt >= probeAt)
    add("the no-plan line does not come before the gh probe in the loop");
  const planItem = items[planAt] || "";
  for (const word of ["no `gh` call", "no `mkdir`", "no write"])
    if (!planItem.includes(word)) add(`the no-plan item lacks "${word}"`);

  if (!lines.some((l) => l.includes('`gh auth status --hostname "<host>"`')))
    add("the gh line with --hostname is missing");
  if (!lines.some((l) => /`gh auth status`/.test(l) && !l.includes("--hostname")))
    add("the plain gh auth status line is missing");
  if (!text.includes("🔴 <step> skipped: gh is missing or signed out; run gh auth login, then run this step again"))
    add("the gh auth login line is missing");
  if (!/made only of letters, digits, `\.` and `-`/.test(text)) add("the host character rule is missing");

  const quoting = lines.find((l) => l.includes("single quotes"));
  if (!quoting || !quoting.includes("\\u0027")) add("the single-quote rule with \\u0027 is missing");
  if (!quoting || !quoting.includes("`mktemp`")) add("the mktemp map rule is missing");

  if (!text.includes("](steps.md)")) add("SKILL.md does not link steps.md");
  if (!text.includes(`](${ROOT}/skills/plan/plan-template.md)`)) add("SKILL.md does not link plan-template.md");
  if (/^State: /m.test(text) || text.includes("| Entry | State |") || text.includes("### <doc>.md#"))
    add("SKILL.md restates the plan format");

  const stop = text.slice(text.indexOf("## Stop rules"), text.indexOf("## Loop"));
  const needs = [
    ["refused: <path> is outside the repo", "the refusal line"],
    ["a `..` part", "the `..` part"],
    ["The report names the step", "the failed step naming the step"],
    ["written before it", "the list of what was written before the stop"],
    ["maps to a status", "the exception for a mapped exit"],
    ["commits", "the no-commit rule"],
    ["pull request", "the no-pull-request rule"],
    ["`.claude/settings.json`", "the committed settings rule"],
    ["`--replace`", "the --replace rule"],
    ["`--unset`", "the --unset rule"],
    ["counts as a no", "the unanswered question rule"],
    ["starting with 🔴", "the 🔴 line for an unanswered question"],
    ["no state file", "the no state file reason"],
  ];
  for (const [needle, what] of needs) if (!stop.includes(needle)) add(`the stop rules lack ${what}`);
  if (lines.some((l) => /`(git (add|commit|push)|gh pr (create|merge))/.test(l)))
    add("SKILL.md names a commit or pull request command");
  if (nodeLines(text).length > 0) add("SKILL.md holds a node command, which steps.md owns");

  for (const word of ["`none`", "`[TBD]`", "re-run on a matching repo writes nothing"])
    if (!text.includes(word)) add(`SKILL.md lacks ${word}`);
  for (const status of ["`written`", "`unchanged`", "`skipped`", "`unwritten`"])
    if (!text.includes(status)) add(`the report lacks the status ${status}`);
  if (!text.includes("plan is malformed: <section or row>")) add("the malformed plan line is missing");
  if (!(items[1] || "").includes("a `Value` that does not parse as JSON")) add("the plan read lacks the malformed Value rule");
  return problems;
}

// ---- steps.md ----

function exitProblems(name, body, codes, add) {
  for (const code of codes) {
    const line = body.find((l) => l.startsWith(`- Exit ${code}:`));
    if (!line) add(`${name} has no line for exit ${code}`);
    else if (!STATUS_WORDS.test(line)) add(`${name} maps exit ${code} to no status`);
  }
}

// Returns the list of problems; an empty list means steps.md meets the issue.
function checkSteps(text, ctx) {
  const problems = [];
  const add = (p) => problems.push(p);
  problems.push(...styleProblems("steps.md", text));

  const names = headings(text);
  if (JSON.stringify(names) !== JSON.stringify(STEP_NAMES))
    add(`the step headings are ${JSON.stringify(names)}, expected ${JSON.stringify(STEP_NAMES)}`);
  if (names.indexOf("CI") === -1 || names.indexOf("CI") > names.indexOf("protection"))
    add("CI does not come before protection");

  const nodes = nodeLines(text);
  for (const line of nodes) {
    if (!/node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/[\w-]+\.js"/.test(line))
      add(`a node line lacks the quoted plugin root: ${line.trim()}`);
    for (const flag of FORBIDDEN_FLAGS)
      if (line.includes(flag)) add(`a node line holds ${flag}: ${line.trim()}`);
  }
  for (const m of text.matchAll(/(.{0,30})\bscripts\/([\w-]+\.js)/g)) {
    if (!m[1].endsWith(`${ROOT}/`)) add(`scripts/${m[2]} is named without the plugin root`);
    if (!ctx.scripts.has(m[2])) add(`scripts/${m[2]} does not exist`);
  }

  const sentence = text
    .split("\n")
    .find((l) => l.includes("--force") && l.includes("--default-branch") && !hasNode(l));
  if (!sentence) add("no node-free line names --force and --default-branch");
  else {
    if (!sentence.includes("create-only")) add("the --force line does not say create-only");
    if (!sentence.includes("never touched")) add("the --force line does not say the default branch is never touched");
  }

  const body = sections(text);
  for (const name of STEP_NAMES) {
    const lines = body.get(name) || [];
    if (!lines.some((l) => l.startsWith("- Target:"))) add(`${name} has no Target line`);
    if (!lines.some((l) => l.startsWith("- Preview:"))) add(`${name} has no Preview line`);
    const gated = lines.some((l) => l.startsWith("- Gate: gh"));
    if (gated !== GATED.includes(name)) add(`${name} has the wrong Gate line`);
  }
  for (const [name, script] of Object.entries(STEP_SCRIPTS)) {
    const lines = body.get(name) || [];
    if (!lines.some((l) => l.includes(`${ROOT}/scripts/${script}.js"`))) add(`${name} does not run ${script}.js`);
    exitProblems(name, lines, ctx.exits[script] || [], add);
  }

  const docs = (body.get("docs") || []).join("\n");
  for (const needle of [
    "`mktemp`",
    "`unmatched heading: <heading>`",
    "`differs: <heading>`",
    "`left [TBD]: <heading>`",
    "/milestone-bootstrapper:update",
    "not in the doc",
    "differing",
    "omitted",
    '"state": "tbd"',
  ])
    if (!docs.includes(needle)) add(`docs lacks ${needle}`);
  if (!nodes.some((l) => l.includes("write-project-docs.js\" tokens ") && !l.includes("--map")))
    add("docs has no tokens run without a map");

  const configs = (body.get("configs") || []).join("\n");
  if (!configs.includes("`protectedBranchProtection` and `integrationBranchProtection`"))
    add("configs does not carry the two protection rows");
  if (!/never sets `permissionRules`/.test(configs)) add("configs does not exclude permissionRules");
  if (!configs.includes("--set '<key>=<json>'")) add("configs does not single-quote each --set argument");
  if (!configs.includes("once per file")) add("configs is not one call per file");

  const ci = (body.get("CI") || []).join("\n");
  if (!/- Exit 3: unchanged/.test(ci)) add("CI does not map exit 3 to unchanged");
  if (!/- Exit 4: skipped/.test(ci)) add("CI does not map exit 4 to skipped");
  if (!ci.includes("continue")) add("CI does not continue after exit 4");

  const pointer = (body.get("CLAUDE.md pointer") || []).join("\n");
  const block = standingBlock(text);
  if (block === null) add("steps.md has no block that opens with the exact ## Standing docs heading");
  else {
    if (block.some((l) => l.startsWith("@"))) add("the Standing docs block holds a line that starts with @");
    const docLines = block.filter((l) => l.startsWith("- "));
    if (docLines.length === 0) add("the Standing docs block names no doc");
    for (const l of docLines) {
      const m = /^- `\.project\/([^`]+)`: \S/.exec(l);
      if (!m) add(`a Standing docs line has no path and purpose: ${l}`);
      else if (!ctx.templates.has(m[1])) add(`the Standing docs block names ${m[1]}, which has no template`);
    }
    if ((text.match(/^## Standing docs$/gm) || []).length !== 1)
      add("the ## Standing docs heading is not stated exactly once");
  }
  for (const needle of [
    "already names `.project/`",
    "nothing is asked",
    "BOM",
    "CRLF",
    "never as an `@` import",
    "ask once",
    "creates `CLAUDE.md` holding only the block",
    "one line per doc that exists in `.project/`",
    "leaves the file as it is",
    "resolves outside the repo",
  ])
    if (!pointer.includes(needle)) add(`CLAUDE.md pointer lacks ${needle}`);

  const permission = (body.get("permission rules") || []).join("\n");
  if (!nodes.some((l) => l.includes("write-config.js\" driver --set 'permissionRules=\"declined\"'")))
    add("permission rules has no declined write");
  for (const needle of [
    "every rule",
    "nothing is asked",
    "never asks again",
    "Unanswered: neither command runs",
    "ask once per run",
    "`.claude/settings.local.json`",
    "`info/exclude`",
  ])
    if (!permission.includes(needle)) add(`permission rules lacks ${needle}`);
  if (/\.claude\/settings\.json/.test(text)) add("steps.md names the committed .claude/settings.json");

  const include = (body.get(".worktreeinclude") || []).join("\n");
  for (const needle of [
    "absolute",
    "`..` part",
    "line break",
    "lacks",
    "remove or reorder none",
    "BOM",
    "CRLF",
    "the step is unchanged and the file is not written",
    "resolves outside the repo",
    "named in the report",
  ])
    if (!include.includes(needle)) add(`.worktreeinclude lacks ${needle}`);

  const protection = (body.get("protection") || []).join("\n");
  if (!protection.includes("only when a captured row holds `floor`")) add("protection is gated on more than a floor answer");

  const intro = text.slice(0, text.search(/^## /m));
  const branchRule = intro.split("\n").find((l) => l.includes("goes into no command"));
  if (
    !branchRule ||
    !branchRule.includes("a character other than a letter, a digit, `.`, `_`, `/`, `-`, `+`, `#` or `@`") ||
    !branchRule.includes("not read")
  )
    add("the intro lacks the branch name rule with its not read preview line");
  if (!sentence || !sentence.includes("because an owner may set it to the integration branch on purpose"))
    add("the --force line does not give the owner reason");
  if (/consumers?\b/.test(text)) add("steps.md names a consumer");

  if (docs.includes("a doc with no entry to pass is not run")) add("docs still skips an absent doc that has no entry");
  for (const needle of ["run without `--map` when its file is absent", "not run when the file exists", "accumulate"])
    if (!docs.includes(needle)) add(`docs lacks ${needle}`);

  for (const needle of [
    `an own key of \`keys\` in \`${ROOT}/contracts/<kind>.schema.json\``,
    "put in no command",
    "re-serialised",
    "unwritten",
  ])
    if (!configs.includes(needle)) add(`configs lacks ${needle}`);

  for (const [name, section] of [["CLAUDE.md pointer", pointer], [".worktreeinclude", include]])
    for (const needle of [
      "is a link whose target does not exist",
      "whose real path is outside the root",
      "A link to a file inside the repo is written through",
    ])
      if (!section.includes(needle)) add(`${name} lacks ${needle}`);

  if (!permission.includes("Exit 1 of this command is a failed step")) add("permission rules lacks Exit 1 of this command is a failed step");
  return problems;
}

// ---- the checks accept the real files ----

test("SKILL.md meets the issue", () => {
  assert.deepEqual(checkSkill(SKILL), []);
});

test("steps.md meets the issue", () => {
  assert.deepEqual(checkSteps(STEPS, CONTEXT), []);
});

test("SKILL.md is under 500 lines and puts the stop rules before the loop", () => {
  assert.ok(SKILL.split("\n").length < 500);
  assert.ok(SKILL.indexOf("## Stop rules") < SKILL.indexOf("## Loop"));
});

test("apply is not model-invocable and carries no version", () => {
  const front = frontmatter(SKILL);
  assert.match(front, /^disable-model-invocation: true$/m);
  assert.doesNotMatch(front, /^version:/m);
  assert.deepEqual(styleProblems("SKILL.md", SKILL), []);
  assert.deepEqual(styleProblems("steps.md", STEPS), []);
});

test("the nine step headings of steps.md are the plan sections in order, with CI before protection", () => {
  assert.deepEqual(headings(STEPS), STEP_NAMES);
  for (const name of STEP_NAMES) {
    assert.ok(PLAN_TEMPLATE.includes(`\n## ${name}\n`), `plan-template.md has no section ${name}`);
  }
  assert.ok(STEP_NAMES.indexOf("CI") < STEP_NAMES.indexOf("protection"));
});

test("both gh probe lines, the gh auth login line and the no-plan line are in SKILL.md", () => {
  assert.ok(SKILL.includes('`gh auth status --hostname "<host>"`'));
  assert.ok(SKILL.split("\n").some((l) => l.includes("`gh auth status`") && !l.includes("--hostname")));
  assert.ok(SKILL.includes("run gh auth login, then run this step again"));
  assert.ok(SKILL.includes("/milestone-bootstrapper:plan"));
});

test("the single-quote rule is written as the \\u0027 escape, and a map goes through a file", () => {
  const line = SKILL.split("\n").find((l) => l.includes("single quotes"));
  assert.ok(line.includes("every `'` in it written `\\u0027`"));
  assert.ok(line.includes("`mktemp`"));
});

test("the no-plan line comes before the gh probe in the loop", () => {
  const items = loopItems(SKILL);
  const plan = items.findIndex((l) => l.includes("No plan at <path>"));
  const probe = items.findIndex((l) => l.includes("gh auth status"));
  assert.ok(plan >= 0 && probe > plan);
});

test("every script steps.md names exists, and every node line runs it from the quoted plugin root", () => {
  const named = new Set([...STEPS.matchAll(/scripts\/([\w-]+\.js)/g)].map((m) => m[1]));
  assert.deepEqual([...named].sort(), Object.values(STEP_SCRIPTS).map((n) => `${n}.js`).sort());
  for (const file of named) assert.ok(fs.existsSync(path.join(SCRIPTS, file)), `${file} is missing`);
  const nodes = nodeLines(STEPS);
  assert.ok(nodes.length >= 9);
  for (const line of nodes) {
    assert.match(line, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/[\w-]+\.js"/);
  }
});

test("no node line passes --force, --default-branch, --replace or --unset, and the sentence naming them has no node command", () => {
  for (const line of nodeLines(STEPS)) {
    for (const flag of FORBIDDEN_FLAGS) assert.ok(!line.includes(flag), `${flag} on: ${line}`);
  }
  const sentence = STEPS.split("\n").find((l) => l.includes("--force") && l.includes("--default-branch"));
  assert.ok(sentence && !hasNode(sentence));
  assert.match(sentence, /create-only/);
  assert.match(sentence, /never touched/);
});

test("every exit code a script documents is mapped in its step", () => {
  assert.deepEqual(EXITS["write-project-docs"], [0, 1, 2, 3, 4]);
  assert.deepEqual(EXITS["emit-ci-workflow"], [0, 1, 2, 3, 4]);
  assert.deepEqual(EXITS["add-permission-rules"], [0, 1, 2]);
  assert.deepEqual(EXITS["write-config"], [0, 1]);
  const body = sections(STEPS);
  for (const [name, script] of Object.entries(STEP_SCRIPTS)) {
    for (const code of EXITS[script]) {
      assert.ok(
        body.get(name).some((l) => l.startsWith(`- Exit ${code}:`)),
        `${name} lacks exit ${code}`,
      );
    }
  }
});

test("the Standing docs block has the exact heading, no @ line, and names only docs with a template", () => {
  const block = standingBlock(STEPS);
  assert.equal(block[0], "## Standing docs");
  assert.ok(!block.some((l) => l.startsWith("@")));
  const named = block.filter((l) => l.startsWith("- ")).map((l) => /`\.project\/([^`]+)`/.exec(l)[1]);
  assert.deepEqual(named.sort(), [...CONTEXT.templates].sort());
});

test("each step names its target and its read-only preview, and only the remote steps are gated", () => {
  const body = sections(STEPS);
  for (const name of STEP_NAMES) {
    assert.ok(body.get(name).some((l) => l.startsWith("- Target:")), name);
    assert.ok(body.get(name).some((l) => l.startsWith("- Preview:")), name);
    assert.equal(body.get(name).some((l) => l.startsWith("- Gate: gh")), GATED.includes(name), name);
  }
});

test("a permission-rule no writes declined, and the CI exits keep the file and skip", () => {
  assert.ok(STEPS.includes("write-config.js\" driver --set 'permissionRules=\"declined\"'"));
  const ci = sections(STEPS).get("CI").join("\n");
  assert.match(ci, /- Exit 3: unchanged/);
  assert.match(ci, /- Exit 4: skipped/);
});

// ---- the checks fail on a broken file ----

// Each mutation breaks one line of the issue; the checker must name it.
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

// Swaps two whole `##` sections of steps.md.
const swapSteps = (a, b) => (text) => {
  const parts = text.split(/^(?=## )/m);
  const find = (name) => parts.findIndex((p) => p.startsWith(`## ${name}\n`));
  const [i, j] = [find(a), find(b)];
  assert.ok(i >= 0 && j >= 0);
  [parts[i], parts[j]] = [parts[j], parts[i]];
  return parts.join("");
};

const addFlag = (needle, flag) => (text) => {
  const lines = text.split("\n");
  const at = lineIndex(text, needle);
  lines[at] = `${lines[at]} ${flag}`;
  return lines.join("\n");
};

const SKILL_MUTATIONS = [
  ["drops the JSON parse rule", replaceText("a `Value` that does not parse as JSON", "a odd Value"), "malformed Value rule"],
  ["drops the model-invocation flag", removeLine("disable-model-invocation"), "disable-model-invocation"],
  ["flips the model-invocation flag", replaceText("disable-model-invocation: true", "disable-model-invocation: false"), "disable-model-invocation"],
  ["adds a version to the frontmatter", replaceText("name: apply\n", "name: apply\nversion: 0.0.0\n"), "version"],
  ["adds a Unreleased heading", (t) => `${t}\n## Unreleased\n`, "Unreleased"],
  ["pads past 500 lines", (t) => `${t}${"x\n".repeat(500)}`, "limit is under 500"],
  ["drops the no-plan line", replaceText("`No plan at <path>. Run /milestone-bootstrapper:plan to write one.`", "`No plan.`"), "no-plan line is missing"],
  ["moves the gh probe before the no-plan line", (t) => {
    const lines = t.split("\n");
    const plan = lineIndex(t, "2. **Read the plan.**");
    const probe = lineIndex(t, "3. **Probe `gh`.**");
    const planBlock = lines.slice(plan, probe);
    const rest = lines.slice(probe);
    const nextAt = rest.findIndex((l) => l.startsWith("4. "));
    return [...lines.slice(0, plan), ...rest.slice(0, nextAt), ...planBlock, ...rest.slice(nextAt)].join("\n");
  }, "does not come before the gh probe"],
  ["drops the hostname probe", removeLine("`gh auth status --hostname"), "--hostname is missing"],
  ["drops the plain probe", removeLine("Any other host, and no `origin`"), "plain gh auth status line is missing"],
  ["drops the gh auth login line", replaceText("run gh auth login", "sign in"), "gh auth login line is missing"],
  ["drops the quote escape", replaceText("written `\\u0027`", "written as is"), "\\u0027"],
  ["drops the mktemp rule", replaceText("made with `mktemp` and ", ""), "mktemp"],
  ["moves the loop before the stop rules", (t) => t.replace("## Stop rules", "## Early").replace("## Loop", "## Stop rules").replace("## Early", "## Loop"), "Stop rules section does not come before"],
  ["drops the refusal line", replaceText("`refused: <path> is outside the repo`", "`refused`"), "refusal line"],
  ["drops the stop-on-failure rule", replaceText("The report names the step", "The report names it"), "naming the step"],
  ["drops the mapped-exit exception", replaceText("except an exit that steps.md maps to a status", "without exception"), "mapped exit"],
  ["tells the skill to commit", (t) => `${t}\n- Run \`git commit -m x\` last.\n`, "commit or pull request command"],
  ["drops the unanswered question rule", replaceText("it counts as a no", "it is skipped"), "unanswered question rule"],
  ["drops the 🔴 question line", replaceText("a line starting with 🔴", "a line"), "🔴 line for an unanswered question"],
  ["restates the plan format", (t) => `${t}\nState: captured\n`, "restates the plan format"],
  ["puts a node command in SKILL.md", (t) => `${t}\nnode "x"\n`, "holds a node command"],
  ["adds an em dash", (t) => `${t}\nA \u2014 B\n`, "em dash"],
  ["adds capital-letter emphasis", (t) => `${t}\nThis is IMPORTANT.\n`, "capital-letter emphasis"],
  ["drops the re-run rule", replaceText("re-run on a matching repo writes nothing", "re-run runs again"), "re-run on a matching repo"],
];

const STEPS_MUTATIONS = [
  ["drops the branch name rule", removeLine("goes into no command"), "branch name rule"],
  ["lets a key into a command", replaceText("put in no command", "put in the command"), "configs lacks put in no command"],
  ["drops the dangling link rule", replaceText("is a link whose target does not exist", "is a link"), "CLAUDE.md pointer lacks is a link"],
  ["drops the accumulate rule", replaceText("accumulate", "stay"), "docs lacks accumulate"],
  ["names a consumer", replaceText("because an owner may set it to the integration branch on purpose", "because three consumers set it to their integration branch on purpose"), "owner reason"],
  ["drops the No exit 1", replaceText("Exit 1 of this command is a failed step", "Exit 1 is ignored"), "permission rules lacks Exit 1"],
  ["skips an absent doc with no entry", replaceText("run without `--map` when its file is absent", "not run"), "docs lacks run without"],
  ["removes the labels step", (t) => swapSteps("labels", "labels")(t).replace(/^## labels\n[\s\S]*?(?=^## branches)/m, ""), "step headings"],
  ["swaps CI and protection", swapSteps("CI", "protection"), "CI does not come before protection"],
  ["swaps docs and configs", swapSteps("docs", "configs"), "step headings"],
  ["adds --force to a node line", addFlag("provision-labels.js\"", "--force"), "holds --force"],
  ["adds --default-branch to a node line", addFlag("provision-branches.js\"", "--default-branch"), "holds --default-branch"],
  ["adds --replace to a node line", addFlag("write-project-docs.js\" <doc>", "--replace"), "holds --replace"],
  ["adds --unset to a node line", addFlag("write-config.js\" <driver", "--unset x"), "holds --unset"],
  ["drops the plugin root from a node line", replaceText("node \"${CLAUDE_PLUGIN_ROOT}/scripts/provision-labels.js\"", "node scripts/provision-labels.js"), "lacks the quoted plugin root"],
  ["names a script that does not exist", replaceText("provision-labels.js\"", "provision-label.js\""), "does not exist"],
  ["drops the create-only sentence", removeLine("so no call passes `--force`"), "node-free line names --force"],
  ["puts the flags sentence on a node line", replaceText("so no call passes `--force` or `--default-branch`", "so run node \"x\", never `--force` or `--default-branch`"), "node-free line names --force"],
  ["drops exit 3 of the docs writer", removeLine("- Exit 3: not a failed step"), "docs has no line for exit 3"],
  ["drops exit 2 of the permission script", removeLine("- Exit 2: failed, a usage error"), "permission rules has no line for exit 2"],
  ["maps CI exit 4 to a failure", replaceText("- Exit 4: skipped,", "- Exit 4: stop,"), "CI does not map exit 4 to skipped"],
  ["maps CI exit 3 to a failure", replaceText("- Exit 3: unchanged,", "- Exit 3: stop,"), "CI does not map exit 3 to unchanged"],
  ["adds an @ line to the Standing docs block", replaceText("- `.project/conventions.md`:", "@.project/conventions.md\n- `.project/conventions.md`:"), "starts with @"],
  ["renames the Standing docs heading", replaceText("```markdown\n## Standing docs", "```markdown\n## Project docs"), "exact ## Standing docs heading"],
  ["names a doc with no template", replaceText("`.project/tokens.json`:", "`.project/missing.md`:"), "which has no template"],
  ["drops the gate of labels", (t) => t.replace(/^## labels\n\n- Gate: gh\.\n/m, "## labels\n\n"), "labels has the wrong Gate line"],
  ["gates a local step", replaceText("## CI\n\n", "## CI\n\n- Gate: gh.\n"), "CI has the wrong Gate line"],
  ["drops the declined write", replaceText("permissionRules=\"declined\"", "permissionRules=\"no\""), "no declined write"],
  ["drops the pointer skip rule", replaceText("A file that already names `.project/` is unchanged and nothing is asked.", ""), "already names `.project/`"],
  ["drops the worktreeinclude no-remove rule", replaceText("remove or reorder none", "reorder none"), "remove or reorder none"],
  ["drops the preview of a step", removeLine("- Preview: a missing name is add"), ".worktreeinclude has no Preview line"],
  ["drops the protection row from configs", replaceText("`protectedBranchProtection` and `integrationBranchProtection`", "the protection rows"), "two protection rows"],
  ["adds a version", (t) => `${t}\nSince 1.2.3.\n`, "holds a version"],
];

for (const [name, mutate, expected] of SKILL_MUTATIONS) {
  test(`the SKILL.md check fails when a file ${name}`, () => {
    const problems = checkSkill(mutate(SKILL));
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `expected a problem naming "${expected}", got ${JSON.stringify(problems)}`,
    );
  });
}

for (const [name, mutate, expected] of STEPS_MUTATIONS) {
  test(`the steps.md check fails when a file ${name}`, () => {
    const problems = checkSteps(mutate(STEPS), CONTEXT);
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `expected a problem naming "${expected}", got ${JSON.stringify(problems)}`,
    );
  });
}

test("the checks read CRLF and a BOM the way a consumer read does", () => {
  const crlf = (t) => `\uFEFF${t.replace(/\n/g, "\r\n")}`;
  const fold = (t) => t.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  assert.deepEqual(checkSkill(fold(crlf(SKILL))), []);
  assert.deepEqual(checkSteps(fold(crlf(STEPS)), CONTEXT), []);
});

test("both files are UTF-8 with no BOM and LF line ends", () => {
  for (const file of ["SKILL.md", "steps.md"]) {
    const raw = fs.readFileSync(path.join(APPLY, file), "utf8");
    assert.ok(!raw.startsWith("\uFEFF"), `${file} starts with a BOM`);
    assert.ok(!raw.includes("\r"), `${file} holds a CR`);
    assert.ok(raw.endsWith("\n"), `${file} lacks a final newline`);
  }
});
