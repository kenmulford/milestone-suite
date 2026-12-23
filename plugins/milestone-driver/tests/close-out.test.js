"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { spansOf, runLine, readText, ruleMatches } = require("../../../tests/helpers/skill-lines.js");
const { repoPool } = require("../../../tests/helpers/repo.js");

const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const DIR = path.join(PLUGIN, "skills", "solve-milestone");
const read = (rel) => readText(path.join(DIR, rel));
const contract = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "contracts", name), "utf8"));
const CLOSE = read("references/close-out.md");
const TRELLO = read("references/trello.md");
const newRepo = repoPool();
const MILESTONE_LIST = 'gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=all&per_page=100" --paginate --jq \'.[] | select(has("pull_request") | not) | {number, state: (.state | ascii_upcase)}\'';

// A sentence-by-sentence test leaves most single-sentence edits green, so each file is pinned whole.
// A change to one of these files fails its test until the new digest is recorded here.
const DIGESTS = {
  "close-out.md": "3650d7d149dcb7090154649d8e69e5cdee6f446e66fbd961b46af5e48c17fbc0",
  "trello.md": "32b79467458d80b426135d2c60b6413005a6e4247c96df0bf217c8e450d1a6db",
};

for (const [rel, want] of Object.entries(DIGESTS)) {
  test(`${rel} is the text whose digest is recorded`, () => {
    const got = crypto.createHash("sha256").update(read(`references/${rel}`)).digest("hex");
    assert.equal(got, want, `${rel} changed. Read the diff, decide that each changed sentence is meant, then record ${got}`);
  });
}

const steps = (text) => [...text.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)].map((m) => m[2]);
const blocks = (text) => text.split(/^(?=\d+\. \*\*)/m).filter((b) => /^\d+\. \*\*/.test(b));
const stepText = (name) => blocks(CLOSE).find((b) => b.startsWith(`${/^\d+/.exec(b)[0]}. **${name}.**`));
const lineCount = (text) => text.replace(/\n+$/, "").split("\n").length;

test("close-out.md runs the Decision Log, the label, the coherence issue, the evidence, the hand checks, the closes, the milestone, Trello and the run branch in this order", () => {
  assert.deepEqual(steps(CLOSE), ["Source", "Decision Log", "Judgment call label", "Coherence finding", "Evidence", "Hand checks", "Close", "Milestone", "Trello", "Run branch"]);
});

test("every step says what a rerun does after it, because a kill can stop the run after any step", () => {
  for (const block of blocks(CLOSE)) assert.match(block, /\n\s*Rerun: \S/, block.slice(0, 40));
});

test("the closes and the milestone close stand in their own steps, and the run branch is deleted in the last step only", () => {
  const closes = spansOf(CLOSE).filter((s) => s.startsWith("gh issue close "));
  assert.deepEqual(closes, ['gh issue close "<n>" --reason completed']);
  assert.ok(spansOf(stepText("Close")).includes(closes[0]));
  assert.ok(spansOf(stepText("Milestone")).includes('gh api -X PATCH "repos/{owner}/{repo}/milestones/<number>" -f state=closed'));
  const del = spansOf(CLOSE).filter((s) => s.startsWith("git -C") && s.includes(" branch "));
  assert.deepEqual(del, ['git -C "<root>" branch -D "<run branch>"']);
  assert.ok(spansOf(stepText("Run branch")).includes(del[0]));
  assert.equal(blocks(CLOSE).at(-1), stepText("Run branch"));
});

test("on an empty range the evidence comment comes before the close and the branch delete comes after every other step", () => {
  const evidence = stepText("Evidence");
  assert.ok(spansOf(CLOSE).includes('gh issue comment "<n>" --body-file "<run folder>/<name>.md"'));
  assert.match(evidence, /Only on an empty range/);
  assert.match(evidence, /<run folder>\/evidence-<n>\.md/);
  assert.match(stepText("Run branch"), /Only on an empty range/);
  assert.ok(CLOSE.indexOf(evidence) < CLOSE.indexOf(stepText("Close")));
  assert.ok(CLOSE.indexOf(stepText("Close")) < CLOSE.indexOf(stepText("Run branch")));
});

test("neither reference file holds a merge, tag, release or label-edit call", () => {
  for (const text of [CLOSE, TRELLO]) {
    for (const banned of ["gh pr merge", "git tag", "gh release", "gh label edit"]) assert.ok(!text.includes(banned), banned);
  }
});

test("neither reference file names a script path or a variable only a SKILL.md has", () => {
  for (const text of [CLOSE, TRELLO]) {
    assert.ok(!text.includes("CLAUDE_PLUGIN_ROOT"));
    assert.ok(!/scripts\/|\.js\b/.test(text));
  }
});

test("the Trello reference is under 60 lines and close-out.md under 500", () => {
  assert.ok(lineCount(TRELLO) < 60, String(lineCount(TRELLO)));
  assert.ok(lineCount(CLOSE) < 500);
});

const PLACEHOLDERS = ["root", "run folder", "run branch", "integrationBranch", "pr", "number", "issue", "title", "n", "k", "sha", "login", "name", "new title"];

test("every placeholder of a command line is one the Values paragraph names", () => {
  const values = CLOSE.split("\n").find((l) => l.startsWith("Values:"));
  assert.ok(values);
  const commands = spansOf(CLOSE).filter((s) => /^(gh|git) /.test(s));
  assert.ok(commands.length >= 15, String(commands.length));
  for (const command of commands) {
    for (const [, name] of command.matchAll(/<([^<>]+)>/g)) {
      assert.ok(PLACEHOLDERS.includes(name), `${name} in ${command}`);
      assert.ok(values.includes(`<${name}>`) || ["owner", "repo"].includes(name), `${name} is not named in Values`);
    }
  }
});

test("no comment or issue body enters a command line: every body goes through a file and --body-file", () => {
  const commands = spansOf(CLOSE).filter((s) => /^gh /.test(s));
  for (const c of commands) assert.ok(!/ (--body|-b|-F|-f body|--field) /.test(`${c} `) || c.includes("--body-file"), c);
  const comments = commands.filter((c) => c.startsWith("gh issue comment"));
  assert.equal(comments.length, 2, "the Posting a comment line and the shipped comment of the Close step");
  for (const c of comments) assert.match(c, /--body-file "<run folder>\/<name>\.md"$/);
  assert.ok(commands.includes('gh api "repos/{owner}/{repo}/issues" --input "<run folder>/coherence-<k>.json" --jq .html_url'));
  assert.match(CLOSE, /Write tool/);
});

