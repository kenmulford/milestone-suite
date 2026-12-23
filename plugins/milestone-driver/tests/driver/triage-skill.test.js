"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../../scripts/frontmatter.js");
const { skillLines } = require("../../../../tests/helpers/skill-lines.js");
const { runWorkflow } = require("../../../../tests/helpers/workflow.js");

const PLUGIN = path.resolve(__dirname, "..", "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "triage", "SKILL.md");
const WORKFLOW = path.join(PLUGIN, "workflows", "triage-issues.js");
const COMMENTS = path.join(PLUGIN, "contracts", "comments.json");

// A sentence-by-sentence test leaves most single-sentence edits green, so the file is pinned whole.
// A change to the skill fails this test until the new digest is recorded here.
const SKILL_DIGEST =
  "c764eee85af42e678b2e39a218e394ae3d77ea8b9d52ad0a9aadc51cc32b5d07";

const skill = skillLines(SKILL_FILE);
const { only, spansOf, argvOf } = skill;
const text = skill.text();
const flat = text.replace(/\s+/g, " ");
const lines = text.split("\n");

const has = (sentence) =>
  assert.ok(
    flat.includes(sentence.replace(/\s+/g, " ")),
    `the skill lacks: ${sentence}`,
  );

function section(name) {
  const start = lines.findIndex((l) => l === `## ${name}`);
  assert.notEqual(start, -1, `section ${name}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

const VALUES = { title: "Rewrite: Driver!", n: "113", root: "/work/repo" };
// The skill line holds ${CLAUDE_PLUGIN_ROOT}/scripts/..., so the substituted path keeps a forward slash after the root on Windows too.
const ENGINE = `${PLUGIN}/scripts/engine.js`;
const CONFIG = `${PLUGIN}/scripts/read-config.js`;

const L = {
  root: () => only((s) => s.startsWith("git rev-parse"), "root"),
  stateM: () =>
    only((s) => s.includes(" state ") && s.includes("--milestone"), "state m"),
  stateI: () =>
    only((s) => s.includes(" state ") && s.includes("--issue"), "state i"),
  briefM: () =>
    only((s) => s.includes(" brief ") && s.includes("--milestone"), "brief m"),
  briefI: () =>
    only((s) => s.includes(" brief ") && s.includes("--issue"), "brief i"),
  config: () => only((s) => s.includes("read-config.js"), "config"),
  comment: () => only((s) => s.startsWith("gh issue comment"), "comment"),
};

test("the frontmatter names the skill, leaves it model-invocable and names the command", () => {
  const { data, errors } = parseFrontmatter(fs.readFileSync(SKILL_FILE, "utf8"));
  assert.deepEqual(errors, []);
  assert.equal(data.name, "triage");
  assert.equal("disable-model-invocation" in data, false);
  assert.ok(
    data.description.includes("/milestone-driver:triage <milestone or issue>"),
  );
});

test("the file is under 500 lines and its first two sections are the loop and the stop rules", () => {
  assert.ok(lines.length < 500, `${lines.length} lines`);
  const headings = lines.filter((l) => l.startsWith("## "));
  assert.deepEqual(headings.slice(0, 2), ["## Loop", "## Stop rules"]);
});

test("the loop has its eleven steps in the order of the run table", () => {
  assert.deepEqual(
    skill.loopSteps().map(([, name]) => name),
    [
      "Argument",
      "Root",
      "State",
      "Profile",
      "First brief",
      "First triage",
      "First comments",
      "Remediate",
      "Second triage",
      "Closing brief",
      "Board",
    ],
  );
  has(
    "Post one comment for each first result that holds at least one blocker, by the comment and repeat rules below, before any remediation, because remediation reads the recorded findings.",
  );
});

test("no announcement, question tool, task list or capital-letter emphasis appears", () => {
  for (const word of ["TodoWrite", "AskUserQuestion", "PushNotification"]) {
    assert.equal(text.includes(word), false, word);
  }
  assert.deepEqual(
    text.match(/\b(?:NEVER|ALWAYS|MUST|IMPORTANT|CRITICAL|NOT|ONLY)\b/g),
    null,
  );
  assert.equal(text.includes(String.fromCharCode(0x2014)), false);
  has("Nothing asks a question and nothing waits for an answer.");
});

test("the outside question and its default appear with their exact bytes", () => {
  const spans = spansOf(text);
  assert.ok(
    spans.includes(
      "Opened by <login>, who has no write access. Build it as written?",
    ),
  );
  assert.ok(
    spans.includes(
      "it stays parked until an account with write access edits it or comments",
    ),
  );
  has("it is never remediated, and it parks with this question and this default even when its triage is clean");
});

test("the file names brief --milestone and brief --issue and never brief --run", () => {
  assert.ok(text.includes("brief --milestone"));
  assert.ok(text.includes("brief --issue"));
  assert.equal(text.includes("brief --run"), false);
});

test("the state and brief lines parse into argv with the fixed flags and no --lock", () => {
  const repo = ["--repo", VALUES.root];
  assert.deepEqual(argvOf(L.stateM(), VALUES), [
    "node", ENGINE, "state", "--start", "--milestone", VALUES.title, ...repo,
  ]);
  assert.deepEqual(argvOf(L.stateI(), VALUES), [
    "node", ENGINE, "state", "--start", "--issue", VALUES.n, ...repo,
  ]);
  assert.deepEqual(argvOf(L.briefM(), VALUES), [
    "node", ENGINE, "brief", "--milestone", VALUES.title, ...repo,
  ]);
  assert.deepEqual(argvOf(L.briefI(), VALUES), [
    "node", ENGINE, "brief", "--issue", VALUES.n, ...repo,
  ]);
  assert.deepEqual(argvOf(L.config(), VALUES), ["node", CONFIG, ...repo]);
  assert.deepEqual(argvOf(L.root(), VALUES), ["git", "rev-parse", "--show-toplevel"]);
  assert.equal(spansOf(text).some((s) => s.includes("--lock")), false);
  has("It runs without `--lock`, because a standalone triage holds no run lock.");
  has("the skill ignores the `step`, `runBranch` and `runFolder` in it");
});

test("the comment line is gh issue comment with a body file, and no other command exists", () => {
  assert.deepEqual(argvOf(L.comment(), { ...VALUES, file: "/work/repo/run/comment-113-1.md" }), [
    "gh", "issue", "comment", "113", "--body-file", "/work/repo/run/comment-113-1.md",
  ]);
  const commands = spansOf(text).filter((s) => /^(node|git|gh) /.test(s));
  assert.equal(commands.length, 7);
  has("No body text ever enters a command line.");
  has("A command line holds only the placeholders shown, in the double quotes shown.");
});

test("the milestone title is refused for the characters a command line cannot carry", () => {
  has(
    "A title that holds a double quote, a backtick, `$`, a backslash or a line break stops the run with the title line of the stop rules, because the title stands inside the double quotes of a command line.",
  );
  has("No argument stops the run with the usage line.");
});

test("a failed command prints its line and stops before any launch", () => {
  has(
    "A call of `engine.js` or `read-config.js` that exits 1 or 2 prints one JSON object on stdout whose `stop` or `error` holds the line, and exit 3 prints the line on stderr and no JSON.",
  );
  has("stop before any workflow launch");
  has("A later `brief` that prints `stop` is printed the same way, and the run ends there.");
  has("With no open issue in `issues`, print the nothing-to-triage line of the board and end");
});

test("the cell rule keeps a finding inside its table cell", () => {
  has("Replace each run of line breaks and other control characters with one space and trim the text.");
  has("Replace each pipe with a backslash and a pipe.");
  has("A text that holds 80 or more backticks in a row is replaced by");
  has(
    "whose delimiter is a backtick run one longer than the longest backtick run in the text, with one space inside each end and the text unchanged",
  );
  has("The body is the opener alone on the first line, one blank line, the header row, the separator row, then the rows, and no other line");
});

test("the repeat rule reads the newest comment from the issue file and only compares it", () => {
  has(
    "The newest comment is the text after the last line of the form `### <login> <timestamp>` in the `issue-<n>.md` file that the latest brief wrote, whose path is the entry of `files` that ends in `issue-<n>.md`.",
  );
  has("use it only for this comparison");
  has("A rerun with the same opener and text therefore posts nothing.");
  has("A call that exits non-zero is run once more.");
  has("the board names the issue and the comment");
  has("The skill reads no issue or comment text from GitHub for an agent prompt.");
});

