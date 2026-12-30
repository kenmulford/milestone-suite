"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const NAME = "milestone-driver";
const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");

// LF whatever the checkout wrote, so a Windows clone reads the same text.
const read = (...parts) =>
  fs.readFileSync(path.join(...parts), "utf8").replace(/\r\n/g, "\n");
const readme = () => read(PLUGIN, "README.md");
const changelog = () => read(PLUGIN, "CHANGELOG.md");
const configPage = () => read(PLUGIN, "docs", "driver-config.md");
const schema = () => JSON.parse(read(PLUGIN, "contracts", "driver.schema.json"));

// One fixed string per statement; the failure message names it.
function has(text, fixed) {
  assert.ok(text.includes(fixed), `missing: ${fixed}`);
}

// The section runs from its `## ` heading to the next one or the end of the file.
function sectionOf(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `missing: ## ${heading}`);
  const body = text.slice(start + 1);
  const next = body.indexOf("\n## ", 1);
  return next < 0 ? body : body.slice(0, next);
}

function liveCheckSection() {
  const text = read(ROOT, "docs", "live-check.md");
  assert.equal(
    text.split(`\n## ${NAME}\n`).length - 1,
    1,
    `wrong: live-check.md holds ## ${NAME} other than once`,
  );
  return sectionOf(text, NAME);
}

// A pipe inside a cell is written \| and read back as a pipe.
function cells(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
}

function tableOf(section, header) {
  const lines = section.split("\n").filter((l) => l.startsWith("|"));
  assert.ok(lines.length >= 2, `missing: table ${header.join(" | ")}`);
  assert.deepEqual(cells(lines[0]), header, "wrong: table header");
  return lines.slice(2).map((l) => cells(l));
}

const plain = (cell) => cell.replace(/^`|`$/g, "");

function shownDefault(def) {
  if (def.default === null || def.default === undefined) return "none";
  return typeof def.default === "string" ? def.default : JSON.stringify(def.default);
}

// The bullets that follow a line, up to the first line that is not a bullet.
function bulletsAfter(text, intro) {
  const lines = text.split("\n");
  const at = lines.indexOf(intro);
  assert.ok(at >= 0, `missing: ${intro}`);
  const out = [];
  for (let i = at + 1; i < lines.length; i++) {
    if (lines[i] === "" && out.length === 0) continue;
    if (!lines[i].startsWith("- ")) break;
    out.push(lines[i]);
  }
  return out;
}

const INTRO_A = "A guard cannot see these forms:";
const LIMITS_A = [
  "`gh` called by absolute path, or with a cleared environment, because the shim is found through `PATH`.",
  "A `gh` alias, which the shell expands before it looks for the shim.",
  "`gh repo sync`, which the shim does not gate.",
  "`git send-pack`, which runs no pre-push hook.",
  "`-c hook.milestone-guard.enabled=false` on a git command, which turns the push guard off for that call.",
  "Raw `curl`, which uses neither the shim nor a hook.",
  "`gh` from the PowerShell tool, which the environment lines of the Bash tool do not reach.",
  "A clone made during the session, which gets its guards at the next session start.",
  "A main-session Bash write to source, which the source-edit guard does not see because it reads `Write`, `Edit` and `NotebookEdit` calls only. The clean-tree checks of the run find it.",
];

const INTRO_B = "These forms get past the deny rules or the shim:";
const LIMITS_B = [
  "`git push --no-verify` where the shell text does not match the deny rules: an option such as `-c` or `--no-pager` before `push`, or a word split by quotes.",
  "`-c core.hooksPath=` on git older than 2.54.",
  "`-c hook.milestone-guard.command=` and `.event=`.",
  "`--config-env` and `GIT_CONFIG_COUNT`.",
  "A `--admin` word split by quotes.",
  "`gh pr revert` and the GraphQL mutation `revertPullRequest`, each of which opens a pull request on the base of the reverted one.",
  "A gated `gh` call run from a folder without a profile that names the guarded repo by `-R`, a URL, `GH_REPO` or the endpoint.",
  "A merge that names another repo by `-R`, a URL or `GH_REPO`, which the shim runs because that repo has no profile on hand.",
  "An issue close on any repo, which the allow rule `Bash(gh issue close *)` permits and no guard reads.",
];

function docsText() {
  return [readme(), changelog(), configPage(), liveCheckSection()];
}