test("a title enters a command only in single quotes", () => {
  const lines = spansOf(CLOSE).filter((s) => s.includes("<title>"));
  for (const l of lines) assert.ok(l.includes("'<title>'"), l);
  assert.match(read("SKILL.md"), /each `'` in it written `'\\''`/);
  assert.match(CLOSE.split("\n").find((l) => l.startsWith("Values:")), /`## Values` of `solve-milestone`/);
});

test("the shipped issues come only from whole Issue lines of the commits and the pull request body, and an issue outside the run is listed and not closed", () => {
  assert.match(CLOSE, /\^Issue: #\(\[1-9\]\[0-9\]\*\)\$/);
  assert.ok(spansOf(CLOSE).includes(`gh api "repos/{owner}/{repo}/pulls/<pr>/commits?per_page=100" --paginate --jq '.[] | {sha, message: .commit.message}'`));
  assert.ok(spansOf(CLOSE).includes('gh pr view "<pr>" --json body --jq .body'));
  assert.ok(spansOf(CLOSE).includes('git -C "<root>" log --format=%H "origin/<integrationBranch>..<run branch>"'));
  assert.ok(spansOf(CLOSE).includes(MILESTONE_LIST));
  assert.match(CLOSE, /is in the milestone list or is `<issue>`/);
  assert.match(CLOSE, /Close-out: #<n> is outside this run and stays open/);
});

test("the dedupe looks for an equal comment of an account with write access anywhere in the thread and compares the whole text", () => {
  const spans = spansOf(CLOSE);
  assert.ok(spans.includes(`gh api "repos/{owner}/{repo}/issues/<n>/comments?per_page=100" --paginate --jq '.[] | {login: .user.login, body, created_at}'`));
  assert.ok(spans.includes('gh api "repos/{owner}/{repo}/collaborators/<login>/permission" --jq .permission'));
  assert.match(CLOSE, /Keep each comment whose body, with carriage returns removed and trailing whitespace trimmed, equals the file text exactly, and check the author of each kept comment once per login\./);
  assert.match(CLOSE, /When one kept comment has an author whose permission prints `admin` or `write`, skip the post wherever that comment stands in the thread/);
  assert.match(CLOSE, /a comment another step posted after it, such as the Hand checks comment after the Decision Log, does not hide it/);
  assert.ok(!/first comment from the newest|is the newest comment/.test(CLOSE), "the dedupe no longer compares only the newest comment");
  assert.match(CLOSE, /read the comments again by the rule below/);
  assert.match(CLOSE, /a stranger/);
});

test("the Decision Log holds the choice lines verbatim in a fence, under the opener of comments.json, and leaves the Departure lines out", () => {
  const opener = contract("comments.json").openers.decisionLog;
  assert.equal(opener, "📋 Decision Log");
  const step = stepText("Decision Log");
  assert.ok(step.includes(opener));
  assert.match(step, /lines of the commit message that start with `Choice:` or `Judgment call:`/);
  assert.match(step, /`Departure:` lines are not copied/);
  assert.match(CLOSE, /one backtick longer than the longest backtick run/);
});

test("the label is created with the color and description of labels.json only when it is missing, and is never edited", () => {
  const label = contract("labels.json").find((l) => l.name === "judgment call");
  const create = `gh label create "judgment call" --color "${label.color}" --description "${label.description}"`;
  const spans = spansOf(stepText("Judgment call label"));
  assert.ok(spans.includes(create));
  assert.ok(spans.includes("gh label list --limit 1000 --json name"));
  assert.ok(spans.includes('gh issue edit "<n>" --add-label "judgment call"'));
  assert.match(stepText("Judgment call label"), /no `gh label create` call when the label exists/);
});

test("the coherence step files each drift-large finding once, with no milestone, and keeps its text inert", () => {
  const step = stepText("Coherence finding");
  const headings = contract("issue-body.json").headings;
  let at = -1;
  for (const h of headings) {
    const next = step.indexOf(h);
    assert.ok(next > at, h);
    at = next;
  }
  assert.match(step, /`drift-large`/);
  assert.match(step, /Coherence: no write-up/);
  assert.match(step, /80 or more backticks in a row/);
  assert.match(step, /no `milestone` key/);
  assert.match(step, /`\/milestone-feeder:plan #<n>`/);
  assert.ok(spansOf(step).includes(`gh issue list --state all --limit 1000 --json title --jq '.[].title | select(startswith("Coherence: "))'`));
});

test("a failed close-out call is run once more and then listed on the board, and the later steps still run", () => {
  assert.match(CLOSE, /run once more/);
  assert.match(CLOSE, /Close-out failed: <step> #<n> - <first line of its error>/);
  assert.match(CLOSE, /later steps still run/);
});

test("the run branch is deleted only on an empty range, after HEAD is on the integration branch, and never over a commit with a diff", () => {
  const step = stepText("Run branch");
  const spans = spansOf(step);
  const order = [
    'git -C "<root>" log --no-merges --raw --format=format:%H "origin/<integrationBranch>..<run branch>"',
    'git -C "<root>" diff --quiet "origin/<integrationBranch>...<run branch>"',
    'git -C "<root>" switch "<integrationBranch>"',
    'git -C "<root>" symbolic-ref --short HEAD',
    'git -C "<root>" branch -D "<run branch>"',
  ].map((s) => spans.indexOf(s));
  assert.ok(order.every((i) => i >= 0), String(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(step, /a line that starts with `:`/);
  assert.match(step, /every shipped issue is closed/);
});

test("the Close step's command matches the allow rule for gh issue close", () => {
  const allow = contract("permission-rules.json").allow.filter((r) => r.startsWith("Bash("));
  assert.ok(allow.some((r) => ruleMatches(r, 'gh issue close "<n>" --reason completed')));
});

const values = (repo, extra = {}) => ({ root: repo.root, integrationBranch: "main", "run branch": "milestone-6-x", ...extra });
const go = (repo, line, extra) => runLine(line, values(repo, extra), { cwd: repo.root, env: repo.env });
const RAW = 'git -C "<root>" log --no-merges --raw --format=format:%H "origin/<integrationBranch>..<run branch>"';
const DIFF = 'git -C "<root>" diff --quiet "origin/<integrationBranch>...<run branch>"';

test("the commands of the empty-range end read the trailer commits and delete the branch when no commit has a diff", () => {
  const repo = newRepo();
  repo.git(["switch", "-c", "milestone-6-x"]);
  repo.git(["commit", "--allow-empty", "-m", "fix(#7): folded\n\nEvidence line\n\nIssue: #7"]);
  const sha = repo.git(["rev-parse", "HEAD"]).trim();
  assert.equal(go(repo, 'git -C "<root>" log --format=%H "origin/<integrationBranch>..<run branch>"').stdout.trim(), sha);
  assert.match(go(repo, 'git -C "<root>" show --no-patch --format=%B "<sha>"', { sha }).stdout, /^fix\(#7\): folded\n\nEvidence line\n\nIssue: #7\n/);
  const raw = go(repo, RAW);
  assert.equal(raw.status, 0);
  assert.ok(!raw.stdout.split("\n").some((l) => l.startsWith(":")), raw.stdout);
  assert.equal(go(repo, DIFF).status, 0);
  assert.equal(go(repo, 'git -C "<root>" switch "<integrationBranch>"').status, 0);
  assert.equal(go(repo, 'git -C "<root>" symbolic-ref --short HEAD').stdout.trim(), "main");
  assert.equal(go(repo, 'git -C "<root>" branch -D "<run branch>"').status, 0);
  assert.equal(repo.git(["branch", "--list", "milestone-6-x"]).trim(), "");
});

test("the commands that guard the branch delete see a commit with a diff and a merge that brings one", () => {
  const repo = newRepo();
  repo.git(["switch", "-c", "milestone-6-x"]);
  fs.writeFileSync(path.join(repo.root, "new.txt"), "x\n");
  repo.git(["add", "new.txt"]);
  repo.git(["commit", "-m", "add new"]);
  const raw = go(repo, RAW);
  assert.ok(raw.stdout.split("\n").some((l) => l.startsWith(":")), raw.stdout);
  assert.equal(go(repo, DIFF).status, 1);
  repo.git(["reset", "--hard", "main"]);
  repo.git(["commit", "--allow-empty", "-m", "empty"]);
  repo.git(["switch", "-c", "side", "main"]);
  fs.writeFileSync(path.join(repo.root, "side.txt"), "y\n");
  repo.git(["add", "side.txt"]);
  repo.git(["commit", "-m", "side"]);
  repo.git(["switch", "milestone-6-x"]);
  repo.git(["merge", "--no-ff", "-m", "merge side", "side"]);
  assert.equal(go(repo, DIFF).status, 1);
});

const TOOLS = read("references/trello-tools.md");
const CALL = /`<p>(\S+?)` `([a-z_]+)`/g;
const callsOf = (text) => [...text.matchAll(CALL)].map((m) => `${m[1]} ${m[2]}`);

test("the Trello reference calls only tools of trello-tools.md, each written as <p> and the tool name in letters, and creates nothing", () => {
  assert.ok(TRELLO.includes("The calls are those of the table in `trello-tools.md`. Each step calls the official tool of this table, and no other Trello tool is called."));
  assert.ok(!TRELLO.includes("mcp__trello__"), "no delorenj tool name");
  for (const [, name] of TRELLO.matchAll(/<p>([^`\s]+)/g)) assert.match(name, /^trello[A-Za-z]+$/, name);
  const used = [...new Set(callsOf(TRELLO))].sort();
  assert.deepEqual(used, [
    "trelloReadBoard get",
    "trelloReadBoard list",
    "trelloReadBoard list_labels",
    "trelloReadCard get",
    "trelloReadCard list_comments",
    "trelloReadChecklist list_by_card",
    "trelloReadList list_by_board",
    "trelloWriteCard add_comment",
    "trelloWriteCard move",
    "trelloWriteChecklist update_item",
  ]);
  const table = new Set(callsOf(TOOLS));
  for (const call of used) assert.ok(table.has(call), `${call} is a row of trello-tools.md`);
  assert.match(TRELLO, /creates no card, list, checklist or item/);
  assert.ok(TRELLO.includes("The driver creates, renames or deletes no label and changes no mark of a card."));
});

test("the board-list row of trello-tools.md names the array the server returns the boards in, the board id the step compares and the paging field", () => {
  const row = TOOLS.split("\n").find((l) => l.includes("`<p>trelloReadBoard` `list` |"));
  assert.ok(row, "the board-list row");
  assert.ok(row.includes("`cards.nodes[]` holds the boards"), "the array is named as the one that holds boards, because the server names it for cards");
  assert.ok(row.includes("`.id`"), "the board id is the field the step compares");
  assert.ok(row.includes("`pageInfo`"), "the paging field is named");
});

const STEP_1 = TRELLO.slice(TRELLO.indexOf("1. **Card.**"), TRELLO.indexOf("2. **Board.**"));
const STEP_2 = TRELLO.slice(TRELLO.indexOf("2. **Board.**"), TRELLO.indexOf("3. **Ticks.**"));
const STEP_3 = TRELLO.slice(TRELLO.indexOf("3. **Ticks.**"), TRELLO.indexOf("4. **Move.**"));
const STEP_4 = TRELLO.slice(TRELLO.indexOf("4. **Move.**"), TRELLO.indexOf("\n## Marks\n"));
const PRESENCE = "The server is present when the session has a tool whose name ends in `__trelloReadList`, because the consumer picks the server's name (`trello-official`, a claude.ai connector name, or `trello`). The prefix `<p>` is that tool name with `trelloReadList` removed.";
const NOT_CONNECTED = "`Trello: card skipped - the official Trello MCP server is not connected`";
const NOT_ON_BOARD = "`Trello: card skipped - not on board <boardId>`";
const SELECTOR = '`Trello: selector skipped - <count> labels named "<name>"`';
const NOT_MARKED = "`Trello: card skipped - not marked for this project`";

test("the calls run in this order: back-link, presence, board ARI, card get, label read, ticks, move, comment", () => {
  const order = [
    "`<!-- trello: <card-url> -->`",
    "ends in `__trelloReadList`",
    "`<p>trelloReadBoard` `get`",
    "`<p>trelloReadCard` `get`",
    "`<p>trelloReadBoard` `list_labels`",
    "`<p>trelloWriteChecklist` `update_item`",
    "`<p>trelloWriteCard` `move`",
    "`<p>trelloWriteCard` `add_comment`",
  ].map((s) => TRELLO.indexOf(s));
  assert.ok(order.every((i) => i >= 0), String(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(!STEP_1.includes("<p>") && !STEP_1.includes("__trelloReadList"), "step 1 calls no Trello tool and needs no presence");
});

test("step 2 starts with the presence rule, prints its line, makes no Trello call and ends, also for a session that holds only the delorenj server, and step 1 still ends a solve-issue run first", () => {
  assert.ok(STEP_2.startsWith(`2. **Board.** ${PRESENCE}`));
  assert.ok(STEP_2.includes(`With no such tool, which includes a session that holds only the delorenj server, print ${NOT_CONNECTED}, make no Trello call and end.`));
  assert.ok(STEP_2.indexOf(NOT_CONNECTED) < STEP_2.indexOf("<p>trello", PRESENCE.length));
  assert.ok(STEP_1.includes("A `solve-issue` run has none, and ends here with `Trello: card skipped - no milestone`."));
  assert.ok(TRELLO.indexOf("`Trello: card skipped - no milestone`") < TRELLO.indexOf("__trelloReadList"));
});

test("step 2 resolves boardId to the board ARI once per run by its length and ends on a board that is not found", () => {
  assert.ok(STEP_2.includes("It is resolved to the board ARI once per run: an 8-character short link through `<p>trelloReadBoard` `get` with `https://trello.com/b/<boardId>`, and a 24-character id through `<p>trelloReadBoard` `list` with `filter` `all`, taking the board whose `id` ends in `/<boardId>`"));
  assert.match(STEP_2, /neither 8 nor 24 characters|any other length/i);
  assert.ok(STEP_2.includes(`resolves to no board, prints ${NOT_ON_BOARD} and ends`));
  assert.ok(STEP_2.indexOf(NOT_ON_BOARD) < STEP_2.indexOf("`<p>trelloReadCard` `get`"), "no card is read before the board is resolved");
});

test("step 2 reads the back-linked card first by its short link, uses its id after, and counts it only on the board", () => {
  assert.ok(STEP_2.includes("Each card the steps start from a URL (the driver's back-link, the feeder's back-link in `trello.md` step 4 and `parent-card.md` step 2, and the `planningCard` URL in `parent-card.md` step 6) is read first with `<p>trelloReadCard` `get` and `cardIdOrUrl` `https://trello.com/c/<shortLink>`, and its `id` is used for every later call."));
  assert.ok(STEP_2.includes("`<shortLink>` is the `<id>` of the back-link"));
  assert.ok(STEP_2.includes("counts only when its `board.id` equals the board ARI"));
  assert.ok(STEP_2.indexOf("<p>trelloReadBoard` `get`") < STEP_2.indexOf("`<p>trelloReadCard` `get`"));
  assert.ok(STEP_2.lastIndexOf(NOT_ON_BOARD) > STEP_2.indexOf("`<p>trelloReadCard` `get`"), "a card of another board prints the same line");
});

test("step 2 reads the label ids only with labels set and only after the card counts, then ends on an unresolved name or an unmarked card", () => {
  assert.ok(STEP_2.includes("A card is eligible when its labels hold every configured label id, and with no `labels` every card is eligible."));
  assert.ok(STEP_2.includes("With `labels` not empty, and only after the card counts, call `<p>trelloReadBoard` `list_labels` with the board ARI as `boardId`, so a one-project board costs no extra call."));
  assert.ok(STEP_2.indexOf("`list_labels`") > STEP_2.lastIndexOf(NOT_ON_BOARD), "the labels are read after the card counts");
  assert.match(STEP_2, /equal the `name` of exactly one label, with case counted/);
  assert.ok(STEP_2.includes(SELECTOR));
  assert.match(STEP_2, /`<count>` being 0 or the number found/);
  assert.ok(STEP_2.includes(NOT_MARKED));
  assert.match(STEP_2, /steps 3 and 4 do not run/);
  assert.match(STEP_2, /the card is not ticked, moved or commented on/);
  assert.ok(!TRELLO.includes("customField"), "no custom field string");
});

test("step 3 reads the Issues checklist and ticks each incomplete item of a shipped issue with checked true, and prints no item for a missing one", () => {
  assert.ok(STEP_3.includes("A checklist item is complete when its `state` is `complete`, Trello's check-item state value."));
  assert.ok(STEP_3.includes("`<p>trelloReadChecklist` `list_by_card`"));
  assert.ok(STEP_3.includes("whose `name` is `Issues`"));
  assert.match(STEP_3, /the item whose `name` starts with `#<n> - ` \(so `#1` never matches `#12`\) and is not complete gets `<p>trelloWriteChecklist` `update_item` with `checklistId`, `itemId` and `checked: true`/);
  assert.ok(STEP_3.includes("With no item, including a card with no `Issues` checklist, print `Trello: tick #<n> skipped - no item`."));
});

test("step 4 moves and comments only for a finished list, skips a card already in the list and a missing list, and posts no comment after a failed move", () => {
  assert.match(STEP_4, /Only when the list of step 8 holds at least one issue and none is `OPEN`/);
  assert.match(STEP_4, /already in that list is not moved/);
  assert.ok(STEP_4.includes("`<p>trelloReadList` `list_by_board`"));
  assert.ok(STEP_4.includes("`Trello: move skipped - list <inReview> missing`"));
  assert.ok(STEP_4.includes("`<p>trelloWriteCard` `move`"));
  assert.ok(STEP_4.indexOf("`move`") < STEP_4.indexOf("`<p>trelloWriteCard` `add_comment`"));
  assert.ok(STEP_4.includes("`Trello: move skipped - <error>`"));
  assert.match(STEP_4, /A failed move prints `Trello: move skipped - <error>` and posts no comment/);
  assert.ok(spansOf(STEP_4).includes('gh pr view "<pr>" --json url --jq .url'));
});

test("step 8 reads keepOpen from options.json before its close call, makes none when it is true and closes as before when the file is missing or unreadable", () => {
  const step = stepText("Milestone");
  const at = [
    "Read `<run folder>/options.json` with the Read tool.",
    "When it holds `keepOpen` `true`, make no close call",
    "A missing or unreadable file closes as without the option.",
    "Close the milestone only when the list holds at least one issue and none has state `OPEN`:",
    "-f state=closed",
    "Then rename it to the version the run set, also when the milestone stays open",
  ].map((s) => step.indexOf(s));
  assert.ok(at.every((i) => i >= 0), String(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.ok(!stepText("Close").includes("keepOpen"), "the issues close as without the option");
});

test("step 4 with keepOpen reads no list and moves no card, and posts the shipped comment only when no comment holds its text", () => {
  assert.match(STEP_4, /^4\. \*\*Move\.\*\* Only when the list of step 8 holds at least one issue and none is `OPEN`\. Read `<run folder>\/options\.json` with the Read tool/);
  assert.ok(STEP_4.includes("A missing or unreadable file runs this step as without the option."));
  const keep = STEP_4.split("\n\n").find((p) => p.trimStart().startsWith("With `keepOpen` `true`"));
  assert.ok(keep, "a keep-open paragraph");
  for (const s of [
    "read no list and move no card, whatever list the card is in",
    "`<p>trelloReadCard` `list_comments`",
    "through every page",
    "`<p>trelloWriteCard` `add_comment`",
    "only when no `comments[].text` equals it",
    "A failed comment read prints `Trello: comment skipped - <error>` and posts none.",
  ]) assert.ok(keep.includes(s), s);
  assert.deepEqual(callsOf(keep), ["trelloReadCard list_comments", "trelloWriteCard add_comment"]);
  const row = TOOLS.split("\n").find((l) => l.includes("`<p>trelloReadCard` `list_comments` |"));
  assert.ok(row.includes("`cardIdOrUrl`") && row.includes("`comments[].text`"), row);
});

test("trello.md pages every list action to the end and stays optional, with every failure one line", () => {
  assert.ok(TRELLO.includes("Every list action pages until `pageInfo.hasNextPage` or `hasMore` is false, because pages hold 25 items by default."));
  assert.match(TRELLO, /`list` of boards, `list_by_board`, `list_labels`, `list_by_card` and `list_comments`/);
  assert.match(TRELLO, /passes `pageInfo\.endCursor` or `nextCursor` as `cursor`/);
  assert.ok(TRELLO.includes("Trello stays optional and never a gate: every failure prints one line and the run goes on, as today."));
});

test("the Marks section holds no custom-field rule, no server note, no reasons paragraph and no sentence about the default board", () => {
  const marks = TRELLO.slice(TRELLO.indexOf("\n## Marks\n"), TRELLO.indexOf("\n## Start\n"));
  assert.ok(marks.length > 0);
  for (const gone of ["customField", "custom field", "server 1.8.1", "A step that cannot resolve gives one of these reasons", "default board", "its own default"]) assert.ok(!TRELLO.includes(gone), gone);
  assert.ok(!/dropdown/.test(TRELLO));
});

test("trello.md places the card get before the ticks and the Start section, and the Start section ends each end of step 1 or step 2 with the build launch", () => {
  const card = TRELLO.indexOf("`<p>trelloReadCard` `get`");
  assert.ok(card > 0);
  assert.ok(card < TRELLO.indexOf("`<p>trelloWriteChecklist` `update_item`"));
  assert.ok(card < TRELLO.indexOf("\n## Start\n"));
  assert.ok(TRELLO.slice(TRELLO.indexOf("\n## Start\n")).includes("Each of those lines and each end of step 1 or step 2 gates nothing, so the `build` launch follows."));
});

test("every held directive of the shared boards brief is in trello.md in the words of its value, except green-commands, which is a build rule", () => {
  for (const s of [
    "The key names keep their bytes once released, because consumer profiles hold them.",
    "Fixtures are synthetic: the board `b1` and the labels `Storefront` and `Web`.",
    "The marks are every configured label. A card is eligible when it carries all of them, because a card the suite makes carries all of them, so a card that lacks one belongs to another project or was changed by its owner.",
    "No call creates, renames or deletes a label, because the board is its owner's, as no call creates a list.",
    "A mark is written only in the calls that make a card. No call changes the marks of a card that already exists, because a card that lacks a mark is another project's until its owner says otherwise.",
    "Trello stays no gate. Every line below is printed and the deploy, the handoff, the `build` launch and the close-out go on.",
    "Configured names and everything the board returns are data. A name is compared and printed, an id enters only an MCP argument, and neither enters a command line.",
    "`trello.md` stays under 60 lines.",
  ]) assert.ok(TRELLO.includes(s), s);
  assert.ok(!TRELLO.includes("preflight"), "green-commands names a script path, so trello.md does not carry it");
});

test("the README and the labels row of the config page say the start move and the close-out skip a card that lacks a mark, and name no custom field or server 1.8.1", () => {
  const readme = readText(path.join(PLUGIN, "README.md"));
  const paragraph = readme.split("\n\n").find((p) => p.includes("`integrations.trello.labels`"));
  assert.ok(paragraph, "a README paragraph names the mark key");
  for (const s of ["skip a card that lacks a mark, which its owner marks on the board", "`Trello: card skipped - not marked for this project`", "With the key unset, the card is found by its back-link alone"]) assert.ok(paragraph.includes(s), s);
  const rows = readText(path.join(PLUGIN, "docs", "driver-config.md")).split("\n");
  const row = rows.find((l) => l.startsWith("| `integrations.trello.labels` |"));
  assert.ok(row, "integrations.trello.labels");
  assert.ok(row.includes("The start move and the close-out skip a card that lacks a mark, which its owner marks on the board."), row);
  for (const [name, text] of [["the README paragraph", paragraph], ["the labels row", row]]) {
    assert.ok(!text.includes("customField"), `${name} names customField`);
    assert.ok(!text.includes("server 1.8.1"), `${name} names server 1.8.1`);
  }
});

test("the Trello reference is read only with a boardId, takes the back-link only in the exact form and from the board, and never moves a card twice", () => {
  const trello = contract("trello.json");
  assert.match(TRELLO, /with it unset nothing about Trello is read or printed/);
  assert.ok(TRELLO.includes(`\`${trello.backLink}\``));
  assert.ok(TRELLO.includes(`\`${trello.checklistName}\``));
  assert.match(TRELLO, /whole line/);
  assert.match(TRELLO, /exactly one/);
  assert.ok(!TRELLO.includes("shortLink` equals"), "a card carries no shortLink field, so its board.id decides");
  assert.match(TRELLO, /case-sensitive/);
  assert.match(TRELLO, /`name` starts with `#<n> - `/);
  assert.match(TRELLO, /`checked: true`/);
  assert.match(TRELLO, /`Shipped in <pr url>: #<n>, #<n>`/);
  assert.match(TRELLO, /`Shipped with no change: #<n>, #<n>`/);
  assert.match(TRELLO, /already in that list is not moved/);
  assert.ok(TRELLO.includes("`Trello: <operation> skipped - <error>`"));
  assert.match(TRELLO, /`In Review` when unset/);
  assert.match(stepText("Trello"), /`trello\.md`/);
});

test("trello.md keeps its four numbered steps and adds a start section that moves the card to <inProgress> once, ticks nothing and posts no comment", () => {
  assert.deepEqual([...TRELLO.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)].map((m) => `${m[1]} ${m[2]}`), ["1 Card", "2 Board", "3 Ticks", "4 Move"]);
  assert.match(TRELLO, /`<inProgress>` is `integrations\.trello\.lists\.inProgress`, `In Progress` when unset/);
  const at = TRELLO.indexOf("\n## Start\n");
  assert.ok(at > TRELLO.indexOf("4. **Move.**"), "the start section follows step 4");
  const start = TRELLO.slice(at);
  for (const s of [
    "Step 5 of `solve-milestone` follows this section and close-out step 9 follows steps 1 to 4",
    "finds the card by the presence rule and steps 1 and 2",
    "ticks nothing and posts no comment",
    "Trello: move skipped - list <inProgress> missing",
    "`Trello: move skipped - <error>`",
    "the `build` launch follows",
  ]) assert.ok(start.includes(s), s);
  const rows = start.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| The card is in"));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /^\| `<inProgress>` \| makes no call, because a rerun finds the card where the first run put it \|$/);
  assert.match(rows[1], /^\| `<inReview>` \| calls `<p>trelloWriteCard` `move` to `<inProgress>`/);
  assert.match(rows[2], /^\| the queue list or any other list \| calls `<p>trelloWriteCard` `move` to `<inProgress>`/);
  assert.deepEqual(callsOf(start), ["trelloWriteCard move", "trelloWriteCard move"]);
  assert.ok(!start.includes("mcp__trello__"));
});

test("driver.schema.json says the driver never creates the in-review list", () => {
  const schema = contract("driver.schema.json");
  const key = schema.keys["integrations.trello.lists.inReview"];
  assert.equal(key.meaning, "Name of the in-review list on the board, matched case-sensitively; the driver moves the card to it and never creates it.");
  assert.equal(key.default, "In Review");
});

const jqFound = spawnSync("jq", ["--version"], { encoding: "utf8" }).status === 0;

test("the milestone list is read by the milestone number, so an all-digit title is no issue number, and its jq drops pull requests", { skip: !jqFound && "jq is not installed" }, () => {
  assert.equal(spansOf(CLOSE).filter((s) => s === MILESTONE_LIST).length, 1);
  assert.ok(!spansOf(CLOSE).some((s) => s.startsWith("gh issue list --milestone")));
  const filter = /--jq '([^']+)'/.exec(MILESTONE_LIST)[1];
  const input = JSON.stringify([{ number: 4, state: "open" }, { number: 5, state: "closed", pull_request: {} }, { number: 6, state: "closed" }]);
  const out = spawnSync("jq", ["-c", filter], { input, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.split(/\r?\n/).filter(Boolean), ['{"number":4,"state":"OPEN"}', '{"number":6,"state":"CLOSED"}']);
});

test("a cross-repository pull request is never <pr>, and 250 commits are named on the board", () => {
  assert.match(CLOSE, /whose `isCrossRepository` is false, because a fork can use the same branch name/);
  assert.match(CLOSE, /returns at most 250 commits\. When it prints 250 objects, the board lists `Close-out: the pull request has 250 or more commits, so choice lines past them are not posted\.`/);
});

// ---- step 6, Hand checks

const HAND = stepText("Hand checks") ?? "";
const HAND_FIRST = HAND.slice(0, HAND.indexOf("\n\n"));

test("step 6 stands directly before the Close step with its own Rerun line, because a killed close-out must not leave every issue closed with no checks posted, and the milestone, Trello and run branch steps are 8, 9 and 10", () => {
  const numbered = [...CLOSE.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(numbered.slice(5), ["6 Hand checks", "7 Close", "8 Milestone", "9 Trello", "10 Run branch"]);
  assert.ok(CLOSE.indexOf(HAND) + HAND.length === CLOSE.indexOf(stepText("Close")));
  assert.match(HAND, /\n\s*Rerun: \S/);
  assert.equal(blocks(CLOSE).at(-1), stepText("Run branch"));
  assert.match(CLOSE, /so that a killed close-out leaves an open issue for `state` to find, because a run with every issue closed never comes back here/);
});

test("every sentence that names a close-out step number or the order of the steps names the hand checks step", () => {
  assert.match(CLOSE.split("\n")[2], /comments, labels, the coherence issue and the hand checks first, the closes next, the milestone next and the run branch last\./);
  assert.match(CLOSE, /Steps 2, 5, 6 and 7 post as follows\./);
  assert.ok(!CLOSE.includes("Steps 2, 5 and 6 post"));
  assert.ok(!CLOSE.includes("Steps 2, 5 and 7 post"));
  assert.ok(!CLOSE.includes("Steps 2 and 5 post"));
  assert.match(stepText("Trello"), /follow `trello\.md` with the list of step 8, the shipped issues and `<pr>`/);
  assert.match(TRELLO, /^Close-out step 9 and step 5 of `solve-milestone` read this file only when the profile's `integrations\.trello\.boardId` is set; with it unset nothing about Trello is read or printed\./m);
  assert.match(TRELLO, /the milestone list of step 8, `<number>` and `<pr>`/);
  assert.match(TRELLO, /Only when the list of step 8 holds at least one issue and none is `OPEN`/);
  assert.ok(!/Close-out step 8|list of step 7/.test(TRELLO));
  assert.ok(!/list of step 7/.test(CLOSE));
});

const LABEL_LIST = 'gh issue list --label "in progress" --state all --limit 1000 --json number --jq \'.[].number\'';
const LABEL_REMOVE = 'gh issue edit "<n>" --remove-label "in progress"';
const MERGE_SHA = 'gh pr view "<pr>" --json mergeCommit --jq .mergeCommit.oid';
const SHIPPED_POST = 'gh issue comment "<n>" --body-file "<run folder>/<name>.md"';
const EMPTY_RANGE_TEXT = "No pull request shipped this: its criteria were already met on the integration branch. The evidence is in the comment above.";

test("the Close step lists the in progress issues once, removes the label of each shipped issue of the run, names the shipping pull request on each open one and then closes it, so a hand-check-only issue with its trailer closes with the others, and the milestone closes when none is open", () => {
  const close = stepText("Close");
  assert.ok(close.startsWith("7. **Close.** Read the issues that carry the label `in progress` once, which prints nothing on a repo without it:"));
  assert.deepEqual(spansOf(close), [LABEL_LIST, LABEL_REMOVE, MERGE_SHA, SHIPPED_POST, 'gh issue close "<n>" --reason completed']);
  assert.match(close, /For each shipped issue of the run in that output, take the label off before its close, because the merge is the one proof that its work landed and no other step removes it:/);
  assert.match(close, /Then, for each shipped issue of the run that is still open in the state read in Source, name what shipped it and then close it\./);
  assert.match(close, /A failed list, remove or comment call follows the failed-call rule above, and the close line still runs, because neither a label nor a comment gates anything\./);
  assert.match(close, /Rerun: Source reads the state again, so a closed issue is skipped, an open one whose shipped comment is posted gets no second comment from the dedupe, and an open one is closed\./);
  assert.deepEqual(spansOf(CLOSE).filter((s) => s.includes("--remove-label")), [LABEL_REMOVE]);
  assert.ok(!CLOSE.replace(close, "").includes("in progress"), "the label is named in step 7 only");
  assert.match(stepText("Milestone"), /Close the milestone only when the list holds at least one issue and none has state `OPEN`:/);
  assert.match(CLOSE, /\^Issue: #\(\[1-9\]\[0-9\]\*\)\$/);
});

test("step 8 renames the milestone to the title of version.json after the close line, makes no call for an equal title and renames when the milestone stays open", () => {
  const step = stepText("Milestone");
  const spans = spansOf(step);
  const READ = 'gh api "repos/{owner}/{repo}/milestones/<number>" --jq .title';
  const RENAME = "gh api -X PATCH \"repos/{owner}/{repo}/milestones/<number>\" -f title='<new title>'";
  assert.deepEqual(spans, ['gh api -X PATCH "repos/{owner}/{repo}/milestones/<number>" -f state=closed', READ, RENAME]);
  assert.ok(step.indexOf("-f state=closed") < step.indexOf("-f title="), "the rename follows the close line");
  assert.match(step, /rename it to the version the run set, also when the milestone stays open, and only after the merge/);
  assert.match(step, /Read `<run folder>\/version\.json` with the Read tool\. A file that is missing, unreadable or without a `title` string renames nothing\./);
  assert.match(step, /When that title equals the `title` of the file, make no call\./);
  assert.match(step, /enters the command in single quotes with each `'` written `'\\''`/);
  assert.match(step, /A rerun after the rename names the milestone by its number or by its new title\./);
  assert.match(step, /\n\s*Rerun: the title is read again and an equal title makes no call\./);
  // No command renames before the merge: the title is written by this step only.
  assert.deepEqual(spansOf(CLOSE).filter((s) => s.includes("-f title=")), [RENAME]);
  assert.ok(!read("SKILL.md").includes("-f title="));
});

test("step 6 posts one comment per issue from the hand-check entries of finish.json, by the dedupe rule of Posting a comment", () => {
  const opener = contract("comments.json").openers.handChecks;
  assert.equal(opener, "## Hand checks");
  let at = -1;
  for (const clause of [
    "read `<run folder>/finish.json` with the Read tool",
    "Each entry of `findings` whose `severity` is `hand-check` and whose issue is a shipped issue of Source",
    "in the order of the file",
    "The issue of an entry is the `<n>` of the `issue-<n>.md` path in its `where`.",
    "A file that is missing, unreadable or without a `hand-check` entry posts no comment, and the step goes on to the comments below.",
    "Post one comment per issue with `<name>` `hand-checks-<n>`, because the dedupe compares the whole text and one comment per issue is the text a rerun builds again.",
    `Its first line is \`${opener}\``,
    "each later line holds the `text` of one entry, which quotes the criterion, in a code span by the cell rule of the `triage` skill, read with the Read tool.",
  ]) {
    const next = HAND_FIRST.indexOf(clause);
    assert.ok(next > at, clause);
    at = next;
  }
  assert.ok(!spansOf(HAND).some((s) => s.startsWith("gh issue comment")), "the post is the line of Posting a comment");
});

test("step 6 reads the comments of each shipped issue and keeps only a Hand checks comment of an account with write access", () => {
  for (const clause of [
    "read the comments of each shipped issue with the comments line and the permission line of Posting a comment",
    "keep each comment whose author has write access and whose first line, with its carriage return removed, equals `## Hand checks`",
    "A comment of an account without write access is never kept, because its text would reach the file the person reads.",
  ]) assert.ok(HAND.includes(clause), clause);
  assert.ok(HAND.indexOf("Post one comment per issue") < HAND.indexOf("read the comments of each shipped issue"), "the comment of the first part is read too");
});

test("step 6 writes the gathered file with the Write tool at the path of the run branch with each slash written as a dash, in the layout of the file", () => {
  for (const clause of [
    "With at least one kept comment, write with the Write tool `<root>/.milestone-config/.runtime/hand-checks/<run branch>.md`, with each `/` of `<run branch>` written `-`, after a Read of the file when it exists.",
    "It holds in order `# Hand checks: <title>`, a blank line, `Build to check: <integrationBranch> at <sha>`, and one section for each issue that has a kept comment, by ascending number.",
    "A section is `### #<n> <issue title>`, with the title read by the line below and folded to one line, then the kept comments of the issue, oldest first and joined by one blank line, in one fence of backticks one longer than the longest backtick run in them, at least three, with each carriage return removed.",
  ]) assert.ok(HAND.includes(clause), clause);
  const layout = ["`# Hand checks: <title>`", "`Build to check: <integrationBranch> at <sha>`", "`### #<n> <issue title>`"].map((s) => HAND.indexOf(s));
  assert.deepEqual([...layout].sort((a, b) => a - b), layout);
  assert.ok(layout.every((i) => i >= 0));
});

test("step 6 reads the sha from the merge commit of the pull request, or from the integration branch on an empty range, and the title with gh issue view", () => {
  const spans = spansOf(HAND);
  assert.deepEqual(spans, [
    'gh pr view "<pr>" --json mergeCommit --jq .mergeCommit.oid',
    'git -C "<root>" rev-parse "origin/<integrationBranch>"',
    'gh issue view "<n>" --json title --jq .title',
  ]);
  assert.match(HAND, /`<sha>` is the output of the first line below, and on an empty range, which has no `<pr>`, of the second:/);
});

test("on an empty range the sha line prints the tip of the integration branch", () => {
  const repo = newRepo();
  const sha = repo.git(["rev-parse", "origin/main"]).trim();
  const out = go(repo, 'git -C "<root>" rev-parse "origin/<integrationBranch>"');
  assert.equal(out.status, 0);
  assert.equal(out.stdout.trim(), sha);
});

test("with no kept comment step 6 writes no file, and the board prints no Hand checks line", () => {
  assert.match(HAND, /With no kept comment, write no file, and the board prints no Hand checks line\./);
});

test("step 6 files no issue, edits no label and writes only the comment of its first part, and a failed call or Write is run once more and listed", () => {
  for (const banned of ["gh issue create", "gh label create", "gh issue edit", "gh label edit", "gh issue close", "gh api -X", "--input"]) assert.ok(!HAND.includes(banned), banned);
  assert.match(HAND, /This step files no issue and creates and edits no label, and the comment of its first part is its only GitHub write\./);
  assert.match(HAND, /A call or a Write of this step that fails is run once more and then listed by the failed-call rule above, and the later steps still run\./);
  assert.match(HAND, /Rerun: the dedupe finds the posted comment and skips it, and the Write replaces the file with the same text\./);
});

// ---- step 7, the shipped comment

const CLOSE_STEP = stepText("Close") ?? "";

test("the Close step posts one shipped-<n> comment on each open shipped issue by the dedupe rule, before its close, and the close line keeps its bytes", () => {
  assert.ok(CLOSE_STEP.indexOf(MERGE_SHA) > 0 && CLOSE_STEP.indexOf(MERGE_SHA) < CLOSE_STEP.indexOf(SHIPPED_POST));
  assert.ok(CLOSE_STEP.indexOf(SHIPPED_POST) < CLOSE_STEP.indexOf('gh issue close "<n>" --reason completed'));
  for (const clause of [
    "name what shipped it and then close it.",
    "Write `<run folder>/shipped-<n>.md` with the Write tool.",
    "Post the file with `<name>` `shipped-<n>` by the rule of Posting a comment, before the close, because the issue page then names the pull request without the timeline:",
  ]) assert.ok(CLOSE_STEP.includes(clause), clause);
  assert.deepEqual(spansOf(CLOSE).filter((s) => s.startsWith("gh issue close ")), ['gh issue close "<n>" --reason completed']);
});

test("on a pull request the shipped comment is `Shipped in #<pr> (<merge sha>)`, with the sha kept only when it is 40 or 64 hex digits", () => {
  assert.match(CLOSE_STEP, /On a pull request it holds exactly `Shipped in #<pr> \(<merge sha>\)`, where `<merge sha>` is the output of the line above when it matches `\^\(\[0-9a-f\]\{40\}\|\[0-9a-f\]\{64\}\)\$`, and otherwise the text is `Shipped in #<pr>`/);
  const sha = /\^\(\[0-9a-f\]\{40\}\|\[0-9a-f\]\{64\}\)\$/;
  assert.ok(sha.test(CLOSE_STEP));
  const pattern = new RegExp("^([0-9a-f]{40}|[0-9a-f]{64})$");
  assert.ok(pattern.test("a".repeat(40)) && pattern.test("b".repeat(64)));
  assert.ok(!pattern.test("a".repeat(41)) && !pattern.test("not a sha"));
});

test("on an empty range the shipped comment is fixed text that says no pull request shipped the issue and names no commit sha, because the run branch is local and step 10 deletes it", () => {
  assert.ok(CLOSE_STEP.includes("On an empty range, which has no `<pr>`, it holds exactly `" + EMPTY_RANGE_TEXT + "`"));
  assert.match(CLOSE_STEP, /and without its last sentence when step 5 posted no evidence comment for that issue, because the board already lists `Close-out: #<n> has no evidence`\./);
  const paragraph = CLOSE_STEP.split("\n\n").find((p) => p.includes("On an empty range, which has no `<pr>`"));
  const empty = paragraph.slice(paragraph.indexOf("On an empty range"));
  assert.match(empty, /No commit sha is named on that path, because the run branch is local-only and step 10 deletes it/);
  assert.ok(!/<sha>|<merge sha>/.test(empty.slice(0, empty.indexOf("No commit sha is named"))), "no sha is read or written on the empty-range path");
});

test("the Close step treats an issue that GitHub closed at the merge through the pull request body as done: it still loses `in progress` and gets no comment and no close call", () => {
  const paragraph = CLOSE_STEP.split("\n\n").find((p) => p.includes("closed at the merge"));
  assert.ok(paragraph, "a paragraph names the issue that GitHub closed at the merge");
  for (const clause of [
    "An issue that GitHub closed at the merge, through the `Closes` line that `ready` wrote beside its `Issue: #<n>` line in the pull request body, has the state `CLOSED` in Source and is done",
    "it still loses `in progress` above, because the merge is the one proof that its work landed",
    "gets no `shipped-<n>` comment and no close call, because GitHub names the pull request in its Development panel already",
    "and is no failure",
    "GitHub acts on the line only when the integration branch is the default branch, so an open issue runs the comment and the close below",
  ]) assert.ok(paragraph.includes(clause), clause);
  assert.ok(CLOSE_STEP.indexOf(paragraph) > CLOSE_STEP.indexOf(LABEL_REMOVE) && CLOSE_STEP.indexOf(paragraph) < CLOSE_STEP.indexOf(MERGE_SHA), "it stands after the label removal and before the comment and the close");
  assert.match(CLOSE, /A shipped issue is a whole line of the pull request body or of a commit message that matches `\^Issue: #\(\[1-9\]\[0-9\]\*\)\$`, and nothing else names one/);
});

test("the shipped comment holds no closing keyword and solve-issue follows the same step, so a keyword never closes an issue outside the run", () => {
  assert.ok(!/\b(close[sd]?|fix(es|ed)?|resolve[sd]?) #/i.test(CLOSE_STEP));
  assert.match(CLOSE_STEP, /A `solve-issue` run does the same for its one issue\./);
  assert.match(read("../solve-issue/SKILL.md"), /Close-out step 1 reads its state with the `<issue>` line of `\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/solve-milestone\/references\/close-out\.md`/);
  assert.match(CLOSE, /An issue is closed only when it is in the milestone list or is `<issue>`\./);
});

test("the README names the shipped comment in step 15 and keeps the allow rule section as it was", () => {
  const readme = fs.readFileSync(path.join(PLUGIN, "README.md"), "utf8");
  assert.match(readme, /each shipped issue gets a `Shipped in #<pr>` comment, or a note that no pull request shipped it on an empty range, and is closed after it loses `in progress`/);
  assert.match(readme, /^Allow, Bash: `Bash\(gh pr merge \* --squash --delete-branch --match-head-commit \*\)`, `Bash\(gh issue close \*\)`$/m);
});
