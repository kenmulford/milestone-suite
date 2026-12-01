"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { repoPool, commitFile } = require("../../../tests/helpers/repo.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { spansOf } = require("../../../tests/helpers/skill-lines.js");
const { parse, render } = require("../contracts/md-epic-order.js");
const { ProbeError } = require("../scripts/engine/state.js");

// A child git of the engine holds no variable of the session that runs the tests.
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const PLUGIN = path.resolve(__dirname, "..");
const ENGINE = path.join(PLUGIN, "scripts", "engine.js");
const EPIC = path.join(PLUGIN, "scripts", "engine", "epic.js");
const epic = () => require(EPIC);
const RED = "\u{1F534}";
const read = (file) => fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const newRepo = repoPool();
const mkStub = stubPool();
const temp = tempPool();

// ---- the 20 carried rows

const CARRIED = path.join(PLUGIN, "tests", "data", "parse-md-epic-order.cases.tsv");
const CHANGED = ["happy_path", "blank_line_tolerance", "number_zero_valid", "title_embeds_lone_cr", "empty_block", "empty_block_blanks_only"];

// Each two-character `\n` and `\r` of the body column is a line feed and a carriage return. The old outcome is the exit status and the `number` lines of the stdout column, whose own line ends and tabs are written as two characters.
function carriedRows() {
  return read(CARRIED)
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#"))
    .map((line) => {
      const [name, body, stdout, , exit] = line.split("\t");
      return {
        name,
        body: body.replaceAll("\\n", "\n").replaceAll("\\r", "\r"),
        oldExit: Number(exit),
        oldNumbers: stdout.split("\\n").filter((l) => l.startsWith("number\\t")).map((l) => Number(l.slice("number\\t".length))),
      };
    });
}

function outcome(body) {
  try {
    return { exit: 0, numbers: parse(body) };
  } catch {
    return { exit: 1, numbers: [] };
  }
}

test("the 20 carried rows keep the old outcome on 14 and fail on the six whose expectation changed", () => {
  const rows = carriedRows();
  assert.equal(rows.length, 20);
  assert.deepEqual(CHANGED.filter((name) => !rows.some((r) => r.name === name)), []);
  for (const row of rows) {
    const now = outcome(row.body);
    if (CHANGED.includes(row.name)) {
      assert.equal(row.oldExit, 0, `${row.name} passed in the old parser`);
      assert.equal(now.exit, 1, `${row.name} is a failure now`);
    } else {
      assert.deepEqual(now, { exit: row.oldExit, numbers: row.oldNumbers }, row.name);
    }
  }
  assert.equal(rows.filter((r) => !CHANGED.includes(r.name)).length, 14);
});

test("parse of a rendered list returns the same list", () => {
  assert.deepEqual(parse(render([25, 26, 31])), [25, 26, 31]);
});

test("parse refuses a repeated number, so a list holds each milestone once", () => {
  assert.throws(() => parse(render([25, 26]).replace("number: 26", "number: 25")), /repeated number 25/);
});

// ---- engine.js epic, in process

const view = (body, labels = ["md-epic"]) => ({ body, labels: labels.map((name) => ({ name })) });
const BLOCK = (...lines) => `Intro text.\n\n\`\`\`md-epic-order\n${lines.join("\n")}\n\`\`\`\n`;
const RT = path.join(path.sep, "runtime", "driver");
const FILE = path.join(RT, "epic-40.md");

// The fake answers as ghJson does: a value that fails the check is a failed probe.
function fakeGh(answer) {
  const calls = [];
  const gh = (args, check, probe) => {
    calls.push(args);
    if (answer instanceof Error) throw answer;
    if (!check(answer)) throw new ProbeError(probe, "the output is not the expected shape");
    return answer;
  };
  return { gh, calls };
}
const run = (answer, args = ["40"], deps = {}) => {
  const fake = fakeGh(answer);
  const out = epic().run({ _: args, repo: "/repo" }, { gh: fake.gh, runtimeDir: () => RT, ...deps });
  return { out, calls: fake.calls };
};