test("config page holds one row per key of the schema, with its type and default", () => {
  const section = sectionOf(configPage(), "Keys");
  const rows = tableOf(section, ["Key", "Type", "Default", "Meaning"]);
  const byKey = new Map();
  for (const row of rows) {
    assert.equal(row.length, 4, `wrong: row of ${row[0]} has ${row.length} cells`);
    assert.ok(!byKey.has(plain(row[0])), `wrong: ${plain(row[0])} has two rows`);
    byKey.set(plain(row[0]), row);
  }
  const keys = Object.entries(schema().keys);
  assert.ok(keys.length >= 22, "wrong: the schema copy holds fewer than 22 keys");
  for (const [key, def] of keys) {
    const row = byKey.get(key);
    assert.ok(row, `missing: ${key}`);
    assert.equal(plain(row[1]), def.type, `wrong: type of ${key}`);
    assert.equal(plain(row[2]), shownDefault(def), `wrong: default of ${key}`);
    assert.ok(row[3] !== "", `missing: meaning of ${key}`);
  }
  for (const key of byKey.keys())
    assert.ok(key in schema().keys, `extra: ${key} is not a key of the schema`);
});

test("config page holds one row per retired key with the reason of the schema", () => {
  const section = sectionOf(configPage(), "Retired keys");
  const rows = tableOf(section, ["Key", "Reason"]);
  const byKey = new Map(rows.map((r) => [plain(r[0]), r]));
  const retired = Object.entries(schema().retired);
  assert.ok(retired.length >= 11, "wrong: the schema copy holds fewer than 11 retired keys");
  for (const [key, reason] of retired) {
    const row = byKey.get(key);
    assert.ok(row, `missing: ${key}`);
    assert.equal(row[1], reason, `wrong: reason of ${key}`);
  }
  for (const key of byKey.keys())
    assert.ok(key in schema().retired, `extra: ${key} is not a retired key of the schema`);
});

test("README states the requirements, the install line and how to start", () => {
  const text = readme();
  has(text, "Claude Code 2.1.299 or later");
  has(text, "Node 26 or later");
  has(text, "/plugin install milestone-driver --marketplace kenmulford/milestone-suite");
  has(text, "`/milestone-driver:solve-milestone <number or exact title>`");
  has(text, "`/milestone-driver:solve-issue <n>`");
  has(text, "`/milestone-driver:triage <issue number or exact milestone title>`");
  has(text, "A number is an issue number and any other text is an exact milestone title.");
  has(text, "It takes no run lock and applies no label, branch or commit.");
});

test("README names the official Trello MCP server as the only one, with the connect step, the sign-in, the delorenj removal and the not-connected line, and the config page row says the same", () => {
  const text = readme();
  const boardId = text.indexOf("With `integrations.trello.boardId` set, the card of the milestone moves");
  assert.ok(boardId >= 0, "missing: the boardId paragraph");
  const paragraphs = text.slice(boardId).split("\n\n");
  const paragraph = paragraphs[1];
  has(paragraph, "The official Trello MCP server `https://mcp.trello.com/v1` is the only Trello server the driver supports.");
  has(paragraph, "`claude mcp add --transport http <name> https://mcp.trello.com/v1`");
  has(paragraph, "sign in through `/mcp`");
  has(paragraph, "removes that entry from `.mcp.json`");
  has(paragraph, "`Trello: card skipped - the official Trello MCP server is not connected` and makes no call");
  assert.ok(!paragraph.includes("integrations.trello.labels"), "wrong: the paragraph names a mark key");

  const row = configPage().split("\n").find((l) => l.startsWith("| `integrations.trello.boardId` |"));
  assert.ok(row, "missing: the boardId row");
  has(row, "Unset, nothing about Trello is read or printed.");
  assert.ok(
    row.trimEnd().endsWith("The official Trello MCP server `https://mcp.trello.com/v1` is the only Trello server the driver supports. |"),
    "wrong: the boardId row does not end with the server sentence",
  );

  // #362 moves the two customField rows to ## Retired keys, which names them on purpose.
  const config = configPage();
  const retired = sectionOf(config, "Retired keys");
  for (const [label, body] of [["README", text], ["config page", config.replace(retired, "")]]) {
    assert.ok(!body.includes("mcp__trello__"), `wrong: the ${label} names mcp__trello__`);
    assert.ok(!body.includes("customField"), `wrong: the ${label} names customField`);
  }
});

test("README states auto mode with its reason, resume, epics and the process check", () => {
  const text = readme();
  has(
    text,
    "An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt.",
  );
  has(text, "Typing the same command again continues a run.");
  has(
    text,
    "`/milestone-driver:solve-issue <n>` on an issue labeled `md-epic` drives the milestones listed in its `md-epic-order` block, in order, and never builds the parent.",
  );
  has(text, "The process check is `due` or `current` and never gates a run.");
});

test("README names the seven hooks", () => {
  const text = readme();
  for (const hook of [
    "git pre-push hook",
    "`gh` shim",
    "GitHub MCP guard",
    "source-edit guard",
    "device-test guard",
    "PermissionRequest guard",
    "SessionStart hook",
  ])
    has(text, hook);
  has(
    sectionOf(text, "Known limits"),
    "## Known limits\n\nThe guards read argv and resolved refs, except the device-test guard, which reads the text of a Bash command, so some forms are out of their reach.\n",
  );
});