test("the launch rows pass the counts the workflow expects", () => {
  has("because a null is not a result and is repeated once");
  has("The skill never passes a `triageCounts` value above 1 and never calls a third launch over one issue");
  const rows = section("Launch table");
  assert.ok(rows.includes("| First |"));
  assert.ok(/\| First \|[^\n]*\| `\{\}` \| `\[\]` \|/.test(rows));
  assert.ok(/\| Second \|[^\n]*`\{"<n>": 1\}`[^\n]*non-empty `resolutions`/.test(rows));
  assert.ok(/\| Repeat \|[^\n]*the value of the launch it repeats/.test(rows));
});

const SAMPLE = {
  issues: [{ number: 5, labels: ["logic"] }],
  triageCounts: { 5: 1 },
  resolverDone: [],
  runFolder: "/repo/.milestone-config/.runtime/driver/triage-6",
  domainSkills: ["stack:one"],
  nonNegotiables: ["Node 22 only"],
  projectPaths: [".project/conventions.md"],
};
const finding = { type: "not-buildable", description: "a gap", toClear: "decide" };
const reply = (blockers) => ({ blockers, dependsOn: [], risk: "light" });
const responder = (blockers, resolutions) => async (prompt, opts) =>
  opts.agentType === "milestone-driver:blocker-resolver"
    ? { resolutions }
    : reply(blockers);

