"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readText: read } = require("../scripts/consumer.js");
const { scan } = require("../scripts/write-project-docs.js");

const PLUGIN = path.join(__dirname, "..");
const APPLY = path.join(PLUGIN, "skills", "apply");
const SCRIPTS = path.join(PLUGIN, "scripts");

const SKILL = read(path.join(APPLY, "SKILL.md"));
const STEPS = read(path.join(APPLY, "references", "steps.md"));
const PLAN_TEMPLATE = read(
  path.join(PLUGIN, "skills", "plan", "references", "plan-template.md"),
);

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
  for (const m of source.matchAll(
    /(?:exitCode\s*=\s*|result\(|new Exit\(|code:\s*)(\d)/g,
  )) {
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
  assets: new Set(fs.readdirSync(path.join(APPLY, "assets"))),
};

// ---- text helpers ----

const isFence = (line) => /^ {0,3}(```|~~~)/.test(line);

// The `##` headings outside fenced code, in order.
const headings = (text) => scan(text.split("\n")).headings.map((h) => h.text);

// Heading -> body lines, for each `##` section outside fenced code.
function sections(text) {
  const lines = text.split("\n");
  return new Map(
    scan(lines).headings.map((h) => [h.text, lines.slice(h.idx + 1, h.end)]),
  );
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
  if (/[\u2013\u2014]/.test(text))
    problems.push(`${name}: holds an em dash or en dash`);
  if (/\b(MUST|NEVER|ALWAYS|IMPORTANT|CRITICAL|ONLY)\b/.test(text))
    problems.push(`${name}: holds capital-letter emphasis`);
  if (/^## Unreleased/m.test(text))
    problems.push(`${name}: holds a ## Unreleased heading`);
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
    else if (items.length > 0 && line.startsWith("   "))
      items[items.length - 1] += `\n${line}`;
  }
  return items;
}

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
      'every command runs from the root (`git -C "<root>"`',
      "every path is relative to it",
      "Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) first, a read that runs no command",
      "refuse the path by the stop rule when the first is not inside the second",
    ],
  ],
  [
    "Read the plan",
    [
      "A first line other than `# Bootstrap plan`",
      "naming `first line` for the first",
    ],
  ],
  [
    "Probe `gh`",
    [
      'Run `git -C "<root>" remote`',
      "Nothing printed, or a non-zero exit, means the repo has no git remote, so no `gh` call is made.",
      'run `git -C "<root>" remote get-url origin`',
      "no `origin` (a remote under another name)",
      "On a non-zero exit run `gh repo view --json nameWithOwner` from the root",
      "its exit 0 also means usable",
    ],
  ],
  [
    "Run the steps",
    [
      "take the rows steps.md gives it, those of the plan section of the same name unless its Rows line lists others",
      "A step with no `captured` row among those rows writes nothing, except docs, which runs as its section of steps.md says",
      "The status of such a step is `unwritten` when every one is `[TBD]` and `unchanged` otherwise",
      "A gated step whose gate applies and that has a `captured` row is `skipped` when `gh` is unusable or the repo has no git remote, and does not stop the run",
      "🔴 <step> skipped: the repo has no git remote; add one, then run this step again",
    ],
  ],
  [
    "Report",
    [
      "the entry is `none` and holds no text, or step 4 gives it",
      "`unwritten` is given by step 4",
      "the `gh` lines, the no-remote lines, the paths outside the repo, the CI exit 4 lines and the unanswered questions",
      "a path outside the repo, a folder that is no git repository",
      "a CI exit that steps.md maps to skipped",
      "(a `none` docs block with text is written)",
      "`kept` means the owner answered no to the CLAUDE.md question",
      "for `gh` or a missing git remote",
      "a protection `skipped, <reason>` line",
    ],
  ],
];

const itemTitled = (items, title) =>
  items.find((l) => l.includes(`**${title}.**`)) || "";