test("README lists the first known limits whole", () => {
  const text = readme();
  for (const limit of LIMITS_A) has(text, `- ${limit}`);
  assert.deepEqual(
    bulletsAfter(text, INTRO_A),
    LIMITS_A.map((l) => `- ${l}`),
    "wrong: the first list of known limits",
  );
});

test("README lists the second known limits whole", () => {
  const text = readme();
  for (const limit of LIMITS_B) has(text, `- ${limit}`);
  assert.deepEqual(
    bulletsAfter(text, INTRO_B),
    LIMITS_B.map((l) => `- ${l}`),
    "wrong: the second list of known limits",
  );
});

test("README links the config page and every relative link resolves", () => {
  const text = readme();
  has(text, "](docs/driver-config.md)");
  const targets = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1])
    .filter((t) => !/^([a-z][a-z0-9+.-]*:|#)/i.test(t));
  assert.ok(targets.length >= 1, "missing: a relative link");
  for (const target of targets) {
    const file = path.resolve(PLUGIN, target.split("#")[0]);
    assert.ok(fs.existsSync(file), `missing: ${target}`);
  }
});

test("CHANGELOG names the changes of the rewrite", () => {
  const text = changelog();
  assert.ok(text.startsWith("# Changelog\n"), "missing: # Changelog");
  for (const change of [
    "workflow scripts hold the loops",
    "git and GitHub hold the state",
    "five guards and a session hook replace 11 hooks",
    "the same command resumes a run",
    "`solve-issue` on an `md-epic` parent drives its listed milestones in order",
    "The process check is `due` or `current` and never gates a run.",
  ])
    has(text, change);
});

test("CHANGELOG names each retired item of the not-carried-over table", () => {
  const text = changelog();
  for (const item of [
    "70 `.ps1` and 42 `.sh` files",
    "`run-hook.cmd`",
    "the Codex layer",
    "`setup`",
    "`notices.md`",
    "the notice files",
    "`dispatch-cap`",
    "`code-review-gate`",
    "`tests-green`",
    "`no-bom`",
    "`no-push`",
    "the git shim",
    "seven `CLAUDE_HOOK_DISABLE_*` switches",
    "per-issue planner and build packets",
    "`wave` and `issue` granularity",
    "the triage cache",
    "the file index",
    "cost records",
    "visual capture",
    "`/simplify` pass",
    "attribution and revert by bisect",
    "version bump",
    "`output-style.md`",
    "`citation-format.md`",
    "five prose checkers",
    "14 retired script pairs",
    "721 fixture files",
    "37 PowerShell test runners",
    "9 case tables",
    "`docs/architecture.md`",
    "`consumer-setup.md`",
    "`profile-schema.md`",
    "old specs and CHANGELOG entries",
    "label `in progress`",
    "`integrationGranularity`",
    "`versioning`",
    "`visualCapture`",
    "`ciWorkflow`",
    "`projectDocs`",
    "`standingDocs`",
    "`trello.lists.inProgress`",
    "the agent-name keys",
  ])
    has(text, item);
});

test("live-check section makes the throwaway repo and the three seeded issues", () => {
  const section = liveCheckSection();
  has(section, "`<clone>` is the absolute path of a clone of this repo.");
  has(section, "gh repo create driver-live-check --public --source . --push");
  has(section, "three issues at width 2");
  has(section, '"parallel": true, "maxParallelWorkers": 2');
  has(section, '"unitTestCmd": "sleep 240 && node --test"');
  has(section, "the 4-minute test command");
  has(section, "Seeded defect 1");
  has(section, "Seeded defect 2");
  has(section, "Seeded defect 3");
  assert.ok(
    section.trimEnd().endsWith("Delete the throwaway repo."),
    "missing: Delete the throwaway repo. as the last line of the section",
  );
});

test("live-check section forces the conflict, the prompt and the killed agent", () => {
  const section = liveCheckSection();
  has(section, "The forced fold conflict");
  has(section, "`module.exports = {};`");
  has(section, "The command that prompts");
  has(section, '"ask": ["Bash(node --test *test/status.test.js*)"]');
  assert.ok(!section.includes('"ask": ["Bash(node --test test/status.test.js)"]'), "wrong: an exact-string ask rule misses an absolute path or added flags");
  has(section, "The wildcards catch a relative path, an absolute path and trailing flags.");
  has(section, "`` `test/status.test.js` (new), run with `node --test test/status.test.js` ``");
  has(section, "If the transcript holds no deny line and no prompt reached the terminal, the command never ran, so the step fails and is rerun, never counted as a pass.");
  has(section, "the implementer of issue 3 runs `node --test test/status.test.js`");
  assert.ok(!section.includes("curl"), "the prompting command is one the implementer runs anyway, not a `curl` an issue tells it to run");
  has(section, "The killed agent");
  has(section, "/tasks");
});