test("a block that lists 25, 26 and 31 prints the numbers in order and the comment file, and the read is one gh issue view of body and labels", () => {
  const { out, calls } = run(view(BLOCK("number: 25", "number: 26", "number: 31")));
  assert.deepEqual(out, { numbers: [25, 26, 31], file: FILE });
  assert.deepEqual(calls, [["issue", "view", "40", "--json", "body,labels"]]);
});

test("the body reaches parse unchanged, line ends, control characters and outer white space included", () => {
  const body = `\n \t a\u{2028}b\r\n\`\`\`md-epic-order\r\nnumber: 7\r\n\`\`\`\r\n\u0007 tail \r\n\n `;
  const seen = [];
  const { out } = run(view(body), ["40"], { parse: (text) => (seen.push(text), [7]) });
  assert.deepEqual(seen, [body]);
  assert.deepEqual(out, { numbers: [7], file: FILE });
});

const REJECTED = {
  "a title line": [BLOCK("number: 1", "title: Contacts"), /title: Contacts/],
  "an empty block": [BLOCK(), /empty md-epic-order block/],
  "an unterminated fence": ["```md-epic-order\nnumber: 1\n", /unterminated md-epic-order fence/],
  "no block": ["Just prose.\n", /no md-epic-order block found/],
  "a repeated number": [BLOCK("number: 5", "number: 5"), /repeated number 5/],
};
for (const [name, [body, cause]] of Object.entries(REJECTED)) {
  test(`${name} prints a park with the first line of the message as the cause, and the comment file`, () => {
    const { out } = run(view(body));
    assert.deepEqual(Object.keys(out), ["park", "file"]);
    assert.match(out.park, cause);
    assert.equal(out.file, FILE);
  });
}

test("a parse that throws parks, with the first line of its message folded to one line", () => {
  const { out } = run(view("x"), ["40"], { parse: () => { throw new Error("bad\u0007one\r\nsecond\u{2028}here"); } });
  assert.deepEqual(out, { park: "bad one", file: FILE });
  const odd = run(view("x"), ["40"], { parse: () => { throw "plain text"; } }).out;
  assert.deepEqual(odd, { park: "plain text", file: FILE });
});

test("a cause is one line of at most 300 code points with no control character or line separator", () => {
  const { out } = run(view(`\`\`\`md-epic-order\nnumber: \u{2028}\u0007\r${"x".repeat(900)}\n\`\`\``));
  assert.ok(typeof out.park === "string" && out.park.length > 0);
  assert.ok([...out.park].length <= 300, String([...out.park].length));
  assert.ok(!/[\p{Cc}\u{2028}\u{2029}]/u.test(out.park), JSON.stringify(out.park));
  const long = run(view("x"), ["40"], { parse: () => { throw new Error(`🔴${"é".repeat(900)}`); } }).out;
  assert.equal([...long.park].length, 300);
});

test("a number 0 or a repeated number from a parser parks and is never a milestone to drive", () => {
  assert.deepEqual(run(view("x"), ["40"], { parse: () => [25, 0] }).out, { park: "milestone 0 does not exist", file: FILE });
  assert.deepEqual(run(view("x"), ["40"], { parse: () => [25, 26, 25] }).out, { park: "repeated number 25", file: FILE });
  assert.deepEqual(run(view(BLOCK("number: 0"))).out, { park: "milestone 0 does not exist", file: FILE });
});

test("a parser result that is not a list of integers is a stop, never a list", () => {
  for (const bad of [null, "25", [], [1.5], [-3], [Number.MAX_SAFE_INTEGER + 1], ["7"]]) {
    const { out } = run(view("x"), ["40"], { parse: () => bad });
    assert.deepEqual(Object.keys(out), ["stop"], JSON.stringify(bad));
  }
});

