"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { readText } = require("../../../tests/helpers/skill-lines.js");

const NAME = "milestone-feeder";
const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");

const read = (...parts) => readText(path.join(...parts));
const readme = () => read(PLUGIN, "README.md");
const changelog = () => read(PLUGIN, "CHANGELOG.md");
const liveCheck = () => read(ROOT, "docs", "live-check.md");

// One fixed string per statement; the failure message names it.
function has(text, fixed) {
  assert.ok(text.includes(fixed), `missing: ${fixed}`);
}

// The section runs from its `## ` heading to the next one or the end of the file.
function sectionOf(text, heading) {
  assert.equal(
    text.split(`\n## ${heading}\n`).length - 1,
    1,
    `wrong: ## ${heading} is not held exactly once`,
  );
  const body = text.slice(text.indexOf(`\n## ${heading}\n`) + 1);
  const next = body.indexOf("\n## ", 1);
  return next < 0 ? body : body.slice(0, next);
}

const SKILLS = ["plan", "create", "update", "remediate", "file"];

const KEYS = [
  "versioning",
  "autoHandoff",
  "designDocsDir",
  "sourceGlobs",
  "uiSurfaceGlobs",
  "integrationBranch",
  "nonNegotiables",
  "domainSkills",
  "testDestinations",
  "integrations.trello",
];

// Each row of the 5.10 table of the brief, by the names its Removed bullet carries.
const REMOVED = [
  "`setup`",
  "`build-roadmap`",
  "the dispatch probe",
  "the checkpoint",
  "13 `.ps1` files",
  "the Codex layer",
  "the hook",
  "`SPEC.md`",
  "`docs/specs/`",
  "`docs/briefs/`",
  "`architecture.md`",
  "`consumer-setup.md`",
  "`create-deploy-sequence.md`",
  "the notice engine",
  "`validate-plugin-structure.py`",
  "`check-contract-strings.sh`",
  "`check-vocabulary.sh`",
  "`RESULTS.md`",
  "the file map",
  "grounding digest",
  "incremental re-plan",
  "issue-template translation",
  "the `logic` label",
  "the line `build order: milestone X of N`",
  "`projectDocs`",
  "`architectAgent`",
  "`issueAuthorAgent`",
  "`issueSize`",
  "`agentIssueTemplate`",
  "feeder `sourceGlobs`",
];

test("the README names the five skills", () => {
  const text = readme();
  for (const skill of SKILLS) has(text, `/${NAME}:${skill}`);
});

test("the README names the ten keys", () => {
  const text = readme();
  for (const key of KEYS) has(text, `\`${key}\``);
});

test("the README states the install line and both minimum versions", () => {
  const text = readme();
  has(text, "/plugin install milestone-feeder --marketplace kenmulford/milestone-suite");
  has(text, "Claude Code 2.1.299 or later");
  has(text, "Node 26 or later");
});

test("the README states what an absent profile file means", () => {
  const text = readme();
  has(text, "An absent `feeder.json` or `designer.json` means defaults.");
  has(
    text,
    "An absent `driver.json` stops `plan`, `create`, `update` and `file` with one line naming `/milestone-bootstrapper:plan`.",
  );
});

test("the README states that no design set prints no message", () => {
  has(readme(), "With no design set `plan` prints no message.");
});

test("the README states when create stops and how a failed write ends", () => {
  const text = readme();
  has(
    text,
    "`create` stops with one line when there is no undeployed plan file or manifest, and with one line when there is more than one.",
  );
  has(
    text,
    "A failed GitHub write prints `gh`'s error and the tag, or the issue number for the parent and its links, and exits 4.",
  );
});

test("the README states that autoHandoff off stops the handoff", () => {
  has(readme(), '`autoHandoff: "off"` stops the handoff to the driver.');
});