test("live-check section confirms agent_type and says what passing is", () => {
  const section = liveCheckSection();
  has(
    section,
    "The run confirms that `agent_type` arrives on the PermissionRequest of `milestone-driver:implementer`",
  );
  has(section, "one invocation reaches the board with no user message and zero prompts");
  has(section, "three trailers");
  has(section, "a merged pull request with every issue state correct");
  has(section, "one worktree left, the killed agent's");
  has(
    section,
    "at least as many seeded defects found in round one as 1.35.0 found",
  );
});

test("the live-check section sits under the heading that was empty and leaves the others alone", () => {
  const text = read(ROOT, "docs", "live-check.md");
  for (const heading of [
    "milestone-bootstrapper",
    "milestone-designer",
    "milestone-feeder",
    "milestone-coherence-reviewer",
  ])
    sectionOf(text, heading);
});

// Built from two parts so this file never matches a search for the old-code ref.
const OLD_REF = `refs/${"old"}`;

test(`no doc names ${OLD_REF}, Codex, a consumer or an em dash`, () => {
  for (const [label, text] of [
    ["README", readme()],
    ["CHANGELOG", changelog()],
    ["config page", configPage()],
    ["live-check section", liveCheckSection()],
  ]) {
    assert.ok(!text.includes(OLD_REF), `wrong: ${label} names ${OLD_REF}`);
    assert.ok(!/[–—]/.test(text), `wrong: ${label} holds a dash sentence mark`);
    assert.ok(!/kenmulford\/(?!milestone-suite)/.test(text), `wrong: ${label} names another repo`);
  }
  assert.ok(!/codex/i.test(readme()), "wrong: README names Codex");
  assert.ok(!/codex/i.test(configPage()), "wrong: config page names Codex");
  assert.ok(!/codex/i.test(liveCheckSection()), "wrong: live-check section names Codex");
});

test("the docs write every file as UTF-8 with no BOM and a final newline", () => {
  for (const file of [
    path.join(PLUGIN, "README.md"),
    path.join(PLUGIN, "CHANGELOG.md"),
    path.join(PLUGIN, "docs", "driver-config.md"),
  ]) {
    const bytes = fs.readFileSync(file);
    assert.ok(!(bytes[0] === 0xef && bytes[1] === 0xbb), `wrong: ${file} has a BOM`);
    assert.equal(bytes[bytes.length - 1], 0x0a, `wrong: ${file} has no final newline`);
  }
  assert.equal(docsText().length, 4);
});

const INTRO_C = "Four more limits come from how the hooks run:";
const LIMITS_C = [
  "The git pre-push entry runs the guard only when `CLAUDE_CODE_CHILD_SESSION` is set, so a push from a terminal outside a Claude Code session is not checked.",
  "The source-edit guard lets an edit through when it cannot run or fails, so a machine without Node loses no edit.",
  "The PermissionRequest guard denies a request only in auto mode, so in any other mode a prompt still reaches you.",
  "Most `gh` lines of the close-out and the epic path, such as `gh issue comment`, `gh issue edit` and `gh label create`, match no allow rule, and the PermissionRequest guard does not cover the main session that runs them.",
];

test("README lists the limits that come from how the hooks run, each once", () => {
  const text = readme();
  for (const limit of LIMITS_C) {
    has(text, `- ${limit}`);
    assert.equal(text.split(limit).length - 1, 1, `wrong: stated more than once: ${limit}`);
  }
  assert.deepEqual(
    bulletsAfter(text, INTRO_C),
    LIMITS_C.map((l) => `- ${l}`),
    "wrong: the third list of known limits",
  );
});

test("README states the 17 steps, the entries, the labels and the differences of solve-issue", () => {
  const text = readme();
  for (const statement of [
    "`state` enters the run at step 2, 8, 10 or 15.",
    "Step 5 removes `needs decision`, `needs design` and `blocked` from an issue that triage finds clean, because a labeled issue is triaged again on each run.",
    "`triage` applies and removes no label.",
    "`solve-issue` runs the same 17 steps for a list of one issue at width 1.",
    "It writes no CHANGELOG entry at step 8 and closes no milestone.",
    "Its halt line prints the issue number where a milestone run prints the milestone number.",
    "`🔴 Milestone <number> halted before the PR (cap spent): <items>`",
  ])
    has(text, statement);
});