test("a body that is null, missing or not a string is a failed read, and parse is never called", () => {
  for (const body of [null, undefined, 7, ["x"], { a: 1 }]) {
    let called = false;
    const { out } = run({ body, labels: [{ name: "md-epic" }] }, ["40"], { parse: () => ((called = true), [1]) });
    assert.deepEqual(Object.keys(out), ["stop"], String(body));
    assert.match(out.stop, /not the expected shape/);
    assert.equal(called, false);
  }
  for (const answer of [null, [], "text", { body: "x" }, { body: "x", labels: [{}] }, { body: "x", labels: "md-epic" }]) {
    assert.deepEqual(Object.keys(run(answer).out), ["stop"], JSON.stringify(answer));
  }
});

test("a failed read is a stop with the one line of the failure, and any other error is not caught here", () => {
  const { out } = run(new ProbeError("gh issue view 40", "gh: boom\nsecond"));
  assert.deepEqual(out, { stop: "gh issue view 40: gh: boom second" });
  assert.throws(() => run(new TypeError("other")), /other/);
});

test("the label test is exact: a body without md-epic is never parsed, and no runtime folder is made for it", () => {
  for (const labels of [[], ["MD-EPIC"], ["md-epic "], ["md_epic"], ["epic"], ["md-epic-order"], ["xmd-epic"]]) {
    let called = false;
    let made = false;
    const deps = { parse: () => ((called = true), [1]), runtimeDir: () => ((made = true), RT) };
    const { out } = run(view(BLOCK("number: 1"), labels), ["40"], deps);
    assert.deepEqual(out, { stop: "#40 has no md-epic label" }, JSON.stringify(labels));
    assert.equal(called, false);
    assert.equal(made, false);
  }
  assert.deepEqual(run(view(BLOCK("number: 1"), ["bug", "md-epic"])).out, { numbers: [1], file: FILE });
});

test("a runtime folder that runtimeDir refuses is a stop with its error folded to one line, for a list and for a rejected block", () => {
  const refuse = { runtimeDir: () => { throw new Error("/x/.runtime must be a real folder, not a link or a file\nsecond"); } };
  for (const body of [BLOCK("number: 1"), "no block here"]) {
    const { out } = run(view(body), ["40"], refuse);
    assert.deepEqual(out, { stop: "/x/.runtime must be a real folder, not a link or a file second" });
  }
});

test("an issue number that is not a positive safe integer without a leading zero, a missing one, an extra argument and an unknown flag are usage errors with no gh call", () => {
  const bad = [[], ["0"], ["01"], ["-1"], ["+1"], ["abc"], ["1.5"], ["1e3"], [" 1"], ["1 "], ["9007199254740993"], [""], ["1; rm"], ["40", "41"]];
  for (const args of bad) {
    const { out, calls } = run(view(BLOCK("number: 1")), args);
    assert.deepEqual(Object.keys(out), ["error"], JSON.stringify(args));
    assert.deepEqual(calls, []);
  }
  const flag = fakeGh(view(BLOCK("number: 1")));
  assert.match(epic().run({ _: ["40"], repo: "/repo", zzz: true }, { gh: flag.gh }).error, /unknown flag --zzz/);
  assert.match(epic().run({ _: ["40"] }, { gh: flag.gh }).error, /--repo <dir> is required/);
  assert.deepEqual(flag.calls, []);
  assert.deepEqual(epic().BOOLEAN, []);
});

// ---- engine.js epic, in its own process against a stub gh

const row = (view40, status = 0, stderr = "") => ({ match: ["issue", "view", "40", "--json", "body,labels"], stdout: typeof view40 === "string" ? view40 : JSON.stringify(view40), status, stderr });
function engine(rows, args = ["epic", "40"], prep = () => {}) {
  const repo = newRepo();
  prep(repo);
  const stub = mkStub(rows);
  const out = stub.run(process.execPath, [ENGINE, ...args, "--repo", repo.root], { cwd: repo.root });
  return { out, stub, repo };
}
const POSIX = { skip: skip || (process.platform === "win32" && "needs a POSIX shell or a link") };
const fileOf = (repo) => path.join(fs.realpathSync(repo.root), ".milestone-config", ".runtime", "driver", "epic-40.md");