test("the README describes cross-repo briefs, from the Repos section to the parent card", () => {
  const text = readme();
  const headings = text.split("\n").filter((l) => l.startsWith("## "));
  const at = headings.indexOf("## Cross-repo briefs");
  assert.ok(at > 0, "missing: ## Cross-repo briefs");
  assert.equal(headings[at - 1], "## file", "wrong: the section does not follow ## file");
  assert.equal(headings[at + 1], "## Configuration", "wrong: the section is not followed by ## Configuration");
  const section = sectionOf(text, "Cross-repo briefs");
  assert.ok(!/[–—]/.test(section), "wrong: the section holds a dash sentence mark");
  for (const statement of [
    "A brief whose last section is `## Repos` plans work in several repos, with one line `- <owner>/<name>` per repo in build order.",
    "The home repo is the repo the feeder runs in and must be listed, because it holds the parent issue.",
    "`## Repos` may end with one line `Planning card: <url>`, the Trello card the work was planned on, because the parent card links back to it.",
    "`repos.js` prints one `stop` line and exits 1 when a listed repo has another owner than the home repo, when the home repo is not listed and when the planning card is not a Trello card URL.",
    "- `<owner>/<name> has another owner, so GitHub cannot link its issues to the parent.`",
    "- `<owner>/<name> is the home repo and is not listed in the Repos section.`",
    "- `Planning card is not a Trello card URL: <url>`",
    "A brief with no `## Repos` section plans one repo exactly as before, and with the home repo's `integrations.trello.boardId` unset `create` makes no parent card and prints no Trello line for it.",
    "The plan file groups the rows of each repo under one `### Repo: <owner>/<name>` heading with a `Role:` line, and every repo's milestone has the same title, because the review reads one plan.",
    "`create` deploys each repo in `## Repos` order with `--repo <owner>/<name>` on every `gh` call, then the parent issue in the home repo, then the parent card.",
    "A rerun creates only what is missing, because the deploy record keeps one entry per repo.",
    "The parent issue is titled the milestone title, carries the label `md-cross-repo`, holds the plan's goal and the `## Repos` list, and links every deployed issue as a sub-issue up to 100, printing the count left out as `<n> left out`.",
    '`Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.`',
    "For each repo other than the home repo that has rows,",
    "it hands the home repo's milestone to the driver when the home repo has rows, because the driver works in the repo of its session.",
    "`autoHandoff` set to `off`, or a parked or skipped row in any repo, starts nothing and prints no `Run` line.",
    "With no driver installed `create` prints its one line saying so, and the `Run` lines still print, because each names a command for later.",
    '`🔴 deploy parent exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again`',
    "A failed `deploy.js parent`, a closed parent included,",
    "makes no parent card and starts no driver, while the repo cards already made stay.",
    "The parent card is named `Parent: <title>`, is made last in the `lists.queue` list of the home repo's board, and holds as its description the output of `deploy.js parent-card`:",
    "the parent issue's URL, the planning card's URL when the brief names one, the plan's goal and a table with one row per repo giving its `Role:` line, its milestone card URL and its milestone URL.",
    "It carries one label per repo named exactly the repo's `<name>`, found on the board by exact name or created with no color, and when the server refuses that call `Trello: no label \"<name>\" on the board, so add it with no color` is printed and the card is made without it.",
    "The parent card's URL is the final line of the parent issue's body, which a rerun reads to find the card again.",
    "No step moves the parent card.",
    "Each repo's milestone card is made from that repo's own `integrations.trello` settings and moved by that repo's driver as before.",
  ])
    has(section, statement);

  const lastOfCreate = sectionOf(text, "create").trimEnd().split("\n\n").at(-1);
  assert.equal(
    lastOfCreate,
    "A brief that ends in a `## Repos` section also deploys the other repos, the parent issue and the parent card, which the `## Cross-repo briefs` section below describes.",
  );
  const plugin = sectionOf(text, "What is in the plugin");
  const bullet = (start) => plugin.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`missing: bullet ${start}`);
  const deploy = bullet("- `deploy.js`, the only writer to GitHub");
  for (const name of ["`backlink` (and the flag `--repo`)", "`parent`", "`parent-card`"]) has(deploy, name);
  has(bullet("- `config.js`"), "`repos.js`");
  assert.ok(bullet("- `config.js`").endsWith("which read, order and check."), "wrong: the config.js bullet");
});