test("README states what makes the process check due, its marker, its board line and its two limits", () => {
  const text = readme();
  for (const statement of [
    "The check is `due` when the process contract, a `.project/*.md` file, `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md` or the value of `unitTestCmd`, `unitTestRerunCmd`, `e2eTestCmd` or `preflightCmd` changed since the last `--verify`.",
    "The marker is `.milestone-config/.runtime/process-check.json`, shared by every worktree.",
    "`Process: <file>, <row>, <change>`",
    '`gh issue create --title "Update the project\'s process docs to match milestone-driver" --body-file "<run folder>/process-issue.md"`',
    "A person runs that command and the run never does.",
    "`--status` writes the hash of the state it read to `process-pin.txt` in the run folder, and `--verify` exits 1 when its own read is another state, so a file edited between the audit and `--verify` keeps no row.",
    'A row is kept only when its quote occurs exactly once in its file, its replacement is `DELETE` or `See milestone-driver process-contract row "<row>".`, and it is within the caps of 300 characters of change and 1,000 of quote.',
    "The issue body stays under 60,000 characters, because the rows that would pass it are dropped.",
  ])
    has(text, statement);
  for (const gone of ["Two limits.", "reads as audited", "is not cut"]) assert.ok(!text.includes(gone), `wrong: stale process-check limit: ${gone}`);
});

test("README states how epics are driven, parked and stopped", () => {
  const text = readme();
  for (const statement of [
    "`engine.js epic <n>` reads the body of the parent and prints the milestone list, or the cause that parks it.",
    "A milestone with no open issue is skipped with one line.",
    "Only a 404 answer makes an entry an unknown milestone, and it parks the parent. Any other failed read is one red line and parks nothing.",
    "A milestone is shipped when no issue of it is open, or when every open issue carries `needs decision`, `needs design` or `blocked` and either its closed count rose during the drive or a pull request of its `milestone-<number>-` branch merged into `<integrationBranch>`.",
    "`🔴 Epic #<n> stopped: milestone <number> is not shipped, so no later milestone was driven.`",
    "A parent is outside when an account with no write access opened or last changed it and no account with write access has edited or commented on it since. An outside parent ends in one red line, with no label and no comment, and no milestone is driven.",
    '`Milestone "<title>" belongs to epic #<n>. Run /milestone-driver:solve-issue <n> to build its milestones in order.`',
  ])
    has(text, statement);
  for (const gone of ["ended with no merge", "counts as shipped"]) assert.ok(!text.includes(gone), `wrong: stale epic statement: ${gone}`);
});

test("README states what the driver builds and holds for a cross-repo milestone, and the Start section points to it", () => {
  const text = readme();
  const headings = text.split("\n").filter((l) => l.startsWith("## "));
  const at = headings.indexOf("## Cross-repo milestones");
  assert.ok(at > 0, "missing: ## Cross-repo milestones");
  assert.equal(headings[at - 1], "## Epics", "wrong: the section does not follow ## Epics");
  assert.equal(headings[at + 1], "## Process check", "wrong: the section is not followed by ## Process check");
  const section = sectionOf(text, "Cross-repo milestones");
  for (const statement of [
    "A brief whose last section is `## Repos` makes the feeder deploy one milestone per listed repo with the same title, and one parent issue in the home repo.",
    "The driver builds only the milestone of the repo its session runs in, because the driver works in the repo of its session.",
    '`Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.`',
    "it is run in a session of that repo",
    "`## Repos` may end with `Planning card: <url>`.",
    "The parent card named `Parent: <title>` links the parent issue, the planning card and each repo's milestone card, and no driver moves it, because each driver finds its card by the back-link in the description of its own milestone.",
    "An issue whose body holds `Depends on <owner>/<name>#<n>` waits on that issue of an earlier repo.",
    "`engine.js brief` reads its state with `gh api repos/<owner>/<name>/issues/<n> --jq .state`",
    "`solve-milestone` holds an issue whose dependency is not closed, as it holds an issue changed after its triage, because building ahead of an unknown dependency can ship a client before its API.",
    "`Notice: #<n> waits on <owner>/<name>#<m>, which is open.`",
    "`Notice: #<n> waits on <owner>/<name>#<m>, whose state could not be read.`",
    "A `Depends on #<n>` that names an issue outside the milestone is read and held the same way, inside the milestone the `dependsOn` order applies, and `solve-issue` follows the same steps.",
  ])
    has(section, statement);
  const start = sectionOf(text, "Start").trimEnd().split("\n\n").at(-1);
  assert.equal(
    start,
    "A milestone deployed from a cross-repo brief is built one repo at a time, and the `## Cross-repo milestones` section says what to run in each repo and what the driver holds.",
  );
});