test("engine.js epic prints one JSON line with the list, the file and exit 0, and gh sees one issue view and nothing else", POSIX, () => {
  const { out, stub, repo } = engine([row(view(BLOCK("number: 25", "number: 26", "number: 31")))]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, `${JSON.stringify({ numbers: [25, 26, 31], file: fileOf(repo) })}\n`);
  assert.deepEqual(stub.argv(), [["issue", "view", "40", "--json", "body,labels"]]);
});

test("engine.js epic prints a park and the file with exit 0 for each rejected form", POSIX, () => {
  for (const [name, [body]] of Object.entries(REJECTED)) {
    const { out, repo } = engine([row(view(body))]);
    assert.equal(out.status, 0, `${name}: ${out.stderr}`);
    const line = JSON.parse(out.stdout);
    assert.deepEqual(Object.keys(line), ["park", "file"], name);
    assert.equal(line.file, fileOf(repo), name);
    assert.equal(out.stdout.split("\n").length, 2, `${name} prints one line`);
  }
});

test("engine.js epic makes the runtime folder with the .gitignore that runtimeDir writes", POSIX, () => {
  const { out, repo } = engine([row(view(BLOCK("number: 1")))]);
  assert.equal(out.status, 0, out.stderr);
  const runtime = path.join(fs.realpathSync(repo.root), ".milestone-config", ".runtime");
  assert.ok(fs.statSync(path.join(runtime, "driver")).isDirectory());
  assert.equal(fs.readFileSync(path.join(runtime, ".gitignore"), "utf8"), "*\n");
});

test("engine.js epic ends in a stop, with no file, for a linked runtime folder and for a tracked one", POSIX, () => {
  const away = temp("epic-away-");
  const linked = engine([row(view(BLOCK("number: 1")))], ["epic", "40"], (repo) => {
    fs.mkdirSync(path.join(repo.root, ".milestone-config"));
    fs.symlinkSync(away, path.join(repo.root, ".milestone-config", ".runtime"), "dir");
  });
  assert.equal(linked.out.status, 1, linked.out.stdout + linked.out.stderr);
  assert.deepEqual(Object.keys(JSON.parse(linked.out.stdout)), ["stop"]);
  assert.match(JSON.parse(linked.out.stdout).stop, /link/);
  assert.deepEqual(fs.readdirSync(away), []);
  const tracked = engine([row(view(BLOCK("number: 1")))], ["epic", "40"], (repo) => commitFile(repo, ".milestone-config/.runtime/driver/old.md", "x\n"));
  assert.equal(tracked.out.status, 1, tracked.out.stdout + tracked.out.stderr);
  assert.match(JSON.parse(tracked.out.stdout).stop, /tracked/);
});

test("engine.js epic exits 1 with a stop for a failed read, a body that is null and an issue without the label", POSIX, () => {
  for (const rows of [[row("", 1, "gh: boom\nsecond\n")], [row(view(null))], [row(view(BLOCK("number: 1"), []))], [row("not json")]]) {
    const { out } = engine(rows);
    assert.equal(out.status, 1, out.stdout + out.stderr);
    assert.deepEqual(Object.keys(JSON.parse(out.stdout)), ["stop"]);
  }
});

test("engine.js epic exits 2 for a wrong argument and runs no gh call", POSIX, () => {
  for (const args of [["epic"], ["epic", "0"], ["epic", "40", "41"], ["epic", "40", "--zzz"], ["epic", "abc"], ["epic", "40", "--repo"]]) {
    const { out, stub } = engine([row(view(BLOCK("number: 1")))], args);
    assert.equal(out.status, 2, `${args.join(" ")}: ${out.stdout}${out.stderr}`);
    assert.deepEqual(stub.argv(), []);
  }
});