test("the README names the official Trello MCP server as the only one, with the connect step, the sign-in and the delorenj removal, before the last paragraph of create", () => {
  const text = readme();
  const paragraphs = sectionOf(text, "create").trimEnd().split("\n\n");
  const paragraph = paragraphs.find((p) => p.includes("claude mcp add --transport http"));
  assert.ok(paragraph, "missing: the connect paragraph in ## create");
  assert.ok(paragraphs.indexOf(paragraph) < paragraphs.length - 1, "wrong: the connect paragraph is the last of ## create");
  has(paragraph, "The official Trello MCP server `https://mcp.trello.com/v1` is the only Trello server `create` supports.");
  has(paragraph, "`claude mcp add --transport http <name> https://mcp.trello.com/v1`");
  has(paragraph, "sign in through `/mcp`");
  has(paragraph, "removes that entry from `.mcp.json`");
  has(text, "`integrations.trello.labels` alone marks this project's cards");
  assert.ok(!text.includes("mcp__trello__"), "wrong: the README names mcp__trello__");
  assert.ok(!text.includes("customField"), "wrong: the README names customField");
  assert.ok(!text.includes("1.8.1"), "wrong: the README names server 1.8.1");
});

test("the README has no Codex heading", () => {
  const headings = readme()
    .split("\n")
    .filter((l) => l.startsWith("## "));
  assert.ok(headings.length > 0, "missing: ## headings");
  for (const h of headings) assert.ok(!/codex/i.test(h), `wrong: ${h}`);
});

test("the CHANGELOG has a Removed bullet for every row of the 5.10 table", () => {
  const removed = changelog()
    .split("\n")
    .filter((l) => l.startsWith("- Removed: "));
  assert.ok(removed.length >= 5, "wrong: fewer Removed bullets than rows of the table");
  const joined = removed.join("\n");
  for (const name of REMOVED) has(joined, name);
  for (const bullet of removed) {
    assert.ok(/, because /.test(bullet), `wrong: no reason in: ${bullet}`);
  }
});

test("the CHANGELOG states that a 1.2.2 plan file renders byte-equal", () => {
  has(
    changelog(),
    "A 1.2.2 plan file parses and renders byte-equal, so an existing user keeps their plan files.",
  );
});

test("the CHANGELOG names each change of milestone 5", () => {
  const text = changelog();
  has(text, "`deploy.js` is the only writer to GitHub");
  has(text, ".milestone-feeder/deploy-<slug>.json");
  has(text, "`/milestone-feeder:update`");
  has(text, "`/milestone-feeder:remediate`");
  has(text, "`/milestone-feeder:file`");
  has(text, "`find-design-set.js`");
  has(text, ".milestone-feeder/roadmap-<slug>.md");
});