test("README and CHANGELOG say when a pull request with no checks merges, and the PermissionRequest row names auto mode", () => {
  const text = readme();
  has(text, "A different head ends with one red line, and red gets one more `fix`.");
  has(text, "With no check after 90 seconds, a local gate that passed on the same tree makes it green, and one red line ends the run when none did or when `preflightCmd` is `github-ci`.");
  assert.ok(!text.includes("or no check ends"), "wrong: step 13 ends a run on any no-check case");
  has(text, "| PermissionRequest guard | PermissionRequest | In auto mode only, denies the request of a `milestone-driver:` agent, so that a prompt never holds an unattended run. |");
  const log = changelog();
  has(log, "With no checks on the pull request after 90 seconds, `ci.js` merges nothing and prints its own red line.");
  has(log, "With any other `preflightCmd`, no checks merge only when a local gate passed on the same tree.");
  assert.ok(!log.includes("With no checks on the pull request, `ci.js`"), "wrong: CHANGELOG line is too broad");
});

test("the CHANGELOG claims the Windows retry for a lock file and no other file", () => {
  has(changelog(), "A Windows refusal of a lock file that is being deleted is tried again,");
});

test("the config page says what github-ci does", () => {
  has(
    configPage(),
    "With no checks on the pull request after 90 seconds, `ci.js` merges nothing, leaves the pull request open and prints its own red line, whatever the local gates say.",
  );
});