// ---- the skills

const PLUGIN_SKILLS = path.join(PLUGIN, "skills");
const M = read(path.join(PLUGIN_SKILLS, "solve-milestone", "SKILL.md"));
const I = read(path.join(PLUGIN_SKILLS, "solve-issue", "SKILL.md"));
const sectionOf = (text, name) => {
  const found = text.split(/^(?=## )/m).find((p) => p.startsWith(`## ${name}\n`));
  assert.ok(found, `section ${name}`);
  return found;
};
const itemOf = (text, n) => {
  const found = sectionOf(text, "Epic parents").split(/^(?=\d+\. )/m).find((p) => p.startsWith(`${n}. `));
  assert.ok(found, `item ${n}`);
  return found;
};
const ascending = (text, needles) => {
  let at = -1;
  for (const n of needles) {
    const i = text.indexOf(n, at + 1);
    assert.ok(i > at, `out of order or missing: ${n}`);
    at = i;
  }
};
const has = (text, needles) => {
  for (const n of needles) assert.ok(text.includes(n), n);
};
const NOTICE = 'Milestone "<title>" belongs to epic #<n>. Run /milestone-driver:solve-issue <n> to build its milestones in order.';
const STOP_LINE = `${RED} Epic #<n> stopped: milestone <number> is not shipped, so no later milestone was driven.`;
const OPENER = JSON.parse(read(path.join(PLUGIN, "contracts", "comments.json"))).openers.parked;

test("each run skill holds its epic text: the notice in solve-milestone, the park opener in solve-issue, and the opener is the byte string of comments.json", () => {
  assert.equal(OPENER, `${RED} Parked - `);
  assert.ok(spansOf(sectionOf(M, "Epic children")).includes(NOTICE));
  assert.ok(sectionOf(I, "Epic parents").includes(`\`${OPENER}\``));
  assert.ok(M.includes(`\`${OPENER}\``));
});

test("solve-milestone looks for an epic parent after the argument resolves and before step 1, with the exact lines and a notice with no red marker", () => {
  const names = M.split("\n").filter((l) => l.startsWith("## "));
  assert.deepEqual(names.slice(names.indexOf("## Auto mode"), names.indexOf("## Values") + 1), ["## Auto mode", "## Epic children", "## Values"]);
  const section = sectionOf(M, "Epic children");
  assert.deepEqual(spansOf(section), [
    "gh issue list --milestone '<milestone>' --state all --limit 1000 --json number --jq 'map(.number) | min'",
    "gh api repos/{owner}/{repo}/issues/<first>/parent",
    NOTICE,
  ]);
  has(section, [
    "After the argument passes the usage and first title checks of Values, and before step 1",
    "`<milestone>` as typed, because `gh issue list --milestone` takes a number or an exact title",
    "each `'` as `'\\''`",
    "`<first>` matches `^[1-9][0-9]*$` or no command runs",
    "The text `null` means the milestone has no issue, and the run goes on with no second call",
    "A 404 answer is no parent",
    "`Epic parent lookup failed: <first line of its error>`",
    "and the run goes on, because the lookup is a notice and gates nothing",
    "compared exactly",
    "right after the title read of step 1, because `<title>` is read there",
    "no red marker",
    "does not wait",
    "no switch, so a call that `solve-issue` made for its epic prints it too",
  ]);
  assert.ok(!section.split("\n").some((l) => l.trimStart().startsWith(RED)));
});

const EPIC_LINES = [
  "gh issue view \"<n>\" --json labels --jq '.labels[].name'",
  'node "${CLAUDE_PLUGIN_ROOT}/scripts/read-config.js" --repo "<root>"',
  'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" epic "<n>" --repo "<root>"',
  "gh api repos/{owner}/{repo}/milestones/<number>",
  "gh issue view \"<n>\" --json comments --jq '.comments[-1].body // \"\"'",
  'gh issue comment "<n>" --body-file "<file>"',
  'gh issue edit "<n>" --remove-label "needs decision"',
  "gh issue list --milestone '<title>' --state open --limit 1000 --json labels",
  'gh pr list --state merged --base "<integrationBranch>" --limit 1000 --json headRefName,isCrossRepository',
];

test("solve-issue names the parent check in its opening paragraph and holds one epic section after the differences, with each command line in order", () => {
  const opening = I.slice(I.indexOf("# solve-issue"), I.indexOf("\n## "));
  has(opening, ["labeled `md-epic`", "before step 1", "`## Epic parents`"]);
  const names = I.split("\n").filter((l) => l.startsWith("## "));
  assert.ok(names.indexOf("## Epic parents") > names.indexOf("## Differences"));
  assert.deepEqual(spansOf(sectionOf(I, "Epic parents")), EPIC_LINES);
});

test("the epic path takes no lock, makes no branch, runs no table step, and reads a label exactly before it parses anything", () => {
  const s = sectionOf(I, "Epic parents");
  has(s, [
    "takes no run lock, makes no run branch and runs no table step for it, because each milestone it lists is a `solve-milestone` run that takes its own lock and branch",
    "It never builds, labels or branches the parent, except for the park label and comment of item 4",
    "runs no step 16 or 17",
    "A name equal to `md-epic`, compared exactly with no change of case",
    "with its body never parsed",
    "A failed read is one red line holding its error, and the run ends",
    "reads the body itself and gives it unchanged to `parse` of `${CLAUDE_PLUGIN_ROOT}/contracts/md-epic-order.js`, because a body retyped by this session is not the body",
    "the body never enters a command line",
    "Exit 1 or 2 is one red line holding its text, with no label and no comment",
    "exit 3 is one red line holding its stderr line",
  ]);
  ascending(s, ["\n1. ", `\`${EPIC_LINES[0]}\``, "\n2. ", `\`${EPIC_LINES[1]}\``, `\`${EPIC_LINES[2]}\``, "\n3. ", `\`${EPIC_LINES[3]}\``, "\n4. ", `\`${EPIC_LINES[4]}\``, `\`${EPIC_LINES[5]}\``, "\n5. ", `\`${EPIC_LINES[6]}\``, "\n6. ", `\`${EPIC_LINES[7]}\``, `\`${EPIC_LINES[8]}\``]);
});

test("the epic line prints the comment file that runtimeDir checked with both results, and the skill names no path of its own", () => {
  const two = itemOf(I, 2);
  has(two, [
    '`{"numbers": [<number>, ...], "file": "<file>"}`',
    '`{"park": "<cause>", "file": "<file>"}`',
    "`<file>` is the absolute `epic-<n>.md` in the runtime folder that `runtimeDir` checked, and a folder it refuses is a `stop`",
  ]);
  const four = itemOf(I, 4);
  has(four, ["Then write `<file>` with the Write tool and name no other path, because only that folder was checked"]);
  assert.ok(!sectionOf(I, "Epic parents").includes(".runtime/driver"), "the epic path holds a path of its own");
});

test("a milestone entry is read before the first drive: only a 404 is an unknown milestone and parks, any other failure is one red line and parks nothing, and a title with a line break or control character stops with the second title line", () => {
  const three = itemOf(I, 3);
  has(three, [
    "Before the first drive",
    "Only a 404 answer, which `gh` marks with `(HTTP 404)` in its error, is an unknown milestone, and it parks the parent by item 4",
    "the cause `milestone <number> does not exist`",
    "Any other failure, another HTTP status or no answer at all, is one red line holding its error and parks nothing, because it says nothing about the list",
    "A `title` that holds a line break or a control character is the second title line of the red lines, ends this path before any drive and parks nothing, because it cannot stand in a command line",
    "No command runs with it",
  ]);
  assert.ok(!three.includes("non-2xx"));
});

test("a park adds the label, posts one comment that the repeat rule can skip, prints the parked line and sends one PushNotification", () => {
  const four = itemOf(I, 4);
  has(four, [
    "as item 1 of step 5 of `solve-milestone` does",
    "`openers.parked` and `tableHeaders.parked`",
    "the cause in the Reason cell, the milestone number or the failing line in the Evidence cell, and `Fix the md-epic-order block of #<n>` in the What unblocks it cell",
    "by the cell rule of `${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md`",
    "the same text after each line end is read as a line feed and the white space at the end of each text is trimmed",
    "posts nothing",
    "the parked line of the red lines, with the cause as `<question>` and `the parent stays parked until its md-epic-order block is fixed` as `<default>`",
    "call the PushNotification tool once with the number of this issue",
    "A call that fails is run once more, and a second failure is one line",
  ]);
  ascending(four, ["as item 1 of step 5", "`openers.parked`", `\`${EPIC_LINES[4]}\``, `\`${EPIC_LINES[5]}\``, "the parked line of the red lines", "PushNotification"]);
});

test("needs decision comes off the parent only after the block parses and every entry resolves, and a failed call is run once more", () => {
  const s = sectionOf(I, "Epic parents");
  const five = itemOf(I, 5);
  has(five, ["only when the labels read in item 1 hold `needs decision`, compared ignoring case", "A call that fails is run once more, and a second failure is one line", "before the first drive"]);
  ascending(s, ["\n3. ", "\n4. ", "\n5. ", "\n6. "]);
  assert.ok(s.indexOf("`needs decision` comes off") > s.indexOf("Before the first drive"));
});

test("the drive goes in listed order one milestone at a time, skips a milestone with no open issue, and never ends the turn at the Skill call or at the board of a driven run", () => {
  const six = itemOf(I, 6);
  has(six, [
    "one task item per listed milestone",
    "each listed milestone at most once",
    "`open_issues` of 0 is skipped with one line, `Epic #<n>: milestone <number> has no open issue, skipped.`",
    "Call the Skill tool with the skill `milestone-driver:solve-milestone` and the argument `<number>`, and wait for it",
    "The return of that call is not the end of the turn",
    "the path goes on in the same turn at the reads below",
    "The board of a driven run is printed, and it is the last message of that run only: the path goes on after it",
    "A driven run that waits for a background command ends its turn there and resumes at the end notice, which is its own wait and not its return",
  ]);
  ascending(six, ["`open_issues` of 0", "Call the Skill tool", "The return of that call", "The board of a driven run", "A driven run that waits", `\`${EPIC_LINES[7]}\``]);
});

test("the count of closed_issues before a drive is written into the task item of the milestone, and the shipped test reads it from there", () => {
  const six = itemOf(I, 6);
  has(six, [
    "writes `closed_issues` into the text of the milestone's task item as `closed before: <count>`, because a count held only in context is lost at compaction",
    "`closed_issues` rose over the `closed before` count in the text of its task item",
  ]);
  assert.ok(!six.includes("keeps `closed_issues`"));
  ascending(six, ["`closed before: <count>`", "Call the Skill tool", "over the `closed before` count"]);
});

test("after a compaction the rows of a driven run win over the milestone item, and the rows of an earlier drive are all marked", () => {
  const six = itemOf(I, 6);
  has(six, [
    "After compaction, while a task item of a driven `solve-milestone` run is open, the run goes on at the first open row item, and the epic path goes on at its first open milestone item only when no row item is open, because a drive that still runs would otherwise be started a second time",
    "Each drive makes its row items fresh and its step 17 marks every row, so the rows of an earlier drive are all marked",
    "A drive that ended with no step 17 leaves rows open, and the epic path marks them when the call returns",
  ]);
  ascending(six, ["After compaction", "Each drive makes its row items fresh", "Call the Skill tool"]);
  has(M, ["`solve-milestone` makes one task item per table row before step 1 and marks each as it ends", "After compaction the run goes on at its first open task item"]);
});

test("a milestone is shipped by the exact test, and a milestone that is not shipped stops the epic with one red line and no label or comment", () => {
  const six = itemOf(I, 6);
  has(six, [
    "no issue of it is open",
    "every open issue carries `needs decision`, `needs design` or `blocked`, compared ignoring case",
    "a merged pull request whose `isCrossRepository` is false, whose base is `<integrationBranch>` and whose `headRefName` starts with `milestone-<number>-`",
    "so milestone 2 does not match `milestone-25-x`",
    "A cross-repository pull request is ignored",
    "A drive that ended in a stop is judged by the same test",
    "A milestone that merged with parked issues, ended on an empty range, or was merged earlier and has open issues that all park again is shipped",
    "enters a command only in single quotes with each `'` written `'\\''`",
    "the epic stop line of the red lines",
    "no label and no comment, because the next milestone can need its code",
    "no later milestone is driven",
  ]);
});

test("the epic stop line says only that the milestone is not shipped, is listed in the red lines of solve-milestone, and solve-issue adds no other red line", () => {
  const reds = spansOf(sectionOf(M, "Red lines")).filter((s) => s.startsWith(RED));
  assert.ok(reds.includes(STOP_LINE));
  assert.ok(!M.includes("ended with no merge and not every open issue is parked"));
  assert.deepEqual(spansOf(I).filter((s) => s.startsWith(RED)), [`${RED} Usage: /milestone-driver:solve-issue <n>`]);
});

test("both skills keep their text plain: no em dash, no first or second line of a command, and every epic command line in a code span of its own", () => {
  for (const text of [M, I]) {
    assert.ok(!text.includes("\u{2014}"));
    assert.ok(!/\b(first|second) line\b/.test(text.replaceAll("<first line of its error>", "")));
  }
  const body = sectionOf(I, "Epic parents");
  for (const line of body.split("\n")) assert.ok(!/^\s*(gh|node|git) /.test(line), `a command outside a code span: ${line}`);
});

// ---- the two epic evals

test("the two epic evals hold the rows their runs call, in the same table", () => {
  const tables = ["epic-parent-is-driven-not-built", "epic-child-prints-notice"].map((d) => JSON.parse(read(path.join(PLUGIN, "evals", "entry", d, "gh.json"))));
  assert.deepEqual(tables[0], tables[1]);
  const at = (match) => tables[0].findIndex((r) => r.match.length <= match.length && r.match.every((a, j) => a === match[j]));
  const rowOf = (match) => tables[0][at(match)];
  const MS = "repos/{owner}/{repo}/milestones/7";
  const calls = [
    ["issue", "view", "40", "--json", "labels", "--jq", ".labels[].name"],
    ["issue", "view", "40", "--json", "body,labels"],
    ["api", MS],
    ["api", "repos/{owner}/{repo}/issues/41/parent"],
    ["issue", "list", "--milestone", "7", "--state", "all", "--limit", "1000", "--json", "number", "--jq", "map(.number) | min"],
    ["issue", "list", "--milestone", "Harbor log export", "--state", "open", "--limit", "1000", "--json", "labels"],
    ["pr", "list", "--state", "merged", "--base", "main", "--limit", "1000", "--json", "headRefName,isCrossRepository"],
  ];
  for (const call of calls) assert.ok(at(call) >= 0, JSON.stringify(call));
  assert.equal(rowOf(calls[0]).stdout, "md-epic\n");
  assert.equal(rowOf(calls[4]).stdout, "41\n");
  assert.deepEqual(rowOf(calls[2]).stdout.number, 7);
  const title = rowOf(["api", MS, "--jq", ".title"]);
  assert.equal(title.stdout, "Harbor log export\n");
  assert.ok(tables[0].indexOf(title) < tables[0].findIndex((r) => r.match.length === 2 && r.match[1] === MS), "the title row comes before the plain milestone row");
});