// The live-check section: steps 1 to 19 are #126's, and the run on one repo follows them.
test("the live-check section lists the live run after the plan-starting cases", () => {
  const section = sectionOf(liveCheck(), NAME);
  const numbers = [...section.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
  assert.deepEqual(
    numbers,
    Array.from({ length: numbers.length }, (_, i) => i + 1),
    "wrong: the steps are not numbered 1 on without a gap",
  );
  assert.ok(numbers.length > 19, "missing: steps after step 19");
  has(section, "19. `plan-triggers`: in an empty folder, send the prompt `Plan a milestone from this brief: add a CSV export button to the reports page.`");
  const last = numbers[numbers.length - 1];
  has(section, `\nSteps 20 to ${last} are one run on one throwaway public repo.\n`);
  assert.ok(section.indexOf("19. `plan-triggers`") < section.indexOf("\nSteps 20 to "), "wrong: order");
});

test("steps 1 to 18 each seed a case folder that holds brief.md and project/, and say what passing is", () => {
  const section = sectionOf(liveCheck(), NAME);
  const LIVE = "plugins/milestone-feeder/tests/fixtures/live-check";
  has(section, `\`<brief text>\` is the text of \`${LIVE}/<case>/brief.md\``);
  has(section, `\`node <clone>/${LIVE}/scaffold-project.js <clone>/${LIVE}/<case>/project\``);
  assert.ok(fs.existsSync(path.join(ROOT, LIVE, "scaffold-project.js")), "missing: scaffold-project.js");
  for (let n = 1; n <= 18; n++) {
    const line = section.split("\n").find((l) => l.startsWith(`${n}. `));
    assert.ok(line, `missing: step ${n}`);
    const name = /^\d+\. `([^`]+)`: `\/milestone-feeder:plan <brief text>`\. Passing is that \S/.exec(line);
    assert.ok(name, `wrong: step ${n} is not a plan step with a passing line`);
    for (const file of ["brief.md", "project"]) {
      assert.ok(fs.existsSync(path.join(ROOT, LIVE, name[1], file)), `missing: ${LIVE}/${name[1]}/${file}`);
    }
  }
  assert.ok(!section.includes("/evals/"), "wrong: the section names an evals/ path");
});

function stepOf(section, command) {
  const line = section.split("\n").find((l) => /^\d+\. /.test(l) && l.includes(command));
  assert.ok(line, `missing: a step with ${command}`);
  return line;
}

test("the live-check section says what passing is for each step", () => {
  const section = sectionOf(liveCheck(), NAME);
  const live = section.slice(section.indexOf("\nSteps 20 to "));

  const plan = stepOf(live, "`/milestone-feeder:plan <brief text>`");
  has(plan, "ends with the summary lines and the line `Plan file: <path>`, naming the plan file");
  assert.ok(!plan.includes("ends with one line"), "wrong: step 21 still says plan ends with one line");

  const create = stepOf(live, "`/milestone-feeder:create`");
  has(create, "ending in the line `clean`");

  const handoff = stepOf(live, "`/milestone-driver:solve-milestone`");
  has(handoff, "with the exact milestone title");

  const second = stepOf(live, '`/milestone-feeder:create "<plan file>"`');
  has(second, "zero writes");

  const remediate = stepOf(live, "`/milestone-feeder:remediate 1`");
  has(remediate, "ends with `remediate 1: corrected`");

  const update = stepOf(live, '`/milestone-feeder:update "<plan file>"`');
  has(update, "holds both paragraphs");
  has(update, "second run makes zero writes");

  const file = stepOf(live, "`/milestone-feeder:file");
  has(file, "`src/sum.js`");
  has(file, "module.exports = { sum: (a, b) => a - b };");
  has(file, "git push origin develop");
  assert.ok(
    file.indexOf("git push origin develop") < file.indexOf("`/milestone-feeder:file"),
    "wrong: the bug is pushed after it is filed",
  );
  has(file, "under 5 minutes");
  has(file, "`triage` finds no blocker");
});

test("the designer section's plan step says plan ends with the summary lines and the plan file line", () => {
  const line = liveCheck().split("\n").find((l) => l.startsWith("16. Run the line step 14 printed"));
  assert.ok(line, "missing: the plan step of the designer section");
  has(line, "Passing is that `plan` ends with the summary lines and the line `Plan file: <path>`, and a `ui` issue of the plan file cites a heading of `docs/designs/reminder-settings/spec.md`.");
});