test("CHANGELOG names what a person upgrading from 1.35.0 meets, with no issue number", () => {
  const text = changelog();
  for (const change of [
    "Both need auto mode, because in any other mode the first commit or test command waits at a prompt.",
    "`/milestone-driver:triage` takes an issue number or an exact milestone title",
    "typing the same command again continues it",
    "`preflightCmd` set to `github-ci` leaves the decision to the pull request's own CI.",
    "`state --start` stops the run with one line naming the bootstrapper",
    "The hooks are the git pre-push hook, the `gh` shim, the GitHub MCP guard, the source-edit guard, the PermissionRequest guard and the SessionStart hook",
    "`/milestone-driver:setup`",
  ])
    has(text, change);
  // The 2.3.0 entry cites its issues by number, as its milestone's acceptance criteria require.
  const earlier = text.replace(/^## 2\.3\.0\n[\s\S]*?(?=^## )/m, "");
  assert.ok(!/#\d/.test(earlier), "wrong: CHANGELOG holds an issue number");
});

test("the 2.8.3 entry holds one bullet for each change of the patch: the shipping link, the scope destination, the version bump and the blocker resolver, each as `<change>, because <reason>.`", () => {
  const entry = sectionOf(changelog(), "2.8.3");
  const bullets = entry.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(bullets.length, 4, entry);
  for (const bullet of bullets) assert.match(bullet, /^- .+, because .+\.$/, bullet);
  has(bullets[0], "`Closes #<n>` line beside each `Issue: #<n>` line");
  has(bullets[0], "`Shipped in #<pr> (<merge sha>)`");
  has(bullets[1], "names where it goes");
  has(bullets[2], "a milestone that ships in two runs is bumped once");
  has(bullets[2], "the pull request takes the same title");
  has(bullets[3], "blocker resolver");
  has(bullets[3], "a documented platform or framework convention");
  has(bullets[3], "`## Summary`");
  assert.ok(!/#\d/.test(entry) && !/[\u2013\u2014]/.test(entry), "the entry names no issue number and holds no dash glyph");
});

test("the 2.9.0 entry holds one bullet for each change of the release: the board, the watcher, the note, the final board and the shipped count, each as `<change>, because <reason>.`, and two `Existing users:` bullets", () => {
  const entry = sectionOf(changelog(), "2.9.0");
  const bullets = entry.split("\n").filter((l) => l.startsWith("- "));
  const existing = bullets.filter((l) => l.startsWith("- Existing users: "));
  const changes = bullets.filter((l) => !l.startsWith("- Existing users: "));
  assert.equal(changes.length, 5, entry);
  assert.equal(existing.length, 2, entry);
  for (const bullet of changes) assert.match(bullet, /^- .+, because .+\.$/, bullet);
  for (const bullet of existing) assert.match(bullet, /^- Existing users: .+\.$/, bullet);
  has(changes[0], "`engine.js progress`");
  has(changes[0], "the turn that launches `build`");
  has(changes[1], "`engine.js progress --wait`");
  has(changes[1], "every 30 seconds");
  has(changes[1], "every 10 minutes");
  has(changes[2], "`Note:` line");
  has(changes[2], "at most 120 characters");
  has(changes[3], "The final board opens with the `Goal:` line");
  has(changes[3], "`Changed from the plan:`");
  has(changes[3], "`Added during the build:`");
  has(changes[4], "`cost.js --shipped <n>`");
  has(changes[4], "`shipped` into the cost record");
  has(changes[4], "the newest 10 records with `shipped` of 1 or more from the last 30 days");
  has(existing[0], "a milestone made by an older feeder shows issue numbers in place of labels");
  has(existing[1], "the estimate appears after 3 recorded runs of the new driver within 30 days");
  assert.ok(changelog().indexOf("\n## 2.9.0\n") < changelog().indexOf("\n## 2.8.3\n"), "wrong: 2.9.0 is not above 2.8.3");
  assert.ok(!/#\d/.test(entry) && !/[\u2013\u2014]/.test(entry), "the entry names no issue number and holds no dash glyph");
});

test("README states the progress board, its watcher, the final board, the shipped count and the files that hold board data", () => {
  const text = readme();
  const board = sectionOf(text, "Progress board");
  const headings = text.split("\n").filter((l) => l.startsWith("## "));
  assert.deepEqual(headings.slice(headings.indexOf("## Cost record"), headings.indexOf("## Hooks") + 1), ["## Cost record", "## Progress board", "## Hooks"]);
  for (const statement of [
    "The last message of the `build` launch turn prints the board",
    "`engine.js progress --run <run branch> --wait`",
    "reads local git every 30 seconds",
    "which holds the launched issues, the time of the last board, the done issues and the notes.",
    "It ends with a board when at least one launched issue has finished since the last board, 10 minutes (`QUIET_MS`) have passed since that board, and another launched issue is left.",
    "The issues of the last board are the `done` list of `progress.json`, which every call that prints a board saves.",
    "Issues that finish close together share one update, and the session prints the board and starts the next watcher.",
    "`watch` is true when at least 2 launched issues are left and the run branch is not an `issue/` branch, with or without waves, because the end of `build` reports the last one.",
    "It ends with `idle` after 110 minutes",
    "It ends with `ended` when the run branch is checked out",
    "`Changed from the plan:`",
    "`Added during the build:`",
    "Each section holds at most 3 lines",
    "    ✅ Wave 1 (2 issues): helper classes",
    "    3 of 6 issues left\n",
    "A milestone with no `- Wave` lines shows `Issues (<d> of <n> done)` and gets a watcher by the same rule.",
    "A `solve-issue` run prints no waves and starts no watcher",
    "prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on",
  ])
    has(board, statement);
  const cost = sectionOf(text, "Cost record");
  for (const statement of [
    "`cost.js --shipped <n>` writes `shipped`",
    "because the record then shows the cost per issue",
    "The run passes it only when no issue was folded at its first `brief` of step 3",
  ])
    has(cost, statement);
  assert.ok(!/estimat/i.test(cost), "wrong: the cost record section still names an estimate");
  has(text, "Git, GitHub and three files in the run folder, `gates.json`, `finish.json` and `version.json`, are the only state it keeps. `progress.json` and `milestone-issues.json` hold board data and never decide a step.");
  const step = text.split("\n").find((l) => l.startsWith("17. "));
  has(step, "the goal, the waves and the two sections `Changed from the plan:` and `Added during the build:`, then one line for each issue that did not ship, and one line for every issue of a milestone with no `- Wave` lines and of a `solve-issue` run");
  assert.ok(!text.includes("every issue with its state"), "wrong: step 17 still lists every issue with its state");
});

// The files, skills, agents and flags the docs name must exist in the tree.
function namedFiles(text) {
  return [...text.matchAll(/`([A-Za-z0-9_.\/-]+\.(?:js|json|md))`/g)].map((m) => m[1]);
}

const CONSUMER_SIDE = new Set([
  "driver.json",
  "gates.json",
  "finish.json",
  "version.json",
  "CLAUDE.md",
  "AGENTS.md",
  ".claude/CLAUDE.md",
  "CHANGELOG.md",
  "process-issue.md",
  "process-check.json",
  "md-epic-order.js",
  "progress.json",
  "milestone-issues.json",
  ".mcp.json",
]);

function inPlugin(name) {
  if (name.includes("/")) {
    return fs.existsSync(path.join(PLUGIN, name)) || fs.existsSync(path.join(ROOT, name));
  }
  return [
    "scripts",
    "scripts/engine",
    "hooks",
    "hooks/guard",
    "contracts",
    "workflows",
    "docs",
    "skills/solve-milestone",
  ].some((dir) => fs.existsSync(path.join(PLUGIN, dir, name)));
}

test("every file the README, the config page and the CHANGELOG name exists in the plugin", () => {
  const changed = changelog()
    .split("\n")
    .filter((l) => !l.startsWith("- Removed:"))
    .join("\n");
  for (const text of [readme(), configPage(), changed]) {
    for (const name of namedFiles(text)) {
      if (CONSUMER_SIDE.has(name) || /^(\.milestone-config|\.claude|\.project)\//.test(name)) continue;
      assert.ok(inPlugin(name), `missing: ${name} in the tree`);
    }
  }
  assert.ok(fs.existsSync(path.join(PLUGIN, "hooks", "shim", "gh")), "missing: hooks/shim/gh");
});

test("every skill, agent, subcommand and flag the docs name exists in the tree", () => {
  const texts = [readme(), liveCheckSection()];
  for (const text of texts) {
    for (const m of text.matchAll(/`\/(milestone-[a-z]+):([a-z-]+)[ `]/g)) {
      const skill = path.join(ROOT, "plugins", m[1], "skills", m[2], "SKILL.md");
      assert.ok(fs.existsSync(skill), `missing: skill ${m[1]}:${m[2]}`);
    }
  }
  const prose = readme();
  for (const m of prose.matchAll(/`([a-z][a-z-]+)` agent\b/g)) {
    assert.ok(fs.existsSync(path.join(PLUGIN, "agents", `${m[1]}.md`)), `missing: agent ${m[1]}`);
  }
  for (const m of prose.matchAll(/`engine\.js ([a-z]+)[ `]/g)) {
    assert.ok(fs.existsSync(path.join(PLUGIN, "scripts", "engine", `${m[1]}.js`)), `missing: engine.js ${m[1]}`);
  }
  for (const [file, flag] of [
    ["scripts/process-check.js", "--status"],
    ["scripts/process-check.js", "--verify"],
    ["scripts/engine/state.js", "--start"],
    ["scripts/engine/state.js", "--lock"],
    ["scripts/engine/fold.js", "--halt"],
  ]) {
    assert.ok(read(PLUGIN, file).includes(flag), `missing: ${flag} in ${file}`);
  }
  for (const name of ["triage-issues", "build", "review", "fix"])
    assert.ok(fs.existsSync(path.join(PLUGIN, "workflows", `${name}.js`)), `missing: workflow ${name}`);
});

test("the live check uses the test command that Node 26 runs, finds the pull request by its head branch, and states what triage and a null return do", () => {
  const section = liveCheckSection();
  has(section, '"unitTestCmd": "sleep 240 && node --test"');
  assert.ok(!section.includes("gh pr view 1"), "wrong: the pull request is number 4");
  has(section, 'gh pr list --state all --head "milestone-1-live-check" --base develop --json number --jq ".[0].number"');
  has(section, "`<pr>` is the number it prints, which is 4 because the three issues hold 1 to 3");
  has(section, "finds no gap and posts no comment");
  assert.ok(!section.includes("posts one comment on each"), "wrong: triage posts no comment when it finds no gap");
  const step = (n) => section.split("\n").find((l) => l.startsWith(`${n}. `)) || "";
  assert.ok(step(8).endsWith(" As soon as `/tasks` lists a running `milestone-driver:implementer`, stop the first one, then leave the session alone."), "wrong: the stop is not the last sentence of step 8");
  has(step(9), "`fold` prints `src/index.js` and changes nothing, an implementer of that issue, the same one or the one dispatched again for the stopped agent, rebases and folds again");
  assert.ok(!step(9).includes("the same implementer rebases"), "wrong: step 9 fails a redispatched implementer");
  assert.equal(step(11), "11. The killed agent: the stop of step 8 sends no message to the session. The build counts the null return as no try and dispatches that issue again at once in the free slot, with no wait for the queue, and `git worktree list` keeps the worktree of the stopped agent.");
  assert.ok(!section.includes("once step 10 has printed its line"), "wrong: the stop waits for step 10");
  assert.ok(!section.includes("alone after the queue drains"), "wrong: a null return is not a retry");
});

test("the README names who parks in build, and lists every allow and deny rule of permission-rules.json by kind", () => {
  const text = readme();
  has(text, "An issue that parked in `build` gets a `🔴 Parked - ` comment, an issue that failed gets a `🔴 Blocked - ` comment that names the tries spent of 3, and each parked and failed issue gets `needs decision`.");
  has(text, "an issue gets three tries, and a hook refusal of a git command ends the issue after that try.");
  const rules = JSON.parse(read(ROOT, "contracts", "permission-rules.json"));
  for (const [list, heading] of [["allow", "Allow"], ["deny", "Deny"]]) {
    const kinds = new Map();
    for (const rule of rules[list]) {
      const kind = /^([A-Za-z]+)\(/.exec(rule)[1];
      kinds.set(kind, [...(kinds.get(kind) ?? []), rule]);
    }
    for (const [kind, group] of kinds) {
      const line = text.split("\n").find((l) => l.startsWith(`${heading}, ${kind}: `));
      assert.ok(line, `missing: ${heading}, ${kind}:`);
      for (const rule of group) has(line, `\`${rule}\``);
    }
  }
});