function skillArgNames() {
  return [...section("Launch table").matchAll(/^- `(\w+)`$/gm)].map((m) => m[1]);
}

test("the workflow args the skill names are exactly the fields triage-issues checks", async () => {
  const names = skillArgNames();
  const header = fs.readFileSync(WORKFLOW, "utf8").split("\n").slice(0, 12);
  const checked = header
    .map((l) => /^\/\/ {3}(\w+) /.exec(l))
    .filter(Boolean)
    .map((m) => m[1]);
  assert.deepEqual([...names].sort(), [...checked].sort());

  const args = Object.fromEntries(names.map((n) => [n, SAMPLE[n]]));
  assert.ok(names.every((n) => n in SAMPLE));
  const ok = await runWorkflow(WORKFLOW, { args, agent: responder([], []) });
  assert.equal(ok.result.error, undefined);
  assert.equal(ok.result.results.length, 1);

  for (const name of names) {
    const { [name]: _dropped, ...rest } = args;
    const bad = await runWorkflow(WORKFLOW, { args: rest, agent: responder([], []) });
    assert.match(String(bad.result.error), new RegExp(name), name);
    assert.equal(bad.calls.filter((c) => c.fn === "agent").length, 0);
  }
});

test("the row fields and statuses the skill names are the ones the workflow returns", async () => {
  const sentence = /Each row holds ([^.]*)\./.exec(flat);
  assert.ok(sentence, "the row sentence");
  const fields = [...sentence[1].matchAll(/`(\w+)`/g)].map((m) => m[1]);
  const blocked = await runWorkflow(WORKFLOW, {
    args: { ...SAMPLE, triageCounts: {} },
    agent: responder([finding], [
      { gap: "a gap", verdict: "question", evidence: "", edit: "", question: "q?", default: "d" },
    ]),
  });
  const row = blocked.result.results[0];
  assert.deepEqual(Object.keys(row).sort(), [...fields].sort());
  assert.equal(row.status, "blocked");

  const none = await runWorkflow(WORKFLOW, { args: { ...SAMPLE, triageCounts: {} } });
  assert.equal(none.result.results[0].status, "null");
  const skipped = await runWorkflow(WORKFLOW, {
    args: { ...SAMPLE, triageCounts: { 5: 2 } },
    agent: responder([], []),
  });
  assert.equal(skipped.result.results[0].status, "skipped");
  const clean = await runWorkflow(WORKFLOW, { args: SAMPLE, agent: responder([], []) });
  assert.equal(clean.result.results[0].status, "clean");
  for (const status of ["clean", "blocked", "null", "skipped"]) {
    assert.ok(flat.includes(`\`${status}\``), status);
  }
});

test("a second launch with the skill's counts runs one triage and no second resolver", async () => {
  const agent = responder([finding], [
    { gap: "a gap", verdict: "question", evidence: "", edit: "", question: "q?", default: "d" },
  ]);
  const second = await runWorkflow(WORKFLOW, {
    args: { ...SAMPLE, triageCounts: { 5: 1 }, resolverDone: [5] },
    agent,
  });
  const types = second.calls.filter((c) => c.fn === "agent").map((c) => c[1]?.agentType ?? c.args[1].agentType);
  assert.deepEqual(types, ["milestone-driver:triage-reviewer"]);
  const row = second.result.results[0];
  assert.equal(row.status, "blocked");
  assert.deepEqual(row.resolutions, []);
});

test("the results rules define a surviving blocker from the row", () => {
  has(
    "A blocker of a row survives unless the row's `resolutions` holds an entry whose `gap` equals the blocker's `description`, whose `verdict` is `resolved` and whose `evidence` is not empty.",
  );
  has("a row whose `resolutions` is empty because the resolver failed keeps every blocker");
  has("A row with status `blocked` and no surviving blocker is not blocked any more");
  has("With no `question` entry, each surviving blocker of the row the issue parks on is one line with its `toClear` as the question");
  has("A mixed result gets the Triage comment only. One comment is posted per result.");
});

test("the board states end at clean, and the skill names no advisory", () => {
  has(
    "The state of an issue on the board is the first that applies: held, outside, not triaged, parked, clean. `clean` is no surviving blocker.",
  );
  assert.equal(/advisor/i.test(text), false);
});