// The description is third person with both slash commands and the nine step names, as plugin skills are written; apply stays user-invoked only.
const DESCRIPTION_OPENING = "This skill should be used when the user asks to";
const DESCRIPTION_NEEDLES = [
  "/milestone-bootstrapper:apply",
  "/milestone-bootstrapper:plan",
  "standing docs",
  "config files",
  "labels",
  "branches",
  "CI workflow",
  "branch protection",
  "CLAUDE.md pointer",
  "permission rules",
  ".worktreeinclude",
];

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
    if (!/^name: apply$/m.test(front)) add("frontmatter lacks name: apply");
    const description = /^description: (.+)$/m.exec(front);
    if (description === null) add("frontmatter lacks a description");
    else {
      if (!description[1].startsWith(DESCRIPTION_OPENING))
        add(`the description does not open with ${DESCRIPTION_OPENING}`);
      for (const needle of DESCRIPTION_NEEDLES)
        if (!description[1].includes(needle))
          add(`the description lacks "${needle}"`);
      if (description[1].includes(": "))
        add("the description holds a colon followed by a space");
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

  if (
    !text.includes(
      "`No plan at <path>. Run /milestone-bootstrapper:plan to write one.`",
    )
  )
    add("the no-plan line is missing");
  const items = loopItems(text);
  const first = items[0] || "";
  const readAt = first.indexOf(
    "Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) first",
  );
  if (readAt === -1 || readAt > first.indexOf("git rev-parse"))
    add("loop step 1 does not read plan-template.md before the name check");
  const planAt = items.findIndex((l) =>
    l.includes("/milestone-bootstrapper:plan"),
  );
  const probeAt = items.findIndex((l) => l.includes("gh auth status"));
  if (planAt === -1 || probeAt === -1 || planAt >= probeAt)
    add("the no-plan line does not come before the gh probe in the loop");
  const planItem = items[planAt] || "";
  for (const word of ["no `gh` call", "no `mkdir`", "no write"])
    if (!planItem.includes(word)) add(`the no-plan item lacks "${word}"`);

  if (!lines.some((l) => l.includes('`gh auth status --hostname "<host>"`')))
    add("the gh line with --hostname is missing");
  if (
    !lines.some((l) => /`gh auth status`/.test(l) && !l.includes("--hostname"))
  )
    add("the plain gh auth status line is missing");
  if (
    !text.includes(
      "🔴 <step> skipped: gh is missing or signed out; run gh auth login, then run this step again",
    )
  )
    add("the gh auth login line is missing");
  if (!/made only of letters, digits, `\.` and `-`/.test(text))
    add("the host character rule is missing");

  const quoting = lines.find((l) => l.includes("single quotes"));
  if (!quoting || !quoting.includes("\\u0027"))
    add("the single-quote rule with \\u0027 is missing");
  if (!quoting || !quoting.includes("`mktemp -d`"))
    add("the mktemp map rule is missing");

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

  const stop = text.slice(
    text.indexOf("## Stop rules"),
    text.indexOf("## Loop"),
  );
  const needs = [
    ["refused: <path> is outside the repo", "the refusal line"],
    [
      "a character outside the set that [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) lists under Allowed characters",
      "the pointer at the allowed characters of plan-template.md",
    ],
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
  for (const [needle, what] of needs)
    if (!stop.includes(needle)) add(`the stop rules lack ${what}`);
  if (
    lines.some((l) => /`(git (add|commit|push)|gh pr (create|merge))/.test(l))
  )
    add("SKILL.md names a commit or pull request command");
  if (nodeLines(text).length > 0)
    add("SKILL.md holds a node command, which steps.md owns");

  for (const word of [
    "`none`",
    "`[TBD]`",
    "re-run on a matching repo writes nothing",
  ])
    if (!text.includes(word)) add(`SKILL.md lacks ${word}`);
  for (const status of [
    "`written`",
    "`unchanged`",
    "`skipped`",
    "`unwritten`",
    "`kept`",
  ])
    if (!text.includes(status)) add(`the report lacks the status ${status}`);
  if (!text.includes("plan is malformed: <section or row>"))
    add("the malformed plan line is missing");
  if (!(items[1] || "").includes("a `Value` that does not parse as JSON"))
    add("the plan read lacks the malformed Value rule");

  if (text.includes("a letter, a digit"))
    add("SKILL.md restates the allowed characters of plan-template.md");
  for (const needle of ROOT_NEEDLES)
    if (!text.includes(needle)) add(`the plugin root sentence lacks ${needle}`);
  if (text.indexOf(ROOT_NEEDLES[0]) > text.indexOf("## Loop"))
    add("the plugin root sentence does not come before the loop");
  for (const [title, needles] of LOOP_RULES)
    for (const needle of needles)
      if (!itemTitled(items, title).includes(needle))
        add(`loop step "${title}" lacks ${needle}`);
  return problems;
}

// ---- steps.md ----

// Needles of the steps.md rules the review added, by the section that holds them. Each is unique in steps.md.
const STEP_RULES = [
  [
    "intro",
    [
      "The statuses are `written`, `unchanged`, `skipped`, `failed`, `kept` and `unwritten`, and the Report step of apply's SKILL.md says what each means",
      "other than an exit or a 404 that the Preview maps",
      "`<step>: not read, <first stderr line>`",
      "the other steps still preview",
      "`/` is `%2F`, `+` is `%2B`, `#` is `%23` and `@` is `%40`",
      "except in `git/ref/heads/<branch>`, where `/` stays",
      'Every `gh api` call ends with `--hostname "<host>"`',
      "that `gh repo view` prints without its port, because `gh` refuses a port there",
      "and the other three are encoded",
      "a failed read of one branch makes only that branch `not read` (`protection <branch>: not read, <first stderr line>`), because the other branch was read",
      "a failure of the probe or of `gh repo view` still covers the step",
    ],
  ],
  [
    "docs",
    [
      "Docs runs on every plan, whatever the states of its entries",
      "`<doc>.json`",
      "A rerun after exit 3 or 4 and the `--replace` run of `update` write their map to a new name in the same folder, `<doc>-2.json`, `<doc>-3.json`",
      "because the Write tool refuses to overwrite a file nobody read",
      "a `none` block that holds text is written the same way with state `none`",
      "A `none` block with no text is not written and is left out",
      "a folder made once for the run with `mktemp -d`",
      "Exit 1: failed, the map or the arguments were bad, the edit would change the headings of the doc, or a block to be changed holds a line that could start a section.",
      "Exit 2: failed, a write did not complete or the doc is not UTF-8.",
      'In the `--replace` run of `update` a refusal worded `the block of "<name>" holds the line "<line>"` is no failed step: run the doc again without that heading, leave the block as it is and report the heading with the line, because only the owner can move that line.',
      'A refusal worded `content for "<name>" holds the line "<line>"` is a failed step, because the plan\'s text is at fault and the owner corrects the plan.',
      "`not in the doc` and no change",
    ],
  ],
  ["configs", ["is proposed unset and is not listed live-only"]],
  [
    "labels",
    [
      "No output of the command means no label, because `gh` prints nothing for a repo with no label.",
    ],
  ],
  [
    "branches",
    [
      'git/ref/heads/<branch> --hostname "<host>"`',
      "`gh repo view --json nameWithOwner,url,defaultBranchRef`",
      "`refs/heads/<branch>`",
      "A read counts as present only when its `ref` equals",
      "A 404 is create.",
    ],
  ],
  [
    "CI",
    [
      "`skipped` when `integrationBranch`, `unitTestCmd` or `preflightCmd` is unset or `preflightCmd` is `github-ci`",
      "3 when the file cannot stand for the required checks, and its reason is printed",
    ],
  ],
  [
    "protection",
    [
      'provision-protection.js" [--only <protected|integration>] --repo "<root>"`',
      "Equal branch names with only the protected row `captured` need no `gh`.",
      "and no change with no `gh` call when only the protected row is `captured`",
      'rules/branches/<branch> --paginate --hostname "<host>"',
      'branches/<branch>/protection --hostname "<host>"',
      "`--only protected` or `--only integration` when exactly one of the two rows is `captured`",
      "no `--only` when both are",
      "With no `captured` row the command does not run.",
      "`the integration answer governs the shared branch, nothing written`",
      "`the protected answer is unused, because both names are <branch>`",
      '--probe --branch "<branch>" --repo "<root>"',
      "equal branch names give one line, from the integration answer",
      "one `captured` row gives only that row's branch",
      "exits 0 for that branch",
      "A 404 whose text holds `Branch not protected` lists every field",
      "`create with the branches step` when the branches preview creates it, else `not read`",
      "`gh repo view --json nameWithOwner,url`",
    ],
  ],
  [
    "CLAUDE.md pointer",
    [
      "in the file's own line ending (CRLF when its first line ends in CRLF, else LF)",
      "with any BOM it has kept",
      "A no leaves the file as it is and the step is `kept`",
      "A question nobody answered also leaves the file as it is and the step is `skipped`",
    ],
  ],
  [
    "permission rules",
    [
      "`not ignored: a later ignore rule re-includes .claude/settings.local.json`",
      "when git still does not ignore the file with its line in `info/exclude`",
      "In a folder that is no git repository the step asks nothing and is skipped with `permission rules skipped: the folder is not a git repository`, because `info/exclude` is where the settings file is kept out of commits.",
      "and a folder that is no git repository prints `permission rules skipped: the folder is not a git repository`",
      "which the report prints as one line and which changes no status",
      "the exclude line is add only when a rule is missing",
      "`git rev-parse --git-path info/exclude`",
      "does not already hold it",
    ],
  ],
];

function exitProblems(name, body, codes, add) {
  for (const code of codes) {
    const line = body.find((l) => l.startsWith(`- Exit ${code}:`));
    if (!line) add(`${name} has no line for exit ${code}`);
    else if (!STATUS_WORDS.test(line))
      add(`${name} maps exit ${code} to no status`);
  }
}

// Returns the list of problems; an empty list means steps.md meets the issue.
function checkSteps(text, ctx) {
  const problems = [];
  const add = (p) => problems.push(p);
  problems.push(...styleProblems("steps.md", text));

  const names = headings(text);
  if (JSON.stringify(names) !== JSON.stringify(STEP_NAMES))
    add(
      `the step headings are ${JSON.stringify(names)}, expected ${JSON.stringify(STEP_NAMES)}`,
    );
  if (
    names.indexOf("CI") === -1 ||
    names.indexOf("CI") > names.indexOf("protection")
  )
    add("CI does not come before protection");

  const nodes = nodeLines(text);
  for (const line of nodes) {
    if (!/node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/[\w-]+\.js"/.test(line))
      add(`a node line lacks the quoted plugin root: ${line.trim()}`);
    for (const flag of FORBIDDEN_FLAGS)
      if (line.includes(flag)) add(`a node line holds ${flag}: ${line.trim()}`);
  }
  for (const m of text.matchAll(/(.{0,30})\bscripts\/([\w-]+\.js)/g)) {
    if (!m[1].endsWith(`${ROOT}/`))
      add(`scripts/${m[2]} is named without the plugin root`);
    if (!ctx.scripts.has(m[2])) add(`scripts/${m[2]} does not exist`);
  }

  const sentence = text
    .split("\n")
    .find(
      (l) =>
        l.includes("--force") && l.includes("--default-branch") && !hasNode(l),
    );
  if (!sentence) add("no node-free line names --force and --default-branch");
  else {
    if (!sentence.includes("create-only"))
      add("the --force line does not say create-only");
    if (!sentence.includes("never touched"))
      add("the --force line does not say the default branch is never touched");
  }

  const body = sections(text);
  for (const name of STEP_NAMES) {
    const lines = body.get(name) || [];
    if (!lines.some((l) => l.startsWith("- Target:")))
      add(`${name} has no Target line`);
    if (!lines.some((l) => l.startsWith("- Preview:")))
      add(`${name} has no Preview line`);
    const gated = lines.some((l) => l.startsWith("- Gate: gh"));
    if (gated !== GATED.includes(name)) add(`${name} has the wrong Gate line`);
  }
  for (const [name, script] of Object.entries(STEP_SCRIPTS)) {
    const lines = body.get(name) || [];
    if (!lines.some((l) => l.includes(`${ROOT}/scripts/${script}.js"`)))
      add(`${name} does not run ${script}.js`);
    exitProblems(name, lines, ctx.exits[script] || [], add);
  }

  const docs = (body.get("docs") || []).join("\n");
  for (const needle of [
    "`mktemp -d`",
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
  if (
    !nodes.some(
      (l) =>
        l.includes('write-project-docs.js" tokens ') && !l.includes("--map"),
    )
  )
    add("docs has no tokens run without a map");

  const configs = (body.get("configs") || []).join("\n");
  if (
    !configs.includes(
      "`protectedBranchProtection` and `integrationBranchProtection`",
    )
  )
    add("configs does not carry the two protection rows");
  if (!/never sets `permissionRules`/.test(configs))
    add("configs does not exclude permissionRules");
  if (!configs.includes("--set '<key>=<json>'"))
    add("configs does not single-quote each --set argument");
  if (!configs.includes("once per file"))
    add("configs is not one call per file");

  const ci = (body.get("CI") || []).join("\n");
  if (!/- Exit 3: unchanged/.test(ci))
    add("CI does not map exit 3 to unchanged");
  if (!/- Exit 4: skipped/.test(ci)) add("CI does not map exit 4 to skipped");
  if (!ci.includes("continue")) add("CI does not continue after exit 4");

  const pointer = (body.get("CLAUDE.md pointer") || []).join("\n");
  const block = standingBlock(text);
  if (block === null)
    add(
      "steps.md has no block that opens with the exact ## Standing docs heading",
    );
  else {
    if (block.some((l) => l.startsWith("@")))
      add("the Standing docs block holds a line that starts with @");
    const docLines = block.filter((l) => l.startsWith("- "));
    if (docLines.length === 0) add("the Standing docs block names no doc");
    for (const l of docLines) {
      const m = /^- `\.project\/([^`]+)`: \S/.exec(l);
      if (!m) add(`a Standing docs line has no path and purpose: ${l}`);
      else if (!ctx.assets.has(m[1]))
        add(`the Standing docs block names ${m[1]}, which has no template`);
    }
    if ((text.match(/^## Standing docs$/gm) || []).length !== 1)
      add("the ## Standing docs heading is not stated exactly once");
  }
  for (const needle of [
    "already names `.project/`",
    "nothing is asked",
    "never as an `@` import",
    "ask once",
    "creates `CLAUDE.md` holding only the block",
    "one line per doc that exists in `.project/`",
    "leaves the file as it is",
    "resolves outside the repo",
  ])
    if (!pointer.includes(needle)) add(`CLAUDE.md pointer lacks ${needle}`);

  const permission = (body.get("permission rules") || []).join("\n");
  if (
    !nodes.some((l) =>
      l.includes(
        'write-config.js" driver --set \'permissionRules="declined"\'',
      ),
    )
  )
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
  if (/\.claude\/settings\.json/.test(text))
    add("steps.md names the committed .claude/settings.json");

  const include = (body.get(".worktreeinclude") || []).join("\n");
  for (const needle of [
    "absolute",
    "`..` part",
    "line break",
    "lacks",
    "remove or reorder none",
    "the step is unchanged and the file is not written",
    "resolves outside the repo",
    "named in the report",
  ])
    if (!include.includes(needle)) add(`.worktreeinclude lacks ${needle}`);

  const protection = (body.get("protection") || []).join("\n");
  if (!protection.includes("only when a captured row holds `floor`"))
    add("protection is gated on more than a floor answer");

  const intro = text.slice(0, text.search(/^## /m));
  const branchRule = intro
    .split("\n")
    .find((l) => l.includes("goes into no command"));
  if (
    !branchRule ||
    !branchRule.includes(
      "a character outside the set that [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) lists under Allowed characters",
    ) ||
    !branchRule.includes("A branch name from `driver.json` or the plan with") ||
    !branchRule.includes("not read")
  )
    add("the intro lacks the branch name rule with its not read preview line");
  if (text.includes("a letter, a digit"))
    add("steps.md restates the allowed characters of plan-template.md");
  if (text.includes("In a repo that has a remote"))
    add("the not read rule is limited to a repo that has a remote");
  if (
    !sentence ||
    !sentence.includes(
      "because an owner may set it to the integration branch on purpose",
    )
  )
    add("the --force line does not give the owner reason");
  if (/consumers?\b/.test(text)) add("steps.md names a consumer");

  if (docs.includes("a doc with no entry to pass is not run"))
    add("docs still skips an absent doc that has no entry");
  for (const needle of [
    "run without `--map` when its file is absent",
    "not run when the file exists",
    "accumulate",
  ])
    if (!docs.includes(needle)) add(`docs lacks ${needle}`);

  for (const needle of [
    `an own key of \`keys\` in \`${ROOT}/contracts/<kind>.schema.json\``,
    "put in no command",
    "re-serialised",
    "unwritten",
  ])
    if (!configs.includes(needle)) add(`configs lacks ${needle}`);

  // The files the skill writes itself share one rule, stated once in the intro.
  const own =
    intro
      .split("\n")
      .find((l) =>
        l.includes("writes `CLAUDE.md` and `.worktreeinclude` itself"),
      ) || "";
  for (const needle of [
    "one leading BOM stripped",
    "CRLF folded",
    "is a link whose target does not exist",
    "whose real path is outside the root",
    "`test -L`, `test -e` and `realpath`",
    "An absent path that is no link is inside the root",
    "A link to a file inside the repo is written through",
  ])
    if (!own.includes(needle)) add(`the intro lacks ${needle}`);

  if (!permission.includes("Exit 1 of this command is a failed step"))
    add("permission rules lacks Exit 1 of this command is a failed step");

  const parts = {
    intro,
    docs,
    configs,
    labels: (body.get("labels") || []).join("\n"),
    branches: (body.get("branches") || []).join("\n"),
    CI: ci,
    protection,
    "CLAUDE.md pointer": pointer,
    "permission rules": permission,
  };
  for (const [name, needles] of STEP_RULES)
    for (const needle of needles)
      if (!(parts[name] || "").includes(needle)) add(`${name} lacks ${needle}`);
  return problems;
}

// ---- the checks accept the real files ----

test("SKILL.md meets the issue", () => {
  assert.deepEqual(checkSkill(SKILL), []);
});

test("steps.md meets the issue", () => {
  assert.deepEqual(checkSteps(STEPS, CONTEXT), []);
});

// A reader left on an old path would fail only at run time, so each folder is pinned by its content.
test("apply holds no steps.md and no templates folder, references holds steps.md only and assets holds the six docs and tokens.json only", () => {
  const names = fs.readdirSync(APPLY).sort();
  assert.ok(!names.includes("steps.md"), "steps.md stands beside SKILL.md");
  assert.ok(!names.includes("templates"), "the templates folder is still there");
  assert.deepEqual(names, ["SKILL.md", "assets", "references"]);
  assert.deepEqual(fs.readdirSync(path.join(APPLY, "references")), ["steps.md"]);
  assert.deepEqual(
    fs.readdirSync(path.join(APPLY, "assets")).sort(),
    [
      "config-catalog.md",
      "conventions.md",
      "design-philosophy.md",
      "design-system.md",
      "environment.md",
      "library-manifest.md",
      "tokens.json",
    ],
  );
});

test("the nine step headings of steps.md are the plan sections in order, with CI before protection", () => {
  assert.deepEqual(headings(STEPS), STEP_NAMES);
  for (const name of STEP_NAMES) {
    assert.ok(
      PLAN_TEMPLATE.includes(`\n## ${name}\n`),
      `plan-template.md has no section ${name}`,
    );
  }
  assert.ok(STEP_NAMES.indexOf("CI") < STEP_NAMES.indexOf("protection"));
});

test("the single-quote rule is written as the \\u0027 escape, and a map goes through a file", () => {
  const line = SKILL.split("\n").find((l) => l.includes("single quotes"));
  assert.ok(line.includes("every `'` in it written `\\u0027`"));
  assert.ok(line.includes("`mktemp -d`"));
});

test("every script steps.md names exists, and every node line runs it from the quoted plugin root", () => {
  const named = new Set(
    [...STEPS.matchAll(/scripts\/([\w-]+\.js)/g)].map((m) => m[1]),
  );
  assert.deepEqual(
    [...named].sort(),
    Object.values(STEP_SCRIPTS)
      .map((n) => `${n}.js`)
      .sort(),
  );
  for (const file of named)
    assert.ok(fs.existsSync(path.join(SCRIPTS, file)), `${file} is missing`);
  const nodes = nodeLines(STEPS);
  assert.ok(nodes.length >= 9);
  for (const line of nodes) {
    assert.match(line, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/[\w-]+\.js"/);
  }
});

test("no node line passes --force, --default-branch, --replace or --unset, and the sentence naming them has no node command", () => {
  for (const line of nodeLines(STEPS)) {
    for (const flag of FORBIDDEN_FLAGS)
      assert.ok(!line.includes(flag), `${flag} on: ${line}`);
  }
  const sentence = STEPS.split("\n").find(
    (l) => l.includes("--force") && l.includes("--default-branch"),
  );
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
  const named = block
    .filter((l) => l.startsWith("- "))
    .map((l) => /`\.project\/([^`]+)`/.exec(l)[1]);
  assert.deepEqual(named.sort(), [...CONTEXT.assets].sort());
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

// Puts every link to a moved plan file back at the folder it left.
const toOldPath = (text) =>
  text.replaceAll("skills/plan/references/", "skills/plan/");

const SKILL_MUTATIONS = [
  [
    "drops the JSON parse rule",
    replaceText("a `Value` that does not parse as JSON", "a odd Value"),
    "malformed Value rule",
  ],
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
    "opens the description in the second person",
    (t) => t.replace(/^description: .*$/m, "description: Writes the plan"),
    "the description does not open with",
  ],
  [
    "drops the apply trigger phrase",
    replaceText("/milestone-bootstrapper:apply", "the apply command"),
    'the description lacks "/milestone-bootstrapper:apply"',
  ],
  [
    "drops the plan trigger phrase",
    replaceText("after /milestone-bootstrapper:plan wrote", "after plan wrote"),
    'the description lacks "/milestone-bootstrapper:plan"',
  ],
  [
    "drops a step name from the description",
    replaceText("permission rules and .worktreeinclude", ".worktreeinclude"),
    'the description lacks "permission rules"',
  ],
  [
    "puts a colon and a space in the description",
    replaceText("in nine fixed steps, which are", "in nine fixed steps: which are"),
    "colon followed by a space",
  ],
  [
    "links steps.md by a relative path",
    (t) => t.replace(`](${ROOT}/skills/apply/references/steps.md)`, "](steps.md)"),
    "does not link skills/apply/references/steps.md",
  ],
  [
    "adds a version to the frontmatter",
    replaceText("name: apply\n", "name: apply\nversion: 0.0.0\n"),
    "version",
  ],
  ["adds a Unreleased heading", (t) => `${t}\n## Unreleased\n`, "Unreleased"],
  [
    "pads past 500 lines",
    (t) => `${t}${"x\n".repeat(500)}`,
    "limit is under 500",
  ],
  [
    "drops the no-plan line",
    replaceText(
      "`No plan at <path>. Run /milestone-bootstrapper:plan to write one.`",
      "`No plan.`",
    ),
    "no-plan line is missing",
  ],
  [
    "moves the gh probe before the no-plan line",
    (t) => {
      const lines = t.split("\n");
      const plan = lineIndex(t, "2. **Read the plan.**");
      const probe = lineIndex(t, "3. **Probe `gh`.**");
      const planBlock = lines.slice(plan, probe);
      const rest = lines.slice(probe);
      const nextAt = rest.findIndex((l) => l.startsWith("4. "));
      return [
        ...lines.slice(0, plan),
        ...rest.slice(0, nextAt),
        ...planBlock,
        ...rest.slice(nextAt),
      ].join("\n");
    },
    "does not come before the gh probe",
  ],
  [
    "drops the read of plan-template.md from loop step 1",
    replaceText(
      "Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) first",
      "Skip plan-template.md",
    ),
    "does not read plan-template.md before the name check",
  ],
  [
    "links plan-template.md at its old path",
    toOldPath,
    "does not link plan-template.md",
  ],
  [
    "reads plan-template.md at its old path in loop step 1",
    replaceText(
      "Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) first",
      toOldPath(
        "Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) first",
      ),
    ),
    "does not read plan-template.md before the name check",
  ],
  [
    "points the allowed characters rule at the old path",
    replaceText(
      "a character outside the set that [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md)",
      toOldPath(
        "a character outside the set that [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md)",
      ),
    ),
    "the stop rules lack the pointer at the allowed characters of plan-template.md",
  ],
  [
    "restates the allowed characters",
    (t) => `${t}\nA name holds a letter, a digit or a dot.\n`,
    "restates the allowed characters",
  ],
  [
    "drops the hostname probe",
    removeLine("`gh auth status --hostname"),
    "--hostname is missing",
  ],
  [
    "drops the plain probe",
    removeLine("Any other host, and no `origin`"),
    "plain gh auth status line is missing",
  ],
  [
    "drops the gh auth login line",
    replaceText("run gh auth login", "sign in"),
    "gh auth login line is missing",
  ],
  [
    "drops the quote escape",
    replaceText("written `\\u0027`", "written as is"),
    "\\u0027",
  ],
  [
    "drops the mktemp rule",
    replaceText(" into a folder made once with `mktemp -d`", ""),
    "mktemp",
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
  [
    "drops the refusal line",
    replaceText("`refused: <path> is outside the repo`", "`refused`"),
    "refusal line",
  ],
  [
    "drops the stop-on-failure rule",
    replaceText("The report names the step", "The report names it"),
    "naming the step",
  ],
  [
    "drops the mapped-exit exception",
    replaceText(
      "except an exit that steps.md maps to a status",
      "without exception",
    ),
    "mapped exit",
  ],
  [
    "tells the skill to commit",
    (t) => `${t}\n- Run \`git commit -m x\` last.\n`,
    "commit or pull request command",
  ],
  [
    "drops the unanswered question rule",
    replaceText("it counts as a no", "it is skipped"),
    "unanswered question rule",
  ],
  [
    "drops the 🔴 question line",
    replaceText("a line starting with 🔴", "a line"),
    "🔴 line for an unanswered question",
  ],
  [
    "restates the plan format",
    (t) => `${t}\nState: captured\n`,
    "restates the plan format",
  ],
  [
    "puts a node command in SKILL.md",
    (t) => `${t}\nnode "x"\n`,
    "holds a node command",
  ],
  ["adds an em dash", (t) => `${t}\nA \u2014 B\n`, "em dash"],
  [
    "adds capital-letter emphasis",
    (t) => `${t}\nThis is IMPORTANT.\n`,
    "capital-letter emphasis",
  ],
  [
    "drops the re-run rule",
    replaceText(
      "re-run on a matching repo writes nothing",
      "re-run runs again",
    ),
    "re-run on a matching repo",
  ],
];

const STEPS_MUTATIONS = [
  [
    "drops the branch name rule",
    removeLine("goes into no command"),
    "branch name rule",
  ],
  [
    "links plan-template.md at its old path in the branch name rule",
    toOldPath,
    "the intro lacks the branch name rule",
  ],
  [
    "restates the allowed characters",
    (t) => `${t}\nA name holds a letter, a digit or a dot.\n`,
    "restates the allowed characters",
  ],
  [
    "limits the not read rule to a repo that has a remote",
    replaceText(
      "other than an exit or a 404 that the Preview maps",
      "in a repo that has a remote, other than a 404 that the Preview maps. In a repo that has a remote",
    ),
    "limited to a repo that has a remote",
  ],
  [
    "lets a key into a command",
    replaceText("put in no command", "put in the command"),
    "configs lacks put in no command",
  ],
  [
    "drops the dangling link rule",
    replaceText("is a link whose target does not exist", "is a link"),
    "the intro lacks is a link",
  ],
  [
    "drops the accumulate rule",
    replaceText("accumulate", "stay"),
    "docs lacks accumulate",
  ],
  [
    "names a consumer",
    replaceText(
      "because an owner may set it to the integration branch on purpose",
      "because three consumers set it to their integration branch on purpose",
    ),
    "owner reason",
  ],
  [
    "drops the No exit 1",
    replaceText("Exit 1 of this command is a failed step", "Exit 1 is ignored"),
    "permission rules lacks Exit 1",
  ],
  [
    "skips an absent doc with no entry",
    replaceText("run without `--map` when its file is absent", "not run"),
    "docs lacks run without",
  ],
  [
    "removes the labels step",
    (t) =>
      swapSteps(
        "labels",
        "labels",
      )(t).replace(/^## labels\n[\s\S]*?(?=^## branches)/m, ""),
    "step headings",
  ],
  [
    "swaps CI and protection",
    swapSteps("CI", "protection"),
    "CI does not come before protection",
  ],
  ["swaps docs and configs", swapSteps("docs", "configs"), "step headings"],
  [
    "adds --force to a node line",
    addFlag('provision-labels.js"', "--force"),
    "holds --force",
  ],
  [
    "adds --default-branch to a node line",
    addFlag('provision-branches.js"', "--default-branch"),
    "holds --default-branch",
  ],
  [
    "adds --replace to a node line",
    addFlag('write-project-docs.js" <doc>', "--replace"),
    "holds --replace",
  ],
  [
    "adds --unset to a node line",
    addFlag('write-config.js" <driver', "--unset x"),
    "holds --unset",
  ],
  [
    "drops the plugin root from a node line",
    replaceText(
      'node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-labels.js"',
      "node scripts/provision-labels.js",
    ),
    "lacks the quoted plugin root",
  ],
  [
    "names a script that does not exist",
    replaceText('provision-labels.js"', 'provision-label.js"'),
    "does not exist",
  ],
  [
    "drops the create-only sentence",
    removeLine("so no call passes `--force`"),
    "node-free line names --force",
  ],
  [
    "puts the flags sentence on a node line",
    replaceText(
      "so no call passes `--force` or `--default-branch`",
      'so run node "x", never `--force` or `--default-branch`',
    ),
    "node-free line names --force",
  ],
  [
    "drops exit 3 of the docs writer",
    removeLine("- Exit 3: not a failed step"),
    "docs has no line for exit 3",
  ],
  [
    "drops exit 2 of the permission script",
    removeLine("- Exit 2: failed, a usage error"),
    "permission rules has no line for exit 2",
  ],
  [
    "maps CI exit 4 to a failure",
    replaceText("- Exit 4: skipped,", "- Exit 4: stop,"),
    "CI does not map exit 4 to skipped",
  ],
  [
    "maps CI exit 3 to a failure",
    replaceText("- Exit 3: unchanged,", "- Exit 3: stop,"),
    "CI does not map exit 3 to unchanged",
  ],
  [
    "adds an @ line to the Standing docs block",
    replaceText(
      "- `.project/conventions.md`:",
      "@.project/conventions.md\n- `.project/conventions.md`:",
    ),
    "starts with @",
  ],
  [
    "renames the Standing docs heading",
    replaceText(
      "```markdown\n## Standing docs",
      "```markdown\n## Project docs",
    ),
    "exact ## Standing docs heading",
  ],
  [
    "names a doc with no template",
    replaceText("`.project/tokens.json`:", "`.project/missing.md`:"),
    "which has no template",
  ],
  [
    "drops the gate of labels",
    (t) => t.replace(/^## labels\n\n- Gate: gh\.\n/m, "## labels\n\n"),
    "labels has the wrong Gate line",
  ],
  [
    "gates a local step",
    replaceText("## CI\n\n", "## CI\n\n- Gate: gh.\n"),
    "CI has the wrong Gate line",
  ],
  [
    "drops the declined write",
    replaceText('permissionRules="declined"', 'permissionRules="no"'),
    "no declined write",
  ],
  [
    "drops the pointer skip rule",
    replaceText(
      "A file that already names `.project/` is unchanged and nothing is asked.",
      "",
    ),
    "already names `.project/`",
  ],
  [
    "drops the worktreeinclude no-remove rule",
    replaceText("remove or reorder none", "reorder none"),
    "remove or reorder none",
  ],
  [
    "drops the target of a step",
    removeLine("- Target:"),
    "docs has no Target line",
  ],
  [
    "drops the preview of a step",
    removeLine("- Preview: a missing name is add"),
    ".worktreeinclude has no Preview line",
  ],
  [
    "drops the protection row from configs",
    replaceText(
      "`protectedBranchProtection` and `integrationBranchProtection`",
      "the protection rows",
    ),
    "two protection rows",
  ],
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

// Each mutation removes one needle, and the check must name it.
const dropNeedle = (needle) => (text) => {
  assert.equal(text.split(needle).length, 2, `${needle} is not unique`);
  return text.replace(needle, "x");
};

for (const needle of ROOT_NEEDLES) {
  test(`the SKILL.md check fails when the plugin root sentence loses ${needle}`, () => {
    const problems = checkSkill(dropNeedle(needle)(SKILL));
    assert.ok(
      problems.some((p) => p.includes(`the plugin root sentence lacks`)),
      JSON.stringify(problems),
    );
  });
}

test("the SKILL.md check fails when the plugin root sentence stands after the loop", () => {
  const sentence = SKILL.split("\n").find((l) => l.startsWith(ROOT_NEEDLES[0]));
  assert.ok(sentence);
  const moved = `${SKILL.replace(`${sentence}\n\n`, "")}\n${sentence}\n`;
  const problems = checkSkill(moved);
  assert.ok(
    problems.some((p) => p.includes("does not come before the loop")),
    JSON.stringify(problems),
  );
});

for (const [title, needles] of LOOP_RULES) {
  for (const needle of needles) {
    test(`the SKILL.md check fails when loop step "${title}" loses ${needle}`, () => {
      const problems = checkSkill(dropNeedle(needle)(SKILL));
      assert.ok(
        problems.some((p) =>
          p.includes(`loop step "${title}" lacks ${needle}`),
        ),
        JSON.stringify(problems),
      );
    });
  }
}

for (const [section, needles] of STEP_RULES) {
  for (const needle of needles) {
    test(`the steps.md check fails when ${section} loses ${needle}`, () => {
      const problems = checkSteps(dropNeedle(needle)(STEPS), CONTEXT);
      assert.ok(
        problems.some((p) => p.includes(`${section} lacks ${needle}`)),
        JSON.stringify(problems),
      );
    });
  }
}

test("both files are UTF-8 with no BOM and LF line ends", () => {
  for (const file of ["SKILL.md", path.join("references", "steps.md")]) {
    const raw = fs.readFileSync(path.join(APPLY, file), "utf8");
    assert.ok(!raw.startsWith("\uFEFF"), `${file} starts with a BOM`);
    assert.ok(!raw.includes("\r"), `${file} holds a CR`);
    assert.ok(raw.endsWith("\n"), `${file} lacks a final newline`);
  }
});

// ---- the lines steps.md reads are the lines the scripts print ----

const PLAN_SKILL = read(path.join(PLUGIN, "skills", "plan", "SKILL.md"));
const AUTH_TAIL =
  "skipped: gh is missing or signed out; run gh auth login, then run this step again";

// Each pin holds the literal parts of a line in the script's source and the text that names it in the skill file. A script that builds a line from a template literal is matched on its literal parts.
const LINE_PINS = [
  {
    script: "write-project-docs",
    source: [
      '"seeded"',
      '"updated"',
      "`unchanged ${label}`",
      "`${result.status} ${label}`",
      "`.project/${fileName}`",
      "`left [TBD]: ${e.name}`",
      "`unmatched heading: ${e.name}`",
      "`differs: ${n}`",
    ],
    named: [
      "`seeded .project/<doc>`, `updated .project/<doc>` or `unchanged .project/<doc>`",
      "`left [TBD]: <heading>`",
      "`unmatched heading: <heading>`",
      "`differs: <heading>`",
    ],
  },
  {
    script: "write-config",
    source: ["`wrote ${target}", "`unchanged ${target}"],
    named: ["`wrote <path>` or `unchanged <path>`"],
  },
  {
    script: "provision-labels",
    source: [
      "`created label ${label.name}",
      "`labels: ${created.length} created, ${existing} present",
      'authLine("labels")',
    ],
    named: [
      "`created label <name>`",
      "`labels: <n> created, <m> present`",
      "`🔴 labels skipped`",
    ],
  },
  {
    script: "provision-branches",
    source: [
      "`created branch ${name}",
      "`branches: ${created.length} created, ${names.length - created.length} present",
      'authLine("branches")',
    ],
    named: [
      "`created branch <name>`",
      "`branches: <n> created, <m> present`",
      "`🔴 branches skipped`",
    ],
  },
  {
    script: "consumer",
    source: [AUTH_TAIL],
    named: [],
  },
  {
    script: "emit-ci-workflow",
    source: [
      "`Wrote ${file}",
      "already matches the generated workflow; not rewritten.",
      "\\u{1F534} ${key} is unset, empty or not a string in ${driverFile}",
      "\\u{1F534} preflightCmd is ${SENTINEL} in ${driverFile}",
    ],
    named: [
      "`Wrote <file>` or `<file> already matches the generated workflow; not rewritten.`",
      "the stderr lines, which start with 🔴",
    ],
  },
  {
    script: "provision-protection",
    source: [
      "`protection ${branch}: wrote the ${entry.kind} floor, required checks: ${checks}`",
      "`protection ${branch}: already meets the floor, nothing written`",
      "`protection ${entry.name}: answer is ${entry.answer}, nothing written`",
      "`protection ${entry.name}: no answer in driver.json, nothing written`",
      "`protection ${entry.name}: the integration answer governs the shared branch, nothing written`",
      "`protection ${entry.name}: the protected answer is unused, because both names are ${entry.name}`",
      "`protection ${branch}: skipped, the token has no admin permission on ${slug}`",
      "`protection ${branch}: skipped, the plan does not offer branch protection (HTTP 403)`",
      "`protection ${branch}: skipped, a ruleset holds a ${blocking.type} rule`",
      "authLine(`protection on ${entry.name}`)",
      'authLine("protection probe")',
      'out("available")',
      'out("unavailable: not admin")',
      'out("unavailable: plan")',
    ],
    named: [
      "`protection <branch>: wrote the <kind> floor, required checks: <list>`",
      "`already meets the floor, nothing written`",
      "`answer is <answer>, nothing written`",
      "`no answer in driver.json, nothing written`",
      "`the integration answer governs the shared branch, nothing written`",
      "`skipped, <reason>`",
      "`🔴 protection on <branch> skipped`",
      "`the protected answer is unused, because both names are <branch>`",
    ],
  },
  {
    script: "add-permission-rules",
    source: [
      "`permission rules added: ${added}",
      "`not ignored: a later ignore rule re-includes ${SETTINGS_PATH}",
    ],
    named: [
      "`permission rules added: <n>`",
      "`not ignored: a later ignore rule re-includes .claude/settings.local.json`",
    ],
  },
];

// The probe lines plan reads and the gh line of the apply skill.
const PROBE_NAMED = [
  [PLAN_SKILL, "`available` means"],
  [PLAN_SKILL, "`unavailable: plan` means"],
  [PLAN_SKILL, "`unavailable: not admin` means"],
  [PLAN_SKILL, `\`🔴 protection probe ${AUTH_TAIL}\``],
  [SKILL, `\`🔴 <step> ${AUTH_TAIL}\``],
];

function linePinProblems(sources, steps, plan, apply) {
  const problems = [];
  for (const pin of LINE_PINS) {
    for (const fragment of pin.source)
      if (!sources[pin.script].includes(fragment))
        problems.push(`${pin.script}.js lacks the line ${fragment}`);
    for (const text of pin.named)
      if (!steps.includes(text)) problems.push(`steps.md lacks ${text}`);
  }
  for (const [file, text] of PROBE_NAMED) {
    const haystack = file === PLAN_SKILL ? plan : apply;
    if (!haystack.includes(text)) problems.push(`the skill lacks ${text}`);
  }
  return problems;
}

const SOURCES = Object.fromEntries(
  LINE_PINS.map((pin) => [
    pin.script,
    read(path.join(SCRIPTS, `${pin.script}.js`)),
  ]),
);

test("every stdout line steps.md reads and every probe line is in its script", () => {
  assert.deepEqual(linePinProblems(SOURCES, STEPS, PLAN_SKILL, SKILL), []);
});

for (const pin of LINE_PINS) {
  for (const fragment of pin.source) {
    test(`the line check fails when ${pin.script}.js loses ${fragment}`, () => {
      const changed = {
        ...SOURCES,
        [pin.script]: SOURCES[pin.script].replaceAll(fragment, "x"),
      };
      assert.ok(
        linePinProblems(changed, STEPS, PLAN_SKILL, SKILL).includes(
          `${pin.script}.js lacks the line ${fragment}`,
        ),
      );
    });
  }
  for (const text of pin.named) {
    test(`the line check fails when steps.md loses ${text}`, () => {
      const problems = linePinProblems(
        SOURCES,
        dropNeedle(text)(STEPS),
        PLAN_SKILL,
        SKILL,
      );
      assert.ok(problems.includes(`steps.md lacks ${text}`));
    });
  }
}

for (const [file, text] of PROBE_NAMED) {
  test(`the line check fails when the skill loses ${text}`, () => {
    const plan =
      file === PLAN_SKILL ? dropNeedle(text)(PLAN_SKILL) : PLAN_SKILL;
    const apply = file === PLAN_SKILL ? SKILL : dropNeedle(text)(SKILL);
    assert.ok(
      linePinProblems(SOURCES, STEPS, plan, apply).includes(
        `the skill lacks ${text}`,
      ),
    );
  });
}

test("the protection probe prints the gh line plan shows", () => {
  assert.ok(
    SOURCES.consumer.includes(AUTH_TAIL) &&
      PLAN_SKILL.includes(`🔴 protection probe ${AUTH_TAIL}`),
  );
});

test("steps.md states why docs always runs once and holds no port clause", () => {
  const reason = "a fresh repo ends with all 36 headings";
  assert.equal(STEPS.split(reason).length, 2, `${reason} is stated once`);
  assert.ok(!STEPS.includes("with its port when the URL has one"));
  assert.ok(!SKILL.includes("a fresh repo gets all six docs"));
});

test("the no-remote condition stands once in apply SKILL.md", () => {
  const condition = "means the repo has no git remote";
  assert.equal(SKILL.split(condition).length, 2);
});