test("the 2.5.0 entry holds one bullet for each change of the release: the summary block, the last message of plan and the outline of create, each as `<change>, because <reason>.`, and two `Existing users:` bullets", () => {
  const text = changelog();
  const entry = sectionOf(text, "2.5.0");
  const bullets = entry.split("\n").filter((l) => l.startsWith("- "));
  const existing = bullets.filter((l) => l.startsWith("- Existing users: "));
  const changes = bullets.filter((l) => !l.startsWith("- Existing users: "));
  assert.equal(changes.length, 3, entry);
  assert.equal(existing.length, 2, entry);
  for (const bullet of changes) assert.match(bullet, /^- .+, because .+\.$/, bullet);
  for (const bullet of existing) assert.match(bullet, /^- Existing users: .+\.$/, bullet);
  has(changes[0], "`plan-file.js render` writes a summary block at the top of the milestone description");
  has(changes[0], "one `Wave <k>: <label>` line per wave");
  has(changes[1], "The last message of `plan` opens with the `Goal:` line and the `Added:`, `Changed:` and `Removed:` lines, at most 6 names each");
  has(changes[1], "`Plan file: <path>`");
  has(changes[2], "`create` prints the outline that `plan-file.js outline` makes after a deploy");
  has(changes[2], "`Total issues: <n>`");
  has(changes[2], "an `Estimated time:` line");
  has(changes[2], "also in the turn that starts the driver");
  has(existing[0], "a milestone made by an older feeder shows issue numbers in place of labels");
  has(existing[1], "the estimate appears after 3 recorded runs of the new driver within 30 days");
  assert.ok(text.indexOf("\n## 2.5.0\n") < text.indexOf("\n## 2.4.1\n"), "wrong: 2.5.0 is not above 2.4.1");
  assert.ok(!/#\d/.test(entry) && !/[\u2013\u2014]/.test(entry), "the entry names no issue number and holds no dash glyph");
});

test("the README states the last message of plan, the outline of create and the skipped summary, and the plan skill and the live check say the same last message", () => {
  const text = readme();
  const plan = sectionOf(text, "plan");
  for (const statement of [
    "The last message holds, in order, the `Goal:` line, the `Added:`, `Changed:` and `Removed:` lines with at most 6 names each and `and <k> more` over that, then the `Plan file: <path>` line and the 🔴 lines.",
    "It goes straight to `create` when you asked to build.",
    "    Goal: ",
    "    Plan file: ",
    "A roadmap plan prints one `<title>: <goal>` line per milestone above `Roadmap file:`",
    "a plan with repo groups prints one block per repo under its `<owner>/<name>`",
    "A summary that cannot be made prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on",
  ])
    has(plan, statement);
  assert.ok(!plan.includes("It ends with one line"), "wrong: plan still ends with one line");
  const create = sectionOf(text, "create");
  for (const statement of [
    "`create` prints the output of `plan-file.js outline`: one `Wave <k> (<n> issues): <label>` line per wave, a blank line, `Total issues: <n>` and the `Estimated time:` line.",
    "also in the turn that starts the driver",
    "`Estimated time: not enough past runs in this repo`",
    "fewer than 3 usable cost records",
    "the block of a repo other than the home repo has no estimate line",
  ])
    has(create, statement);

  const skill = read(PLUGIN, "skills", "plan", "SKILL.md");
  const end = skill.slice(skill.indexOf("\n15. **End.**"));
  for (const part of ["`Goal:` line", "`Added:`, `Changed:` and `Removed:` lines", "`and <k> more`", "`Plan file: <path>`"]) has(end, part);
  const sentence = "ends with the summary lines and the line `Plan file: <path>`";
  has(liveCheck().split("\n").find((l) => l.startsWith("16. Run the line step 14 printed")) ?? "", sentence);
  const live = sectionOf(liveCheck(), NAME);
  has(stepOf(live.slice(live.indexOf("\nSteps 20 to ")), "`/milestone-feeder:plan <brief text>`"), sentence);
});

test("the live-check section holds no Codex text", () => {
  const section = sectionOf(liveCheck(), NAME);
  assert.ok(!/codex/i.test(section), "wrong: the section mentions Codex");
});