test("remediation, the feeder and the second triage follow the order of the run table", () => {
  has("call the Skill tool with the skill `milestone-feeder:remediate` and the issue number as its argument");
  has("An unknown-skill error means the feeder is absent: print the feeder line of the board, make no further call, and every issue not yet remediated parks on its first result.");
  has("parks that issue on its first result with no second triage");
  has("An issue whose second row is still `null` parks on its first result");
  has("An issue in its `changed` that this run did not remediate is held");
  has("This brief lists the remediated issues as changed, and those are not held.");
  has("An issue in its `changed` is held, even when it is blocked, clean or outside, and is neither remediated nor parked");
  has("an issue that is new in a later brief is not triaged in this run");
  has("is named on the board as closed during the run");
});

test("the domain skills are expanded from the session's skill list", () => {
  has("An entry ending in `:*` names every skill of that list that starts with the text before the `*`.");
  has("A name the list does not hold is passed to no agent, and the board names it.");
});

test("the skill holds no copy of an opener or a table header", () => {
  const { openers, tableHeaders } = JSON.parse(fs.readFileSync(COMMENTS, "utf8"));
  for (const opener of Object.values(openers)) {
    assert.equal(text.includes(opener), false, opener);
    assert.equal(text.includes(opener.trim()), false, opener);
  }
  for (const cells of Object.values(tableHeaders)) {
    assert.equal(text.includes(cells.join(" | ")), false, cells.join(" | "));
    for (const cell of cells) {
      assert.equal(
        new RegExp(`\\|\\s*${cell.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\s*\\|`).test(text),
        false,
        cell,
      );
    }
  }
  has("Write each byte of them as the file holds it");
});

test("only park lines and stop lines carry the red marker", () => {
  const marked = lines.filter((l) => l.includes("\u{1F534}"));
  assert.deepEqual(
    marked.map((l) => l.trim()),
    [
      "`\u{1F534} <line>`",
      "`\u{1F534} Usage: /milestone-driver:triage <milestone or issue>`",
      "`\u{1F534} The milestone title holds a double quote, a backtick, a dollar sign, a backslash or a line break, so it cannot stand in a command line.`",
      "`\u{1F534} triage-issues refused its arguments: <error>`",
      "`\u{1F534} triage-issues did not run: <reason>`",
      "`\u{1F534} #<n> parked: <question> Default: <default>`",
    ],
  );
  const park = marked[marked.length - 1];
  assert.ok(lines.indexOf(park) > lines.indexOf("## Board"));
  for (const l of marked) assert.ok(spansOf(l).length === 1, l);
  has("A line that waits on a human starts with the red marker and nothing else does.");
  has("posts no parked or blocked comment");
});

test("a mixed result keeps the resolver's edits in the Triage comment", () => {
  has(
    "A result with a surviving blocker gets the Triage comment, with one row for every blocker of the result, in row order, because remediation and the build read the Triage comment and a mixed result must keep the edits the resolver found.",
  );
  has(
    "A Triage row of an answered blocker holds its `type`, its `description`, the `evidence` of its entry and the `edit` of its entry.",
  );
  has("A Triage row of a surviving blocker holds its `type`, its `description`, the text `cited in the second cell` and its `toClear`");
});

test("the park questions are those the remediation did not answer", () => {
  has(
    "Each `question` entry of it whose `gap` equals the `description` of a surviving blocker of the row the issue parks on is one line with its `question` and its `default`. When no entry matches, each `question` entry of it is one line, because the second triage words the same gap in its own way.",
  );
  has("With no `question` entry, each surviving blocker of the row the issue parks on is one line with its `toClear` as the question");
});

test("a run-folder file has one sentence for both its uses, and no step relies on the working directory", () => {
  has(
    "A file under the run folder is read only for the repeat rule, where what it says is only compared, and for the Read before a comment file is overwritten, where what it says is not used.",
  );
  assert.equal(
    flat.includes("what it says is only compared. A file"),
    false,
  );
  has(
    "No step changes directory, because `gh` finds the repository from any folder of the checkout and every other line names `<root>`.",
  );
  assert.equal(flat.includes("which the session holds already"), false);
});

test("the file is the text whose digest is recorded", () => {
  const got = crypto
    .createHash("sha256")
    .update(fs.readFileSync(SKILL_FILE, "utf8").replaceAll("\r\n", "\n"))
    .digest("hex");
  assert.equal(
    got,
    SKILL_DIGEST,
    `skills/triage/SKILL.md changed. Read the diff of the file, decide that each changed sentence is meant, then record the new digest in SKILL_DIGEST: ${got}`,
  );
});

test("the skills folder holds this one file", () => {
  assert.deepEqual(fs.readdirSync(path.join(PLUGIN, "skills", "triage")), ["SKILL.md"]);
});
