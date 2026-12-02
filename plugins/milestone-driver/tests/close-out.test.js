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
const CLOSE = read("close-out.md");
const TRELLO = read("trello.md");
const newRepo = repoPool();
const MILESTONE_LIST = 'gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=all&per_page=100" --paginate --jq \'.[] | select(has("pull_request") | not) | {number, state: (.state | ascii_upcase)}\'';

// A sentence-by-sentence test leaves most single-sentence edits green, so each file is pinned whole.
// A change to one of these files fails its test until the new digest is recorded here.
const DIGESTS = {
  "close-out.md": "729ab7e26ea30ca08af412e56c3642f6c7316ccf1fe7f21298468793e2911f9b",
  "trello.md": "95f13045907cbfcf0507bc1b172ba7a2d53648065fa6c59caffd646c56a3cfa5",
};

for (const [rel, want] of Object.entries(DIGESTS)) {
  test(`${rel} is the text whose digest is recorded`, () => {
    const got = crypto.createHash("sha256").update(read(rel)).digest("hex");
    assert.equal(got, want, `${rel} changed. Read the diff, decide that each changed sentence is meant, then record ${got}`);
  });
}

const steps = (text) => [...text.matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)].map((m) => m[2]);
const blocks = (text) => text.split(/^(?=\d+\. \*\*)/m).filter((b) => /^\d+\. \*\*/.test(b));
const stepText = (name) => blocks(CLOSE).find((b) => b.startsWith(`${/^\d+/.exec(b)[0]}. **${name}.**`));
const lineCount = (text) => text.replace(/\n+$/, "").split("\n").length;

test("close-out.md runs the Decision Log, the label, the coherence issue, the evidence, the closes, the milestone, Trello and the run branch in this order", () => {
  assert.deepEqual(steps(CLOSE), ["Source", "Decision Log", "Judgment call label", "Coherence finding", "Evidence", "Close", "Milestone", "Trello", "Run branch"]);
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

const PLACEHOLDERS = ["root", "run folder", "run branch", "integrationBranch", "pr", "number", "issue", "title", "n", "k", "sha", "login", "name"];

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
  assert.equal(comments.length, 1);
  assert.match(comments[0], /--body-file "<run folder>\/<name>\.md"$/);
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

test("the dedupe reads the newest comment of an account with write access and compares the whole text", () => {
  const spans = spansOf(CLOSE);
  assert.ok(spans.includes(`gh api "repos/{owner}/{repo}/issues/<n>/comments?per_page=100" --paginate --jq '.[] | {login: .user.login, body, created_at}'`));
  assert.ok(spans.includes('gh api "repos/{owner}/{repo}/collaborators/<login>/permission" --jq .permission'));
  assert.match(CLOSE, /first comment from the newest whose author's permission prints `admin` or `write`/);
  assert.match(CLOSE, /equals the file text exactly/);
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

test("the Trello reference calls only the six tools the issue names and creates nothing", () => {
  const used = new Set([...TRELLO.matchAll(/mcp__trello__[a-z_]+/g)].map((m) => m[0]));
  assert.deepEqual([...used].sort(), [
    "mcp__trello__add_comment",
    "mcp__trello__get_cards_by_list_id",
    "mcp__trello__get_checklist_items",
    "mcp__trello__get_lists",
    "mcp__trello__move_card",
    "mcp__trello__update_checklist_item",
  ]);
  assert.match(TRELLO, /creates no card, list, checklist or item/);
});

test("the Trello reference is read only with a boardId, takes the back-link only in the exact form and from the board, and never moves a card twice", () => {
  const trello = contract("trello.json");
  assert.match(TRELLO, /with it unset nothing about Trello is read or printed/);
  assert.ok(TRELLO.includes(`\`${trello.backLink}\``));
  assert.ok(TRELLO.includes(`\`${trello.checklistName}\``));
  assert.match(TRELLO, /whole line/);
  assert.match(TRELLO, /exactly one/);
  assert.match(TRELLO, /whose `shortLink` equals/);
  assert.match(TRELLO, /case-sensitive/);
  assert.match(TRELLO, /text starts with `#<n> - `/);
  assert.match(TRELLO, /`complete: true`/);
  assert.match(TRELLO, /`Shipped in <pr url>: #<n>, #<n>`/);
  assert.match(TRELLO, /`Shipped with no change: #<n>, #<n>`/);
  assert.match(TRELLO, /already in that list is not moved/);
  assert.ok(TRELLO.includes("`Trello: <operation> skipped - <error>`"));
  assert.match(TRELLO, /`In Review` when unset/);
  assert.match(stepText("Trello"), /`trello\.md`/);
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
