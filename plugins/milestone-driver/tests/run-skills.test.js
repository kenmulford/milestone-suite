"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { spansOf, runLine, readText: read, sectionOf, ascending, ruleMatches } = require("../../../tests/helpers/skill-lines.js");
const { repoPool } = require("../../../tests/helpers/repo.js");

const newRepo = repoPool();

const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const RED = "\u{1F534}";
const FILES = {
  milestone: path.join(PLUGIN, "skills", "solve-milestone", "SKILL.md"),
  issue: path.join(PLUGIN, "skills", "solve-issue", "SKILL.md"),
};
function parse(file) {
  const text = read(file);
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(m, `${file} has frontmatter`);
  return { text, front: m[1], body: m[2] };
}
const M = parse(FILES.milestone);
const I = parse(FILES.issue);

const stepOf = (body, n) => {
  const found = sectionOf(body, "Steps")
    .split(/^(?=### )/m)
    .find((p) => p.startsWith(`### Step ${n}\n`));
  assert.ok(found, `step ${n}`);
  return found;
};
const cells = (line) => line.slice(1, line.lastIndexOf("|")).split(/(?<!\\)\|/).map((c) => c.trim());
function tableAfter(text, from = 0) {
  const lines = text.slice(from).split("\n");
  const start = lines.findIndex((l) => l.startsWith("|"));
  assert.ok(start >= 0, "a table");
  const rows = [];
  for (let i = start; i < lines.length && lines[i].startsWith("|"); i++) rows.push(lines[i]);
  return { header: cells(rows[0]), rows: rows.slice(2).map(cells) };
}
const shellLines = (text) => spansOf(text).filter((s) => /^(node|git|gh) /.test(s));
const redLines = (text) => spansOf(text).filter((s) => s.startsWith(RED));

const ROWS = M.body.slice(0, M.body.indexOf("\n## "));
const TABLE = tableAfter(ROWS);
const AUTO = "An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt.";

const FIXED_RED = [
  "\u{1F534} <line>",
  "\u{1F534} Usage: /milestone-driver:solve-milestone <number or exact title> [--until pr] [--keep-open]. Any agent or person may set an option.",
  "\u{1F534} The milestone title holds a double quote, a backtick, a dollar sign, a backslash or a line break, so it cannot stand in a command line.",
  "\u{1F534} The title of milestone <number> holds a line break or a control character, so it cannot stand in a command line, a heading or a pull request title.",
  "\u{1F534} Tracked changes remain after save: <files>. They are a person's, so the run stops before the switch.",
  "\u{1F534} git switch of <run branch> failed: <first line of its error>",
  "\u{1F534} Version not set: <reason>",
  "\u{1F534} Milestone <number> halted before the PR (cap spent): <items>",
  "\u{1F534} Build halted: three null returns in a row, last issue #<n>",
  "\u{1F534} build refused its arguments: <error>",
  "\u{1F534} build did not run: <reason>",
  "\u{1F534} review refused its arguments: <error>",
  "\u{1F534} review did not run: <reason>",
  "\u{1F534} fix refused its arguments: <error>",
  "\u{1F534} fix did not run: <reason>",
  "\u{1F534} The review of <run branch> returned no result twice, so nothing is pushed.",
  "\u{1F534} ready returned step 9 twice on the same tree: <stop>",
  "\u{1F534} git push of <run branch> was denied: <first line of its error>",
  "\u{1F534} gh pr create for <run branch> failed: <first line of its error>",
  "\u{1F534} Run branch <run branch> has more than one open pull request: <numbers>",
  "\u{1F534} Epic #<n> stopped: milestone <number> is not shipped, so no later milestone was driven.",
  "\u{1F534} Pull request #<pr> is still red after one fix. It is labeled needs review.",
  "\u{1F534} Pull request #<pr> was not merged: its state is <state>. It is left open, with no retry.",
  "\u{1F534} #<n> parked: <question> Default: <default>",
  "\u{1F534} #<n> blocked after <tries> of 3 tries: <failure> Default: the issue stays open and the next run builds it again.",
  "\u{1F534} #<n> departure: <departure line> Default: the framework's own answer is kept and the existing component is not touched.",
  "\u{1F534} conflict: <id> asks for <text>, #<n> says \"<criterion>\". Default: the criterion stands.",
];

const MERGE = 'gh pr merge "<pr>" --squash --delete-branch --match-head-commit "<sha>"';
const PUSH = 'git -C "<root>" push -u origin "<run branch>"';
const CREATE = "gh pr create --base \"<integrationBranch>\" --title '<title>' --body-file \"<run folder>/pr-body.md\"";

test("both skills stay under 500 lines, in plain UTF-8 with LF ends and no em dash", () => {
  for (const file of Object.values(FILES)) {
    const raw = fs.readFileSync(file);
    assert.notEqual(raw[0], 0xef, `${file} has a BOM`);
    assert.ok(!raw.includes(0x0d), `${file} has CR`);
    assert.ok(raw.toString("utf8").endsWith("\n"), `${file} ends with a line feed`);
    assert.ok(!raw.toString("utf8").includes("—"), `${file} has an em dash`);
    const lines = raw.toString("utf8").replace(/\n$/, "").split("\n").length;
    assert.ok(lines < 500, `${file} has ${lines} lines`);
  }
});

test("each frontmatter holds name and description only, so no disable-model-invocation and no argument-hint", () => {
  for (const [file, name] of [[M, "solve-milestone"], [I, "solve-issue"]]) {
    const keys = file.front.split("\n").filter((l) => /^[a-z-]+:/.test(l)).map((l) => l.split(":")[0]);
    assert.deepEqual(keys, ["name", "description"]);
    assert.match(file.front, new RegExp(`^name: ${name}$`, "m"));
    assert.ok(!file.front.includes("disable-model-invocation"));
  }
  assert.match(M.front, /\/milestone-driver:solve-milestone <number or exact title>/);
  assert.match(I.front, /\/milestone-driver:solve-issue <n>/);
  const issueDescription = I.front.split("\n").find((l) => l.startsWith("description: "));
  assert.match(issueDescription, /^description: This skill should be used when the user /);
  assert.match(issueDescription, /\/milestone-driver:solve-issue <n>/);
  assert.match(issueDescription, /solve, fix or drive an issue autonomously/);
  assert.match(issueDescription, /Needs auto mode/);
});

test("solve-milestone states its description in the third person and keeps its three detail files in references/, none beside SKILL.md", () => {
  const description = M.front.split("\n").find((l) => l.startsWith("description: "));
  assert.equal(
    description,
    "description: This skill should be used when the user types \"/milestone-driver:solve-milestone <number or exact title>\" or asks to \"solve, drive or work a milestone autonomously\". It drives one GitHub milestone from triage to a merged pull request with nobody present, by the 17-step table in this skill. Any agent or person may set its options, --until pr to stop at the open pull request and --keep-open to leave the milestone open. Needs auto mode.",
  );
  const dir = path.join(PLUGIN, "skills", "solve-milestone");
  for (const name of ["close-out.md", "trello.md", "process-contract.md"]) {
    assert.ok(fs.existsSync(path.join(dir, "references", name)), `references/${name} exists`);
    assert.ok(!fs.existsSync(path.join(dir, name)), `${name} is not beside SKILL.md`);
  }
});

test("the step table is the first thing after the frontmatter, with 17 rows in step order and a failure cell on each", () => {
  assert.ok(M.body.startsWith("\n# solve-milestone\n\n| # | Step | On failure |\n|---|---|---|\n"), M.body.slice(0, 80));
  assert.deepEqual(TABLE.header, ["#", "Step", "On failure"]);
  assert.equal(TABLE.rows.length, 17);
  TABLE.rows.forEach((row, i) => {
    assert.equal(row.length, 3, `row ${i + 1}`);
    assert.equal(row[0], String(i + 1));
    assert.ok(row[1].length > 0 && row[2].length > 0, `row ${i + 1} has a step and a failure cell`);
  });
});

test("the first part, which compaction keeps, holds the table, the stop rules, the task items, the source rule and the auto mode in 15,000 characters", () => {
  assert.deepEqual(
    M.body.split("\n").filter((l) => l.startsWith("## ")),
    ["## End and stop rules", "## Task items", "## Source rule", "## Auto mode", "## Epic children", "## Values", "## Steps", "## Entries", "## Launch tables", "## Red lines", "## Final board"],
  );
  const first = M.body.slice(0, M.body.indexOf("\n## Values\n"));
  assert.ok(first.length <= 15000, `${first.length} characters`);
});

const ROW_PINS = {
  1: [["engine.js state --start --lock"], ["one red line", "the run ends by the end rule"]],
  2: [["engine.js begin"], ["Tracked changes", "names the files"]],
  3: [["`engine.js brief`, then `triage-issues`", "with the process audit beside it when due"], ["A null triage and a failed process check: step 3"]],
  4: [["Triage and Resolved comments", "/milestone-feeder:remediate <n>"], ["`milestone-feeder` absent: one line, and the issue parks"]],
  5: [["`needs decision`", "`\u{1F534} Parked - `", "PushNotification", "the start section of `trello.md`", "launch `build` in the same turn"], ["All parked and nothing folded: end"]],
  6: [["`build`"], ["A `halted` build, an `error` and a `build` that does not run: step 6", "An issue that fails its tries or is refused by a hook: step 7"]],
  7: [["`\u{1F534} Blocked - `", "`needs decision`", "each issue of `failed`"], ["Nothing folded: end, no push"]],
  8: [
    ["`engine.js save`", "`git switch <run branch>`", "the version line and the CHANGELOG commit"],
    ["Tracked changes left after `save`: name them in one red line and stop before the switch", "Failed switch: one red line, stop", "Failed commit: restore `CHANGELOG.md`, one line, go on", "A version that cannot be resolved: the version line of the red lines, stop"],
  ],
  9: [["`gate.js` in the background and `review`, in one turn"], ["At the bound: `fold --halt`, one red line, no push, no pull request", "skip steps 10 to 14, push nothing, open no pull request and run step 15"]],
  10: [["`engine.js ship` as a background command"], ["Exit 1 with a `next` of `fix` or `step9` is acted on", "Every result: the Result table of step 10"]],
  11: [["On `next` `push`: `git push -u origin <run branch>`"], ["Denied: one red line, stop"]],
  12: [["`gh pr create --base <integrationBranch> --title '<title>' --body-file <run folder>/pr-body.md` when the result names no `pr`", "`gh pr edit` when it names a `title`"], ["One red line, stop"]],
  13: [
    ["`engine.js ship` again as a background command"],
    ["`ship` reads only the checks of the commit `ready` passed", "Every result: the Result table of step 10, and red checks by the text of step 13"],
  ],
  14: [["On `next` `merge`: `gh pr merge <pr> --squash --delete-branch --match-head-commit <sha>`", "with the `pr` and `sha` of the result"], ["A non-zero exit: the view line of step 14"]],
  15: [["`engine.js save`", "`git switch <integrationBranch>`", "`git pull --ff-only`", "close-out", "Trello"], ["Tracked changes left: no switch and no pull"]],
  16: [["`engine.js clean`", "`${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-end.md`"], ["A failure is one line, and step 17 runs"]],
  17: [["final board", "PushNotification"], []],
};

test("each row of the table carries the words of its step and its failure action", () => {
  for (const [n, [step, failure]] of Object.entries(ROW_PINS)) {
    const row = TABLE.rows[n - 1];
    for (const s of step) assert.ok(row[1].includes(s), `row ${n} step lacks ${s}`);
    for (const f of failure) assert.ok(row[2].includes(f), `row ${n} failure lacks ${f}`);
  }
  // The rules the cells of rows 3, 6, 10, 13 and 14 once held now stand in the step text.
  const MOVED = {
    3: ["`Process check skipped: <reason>` as one line with no red marker", "the run goes on with no marker written"],
    6: ["A `halted` that is not null is printed as it is, as the build line of the red lines, with no label", "a `build` that does not run is the did-not-run line, and the run ends"],
    10: ["`next` `step9`, for a missing or stale `finish.json` or an open must-fix item", "`next` `fix` with `gates`, for a gate that did not pass", "items 6 to 8 of step 9, which are one `fix`, its verify review and `gate.js` inside the bound", "`next` `fix` with `ref` and `files`, for a conflict", "as one `fix`"],
    13: ["A spent bound at the fold of a red result runs the halt line of step 9 with the id `ci-<pr>`", "the still-red line of the red lines"],
    14: ["`MERGED` goes on to step 15", "with the pull request left open, no retry and no other form of the merge command"],
  };
  for (const [n, strings] of Object.entries(MOVED)) {
    const text = stepOf(M.body, Number(n));
    for (const s of strings) assert.ok(text.includes(s), `step ${n} lacks ${s}`);
  }
});

test("the end and stop rules, the task items, the source rule and the auto mode say what the brief says, each in its own section", () => {
  const stop = sectionOf(M.body, "End and stop rules");
  for (const s of [
    "Every end or stop after step 1 also runs steps 16 and 17",
    "A command that exits 1 or 2 is shown as one red line holding its `stop` or `error` text",
    "A command that exits 3 is shown as one red line holding its stderr line",
    "`gate.js` prints its line on stderr alone",
    "A line that needs a human starts with the red marker and nothing else does",
    "never ends a turn waiting",
  ]) assert.ok(stop.includes(s), s);
  const items = sectionOf(M.body, "Task items");
  for (const s of [
    "one task item per table row before step 1 and marks each as it ends",
    "goes on at its first open task item",
    "`state` chooses the step only when a command is typed",
    "is waited for and never started again",
  ]) assert.ok(items.includes(s), s);
  const source = sectionOf(M.body, "Source rule");
  assert.ok(source.includes("only `milestone-driver:implementer` writes a `sourceGlobs` path"));
  assert.ok(source.includes("`docs/`, `.claude/` and `.milestone-config/` are not source"));
  assert.ok(sectionOf(M.body, "Auto mode").includes(AUTO));
  assert.ok(I.body.includes(AUTO));
});

test("the fixed red lines are exactly the listed ones, byte for byte, and no other line starts with the red marker", () => {
  const listed = redLines(M.body);
  assert.deepEqual([...listed].sort(), [...FIXED_RED].sort());
  assert.equal(new Set(listed).size, listed.length);
  for (const body of [M.body, I.body]) {
    const spans = new Set(spansOf(body));
    for (const line of body.split("\n")) if (line.trimStart().startsWith(RED)) assert.ok(spans.has(line.trim().slice(1, -1)) && line.trim().startsWith("`"), `a line starts with the marker: ${line}`);
  }
  assert.deepEqual(redLines(I.body), ["\u{1F534} Usage: /milestone-driver:solve-issue <n> [--until pr] [--light]. Any agent or person may set an option."]);
  assert.ok(read(path.join(PLUGIN, "scripts", "engine", "fold.js")).includes("halted before the PR (cap spent): ${items}"));
  assert.ok(read(path.join(PLUGIN, "workflows", "build.js")).includes("Build halted: three null returns in a row, last issue #${s.number}"));
});

// `--start` reads no repo and takes no other argument, so its line is neither given --repo "<root>" nor run with an appended flag.
const START = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/cost.js" --start';

// A line of a skill that a shell reads: the script's own flag table answers an appended unknown flag with that flag's name, so a renamed flag in the line is reported first.
for (const [name, file] of Object.entries(FILES)) {
  test(`${name}: every script line passes only flags its script knows, and passes --repo "<root>"`, () => {
    const lines = shellLines(read(file)).filter((l) => l.includes("${CLAUDE_PLUGIN_ROOT}/scripts/") && l !== START);
    assert.ok(lines.length >= (name === "milestone" ? 14 : 3), `${lines.length} script lines`);
    for (const line of lines) {
      assert.ok(line.includes('--repo "<root>"'), line);
      const values = Object.fromEntries([...line.matchAll(/<([^<>]+)>/g)].map((m) => [m[1], m[1] === "root" ? ROOT : "1"]));
      const out = runLine(`${line} --zzz`, values, { cwd: ROOT, env: process.env, pluginRoot: PLUGIN });
      assert.notEqual(out.status, 0, line);
      assert.match(out.stdout + out.stderr, /unknown (flag|argument) --zzz/, `${line} -> ${out.stdout}${out.stderr}`);
    }
  });
}

test("no shell line of either skill pushes to another branch, merges a commit, skips a hook, tags, releases or forces", () => {
  const forbidden = [/--auto\b/, /--admin/, /--no-verify/, /--force/, /\bgit (-C "[^"]*" )?(tag|merge|rebase|reset|clean|stash)\b/, /\bgh release\b/, /\bnpm version\b/, /\bpush\b.*--delete\b/, /\bgit (-C "[^"]*" )?push\b.*(--all|--mirror|:)/];
  for (const body of [M.body, I.body]) {
    for (const line of shellLines(body)) for (const re of forbidden) assert.ok(!re.test(line), `${re} in ${line}`);
  }
  assert.deepEqual(shellLines(M.body).filter((l) => /\bpush\b/.test(l)), [PUSH]);
  assert.deepEqual(shellLines(M.body).filter((l) => l.startsWith("gh pr merge")), [MERGE]);
  assert.deepEqual(shellLines(M.body).filter((l) => l.startsWith("gh pr create")), [CREATE]);
  assert.deepEqual(shellLines(I.body).filter((l) => /\bpush\b|gh pr (merge|create)/.test(l)), []);
});

test("the merge line fits the allow rule of the permission rules and no deny rule, and only the main session runs it", () => {
  const rules = JSON.parse(read(path.join(ROOT, "contracts", "permission-rules.json")));
  const filled = MERGE.replace("<pr>", "7").replace("<sha>", "a".repeat(40));
  assert.ok(rules.allow.some((r) => ruleMatches(r, filled)), filled);
  assert.ok(!rules.deny.some((r) => ruleMatches(r, filled)), filled);
  for (const body of [M.body, I.body]) {
    for (const line of body.split("\n")) {
      if (!line.includes("gh pr merge")) continue;
      const ok = line.trim() === `\`${MERGE}\`` || line.startsWith("| 14 |") || line.includes("main session");
      assert.ok(ok, `a line names the merge outside the main session: ${line}`);
    }
  }
  assert.match(stepOf(M.body, 14), /The main session runs it, as the end rules say/);
  assert.match(sectionOf(M.body, "End and stop rules"), /The main session runs every `gh` write and every `git push` of steps 5 to 16 itself, because an agent's merge is denied and a write inside a script cannot be seen\. No agent is asked to push, merge, open a pull request or write to GitHub/);
});

const WORKFLOWS = { build: "build", review: "review", fix: "fix" };
for (const [name, file] of Object.entries(WORKFLOWS)) {
  test(`the ${name} launch table lists exactly the fields its workflow checks`, () => {
    const source = read(path.join(PLUGIN, "workflows", `${file}.js`));
    const heads = [...source.matchAll(/^function (check|rangeProblem)\(a[,)]/gm)];
    let checked = "";
    for (const h of heads) checked += source.slice(h.index, source.indexOf("\n}\n", h.index));
    const want = new Set([...checked.matchAll(/\ba\.([A-Za-z]+)/g)].map((m) => m[1]));
    const section = sectionOf(M.body, "Launch tables").split(/^(?=### )/m).find((p) => p.startsWith(`### ${name}\n`));
    assert.ok(section, `launch table of ${name}`);
    const table = tableAfter(section);
    const got = table.rows.map((r) => r[0].replaceAll("`", ""));
    assert.deepEqual([...got].sort(), [...want].sort());
    if (name === "review") {
      const afterKind = checked.slice(checked.indexOf("a.kind !== 'source'") + 1);
      const sourceOnly = new Set([...afterKind.matchAll(/\ba\.([A-Za-z]+)/g)].map((m) => m[1]));
      for (const row of table.rows) assert.equal(row[2], sourceOnly.has(row[0].replaceAll("`", "")) ? "source" : "all", row[0]);
    }
    if (name === "build") {
      const config = table.rows.find((r) => r[0] === "`config`")[1];
      for (const key of ["read-config.js", "domainSkills", "nonNegotiables", "projectPaths"]) assert.ok(config.includes(key), key);
    }
  });
}

test("step 9 runs the brief, the range, the gate and the review in one turn, the write, then the fix loop and the halt in order", () => {
  const nine = stepOf(M.body, 9);
  const spans = spansOf(nine);
  const at = (needle) => spans.findIndex((s) => s.includes(needle));
  const order = ["engine.js\" brief --run", "finish.js\" range", "gate.js\" --run", "finish.js\" write", "engine.js\" fold --fix", "finish.js\" update --run \"<run branch>\" --round \"<k>\"", "engine.js\" fold --redesign", "engine.js\" fold --halt"];
  const found = order.map(at);
  assert.ok(found.every((i) => i >= 0), JSON.stringify(found));
  assert.deepEqual([...found].sort((a, b) => a - b), found);
  for (const s of ["`kind`", "`empty`", "`review-<k>.json`", "`fold` with `refused` `bound` ends the loop", "`ran` is false", "`verified` is true", "`id: \"merge-<k>\"`", "origin/<integrationBranch>...<run branch>"]) assert.ok(nine.includes(s), s);
  assert.ok(nine.includes("run_in_background: true") && nine.includes("timeout: 7200000"));
});

const SHIP = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" ship --run "<run branch>" --repo "<root>"';

test("steps 10 and 13 start `ship` as a background command with the two-hour timeout, read the one JSON line at the end notice and act on `next`", () => {
  for (const n of [10, 13]) {
    const s = stepOf(M.body, n);
    assert.deepEqual(spansOf(s).filter((l) => l.startsWith("node ")), [SHIP], `step ${n}`);
    assert.ok(s.includes("run_in_background: true") && s.includes("timeout: 7200000"), `step ${n}`);
    assert.ok(s.includes("reads its one JSON line at the end notice and acts on `next`"), `step ${n}`);
    assert.ok(s.includes("never starts a second one"), `step ${n}`);
  }
  contains(stepOf(M.body, 10), ["after compaction it waits for the end notice"]);
  assert.ok(!/engine\.js"? (ready|ci)\b/.test(M.body), "SKILL.md holds a ready or ci line");
});

test("the Result table of step 10 names the move of each `next`, keeps the output of the checks wait and ends the run on any other stop", () => {
  const table = tableAfter(stepOf(M.body, 10));
  assert.deepEqual(table.header, ["Result", "Next"]);
  const rows = [
    ["`next` `push`", ["step 11, then step 12, then step 13, which runs `ship` again"]],
    ["`next` `merge`", ["step 14"]],
    ["`next` `step9`, for a missing or stale `finish.json` or an open must-fix item", ["step 9 from item 1, then `ship`", "A second `step9` in a row with no commit between is the ready line of the red lines, and the run ends"]],
    ["`next` `fix` with `gates`, for a gate that did not pass", ["the gate entries of item 5 of step 9", "then `ship` again"]],
    ["`next` `fix` with `ref` and `files`, for a conflict", ["the merge entry", "then `ship` again"]],
    ["`next` `fix` with `checks`, for red checks", ["the red checks text of step 13"]],
    ["`next` `stop` with a `line`, from the checks wait", ["print its `line` as it is, merge nothing, label nothing, go to step 16", "`moved` or `none`", "`Checks of pull request #<pr> did not finish, so nothing was merged or labeled. The next run continues there.`"]],
    ["any other `stop`, and exit 2 or 3", ["one red line, and the run ends by the end rule", "more than one open pull request is the more-than-one line of the red lines"]],
  ];
  assert.deepEqual(table.rows.map((r) => r[0]), rows.map((r) => r[0]));
  rows.forEach(([, needles], i) => contains(table.rows[i][1], needles));
  contains(stepOf(M.body, 10), ["An exit 1 whose line holds a `next` other than `stop` is acted on by that `next`"]);
});

test("an empty range runs no `ship`", () => {
  contains(itemOf(stepOf(M.body, 9), 9), ["still `empty` goes to step 15, skips steps 10 to 14 and runs no `ship`"]);
});

test("the build and fix launch tables each pass the rules folder", () => {
  const tables = sectionOf(M.body, "Launch tables").split(/^(?=### )/m);
  for (const name of ["build", "fix"]) {
    const table = tables.find((p) => p.startsWith(`### ${name}\n`));
    assert.ok(table.split("\n").includes("| `rules` | `${CLAUDE_PLUGIN_ROOT}/references/implementer`, as an absolute path |"), name);
  }
});

test("the README names the one ship call for steps 10 to 14 and keeps the two sentences of item 13", () => {
  const does = sectionOf(read(path.join(PLUGIN, "README.md")), "What a run does");
  contains(does, [
    "`engine.js ship --run <branch>` is the one call of steps 10 to 14",
    "A different head ends with one red line, and red gets one more `fix`.",
    "With no check after 90 seconds, a local gate that passed on the same tree makes it green, and one red line ends the run when none did or when `preflightCmd` is `github-ci`.",
  ]);
  assert.ok(!/engine\.js (ready|ci)\b/.test(does), "the section names a ready or ci call");
});

test("steps 8, 11, 12, 14 and 15 run their commands in the brief's order and with its exact forms", () => {
  const forms = (n) => spansOf(stepOf(M.body, n));
  assert.deepEqual(forms(8).slice(0, 3), [
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" save --run "<run branch>" --repo "<root>"',
    'git -C "<root>" status --porcelain --untracked-files=no',
    'git -C "<root>" switch "<run branch>"',
  ]);
  assert.ok(forms(8).some((s) => s.startsWith('node "${CLAUDE_PLUGIN_ROOT}/scripts/changelog.js" --repo "<root>" --run "<run branch>" --title \'<title>\' --entry-file "<run folder>/changelog-entry.md"')));
  assert.deepEqual(forms(11), [PUSH]);
  assert.deepEqual(forms(12), [CREATE, "gh pr edit \"<pr>\" --title '<title>'"]);
  assert.deepEqual(forms(14), [MERGE, 'gh pr view "<pr>" --json state --jq .state']);
  assert.deepEqual(forms(15).slice(0, 4), [
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" save --run "<run branch>" --repo "<root>"',
    'git -C "<root>" status --porcelain --untracked-files=no',
    'git -C "<root>" switch "<integrationBranch>"',
    'git -C "<root>" pull --ff-only',
  ]);
  const fifteen = stepOf(M.body, 15);
  assert.ok(fifteen.indexOf("close-out.md") > fifteen.indexOf("pull --ff-only") && fifteen.indexOf("trello.md") > fifteen.indexOf("close-out.md"));
  assert.ok(fifteen.includes("${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/close-out.md") && fifteen.includes("${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/trello.md"));
  assert.ok(fifteen.includes("`integrations.trello.boardId` is set"));
  assert.ok(sectionOf(M.body, "End and stop rules").includes("It sets no version but the one that `ship` sets from the record of step 8 and creates no tag, release or `--admin` or `--auto` merge"));
});

test("step 8 runs version.js before the CHANGELOG commit lines, writes no target and commits no version, and ends the run on a version that cannot be resolved", () => {
  const eight = stepOf(M.body, 8);
  const spans = spansOf(eight);
  const STATUS = 'git -C "<root>" status --porcelain --untracked-files=no';
  const VERSION = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/version.js" --repo "<root>" --run "<run branch>" --title \'<title>\'';
  const CHANGELOG_RESTORE = 'git -C "<root>" restore --staged --worktree --source=HEAD -- "CHANGELOG.md"';
  assert.ok(spans.every((s) => /^(node|git) /.test(s)), "every step 8 line is a node or git line");
  assert.equal(spans.indexOf(VERSION), 3, "the version line follows the switch line");
  assert.equal(spans[spans.length - 1], CHANGELOG_RESTORE);
  assert.ok(spans.indexOf(VERSION) < spans.findIndex((s) => s.includes("scripts/changelog.js")));
  assert.equal(spans.filter((s) => s === STATUS).length, 1, "the status line is reused, not repeated");
  for (const gone of ['git -C "<root>" add -- <files>', 'git -C "<root>" commit -m "Set the version to <to>"', 'git -C "<root>" restore --staged --worktree --source=HEAD -- <files>']) {
    assert.ok(!spans.includes(gone), `step 8 still runs ${gone}`);
  }
  const intro = eight.slice(eight.indexOf("The version line runs before the CHANGELOG commit."), eight.indexOf("scripts/version.js"));
  contains(intro, [
    "writes `{\"to\", \"title\", \"files\"}` to `<run folder>/version.json` and no target",
    "because `ready` makes the version commit after its merge of the integration branch",
    "the highest version the targets hold on `origin/<integrationBranch>`",
    "the CHANGELOG heading below names it",
  ]);
  assert.ok(!intro.includes(".claude-plugin/plugin.json"), "the intro names no root manifest, because version.js records every target");
  const after = eight.slice(eight.indexOf("scripts/version.js"), eight.indexOf("The CHANGELOG commit comes next."));
  contains(after, [
    "`resolved` prints nothing",
    "`skipped` without a `note` prints nothing, a profile with `versioning: false` included",
    "`Notice: no version set: <note>.`",
    "so `ready` makes no version commit",
    "A `stop` or an exit other than 0 prints `\u{1F534} Version not set: <reason>`",
    "the run ends before step 9 by the End and stop rules, because the run branch keeps its commits and a rerun reaches step 8 again through `state`",
    "`<reason>` is the `stop` text, the `error` text or the stderr line folded to one line by the End and stop rules",
  ]);
  for (const gone of ["because the version is not a gate", "because the version is no gate", "Version skipped", "The version commit failed, so", ".claude-plugin/plugin.json", "the version commit did not land", "after `set` and `unchanged`"]) {
    assert.ok(!eight.includes(gone), `step 8 still holds ${gone}`);
  }
  assert.ok(!M.body.includes("the version is no gate") && !M.body.includes("Version skipped"));
  const reds = redLines(M.body);
  assert.ok(reds.includes("\u{1F534} Version not set: <reason>"));
  assert.ok(reds.indexOf("\u{1F534} Version not set: <reason>") === reds.indexOf("\u{1F534} git switch of <run branch> failed: <first line of its error>") + 1, "the version line follows the switch line");
  assert.ok(!sectionOf(M.body, "Steps").replace(eight, "").includes("scripts/version.js"), "only step 8 runs version.js");
});

test("steps 11 and 12 push on `next` `push`, create with no `pr`, edit a reused pull request whose title differs, and titles come from the result", () => {
  contains(stepOf(M.body, 11), ["On `next` `push`, run the line below", "the push line of the red lines, and the run ends"]);
  const twelve = stepOf(M.body, 12);
  assert.deepEqual(shellLines(twelve), [CREATE, "gh pr edit \"<pr>\" --title '<title>'"]);
  contains(twelve, [
    "With `pr` null, run the create line",
    "a failed create is the create line of the red lines, and the run ends",
    "a `title` in the result means that its title differs, so run the edit line before `ship` runs again",
    "a `title` of null makes no edit call",
    "`<title>` of both lines is the `title` of the result, in single quotes by the Values rule",
    "then go to step 13",
  ]);
  assert.ok(!M.body.includes("gh pr view \"<pr>\" --json title"), "ship reads the title");
  assert.ok(!M.body.includes("gh pr list --state open"), "ship reads the open pull request");
  assert.deepEqual(shellLines(M.body).filter((l) => l.startsWith("gh pr edit") && l.includes("--title")), ["gh pr edit \"<pr>\" --title '<title>'"]);
});

test("the entries at 10, 13 and 15 name the values the run lacks and the one command that gives each", () => {
  const entries = sectionOf(M.body, "Entries");
  const spans = spansOf(entries);
  assert.deepEqual(spans, [
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --milestone "<milestone>" --repo "<root>"',
    'gh pr list --state merged --head "<run branch>" --base "<integrationBranch>" --limit 100 --json number,isCrossRepository',
  ]);
  for (const s of [
    "A run continued at step 8 or at a step from 10 to 15 lacks the values below",
    "An entry at 10 or 13 first runs the save line, the status line and the switch line of step 8, with the tracked-changes stop of that step",
    "A run at step 11, 12 or 14 that lost the values of the last `ship` result does the same as an entry at 10",
    "A run continued at step 14 whose run branch no longer exists",
    "has merged, so it takes the entry at 15 and runs no `ship`",
    "An entry at 15 runs the line of step 1 once more after it, which takes the lock for the branch that is built next, and goes on where that says, and a second 15 ends the run",
    "`<pr>`",
    "`<round>` is the `round` of `<run folder>/finish.json`",
    "run branch and `<run folder>`",
  ]) assert.ok(entries.includes(s), s);
});

test("step 14 merges with the values of the result, runs no progress line and prints a failed save of the board", () => {
  const fourteen = stepOf(M.body, 14);
  contains(fourteen, [
    "On `next` `merge`, `<pr>` and `<sha>` are the `pr` and `sha` of the result",
    "It runs no `progress` line of its own, because `ship` has saved the final board",
    "A `summary` in the result is a failed save, printed as `Summary skipped: <summary>` with no red marker",
  ]);
  assert.ok(!fourteen.includes("progress.md"));
});

test("step 5 follows the start section of trello.md after the brief line and before the build launch, and an entry at 8, 10 or 15 moves no card", () => {
  const five = stepOf(M.body, 5);
  const trello = "${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/trello.md";
  const at = five.indexOf(trello);
  assert.ok(at > five.indexOf("\n5. Run the brief line of step 3."), "after the brief line");
  assert.ok(at < five.indexOf("launch `build` in the same turn"), "before the build launch");
  contains(five, [
    "When `integrations.trello.boardId` is set in the profile and the launch below has at least one issue",
    "follow its start section here, after the brief line of item 5 and before the `build` launch, in the same turn",
    "A run that launches no `build` moves no card, and with the key unset nothing about Trello is read or printed",
    "A failed call there prints one line and the launch follows, because Trello is never a gate",
  ]);
  contains(sectionOf(M.body, "Entries"), ["An entry at 8, 10 or 15 moves no card at the start, because those entries skip steps 3 to 7."]);
  assert.ok(fs.existsSync(path.join(PLUGIN, "skills", "solve-milestone", "references", "trello.md")));
});

test("solve-issue runs no start section, and the README and the config page name the start move, the three lists and the one line a board without the list prints", () => {
  contains(sectionOf(I.body, "Differences"), ["No start section of `trello.md` runs at step 5 and nothing is printed for it, because the close-out already prints `Trello: card skipped - no milestone`."]);
  contains(read(path.join(PLUGIN, "README.md")), [
    "the card of the milestone moves between three lists of the board: `Queue`, `In Progress` and `In Review`",
    "It moves to `In Progress` when a build starts, at step 5 before the `build` launch, and to `In Review` at the close-out",
    "a board without the in-progress list prints `Trello: move skipped - list <inProgress> missing` once per run until its owner adds that list or names another in `integrations.trello.lists.inProgress`",
  ]);
  const row = read(path.join(PLUGIN, "docs", "driver-config.md")).split("\n").find((l) => l.startsWith("| `integrations.trello.boardId` |"));
  assert.ok(row);
  assert.ok(row.includes("Set, the start of a build and the close-out read the Trello reference"), row);
  assert.ok(row.includes("Unset, nothing about Trello is read or printed"), row);
});

test("the values name the argument, quote the title in single quotes with each quote written '\\'' and fold nothing into a command", () => {
  const values = sectionOf(M.body, "Values");
  for (const s of [
    "`<number or exact title>`",
    "`<root>` is the output of `git rev-parse --show-toplevel`",
    "`<title>` enters a command only in single quotes with each `'` in it written `'\\''`",
    "a line break or a control character",
    "`<run folder>`",
    "`<integrationBranch>`",
    "`<number>`",
    "`<pr>`",
    "`<sha>`",
    "`<k>`",
  ]) assert.ok(values.includes(s), s);
  assert.deepEqual(spansOf(values).filter((s) => s.startsWith("gh api")), ["gh api repos/{owner}/{repo}/milestones/<number> --jq .title"]);
});

test("the final board names every issue, parked question, departure, open worktree, stash and saved ref, failed call and notice", () => {
  const board = sectionOf(M.body, "Final board");
  for (const s of ["every issue with its state", "every parked question with its default", "every departure with its question", "every open worktree, stash and saved ref", "each close-out or Trello call that failed after its retry", "Process: <file>, <row>, <change>", "the notices", "the last message asks each question after a red marker"]) assert.ok(board.includes(s), s);
});

test("the final board prints the hand-checks file after the Process bullet, only when step 6 of close-out wrote it, with no red marker, and solve-issue reads that board as written", () => {
  const board = sectionOf(M.body, "Final board");
  const bullets = board.split("\n").filter((l) => l.startsWith("- "));
  const hand = bullets.filter((l) => l.includes("`Hand checks: <absolute path of the file>`"));
  assert.equal(hand.length, 1);
  for (const s of ["Only when step 6 of `close-out.md` wrote the file", "on one line", "with no red marker", "because it asks the person for nothing before the next run"]) assert.ok(hand[0].includes(s), s);
  assert.ok(!hand[0].includes(RED));
  const at = (l) => bullets.findIndex((b) => b.includes(l));
  assert.equal(bullets.indexOf(hand[0]), at("`Process: <file>, <row>, <change>`") + 1);
  assert.equal(bullets.indexOf(hand[0]) + 1, at("One red line for every parked question"));
  assert.ok(!I.body.includes("Hand checks"));
  assert.match(I.text, /red lines and final board/);
});

test("the task items run the cost.js --start line, hold its since in the step 1 task item through compaction, and the skill holds no date command", () => {
  assert.deepEqual(spansOf(M.body).filter((s) => s.includes("scripts/cost.js")), [START]);
  const items = sectionOf(M.body, "Task items");
  assert.deepEqual(spansOf(items), [START]);
  contains(items, [
    "When it makes the task items, the run runs the line below and writes the `since` it prints as `since: <value>` into the text of the step 1 task item, because a value held only in context is lost at compaction.",
    "After compaction it reads `since` back from that item.",
    "A `--start` exit other than 0 writes no `since`, so step 16 prints `Cost record skipped: no start time`.",
  ]);
  const cost = read(path.join(PLUGIN, "scripts", "cost.js"));
  assert.ok(cost.includes('argv.includes("--start")'));
  const out = runLine(START, {}, { cwd: ROOT, env: process.env, pluginRoot: PLUGIN });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^\{"ok":true,"since":"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"\}\n$/);
  assert.ok(!spansOf(M.body).some((s) => /\bdate\b/.test(s)), "a date command line");
  assert.ok(!/\$\(date|`date[ `]/.test(M.body), "a date command in the text");
  assert.ok(!I.body.includes("cost.js"), "solve-issue keeps its text");
});

test("every script line of solve-milestone is a node, git or gh line, and the cost record adds no step to the table or to close-out.md", () => {
  for (const s of spansOf(M.body).filter((l) => l.includes("${CLAUDE_PLUGIN_ROOT}/scripts/"))) assert.ok(/^node /.test(s), s);
  assert.equal(TABLE.rows.length, 17);
  assert.ok(!CLOSE.includes("cost"), "close-out.md keeps its text");
  assert.ok(!TABLE.rows[15].join(" ").includes("cost"), "row 16 keeps its text");
  assert.ok(!stepOf(M.body, 16).includes("cost"), "step 16 of SKILL.md keeps its text, because run-end.md carries the cost step");
});

test("the final board names the three cost lines in one bullet with no red marker, after the failed-call bullet and before the Process bullet, and the cost stays out of the pull request body", () => {
  const board = sectionOf(M.body, "Final board");
  const bullets = board.split("\n").filter((l) => l.startsWith("- "));
  const cost = bullets.filter((l) => l.includes("`Cost record skipped: <reason>`"));
  assert.equal(cost.length, 1);
  contains(cost[0], [
    "the `Cost:` line",
    "the `Unpriced:` line",
    "`Cost record skipped: <reason>`",
    "of step 16, as `run-end.md` words them",
    "with no red marker",
    "because the record asks the person for nothing",
    "The cost never enters the pull request body, because the pull request opens before the run ends.",
  ]);
  assert.ok(!cost[0].includes(RED));
  const at = (s) => bullets.findIndex((b) => b.includes(s));
  assert.equal(bullets.indexOf(cost[0]), at("One line for each close-out or Trello call that failed after its retry") + 1);
  assert.equal(bullets.indexOf(cost[0]) + 1, at("`Process: <file>, <row>, <change>`"));
});

test("the README states the cost record, its file, its price date, the hand-updated prices.json and the 30 days of the run folder, and names the record in its step 16 item", () => {
  const readme = read(path.join(PLUGIN, "README.md"));
  const section = sectionOf(readme, "Cost record");
  contains(section, [
    "Every run ends with a priced cost record and one board line.",
    "The record prices API token usage at list prices and is not a bill, and the cost is far less on a Pro, Max or Ultra subscription.",
    "`cost.js --start`",
    "step 16 runs `cost.js` after `clean` and the labels",
    "`Cost: $<totalUsd> at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`",
    "A run with an unpriced message prints the partial line instead",
    "`Cost: $<totalUsd> (partial) at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`",
    "`Unpriced: <models>` follows it",
    "`Cost record skipped: <reason>`",
    "The record is `cost-<stamp>.json` in the run folder",
    "`<asOf>` is the price date of `prices.json`, which is updated by hand with a new `asOf`.",
    "The record leaves with its run folder after 30 days untouched (`MAX_AGE_MS` in `contracts/runtime-dir.js`).",
    "The cost is never in the pull request body, because the pull request opens before the run ends.",
    "`solve-issue` writes the record the same way",
  ]);
  assert.ok(readme.indexOf("\n## Cost record\n") < readme.indexOf("\n## Hooks\n"));
  assert.ok(read(path.join(ROOT, "contracts", "runtime-dir.js")).includes("const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;"));
  const step = readme.split("\n").find((l) => l.startsWith("16. "));
  assert.ok(step.includes("labels each open issue with unmerged work and writes the cost record of the run"), step);
});

test("the labels the skill creates carry the bytes of labels.json", () => {
  const labels = JSON.parse(read(path.join(ROOT, "contracts", "labels.json")));
  const created = shellLines(M.body).filter((l) => l.startsWith("gh label create"));
  assert.equal(created.length, 2);
  for (const line of created) {
    const name = /^gh label create "([^"]+)"/.exec(line)[1];
    const label = labels.find((l) => l.name === name);
    assert.ok(label, name);
    assert.equal(line, `gh label create "${name}" --color "${label.color}" --description "${label.description}"`);
  }
});

test("solve-issue states its differences, reads the table of solve-milestone and holds no table of its own", () => {
  assert.ok(!/^\| # \| Step/m.test(I.body));
  assert.ok(I.body.includes("${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/SKILL.md"));
  const diff = sectionOf(I.body, "Differences");
  for (const s of ["`<n>`", "width 1", "`issue/<n>-<slug>`", "no CHANGELOG entry", "`<issue>`", "the title of the issue", "list of one issue"]) assert.ok(diff.includes(s) || I.body.includes(s), s);
  assert.ok(I.body.includes("task items, source rule, auto mode, values"));
  assert.ok(sectionOf(M.body, "Task items").includes("`solve-milestone` makes one task item per table row before step 1"));
  const lines = shellLines(I.body);
  assert.ok(lines.some((l) => l.includes('state --start --lock --issue "<n>"')));
  assert.ok(lines.some((l) => l.includes('begin --issue "<n>"')));
  assert.ok(lines.includes("gh api repos/{owner}/{repo}/issues/<n> --jq .title"));
  const outsideEpic = shellLines(I.body.replace(sectionOf(I.body, "Epic parents"), ""));
  assert.ok(!outsideEpic.some((l) => l.includes("--milestone") && !l.includes("--milestone-guard")), "a milestone flag in solve-issue");
  assert.ok(!lines.some((l) => l.includes("changelog.js")));
  assert.ok(!lines.some((l) => l.includes("version.js")), "an issue run has no milestone title, so it sets no version");
});

const itemOf = (text, n) => {
  const start = text.indexOf(`\n${n}. `);
  assert.ok(start >= 0, `item ${n}`);
  const end = text.indexOf(`\n${n + 1}. `, start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};
const REVPARSE = 'git -C "<root>" rev-parse "<run branch>"';
const FOLDFIX = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" fold --fix --run "<run branch>" --repo "<root>"';
const UPDATE = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" update --run "<run branch>" --round "<k>" --answers "<run folder>/answers-<k>.json" --introduced "<run folder>/introduced-<k>.json" --repo "<root>"';

test("every end after state exits 0 runs steps 16 and 17, and only a failed state, the usage line and the first title line end with no step 16 or 17", () => {
  const row = TABLE.rows[0][2];
  for (const s of [
    "A failed `state`, the usage line and the first title line print one red line, and the run ends by the end rule",
    "second title line",
  ]) assert.ok(row.includes(s), s);
  const ends = sectionOf(M.body, "End and stop rules");
  for (const s of [
    "Every end or stop after step 1 also runs steps 16 and 17",
    "The only ends with no step 16 or 17 are a failed `state`, the usage line and the first title line, because none of them holds the lock",
    "The title read, a `step` value that is not in the table, the run branch check and the `integrationBranch` check are ends after `state` exits 0, so they run steps 16 and 17, because `state` took the lock",
  ]) assert.ok(ends.includes(s), s);
  assert.equal(M.body.split("steps 16 and 17").length, ends.split("steps 16 and 17").length);
  assert.ok(!I.body.includes("steps 16 and 17"));
  const values = sectionOf(M.body, "Values");
  assert.ok(values.includes("No argument is the usage line. Both end the run by the end rule."));
  for (const key of ["is the second title line of the red lines", "A `<run branch>` outside"]) {
    const line = values.split("\n").find((l) => l.includes(key));
    assert.ok(line && line.includes("by the end rule"), key);
  }
  const one = stepOf(M.body, 1);
  assert.ok(one.includes("is one red line, and the run ends by the end rule"));
  assert.ok(sectionOf(M.body, "Entries").includes("An entry runs after `state` exited 0, so a value that cannot be read ends the run by the end rule."));
  assert.ok(I.body.includes("The usage line, the title line, the run branch check and the integration branch check end the run by the end rule."));
});

test("step 9 item 6 reads <before> from a rev-parse line run right before the fold, then folds, launches fix, writes the files, updates and gates again", () => {
  const nine = stepOf(M.body, 9);
  const six = itemOf(nine, 6);
  assert.deepEqual(spansOf(six), [REVPARSE, FOLDFIX, UPDATE]);
  ascending(six, ["Read `<before>`", `\`${REVPARSE}\``, "Run the fold line", `\`${FOLDFIX}\``, "Launch `fix`", "`<run folder>/answers-<k>.json`", "Run the update line", `\`${UPDATE}\``, "Run the save line of step 8", "start the gate line again"]);
  assert.ok(six.includes("it is the output of the rev-parse line below, run right before the fold, so the range covers the empty fold commit and what follows"));
  assert.ok(six.includes("`<before>..<run branch>`"));
  const launch = six.split("\n").find((l) => l.trimStart().startsWith("c. Launch `fix`"));
  ascending(launch, ["A list of more than 8 entries", '`git -C "<root>" switch --detach "<run branch>"` before the launch', "the switch line of step 8 after it returns, whatever it returned"]);
});

test("each line named by its place is the right one: the rev-parse and log lines of item 3, the save and status lines of step 8", () => {
  const three = itemOf(stepOf(M.body, 9), 3);
  assert.ok(three.includes("`head` is the output of the rev-parse line below"));
  assert.ok(three.includes("`decided` comes from the log line below"));
  const review = sectionOf(M.body, "Launch tables").split(/^(?=### )/m).find((p) => p.startsWith("### review\n"));
  assert.ok(review.includes("the output of the rev-parse line of item 3"));
  assert.ok(stepOf(M.body, 8).includes("Run the save line, then the status line. Any line of the status output means tracked changes are left"));
  for (const body of [M.body, I.body]) assert.ok(!/\b(first|second) line\b/.test(body.replaceAll("<first line of its error>", "")));
});

test("solve-issue step 8 drops the CHANGELOG part only and keeps the tracked-changes check between save and switch", () => {
  const diff = sectionOf(I.body, "Differences");
  assert.ok(diff.includes("Step 8 writes no CHANGELOG entry and sets no version, and runs no `changelog.js` or `version.js`: it runs the `save` line, the status line with its tracked-changes red line, then the switch line, and nothing after them"));
  assert.ok(!diff.includes("`engine.js save`, `git switch <run branch>` and nothing after them"));
});

test("step 17 calls the PushNotification first and prints the board last, because the board asks the questions", () => {
  const row = TABLE.rows[16];
  assert.ok(row[1].includes("PushNotification") && row[1].indexOf("PushNotification") < row[1].indexOf("final board"));
  assert.ok(row[1].includes("as the last message"));
  ascending(stepOf(M.body, 17), ["Call the PushNotification tool once", "then print the final board as the last message", "because text before a tool call is not the last message and the board asks the questions"]);
  assert.ok(sectionOf(M.body, "Final board").includes("Call the PushNotification tool first, then print these lines in this order"));
});

test("step 5 removes the park labels of clean issues before the build launch, with the names of labels.json, and the triage skill removes none", () => {
  const five = stepOf(M.body, 5);
  const labels = JSON.parse(read(path.join(ROOT, "contracts", "labels.json"))).map((l) => l.name);
  const park = ["needs decision", "needs design", "blocked"];
  for (const n of park) assert.ok(labels.includes(n), n);
  const removed = spansOf(five).filter((s) => s.includes("--remove-label"));
  assert.deepEqual(removed, park.map((n) => `gh issue edit "<n>" --remove-label "${n}"`));
  const build = five.indexOf("launch `build` in the same turn");
  assert.ok(build > 0);
  for (const s of removed) assert.ok(five.indexOf(`\`${s}\``) > 0 && five.indexOf(`\`${s}\``) < build, s);
  for (const s of [
    "loses each park label its `labels` hold",
    "An issue raised in this run keeps its label",
    "A call that fails is run once more, and a second failure is a board line",
    "`triage` applies and removes no label, so this item is the only removal",
  ]) assert.ok(five.includes(s), s);
  const triage = read(path.join(PLUGIN, "skills", "triage", "SKILL.md"));
  assert.ok(triage.includes("The skill applies no label") && !triage.includes("--remove-label"));
});

test("solve-issue prints the halt line as it is, and <number> there is the issue number", () => {
  const diff = sectionOf(I.body, "Differences");
  assert.ok(diff.includes("Where a red line holds `<number>`, the halt line and the second title line, the line is printed as it is and `<number>` is the issue number, because the brief fixes that text"));
  assert.ok(!diff.includes("`<milestone>` and `<number>` do not exist"));
  assert.ok(read(path.join(PLUGIN, "scripts", "engine", "fold.js")).includes("Milestone ${number[1]} halted before the PR"));
});

test("the board takes parked, failed and unfolded of the state result of step 1, and fixCount is not used", () => {
  const one = stepOf(M.body, 1);
  assert.ok(one.includes("Keep `parked`, `failed` and `unfolded` for the board, which lists those this run did not settle, because an entry at 8, 10 or 15 never runs steps 3 to 7"));
  assert.ok(one.includes("`fixCount` is not used, because `fold` counts"));
  const board = sectionOf(M.body, "Final board");
  assert.ok(board.includes("`parked` and `failed` of the `state` result of step 1 that steps 5 and 7 did not raise"));
  assert.ok(board.includes("`unfolded` of step 1"));
});

test("departures are written before the close-out deletes the run branch, and step 9 no longer reads them", () => {
  const stop = sectionOf(M.body, "End and stop rules");
  for (const s of [
    "`<run folder>/departures.md` is written by each of steps 14, 15 and 16 before that step changes anything",
    "because step 14's merge deletes the local run branch",
    "When the log line fails because the run branch does not exist, the file that is there stays",
  ]) assert.ok(stop.includes(s), s);
  assert.ok(!itemOf(stepOf(M.body, 9), 3).includes("departures.md"));
  assert.ok(sectionOf(M.body, "Final board").includes("`<run folder>/departures.md`"));
});

test("the launch tables pass no resumeFromRunId, with its reason", () => {
  assert.ok(sectionOf(M.body, "Launch tables").includes("Pass no `resumeFromRunId`, because a resumed workflow replays the results of a tree that moved"));
});

test("the PushNotification of steps 5 and 7 runs only when an issue was raised", () => {
  const five = stepOf(M.body, 5);
  assert.ok(five.includes("When items 1 to 3 raised an issue, call the PushNotification tool once with the numbers of the issues raised. A run that raised no issue calls no PushNotification here."));
  const seven = stepOf(M.body, 7);
  assert.ok(seven.includes("call the PushNotification tool with the numbers of every issue raised or blocked in this step, and not when there are none"));
});

const contains = (text, strings) => {
  for (const s of strings) assert.ok(text.includes(s), s);
};
const TRIAGE = read(path.join(PLUGIN, "skills", "triage", "SKILL.md"));
const CLOSE = read(path.join(PLUGIN, "skills", "solve-milestone", "references", "close-out.md"));

test("step 3 writes folded: none beside since when the first brief lists no folded issue, and adds no line to SKILL.md", () => {
  contains(stepOf(M.body, 3), ["When `folded` of the first `brief` of this step is `[]`, the run writes `folded: none` into the text of the step 1 task item beside `since`, because a value held only in context is lost at compaction"]);
  assert.ok(M.body.split("\n").length < 500, "SKILL.md stays under 500 lines");
});

test("triage, remediation, parking, label removal and build leave out the folded issues, because build refuses one", () => {
  contains(stepOf(M.body, 3), ["`issues` in that file and in steps 4 and 5 means the `issues` of the brief without each number its `folded` lists, because a folded issue is built already and `build` refuses it"]);
  contains(itemOf(stepOf(M.body, 5), 5), ["that its `folded` does not list"]);
  contains(stepOf(M.body, 5), ["less each number its `folded` lists"]);
  const build = sectionOf(M.body, "Launch tables").split(/^(?=### )/m).find((p) => p.startsWith("### build\n"));
  contains(build, ["each clean issue that `folded` does not list, as `{number, dependsOn, labels}`"]);
  assert.ok(!/advisory/i.test(M.text), "triage returns no advisories, so the run names none");
  contains(TRIAGE,["each issue of the first brief that its `folded` does not list, as `{number, labels}` as printed", "Keep `runFolder`, `files`, `issues`, `folded`, `edges` and `outside` from its output"]);
});

test("the criteria fix reads a fresh range, a range that is no longer empty gets a full review, and the redesign reads a fresh range.diff", () => {
  const nine = stepOf(M.body, 9);
  contains(itemOf(nine, 9), [
    "run the brief line and then the range line again, because `range.diff` is the one of before the fix",
    "any other `kind` goes back to the version line and the CHANGELOG commit of step 8 and then to item 1 of step 9, a full review, not to step 10, because the fix committed code that no review saw",
    "because an empty range at step 8 left no `version.json`, so a return to the CHANGELOG commit alone would reach `ready` with no version to set",
  ]);
  assert.ok(!itemOf(nine, 9).includes("goes back to the CHANGELOG commit of step 8"), "the return starts at the version line, which an empty range skipped");
  contains(itemOf(nine, 6), ["Run the save line of step 8, because a fix that died with edits leaves an unclean tree, which the gate refuses, then start the gate line again as in item 3, where an empty range starts no gate"]);
  contains(itemOf(nine, 6), ["When the list held `gate-unit`, add `--answers \"<run folder>/answers-<k>.json\"` to that gate line, because after a fix of documents alone `gate.js` then reruns only the failed test files the `gate-unit` answer names."]);
  contains(itemOf(nine, 7), ["run the brief line, because the planner reads `range.diff`"]);
});

test("departures.md is written by each of steps 14, 15 and 16 over what is there, and an entry at 15 with no branch reads the pull request", () => {
  const stop = sectionOf(M.body, "End and stop rules");
  contains(stop, [
    "is written by each of steps 14, 15 and 16 before that step changes anything, over what is there, because a run folder outlives a run and a file of an earlier run on the same branch holds that run's lines",
    "When the log line fails because the run branch does not exist, the file that is there stays, because step 14's merge deletes the local run branch",
    "an entry at 15 with no local run branch takes the lines from the commits of the pull request, as item 1 of `close-out.md` reads them, and writes the file",
  ]);
  assert.ok(!stop.includes("a file that exists is not written again"));
  for (const n of [14, 15, 16]) contains(stepOf(M.body, n), ["Write `departures.md` by the end rule first."]);
  assert.ok(!stepOf(M.body, 16).includes("skips a file that exists"));
});

test("step 7 writes the unmerged work line into its task item, and step 16 passes the run branch to clean and reads the reference file after it", () => {
  contains(stepOf(M.body, 7), [
    "Write `unmerged work: #<n>, #<m>` into the text of the task item of this step for each entry of `failed` with a non-null `commit`, because step 16 runs after compaction and the text of a task item survives it",
  ]);
  const sixteen = stepOf(M.body, 16);
  const clean = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" clean --run "<run branch>" --repo "<root>"';
  assert.deepEqual(spansOf(sixteen), [clean]);
  contains(sixteen, [
    "The line below prints `left`, `unmerged`, `lock` and `failed`.",
    "Leave out `--run \"<run branch>\"` when `state` printed no run branch.",
    "Then read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-end.md` with the Read tool and follow it with `unmerged` and the `unmerged work:` text of the task item of step 7, after the lock line and before step 17.",
    "An exit other than 0 is the line `Clean failed: <line>` in place of the lock line, and `run-end.md` still runs with the `unmerged work:` text alone, because a failed `clean` loses only `unmerged`, which the task item names as well. Step 17 runs after it.",
  ]);
  assert.ok(!M.body.includes("clean --repo"), "no clean line without --run");
});

test("step 7 names the tries spent of 3 in the Blocked comment and the red line, keeps the opener bytes, and the board prints a state entry with ? tries", () => {
  const seven = stepOf(M.body, 7);
  contains(seven, [
    "it opens with `\u{1F534} Blocked - #<n> failed <tries> of 3 tries`, where `<tries>` is the `tries` of the `failed` entry",
    "print `\u{1F534} #<n> blocked after <tries> of 3 tries: <failure> Default: the issue stays open and the next run builds it again.`",
  ]);
  assert.ok(!M.body.includes("three tries"), "no place of the skill says three tries");
  assert.ok(M.body.includes("\u{1F534} Blocked - #<n> failed"), "the opener keeps its bytes");
  const board = sectionOf(M.body, "Final board");
  assert.ok(board.includes("A `failed` entry taken from the `state` result prints the red line of step 7 with `<tries>` written `?`, because the `state` result carries no count."));
});

test("step 7 and the final board keep the unfinished-work sentence of a refused try whole, because a person finishes that work with the two commands it names", () => {
  const sentence = "A `failure` that holds `Unfinished work in` names finished work that a refused try left uncommitted in a checkout: keep that sentence whole in the code span of the comment and in the red line, because it names the files, the message file and the commands that finish the work, and the next run stops on the tracked changes until a person runs them.";
  contains(stepOf(M.body, 7), [sentence]);
  assert.ok(stepOf(M.body, 7).indexOf(sentence) > stepOf(M.body, 7).indexOf("print `\u{1F534} #<n> blocked after <tries> of 3 tries: <failure>"));
  const board = sectionOf(M.body, "Final board");
  const line = "A red line whose failure holds `Unfinished work in` keeps that sentence whole, as step 7 says.";
  assert.equal(M.body.split(line).length - 1, 1);
  const bullets = board.split("\n").filter((l) => l.startsWith("- "));
  assert.ok(bullets.some((b) => b.startsWith("- One red line for every parked question") && b.includes(line)), "the sentence ends the parked-question bullet");
});

test("the final board reads the issues by the milestone number, so an all-digit title is no issue number, and drops pull requests", { skip: spawnSync("jq", ["--version"]).status !== 0 && "jq is not installed" }, () => {
  const BOARD = 'gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=all&per_page=100" --paginate --jq \'.[] | select(has("pull_request") | not) | {number, state: (.state | ascii_upcase), labels: [.labels[].name]}\'';
  assert.equal(spansOf(M.body).filter((s) => s === BOARD).length, 1);
  assert.ok(!spansOf(M.body).some((s) => s.includes("--milestone '<title>'")));
  contains(I.body, ["The board lists the one issue, from `gh issue view \"<issue>\" --json state,labels`, and no milestone line"]);
  const filter = /--jq '([^']+)'/.exec(BOARD)[1];
  const input = JSON.stringify([{ number: 4, state: "open", labels: [{ name: "parked" }] }, { number: 5, state: "closed", pull_request: {}, labels: [] }, { number: 6, state: "closed", labels: [] }]);
  const out = spawnSync("jq", ["-c", filter], { input, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.split(/\r?\n/).filter(Boolean), ['{"number":4,"state":"OPEN","labels":["parked"]}', '{"number":6,"state":"CLOSED","labels":[]}']);
});

test("the brief before build holds a changed issue, drops an outside one and an issue no longer listed", () => {
  contains(stepOf(M.body, 5), [
    "each in its `changed`, which is held, and each in its `outside`, because a run builds only what was triaged as written",
    "`Notice: #<n> changed after its triage, so it was not built in this run.`",
    "an issue the brief no longer lists is dropped",
  ]);
});

test("the launch of step 5 leaves out an issue whose cross-repo dependency is open or unreadable, with one notice per entry, and solve-issue holds neither notice", () => {
  const five = stepOf(M.body, 5);
  const OPEN = "`Notice: #<n> waits on <owner>/<name>#<m>, which is open.`";
  const UNREAD = "`Notice: #<n> waits on <owner>/<name>#<m>, whose state could not be read.`";
  const HOLD = "The launch also leaves out each issue that an entry of `waits` lists with a `state` other than `closed`, held as an issue of `changed` is, and an issue whose `waits` entries are all `closed` stays in the launch, because building ahead of a dependency that is open or unread can ship a client before its API.";
  contains(five, [
    HOLD,
    `Each \`waits\` entry whose \`state\` is \`open\` prints ${OPEN}`,
    `each whose \`state\` is \`unknown\`, or any value other than \`open\` and \`closed\`, prints ${UNREAD}, because the hold fails closed`,
    "with `<n>` the `issue`, `<owner>/<name>` the `repo` and `<m>` the `number` of the entry",
    "once per entry, so an issue with two such entries prints two notices and is left out once",
    "An issue in `changed` and in `waits` prints both notices, because each names its own reason",
    "An entry whose `issue` the `folded` list holds prints nothing, because that issue is built already and `build` refuses it, and an empty `waits` holds no issue and prints no notice",
    "The hold reads `waits` alone and never `edges` or `dependsOn`, because `waits` lists a dependency outside the milestone, same repo or not, and the `dependsOn` rule holds one inside it",
    "A waiting issue is still triaged, remediated and parked as before, and only the `build` launch leaves it out, because the hold is a board notice and the run never waits on a person",
    "the final board lists each held issue as `#<n> not built.`",
  ]);
  const changedEnd = five.indexOf("`Notice: #<n> changed after its triage, so it was not built in this run.` and an issue the brief no longer lists is dropped.");
  const ends = five.indexOf("With no such issue and nothing folded the run ends.");
  assert.ok(changedEnd >= 0 && ends > changedEnd, "the existing sentences keep their order");
  for (const s of [HOLD, OPEN, UNREAD]) {
    const at = five.indexOf(s);
    assert.ok(at > changedEnd && at < ends, `${s} stands after the changed notice sentence and before the end sentence`);
  }
  for (const s of [OPEN, UNREAD, "waits on <owner>"]) assert.ok(!I.body.includes(s), `solve-issue holds no ${s}`);
});

test("an entry runs the profile steps first, and an entry at 8 and 10 runs the brief", () => {
  const entries = sectionOf(M.body, "Entries");
  contains(entries, [
    "An entry at 8, 10, 13 or 15 first runs the read-config line, the `domainSkills` expansion and the `.project/` Glob of step 3, because the launch tables read their results and an entry skips steps 3 to 7",
    "then the brief line of step 9 item 1, because the folded titles and the `issue-<n>.md` files come from it, then step 10",
  ]);
  assert.ok(!entries.includes("`commit` of `<run folder>/finish.json`"), "ship prints the sha");
  const eight = stepOf(M.body, 8);
  assert.ok(eight.indexOf("An entry at 8 starts here.") >= 0 && eight.indexOf("An entry at 8 starts here.") < eight.indexOf("Run the save line"));
  contains(eight, ["An entry at 8 runs the brief line of step 9 item 1 after the switch, because the folded titles and the `issue-<n>.md` files that the CHANGELOG commit reads come from it"]);
});

test("the ci fix file follows a fold that was not refused, the ci entry stays until a fix answer clears it, and the list drops nits and large drift", () => {
  const thirteen = stepOf(M.body, 13);
  contains(thirteen, [
    "`next` `fix` with `checks`",
    "with no file `<run folder>/ci-fix-<pr>.json`",
    "the fix list is the one-entry list `id: \"ci-<pr>\"`",
    "`where` the names in `checks`",
    "then items 6 to 8 of step 9",
    "then `ship` again",
    "With that file present it is still red: merge nothing",
    "go to step 16",
    "the file is written with that list after a `fold --fix` that was not refused, never before",
    "The `ci-<pr>` entry stays in the list that item 5 rebuilds until a verify answer of `fix` is `fixed` for its id, so a fix that returned null is not followed by a push of the same content",
  ]);
  const five = itemOf(stepOf(M.body, 9), 5);
  contains(five, [
    "every `open` finding of `<run folder>/finish.json` whose severity is none of `nit`, `drift-large` or `hand-check`",
    "A `hand-check` entry is no open item for item 8, item 9 and the step 9 row of the table, so `fold --halt` never lists it and an empty range with only `hand-check` entries goes to step 15",
  ]);
});

test("the merged pull request is read with isCrossRepository and a limit of 100, and <number> is the key that state prints", () => {
  const spans = spansOf(sectionOf(M.body, "Entries"));
  assert.ok(spans.includes('gh pr list --state merged --head "<run branch>" --base "<integrationBranch>" --limit 100 --json number,isCrossRepository'));
  contains(sectionOf(M.body, "Entries"), ["ignore each with `isCrossRepository` true, because a fork can use the same branch name, and the first left is `<pr>`", "An entry at 15 runs the line of step 1 once more after it, which takes the lock for the branch that is built next"]);
  contains(sectionOf(M.body, "Values"), ["`<number>` is the `number` that `state` prints, the milestone number on a milestone run and null on an issue run"]);
  contains(stepOf(M.body, 1), ["Read `step`, `runBranch`, `runFolder`, `number`,"]);
  contains(CLOSE, ["whose `isCrossRepository` is false, because a fork can use the same branch name"]);
  contains(I.body, ["An entry at 15 runs the step 1 line once more after it, which takes the lock again for the branch that is built next"]);
});

test("each skill that reads another skill says what the plugin-root variable stands for in the read file", () => {
  const line = "The Read tool substitutes no plugin-root variable, so a path that file writes with it is the same path under `${CLAUDE_PLUGIN_ROOT}`";
  contains(stepOf(M.body, 3), [line]);
  contains(I.body.slice(0, I.body.indexOf("\n## Differences")), [line]);
});

test("a refused redesign names bound, and a Write to an existing file is read first", () => {
  contains(itemOf(stepOf(M.body, 9), 7), ["A redesign refused with `bound` changes nothing, and the loop goes on, and any other exit 1 is the red line of item 8"]);
  contains(sectionOf(M.body, "Values"), ["Before a Write to a file that exists, Read it once first, because the Write tool refuses to overwrite an unread file"]);
});

const RECORD = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" update --run "<run branch>" --record --round "<round>" --answers "<run folder>/record-<round>.json" --repo "<root>"';
const CONFLICT_RED = "\u{1F534} conflict: <id> asks for <text>, #<n> says \"<criterion>\". Default: the criterion stands.";

test("step 9 item 5a runs the brief line, answers fixed and open from restated, records them in one call and goes to ready with no review", () => {
  const nine = stepOf(M.body, 9);
  const start = nine.indexOf("\n5a. ");
  const end = nine.indexOf("\n6. ");
  assert.ok(start > nine.indexOf("\n5. ") && end > start, "item 5a stands between item 5 and item 6");
  const a = nine.slice(start, end);
  assert.deepEqual(spansOf(a), [RECORD]);
  ascending(a, [
    "Run the brief line of item 1 and read `restated` of its output, because a writer can edit a folded issue's body while the review and the gate run, and `brief` lists a restated issue in `restated` until `--record` answers it",
    "With `restated` empty, go on to item 6",
    "Read `<round>`, the `round` of `<run folder>/finish.json`, with the Read tool",
    "`fixed` for each open entry of the fix list with `mustFix` true whose `where` starts with the absolute path of the `issue-<n>.md` file of the run folder followed by a space and the opening words of a criterion, for an `<n>` that `restated` lists, when those words are no longer in the issue file, read with the Read tool, because the finding judged the code against a criterion the person has since changed or removed",
    "`open` for each finding in the state `decision` of `<run folder>/finish.json` whose `Conflict:` line in the output of the log line of item 3 names an issue that `restated` lists, because the person changed the criterion and the next round builds what the finding asked for",
    "`Conflict: <id> (#<n> \"<opening words of the criterion>\")`",
    "An entry whose `where` names a source file or a gate command, an entry about a missing `Cause:` line or a destination run, an entry whose opening words the issue file still holds, and a `decision` finding whose `Conflict:` line names an issue outside `restated`, are left as they are, because `--record` closes only a finding about a criterion the person changed or removed, and an edit that leaves the criterion alone, a typo fix included, answers none",
    "to `<run folder>/record-<round>.json` with the Write tool, an empty array when none matches, and record them in one call, because `--record` takes no `--introduced`, needs `<round>` and removes the `restated` list that `brief` keeps, so a later brief lists no issue this round has answered",
    "A call that exits with a code other than 0 is one red line holding its `stop`, `error` or stderr text, and the run ends with nothing pushed",
    `\`${RECORD}\``,
    "build the list again by item 5",
    "A list with no entry whose `mustFix` is true goes to step 10 by item 9 with no review between `--record` and `ready`, because the person who restates a criterion vouches the code meets it",
    "The main session edits a folded issue's body only to write a person's words from this session, quoted with their date in the edit, because otherwise a run could rewrite a criterion to fit its code and close its own finding",
  ]);
  assert.ok(!a.includes("--introduced \""), "the record line gives no --introduced");
});

test("the red lines list the conflict line of prBody byte for byte, and the board prints it from pr-body.md only for a run that reached ready", () => {
  assert.ok(redLines(M.body).includes(CONFLICT_RED));
  assert.ok(read(path.join(PLUGIN, "scripts", "engine", "ready.js")).includes('`\u{1F534} conflict: ${f.id} asks for ${span(f.text)}, #${c.n} says "${quoted(c.criterion)}". Default: the criterion stands.\\n`'));
  const board = sectionOf(M.body, "Final board");
  const bullets = board.split("\n").filter((l) => l.startsWith("- "));
  const at = bullets.findIndex((b) => b.includes("One red line for every parked question"));
  assert.ok(at >= 0 && bullets.length === at + 2, "one bullet after the parked-question bullet");
  const bullet = bullets[at + 1];
  contains(bullet, [
    "`<run folder>/pr-body.md` with the Read tool",
    "each line of it that is the conflict line of the red lines as one red line, folded to one line",
    "Only when `ready` passed inside a `ship` of this run, which a `push`, a `merge`, red checks or a `stop` with a `line` shows, or the run entered at 13 or 15",
    "because a run folder outlives a run and a `pr-body.md` of an earlier run on the same branch holds that run's lines",
    "prints nothing when `pr-body.md` is missing or holds no conflict line, and nothing for a run in which `ready` did not pass",
  ]);
});

const PROGRESS_FILE = path.join(PLUGIN, "skills", "solve-milestone", "references", "progress.md");
const PROGRESS_REF = "${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md";
const PROGRESS_LAUNCH = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --launched "<n>,<n>" --repo "<root>"';
const PROGRESS_WAIT = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --wait --repo "<root>"';
const PROGRESS_REVIEW = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --repo "<root>"';
const PROGRESS_SAVE = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --final --repo "<root>"';
const PROGRESS_BOARD = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --final --filed "<k>:<n>,<k>:<n>" --shipped "<n>,<n>" --repo "<root>"';
const SKIPPED = "Summary skipped: <reason>";
const NEXT = "Next: review and checks";
const CHECK_LINE = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/gate.js" --run "<run branch>" --check --repo "<root>"';
const CHECK_SKIPPED = "Mid-build check skipped: <reason>";
const P = fs.existsSync(PROGRESS_FILE) ? read(PROGRESS_FILE) : "";
const progressSection = (name) => {
  assert.ok(P !== "", "references/progress.md exists");
  return sectionOf(P, name);
};

test("progress.md is a new reference file with the sections Launch, Watcher, Review turn and Final board, in plain UTF-8 with LF ends and no em dash, and SKILL.md holds no copy of its lines or of the first three headings", () => {
  assert.ok(fs.existsSync(PROGRESS_FILE), "references/progress.md exists");
  const raw = fs.readFileSync(PROGRESS_FILE);
  assert.notEqual(raw[0], 0xef, "a BOM");
  assert.ok(!raw.includes(0x0d), "a CR");
  assert.ok(raw.toString("utf8").endsWith("\n"), "a final line feed");
  assert.ok(!raw.toString("utf8").includes("\u2014"), "an em dash");
  assert.ok(!fs.existsSync(path.join(PLUGIN, "skills", "solve-milestone", "progress.md")), "progress.md is not beside SKILL.md");
  assert.deepEqual(P.split("\n").filter((l) => l.startsWith("## ")), ["## Launch", "## Watcher", "## Review turn", "## Final board"]);
  const lines = M.body.split("\n");
  // The final board of SKILL.md has its own `## Final board` heading, so only the three older headings are checked there.
  for (const heading of ["## Launch", "## Watcher", "## Review turn"]) assert.ok(!lines.includes(heading), `SKILL.md holds ${heading}`);
  for (const line of [PROGRESS_LAUNCH, PROGRESS_WAIT, PROGRESS_REVIEW, PROGRESS_SAVE, PROGRESS_BOARD]) assert.ok(!spansOf(M.body).includes(line), `SKILL.md holds ${line}`);
  assert.ok(!spansOf(M.body).some((s) => s.includes(" progress --run ")), "SKILL.md holds a progress line");
});

test("the five progress lines and the check line stand in their sections byte for byte, and each passes only flags its script knows and --repo \"<root>\"", () => {
  assert.deepEqual(shellLines(P), [PROGRESS_LAUNCH, PROGRESS_WAIT, CHECK_LINE, PROGRESS_REVIEW, PROGRESS_SAVE, PROGRESS_BOARD]);
  assert.deepEqual(shellLines(progressSection("Launch")), [PROGRESS_LAUNCH]);
  assert.deepEqual(shellLines(progressSection("Watcher")), [PROGRESS_WAIT, CHECK_LINE]);
  assert.deepEqual(shellLines(progressSection("Review turn")), [PROGRESS_REVIEW]);
  assert.deepEqual(shellLines(progressSection("Final board")), [PROGRESS_SAVE, PROGRESS_BOARD]);
  for (const line of shellLines(P)) {
    assert.ok(line.includes('--repo "<root>"'), line);
    const values = Object.fromEntries([...line.matchAll(/<([^<>]+)>/g)].map((m) => [m[1], m[1] === "root" ? ROOT : "1"]));
    const out = runLine(`${line} --zzz`, values, { cwd: ROOT, env: process.env, pluginRoot: PLUGIN });
    assert.notEqual(out.status, 0, line);
    assert.match(out.stdout + out.stderr, /unknown (flag|argument) --zzz/, `${line} -> ${out.stdout}${out.stderr}`);
  }
  const progressFlags = read(path.join(PLUGIN, "scripts", "engine", "progress.js"));
  for (const flag of ["run", "launched", "wait", "final", "filed", "shipped", "repo"]) assert.ok(progressFlags.includes(`"${flag}"`), flag);
});

test("no line of progress.md starts with the red marker, and the only lines the session writes are the two skipped lines and the next line", () => {
  for (const line of P.split("\n")) assert.ok(!line.trimStart().startsWith(RED), `a line starts with the marker: ${line}`);
  assert.deepEqual([...new Set(spansOf(P).filter((s) => !/^node /.test(s)))].sort(), [CHECK_SKIPPED, NEXT, SKIPPED].sort());
  contains(P, [
    "A summary gates nothing, so a failed `progress` line prints the skipped line below and the run goes on, with no red marker",
    "The session writes no text of its own: the only lines it prints are the red lines of the turn, the `lines` of a `progress` result as they are, the skipped line, the mid-build skipped line of `## Watcher` and the next line of `## Review turn`.",
    "text before a tool call is not the last message",
  ]);
});

test("progress.md Launch runs the launch line once, before the build launch, and prints the red lines then the lines in the last message", () => {
  const launch = progressSection("Launch");
  ascending(launch, [
    "in the turn that launches `build`, after the brief line and the Trello start section of step 5 and before the `build` launch",
    "`<n>,<n>` is the `number` of each issue of that launch joined by commas, because the call replaces the whole `progress.json` of the run folder",
    `\`${PROGRESS_LAUNCH}\``,
    "A launch that holds no issue runs no `progress` line and starts no watcher, because step 5 launches no `build` for it",
    "The last message of that turn holds, after the last tool call of the turn, the \u{1F534} lines the turn printed, each as step 5 printed it, then each entry of `lines` of the result as it is, one to a line, and no other text",
    "because text before a tool call is not the last message",
  ]);
  contains(launch, [
    "When `watch` of the result is true, the same turn starts the line of `## Watcher` after the `build` launch",
    "after the `build` launch. `watch` is true when at least 2 launched issues are left and the run branch is not an `issue/` branch, with or without waves, because the end of `build` reports the last one.",
    "With `watch` false or absent no watcher starts",
    "a `solve-issue` run has no `lines` and a false `watch`",
  ]);
});

test("progress.md Watcher starts the line in the background, reads its end notice as a gate's, and follows each result, failure and the return of build", () => {
  const watcher = progressSection("Watcher");
  assert.doesNotMatch(watcher, /wave/i, "## Watcher holds a rule for a wave result");
  ascending(watcher, [
    "The watcher reports finished issues while `build` runs. It is a separate background command, so the `build` launch keeps its fields and values and the build starts, orders and finishes issues as it does without it:",
    `\`${PROGRESS_WAIT}\``,
    "as a background Bash command with `run_in_background: true` and `timeout: 7200000`, as step 9 starts `gate.js`",
    "keeps the task id it is given for TaskStop",
    "reads its one JSON line, as for a gate",
    "A `board` result starts the next watcher with the line above when its `watch` is true and then prints its `lines` as the last message of that turn, and prints them with no new watcher when `watch` is false.",
    "A watcher that ends with `idle` is started again with the same line and prints nothing",
    "one that ends with `ended` starts none and prints nothing",
    "A `progress` line that exits other than 0, a `--wait` `stop` included, prints `Summary skipped: <reason>` with `<reason>` the `stop`, `error` or stderr text folded to one line, and starts no further watcher",
    "When `build` returns, an `error` and a `build` that does not run included, the run stops the watcher with TaskStop",
    "a watcher the run can no longer name ends by the `ended` rule",
    "an end notice that arrives after `build` returned starts no watcher and prints nothing, because step 9 prints the board",
  ]);
});

test("progress.md Watcher states the mid-build check after the watcher rules: its line, when it starts, its one fix in check mode, its skipped line and the end of build", () => {
  const watcher = progressSection("Watcher");
  assert.deepEqual(spansOf(watcher), [PROGRESS_WAIT, CHECK_LINE, CHECK_SKIPPED]);
  ascending(watcher, [
    "because step 9 prints the board.",
    `\`${CHECK_LINE}\``,
    "- A `board` result whose `check` is true starts it as a background Bash command with `run_in_background: true` and `timeout: 7200000`, whether its `watch` is true or false, and keeps the task id it is given for TaskStop",
    "- The check starts in the turn of that `board` result, after the next watcher when one starts and before the `lines`, so the `lines` stay the last message of the turn and the `build` launch is never held.",
    "- A `board` result whose `check` is false, an `idle` result and an `ended` result start no check, and a `solve-issue` run, which starts no watcher, starts none.",
    "- One check or check fix runs at a time, and a `check` that is true while either runs starts nothing.",
    "- At the end notice of a check the run reads its one JSON line, as for a gate. Exit 0 with no gate of `status` `timeout` prints nothing.",
    "- Exit 1 launches `fix` once with `mode` `check`, printing nothing, with one list entry for each gate of the printed JSON with `status` `fail`: `{id: \"check-<name>\", source: \"gate\", severity: \"important\", where: <command>, text: \"The <name> command failed during the build, log <log>\", mustFix: true}`",
    "- That launch passes `run`, `runFolder`, `runner`, `engine`, `rules` and `config` as the `fix` launch table of `SKILL.md` says, `list` as above, `issues` as the `<run folder>/issue-<n>.md` paths of the `issues` of the printed JSON, `destinations` `[]` because a check runs no device test, `round` 1, and no `range` or `redesign` because no review verifies a check fix.",
    "- The run calls no `fold --fix`, `finish.js update` or `git switch` for a check fix, does not rerun the check after it and launches no second fix for the same check, so a check fix spends none of the 3 fix rounds of the milestone end.",
    "prints one line with no red marker and the run goes on, because the final gate runs the same commands",
    `\`${CHECK_SKIPPED}\``,
    "- A check that exits other than 0 or 1, a check that does not start, and a check `fix` that returns `{error}` or does not run print that line in place of any red line, with `<reason>` the `stop`, `error` or stderr text folded to one line.",
    "- A check `fix` whose `ran` is false prints that line with `<reason>` `the fix did not land`.",
    "- A check whose printed JSON holds a gate with `status` `timeout` prints that line once with `<reason>` `timed out: <names>`, the names of those gates joined by `, `, and on exit 1 the fix still launches for the gates with `status` `fail` alone.",
    "- When `build` returns, an `error` and a `build` that does not run included, a running check is stopped with TaskStop, a watcher end notice that arrives afterwards starts no check, and an end notice of a check that arrives after `build` returned launches no fix and prints nothing.",
    "- A running check fix is waited for before step 8, and before step 16 on a run that ends before step 8, because its fold is refused once the run branch is checked out and step 16 releases the run lock.",
    "- After compaction the run waits for the end notice of the check or check fix it started and starts no second one.",
  ]);
});

test("the fix launch table of SKILL.md names the check mode and leaves range out in it", () => {
  const fix = sectionOf(M.body, "Launch tables").split(/^(?=### )/m).find((p) => p.startsWith("### fix\n"));
  const rows = fix.split("\n");
  assert.ok(rows.includes("| `mode` | `fix`, `redesign` or `check` |"), "the mode row");
  assert.ok(rows.includes("| `range` | `<before>..<run branch>`, or `origin/<integrationBranch>...<run branch>` when `redesign` holds an entry, required in `fix` mode and left out in `check` mode |"), "the range row");
});

test("progress.md Review turn runs the plain progress line before the gate and the review, and ends the turn with the red lines, the lines and the next line", () => {
  const review = progressSection("Review turn");
  ascending(review, [
    "in the turn of item 3 of step 9 with `<k>` 1, before the gate line and the `review` launch",
    `\`${PROGRESS_REVIEW}\``,
    "The last message of that turn holds, after its last tool call, the \u{1F534} lines that step 7 printed for the entries of `parked` and `failed` of `build`, then each entry of `lines`, then `Next: review and checks`, because `build` reports parked and failed issues only when it returns",
    "A failed `progress` line in that turn, a missing `progress.json` of a run that entered at step 8 included, prints `Summary skipped: <reason>` in place of the lines, and `Next: review and checks` still follows it",
  ]);
});

test("steps 5, 6 and 9 and solve-issue point to progress.md in sentences that extend existing lines, and SKILL.md stays under 500 lines", () => {
  const five = stepOf(M.body, 5);
  const sentence5 = `A launch that holds at least one issue reads \`${PROGRESS_REF}\` with the Read tool in the same turn and follows its \`## Launch\` section, and a failed \`progress\` line of that file is its skipped line and no red line, because a summary gates nothing and the end rule shows a failed command as a red line otherwise.`;
  assert.ok(five.trimEnd().endsWith(sentence5), "step 5 ends with the sentence");
  const line5 = five.split("\n").find((l) => l.includes(sentence5));
  assert.ok(line5.includes("steps 6 and 7 are marked skipped and the run goes on at step 8."), "the sentence extends the last paragraph of step 5");
  assert.ok(five.indexOf(sentence5) > five.indexOf("launch `build` in the same turn"), "the sentence follows the launch text");

  const six = stepOf(M.body, 6);
  const sentence6 = `At each end notice of the watcher, the run follows the \`## Watcher\` section of \`${PROGRESS_REF}\`, and when \`build\` returns it stops the watcher with TaskStop, because step 9 prints the board.`;
  assert.ok(six.includes(sentence6), "step 6 holds the sentence");
  assert.ok(six.split("\n").find((l) => l.includes(sentence6)).startsWith("Launch `build` with the launch table."), "the sentence extends the paragraph of step 6");

  const item3 = itemOf(stepOf(M.body, 9), 3);
  const sentence9 = `When \`<k>\` is 1, follow the \`## Review turn\` section of \`${PROGRESS_REF}\` in this turn, before the gate line and the \`review\` launch, because \`build\` reports parked and failed issues only when it returns.`;
  ascending(item3, [sentence9, "Wait for the end notice of the gate"]);
  assert.ok(item3.split("\n").find((l) => l.includes(sentence9)).startsWith("3. In one turn, start the gate line"), "the sentence extends the line of item 3");

  const diff = sectionOf(I.body, "Differences");
  assert.ok(diff.split("\n").includes("- A `solve-issue` run prints no waves and starts no watcher, even when its issue sits in a milestone, because `progress` returns no `lines` and a false `watch` for an `issue/` run branch."));
  assert.ok(!I.text.includes("progress.md"), "solve-issue names no file, because it reads the table of solve-milestone");
  assert.ok(M.text.replace(/\n$/, "").split("\n").length < 500, "SKILL.md stays under 500 lines");
  assert.equal(TABLE.rows.length, 17);
  assert.ok(!TABLE.rows.some((r) => r.join(" ").includes("progress")), "no table cell names progress");
});

const FINAL_READ = (what) => `read \`${PROGRESS_REF}\` with the Read tool and run the ${what} line of its \`## Final board\` section`;
const SENT15 = `On an empty range, ${FINAL_READ("save")} before the close-out, because the close-out deletes the run branch.`;
const FILED15 = "Write `filed: <k>:<n>` into the text of the task item of this step for each coherence issue that step 4 of `close-out.md` files, with `<n>` the number at the end of the URL it printed, because a value held only in context is lost at compaction.";
const SENT16 = `When the run branch still exists, ${FINAL_READ("save")} before \`clean\`, because a run that stops earlier reaches only this step.`;
const SENT17 = `${FINAL_READ("board").replace(/^read/, "Read")} first, so its \`lines\` open the board.`;
const RUN_BULLET = "Right after it, print each entry of `lines` of the step 17 board line, one to a line and as returned, and add no text of the session's own, because `progress` folds and caps each line before it returns them. A `lines` that is empty prints nothing between this line and the next.";
const SHIPPED_BULLET = "Read `<run folder>/milestone.md` with the Read tool: when it holds a `- Wave` line and the summary printed, `#<n> shipped.` is printed for no issue, because the waves already show the shipped issues, and every other line is as before. A `solve-issue` run, a milestone with no `- Wave` line, a missing `milestone.md` and a skipped summary keep `#<n> shipped.` for every shipped issue, because no wave line shows it.";
const ISSUE_BULLET = "- The final board prints the two sections `Changed from the plan:` and `Added during the build:` of the summary and no goal or waves, because an `issue/` run branch has no waves, and keeps `#<n> shipped.` for its one issue.";

test("progress.md ends with a Final board section that holds the save line and the board line byte for byte, and progress.js accepts both", () => {
  const sections = P.split("\n").filter((l) => l.startsWith("## "));
  assert.equal(sections.at(-1), "## Final board");
  assert.equal(sections.filter((s) => s === "## Final board").length, 1);
  const board = progressSection("Final board");
  assert.deepEqual(spansOf(board), [PROGRESS_SAVE, PROGRESS_BOARD]);
  for (const line of [PROGRESS_SAVE, PROGRESS_BOARD]) {
    const values = { "run branch": "milestone-1", root: ROOT, k: "1", n: "1" };
    const out = runLine(line, values, { cwd: ROOT, env: process.env, pluginRoot: PLUGIN });
    // The run folder of milestone 1 does not exist, so the call stops on that and not on its arguments.
    assert.equal(out.status, 1, `${line} -> ${out.stdout}${out.stderr}`);
    assert.match(out.stdout, /run folder is missing/, `${line} -> ${out.stdout}${out.stderr}`);
    assert.ok(!/unknown flag|needs |cannot be used|is required|takes no value/.test(out.stdout + out.stderr), `${line} -> ${out.stdout}${out.stderr}`);
  }
});

test("progress.md Final board states the rules of the save line, the board line, the flags, the skipped line and the red marker once", () => {
  const board = progressSection("Final board");
  assert.ok(P.startsWith("# Progress\n\nSteps 5, 6, 9 and 15 to 17 of `solve-milestone` and `solve-issue` read this file."), "the readers of the file");
  contains(board, [
    "Steps 15, 16 and 17 of `SKILL.md` each read this file with the Read tool before their `progress` line, because an entry at step 15 runs no earlier step and a file read before compaction is lost with it.",
    "because the merge of step 14 and the close-out on an empty range at step 15 delete the run branch and a run that stops earlier reaches only step 16",
    "`ship` saves the board before `merge`, so step 14 runs no `progress` line.",
    "- The save line prints nothing of its result, because `progress` saves the done issues and the notes to `progress.json` on each call and the board line reads them back after the run branch is gone.",
    "- The board line runs at step 17 before the PushNotification, and its `lines` open the final board right after the `Run:` line, as the `Run:` bullet of `SKILL.md` says.",
    "- Each `filed: <k>:<n>` entry of the task item of step 15 goes into one `--filed` value joined by commas, with `<k>` the number of the finding as `close-out.md` counts it from 1 and `<n>` the number of the issue it filed. A finding that close-out skips because its title exists prints no number and is not passed, and a run that filed none leaves `--filed` out.",
    "- A run that entered at step 15 passes the shipped issues of close-out as `--shipped \"<n>,<n>\"` on the save line of step 16 and on the board line, so the sections hold what GitHub shows when no `progress.json` was saved, because the save line of step 16 writes `progress.json` before the board line reads it and a saved `progress.json` wins over `--shipped`. A run that entered earlier leaves `--shipped` out, because its `progress.json` holds them.",
    "- With no run branch from `state`, no `progress` line runs and the board prints `Summary skipped: no run branch`, as `run-end.md` does for the cost record.",
    "- The failure rule above holds for each `progress` line of steps 15 to 17, a save line included: a failure to make one prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on, because the end rule would show a failed command as a red line. A failed board line prints that line in place of `lines`, and a run folder of an earlier driver version, which holds no `milestone-issues.json`, makes a `--final` call exit 1, so its board prints the skipped line and the per-issue line for every issue, which is the discovery path for an existing run.",
    "- The summary is skipped when no board line ran or the board line failed, and the per-issue line then stays for every issue, shipped ones included, because no wave line shows them. A failed save line alone skips nothing more, because the board line reads what earlier calls saved.",
    "- No summary line starts with \u{1F534}, because that marker means a person must act, and the `lines` print as returned because `progress` strips a leading \u{1F534} before it returns them.",
  ]);
  ascending(board, [
    "Steps 15, 16 and 17 of `SKILL.md` each read this file",
    `\`${PROGRESS_SAVE}\``,
    `\`${PROGRESS_BOARD}\``,
    "- The save line prints nothing of its result",
    "- The board line runs at step 17",
    "- Each `filed: <k>:<n>` entry",
    "- A run that entered at step 15 passes",
    "- With no run branch from `state`",
    "- The failure rule above holds",
    "- The summary is skipped when",
    "- No summary line starts with",
  ]);
  for (const line of P.split("\n")) assert.ok(!line.trimStart().startsWith(RED), `a line starts with the marker: ${line}`);
  assert.ok(!board.includes("\u2014"), "an em dash");
  // The session writes only the two skipped lines and the next line of its own, so this section adds no text line.
  assert.deepEqual([...new Set(spansOf(P).filter((s) => !/^node /.test(s)))].sort(), [CHECK_SKIPPED, NEXT, SKIPPED].sort());
});

test("steps 15, 16 and 17 read progress.md and run their progress line in sentences that extend existing lines, in the order the brief fixes, and step 14 reads it for none", () => {
  const lineOf = (text, sentence) => {
    const found = text.split("\n").filter((l) => l.includes(sentence));
    assert.equal(found.length, 1, `exactly one line holds: ${sentence}`);
    return found[0];
  };

  const fourteen = stepOf(M.body, 14);
  ascending(fourteen, ["Write `departures.md` by the end rule first.", "The main session runs it, as the end rules say.", "Exit 0 goes on to step 15."]);
  assert.ok(!fourteen.includes(PROGRESS_REF), "step 14 reads progress.md");

  const fifteen = stepOf(M.body, 15);
  const line15 = lineOf(fifteen, SENT15);
  assert.ok(line15.startsWith("Write `departures.md` by the end rule first."), "step 15 sentence extends the first line");
  ascending(fifteen, ["Write `departures.md` by the end rule first.", SENT15, "Run the save line and the status line of step 8.", "Then read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/close-out.md`", FILED15, "Its Trello step reads"]);
  assert.equal(lineOf(fifteen, FILED15), line15, "the filed sentence extends the same line");

  const sixteen = stepOf(M.body, 16);
  const line16 = lineOf(sixteen, SENT16);
  assert.ok(line16.startsWith("Write `departures.md` by the end rule first."), "step 16 sentence extends the first line");
  ascending(sixteen, ["Write `departures.md` by the end rule first.", SENT16, "The line below prints `left`, `unmerged`, `lock` and `failed`."]);

  const seventeen = stepOf(M.body, 17);
  const line17 = lineOf(seventeen, SENT17);
  ascending(seventeen, [SENT17, "Call the PushNotification tool once with the outcome", "then print the final board as the last message", "because text before a tool call is not the last message and the board asks the questions"]);
  assert.ok(line17.includes("Call the PushNotification tool once"), "step 17 sentence extends the one line");

  // A progress line is named by its section and never typed into a step, so the steps keep their code spans.
  assert.deepEqual(spansOf(fourteen), [MERGE, 'gh pr view "<pr>" --json state --jq .state']);
  assert.deepEqual(spansOf(sixteen), ['node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" clean --run "<run branch>" --repo "<root>"']);
  assert.ok(!spansOf(M.body).some((s) => s.includes("--final")), "SKILL.md holds no --final line");
  assert.ok(!fourteen.includes("--final") && !fifteen.includes("--final") && !sixteen.includes("--final") && !seventeen.includes("--final"));
  for (const text of [fourteen, fifteen, sixteen, seventeen]) for (const l of text.split("\n")) assert.ok(!l.trimStart().startsWith(RED), `a line starts with the marker: ${l}`);
  assert.ok(M.text.replace(/\n$/, "").split("\n").length < 498, "SKILL.md ends with fewer lines than the 498 it had before `ship`");
  const first = M.body.slice(0, M.body.indexOf("\n## Values\n"));
  assert.ok(first.length <= 15000, `${first.length} characters before ## Values`);
  assert.equal(TABLE.rows.length, 17);
  assert.ok(!TABLE.rows.some((r) => r.join(" ").includes("--final")), "no table cell names a progress line");
});

test("the final board prints the lines after the Run line and drops the shipped line only under a wave, and every other bullet keeps its place", () => {
  const board = sectionOf(M.body, "Final board");
  const bullets = board.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(bullets.length, 10, "the final board holds the same ten bullets");
  const run = bullets[0];
  assert.ok(run.startsWith("- `Run: <run branch>, <outcome>.` with the outcome one of `merged as pull request #<pr>`, `no pull request, empty range`, `halted before the PR`, `stopped at step <n>` or `stopped at pull request #<pr>, as asked`, the last as the task item of step 14 holds it."), run);
  assert.ok(run.endsWith(` ${RUN_BULLET}`), "the Run bullet ends with the sentences");
  const per = bullets[1];
  assert.ok(per.startsWith("- One line for every issue with its state, from the line below and the facts of the run: `#<n> shipped.`, `#<n> built, not merged.`, `#<n> parked.`, `#<n> blocked.`, `#<n> held, depends on #<m>.`, `#<n> outside.`, `#<n> not triaged.` or `#<n> not built.`"), per);
  assert.ok(per.endsWith(` ${SHIPPED_BULLET}`), "the per-issue bullet ends with the sentences");
  assert.ok(bullets[2].startsWith("- Print the notices"));
  assert.ok(board.includes("Call the PushNotification tool first, then print these lines in this order"));
  assert.ok(!run.includes(RED) && !per.includes(RED), "the two bullets hold no red marker");
});

test("solve-issue prints the two sections of the summary through one new bullet beside the one that lists its issue", () => {
  const diff = sectionOf(I.body, "Differences");
  const bullets = diff.split("\n").filter((l) => l.startsWith("- "));
  const at = bullets.findIndex((b) => b.startsWith("- The board lists the one issue"));
  assert.ok(at >= 0, "the bullet that lists the one issue stays");
  assert.equal(bullets[at], "- The board lists the one issue, from `gh issue view \"<issue>\" --json state,labels`, and no milestone line.");
  assert.equal(bullets[at + 1], ISSUE_BULLET);
  assert.equal(bullets.length - 1, at + 1, "the new bullet is the last of the section");
  assert.equal(bullets.filter((b) => b === ISSUE_BULLET).length, 1);
  assert.ok(!I.text.includes("progress.md"), "solve-issue names no file, because it reads the table of solve-milestone");
  assert.ok(!ISSUE_BULLET.includes(RED));
  assert.ok(I.text.replace(/\n$/, "").split("\n").length < 500, "SKILL.md stays under 500 lines");
});

const OPTIONS_FILE = path.join(PLUGIN, "skills", "solve-milestone", "references", "run-options.md");
const OPTIONS_REF = "${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-options.md";
const STATE_LINE = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --start --lock --milestone "<milestone>" --repo "<root>"';
const OPTIONS_PLAIN = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" options --run "<run branch>" --repo "<root>"';
const OPTIONS_FLAGGED = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" options --run "<run branch>" --until pr --keep-open --light --reason-file "<run folder>/options-reason.txt" --repo "<root>"';
const LIGHT_FINISH = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" light --run "<run branch>" --repo "<root>"';
const NO_REASON = "Typed on the command, with no reason given.";
const EPIC_REFUSAL = "\u{1F534} #<n> is labeled md-epic, so it takes no option.";
const O = fs.existsSync(OPTIONS_FILE) ? read(OPTIONS_FILE) : "";
const optionsSection = (name) => {
  assert.ok(O !== "", "references/run-options.md exists");
  return sectionOf(O, name);
};

test("run-options.md is a new reference file with the sections Arguments, Epic parents, The options line, Stop at the pull request and Light path, in plain UTF-8 with LF ends and no em dash, and SKILL.md holds no copy of its flagged line or its light line", () => {
  assert.ok(fs.existsSync(OPTIONS_FILE), "references/run-options.md exists");
  const raw = fs.readFileSync(OPTIONS_FILE);
  assert.notEqual(raw[0], 0xef, "a BOM");
  assert.ok(!raw.includes(0x0d), "a CR");
  assert.ok(raw.toString("utf8").endsWith("\n"), "a final line feed");
  assert.ok(!raw.toString("utf8").includes("\u2014"), "an em dash");
  assert.ok(!fs.existsSync(path.join(PLUGIN, "skills", "solve-milestone", "run-options.md")), "run-options.md is not beside SKILL.md");
  assert.deepEqual(O.split("\n").filter((l) => l.startsWith("## ")), ["## Arguments", "## Epic parents", "## The options line", "## Stop at the pull request", "## Light path"]);
  assert.deepEqual(spansOf(O), [EPIC_REFUSAL, OPTIONS_FLAGGED, LIGHT_FINISH]);
  assert.ok(!spansOf(M.body).includes(OPTIONS_FLAGGED), "SKILL.md holds the flagged line");
  assert.ok(!spansOf(M.body).includes(LIGHT_FINISH), "SKILL.md holds the light line");
});

test("the options line with no flag records a default run, and the flagged line records until pr, keepOpen, light and the reason of the file", () => {
  const repo = newRepo();
  const folder = path.join(repo.root, ".milestone-config", ".runtime", "driver", "milestone-6-x");
  const values = { "run branch": "milestone-6-x", "run folder": folder, root: repo.root };
  const go = (line) => runLine(line, values, { cwd: repo.root, env: repo.env, pluginRoot: PLUGIN });
  const saved = () => JSON.parse(fs.readFileSync(path.join(folder, "options.json"), "utf8"));
  const written = (text) => spansOf(text).find((l) => l.includes(" options --run "));
  const plainLine = written(stepOf(M.body, 1));
  const flaggedLine = written(O);
  assert.ok(plainLine && flaggedLine, "both lines are written in the skill files");
  const plain = go(plainLine);
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
  assert.deepEqual(saved(), { light: false, until: "merge", keepOpen: false, reason: null });
  fs.writeFileSync(path.join(folder, "options-reason.txt"), `${NO_REASON}\n`);
  const flagged = go(flaggedLine);
  assert.equal(flagged.status, 0, flagged.stdout + flagged.stderr);
  assert.deepEqual(saved(), { light: true, until: "pr", keepOpen: true, reason: NO_REASON });
  const unknown = go(`${flaggedLine} --zzz`);
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stdout, /unknown flag --zzz/);
});

test("run-options.md splits the argument at the first word that starts with two hyphens, lists the three options and ends every other form at the usage line with no run lock", () => {
  contains(optionsSection("Arguments"), [
    "is the text before the first word that starts with `--`, so a title that holds such a word is run by its number",
    "in any order: `--until` followed by `pr`, `--keep-open`, which only `solve-milestone` takes, and `--light`, which only `solve-issue` takes and which has no value",
    "any other word there, `--until=pr` included, an option given twice, `--until` with no value or a value other than `pr`, `--keep-open` on `solve-issue`, `--light` on `solve-milestone`, and options with no argument before them",
    "The usage line of the skill's `## Red lines`",
    "It ends the run before step 1, with no run lock.",
    "the epic lookup and the title reads take it without its options",
  ]);
  const pointer = sectionOf(M.body, "Values").split("\n").filter((l) => l.includes(OPTIONS_REF));
  assert.equal(pointer.length, 1, "one pointer in Values");
  contains(pointer[0], ["When a word of the typed text starts with `--`", "with the Read tool"]);
  assert.ok(!I.body.includes("$ARGUMENTS"));
});

test("an epic parent takes no option: run-options.md holds the red line, item 1 of Epic parents applies it after the label read, and solve-issue keeps one red line of its own", () => {
  contains(optionsSection("Epic parents"), ["as the generic red line of `solve-milestone`", "ends with no lock, drive, label or comment, because an epic builds each milestone on the merge of the one before"]);
  const one = itemOf(sectionOf(I.body, "Epic parents"), 1);
  ascending(one, ["A name equal to `md-epic`", "An epic with an option typed", OPTIONS_REF, "the path ends here"]);
  assert.equal(redLines(I.body).length, 1);
});

test("each description says that any agent or person may set the options and names them, and only solve-milestone names --keep-open and only solve-issue names --light", () => {
  const of = (file) => file.front.split("\n").find((l) => l.startsWith("description: "));
  contains(of(M), ["Any agent or person may set its options", "--until pr", "--keep-open"]);
  contains(of(I), ["Any agent or person may set its options", "--until pr", "--light for work judged small"]);
  assert.ok(!of(I).includes("--keep-open"));
  assert.ok(!of(M).includes("--light"));
  // A colon and a space would end a plain YAML scalar.
  for (const file of [M, I]) assert.ok(!of(file).slice("description: ".length).includes(": "), of(file));
  contains(sectionOf(I.body, "Differences"), ["its options are `--until pr` and `--light`, which stand after it in either order"]);
});

test("step 1 holds the options line once, after the state line, step 2 runs it after begin, a second entry at 15 runs it again and a non-zero exit ends the run", () => {
  const one = stepOf(M.body, 1);
  assert.deepEqual(spansOf(one).filter((l) => l.startsWith("node ")), [STATE_LINE, OPTIONS_PLAIN]);
  assert.equal(spansOf(M.body).filter((l) => l.includes(" options --run ")).length, 1);
  assert.ok(!spansOf(I.body).some((l) => l.includes(" options --run ")), "solve-issue runs the line of solve-milestone");
  contains(one, [
    "Every start records its options once, before it goes where `step` says",
    "For `step` 8, 10 or 15 the line runs here, and for `step` 2 it runs in step 2 after `begin`",
    "`{light, until, keepOpen, reason}`",
    "`<run folder>/options.json`",
    "each option is read from that file where it acts, so a compacted run honors it",
    "A non-zero exit is one red line, and the run ends by the end rule, because a run with no recorded options could merge against the request.",
  ]);
  contains(stepOf(M.body, 2), ["run the options line of step 1"]);
  contains(sectionOf(M.body, "Entries"), [
    "The options line of step 1 then runs again for the new run folder",
    "with the options and reason that `options.json` of the entry's run folder holds, read with the Read tool",
    OPTIONS_REF,
  ]);
  contains(optionsSection("The options line"), [
    "`<run folder>/options-reason.txt` with the Write tool",
    `\`${NO_REASON}\``,
    "with only the flags that were typed",
    "A non-zero exit is one red line, and the run ends by the end rule",
  ]);
  ascending(optionsSection("The options line"), ["options-reason.txt` with the Write tool", `\`${OPTIONS_FLAGGED}\``]);
});

test("step 14 reads options.json before the merge line, until pr follows run-options.md in its place, and the final board has that outcome", () => {
  const fourteen = stepOf(M.body, 14);
  ascending(fourteen, [
    "Write `departures.md` by the end rule first.",
    "Before the merge line, read `<run folder>/options.json` with the Read tool",
    "`until` is `pr`, run no merge line",
    OPTIONS_REF,
    "a missing file merges as without the option",
    `\`${MERGE}\``,
  ]);
  assert.ok(TABLE.rows[13][1].includes("unless `options.json` holds `until` `pr`"), "the table, which compaction keeps, names the stop");
  contains(optionsSection("Stop at the pull request"), [
    "The pull request stays open, and the run merges nothing, closes nothing and runs no close-out.",
    "Mark every task item from the merge to step 16 as skipped",
    "`stopped at pull request #<pr>, as asked` into the task item of step 14",
    "Go on at step 16, and step 17 follows it.",
    "An empty range and a `ci` result that is not green never reach the merge line, so they are handled as without the option.",
    "A later run without `--until pr` records `until` `merge`, enters at step 10 and merges, because each start records its own options.",
  ]);
  contains(sectionOf(M.body, "Final board"), ["`stopped at pull request #<pr>, as asked`"]);
});

test("the README describes both options, and its step 15 item says that --keep-open leaves the milestone open and the card in its list", () => {
  const does = sectionOf(read(path.join(PLUGIN, "README.md")), "What a run does");
  contains(does, [
    "`solve-milestone` takes `--until pr` and `--keep-open`",
    "`solve-issue` takes `--until pr`",
    "Any agent or person may set an option.",
    "in the run folder",
  ]);
  const fifteen = does.split("\n").find((l) => l.startsWith("15. "));
  assert.ok(fifteen.includes("`--keep-open` leaves the milestone open and the card in its list"), fifteen);
});

const TRIAGE_REF = "${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md";

test("run-options.md Light path says who takes it, when light is read and that the run never sizes the diff or moves itself", () => {
  contains(optionsSection("Light path"), [
    "`solve-issue` takes this path when `light` of `<run folder>/options.json` is `true`.",
    "The run reads that value with the Read tool before step 3 and before each pass of step 9, and again after compaction",
    "With `light` false, or with no `options.json`, it follows the 17 steps as they are.",
    "the run checks neither the size of the diff nor what it touches and never moves itself to the full path",
  ]);
});

test("Light path steps 3 and 4 run the profile reads and one brief with no triage, audit, comment or remediation, and keep the folded and empty-list rules", () => {
  contains(optionsSection("Light path"), [
    "Steps 3 and 4 run only the read-config line of step 3 of `solve-milestone`, the `domainSkills` expansion and the `.project/**/*.md` Glob of the Profile step",
    TRIAGE_REF,
    "and the brief line of step 3, once",
    "The run launches no `triage-issues`, runs no process audit, posts no Triage or Resolved comment and calls no `milestone-feeder:remediate`",
    "`build` refuses a `config` with no `projectPaths`",
    "keep `issues`, `folded`, `edges` and `outside` and ignore `changed`",
    "A `folded` of `[]` still writes `folded: none` into the step 1 task item",
    "`Nothing to triage: <target> has no open issue.`",
  ]);
});

test("Light path step 5 parks an outside issue, holds a waiting or changed one, builds a labeled one and adds no risk label", () => {
  contains(optionsSection("Light path"), [
    "At step 5 an issue that neither `folded` nor `outside` lists counts as clean, for the label removal and for the launch",
    "an issue whose labels hold `needs decision`, `needs design` or `blocked`, and that no rule here parks or holds, is built, and each of those labels comes off as on a full run",
    "An issue that `outside` lists parks with the question `Opened by <login>, who has no write access. Build it as written?`, the default `it stays parked until an account with write access edits it or comments` and the source `triage`",
    "An issue that waits on a dependency that is not closed, or that step 5 finds in `changed`, is held with the notice of a full run",
    "An issue that `folded` lists is built already, so no build starts, steps 6 and 7 are marked skipped and the run goes on at step 8",
    "`build` gets the issue with `dependsOn` `[]` and its own labels, with no `risk:` label added",
    "A question from the implementer that `build` returns in `parked` parks the issue, and step 7 raises it with its question and default",
    "No triage or remediation follows, because no triage answered it before",
  ]);
  // The question and default are those of the triage file, so a parked comment reads the same on both paths.
  contains(TRIAGE, ["`Opened by <login>, who has no write access. Build it as written?`", "`it stays parked until an account with write access edits it or comments`"]);
});

test("Light path step 9 runs gate.js and finish.js light in place of review on every pass, and keeps the fix loop and the ship steps", () => {
  const light = optionsSection("Light path");
  contains(light, [
    "Each pass through step 9 runs `gate.js` and launches no `review`",
    "an entry at step 8 or 10, a `ship` result with `next` `step9` and the return of item 9 to item 1",
    "so `unitTestCmd`, `preflightCmd` and the destination tests run as on a full run",
    "After the gate ends, or right after the range line on an empty range, the line below takes the place of item 4, the `finish.js write` line of round 1",
    "A `finish.js light` call that exits non-zero prints one red line holding its text, and the run ends with nothing pushed",
    "Items 5 to 9 of step 9 stand, so a failed gate, a merge conflict and a red `ci` go through the fix loop of a full run, with the verify review of `fix` and the same bound and halt line",
    "push, pull request, CI wait, merge and close-out are those of a full run",
    "The pull request body and the final board show the notice `Light run: <reason>. No triage, code review or full test suite ran.`",
  ]);
  ascending(light, ["Each pass through step 9", `\`${LIGHT_FINISH}\``, "Items 5 to 9 of step 9 stand"]);
  assert.ok(read(path.join(PLUGIN, "scripts", "finish.js")).includes("`Light run: ${options.reason}. No triage, code review or full test suite ran.`"));
});

test("the finish.js light line passes only flags its script knows and --repo \"<root>\"", () => {
  const line = spansOf(O).find((l) => l.includes(" light --run "));
  assert.ok(line, "the light line is written in run-options.md");
  assert.ok(line.includes('--repo "<root>"'), line);
  const out = runLine(`${line} --zzz`, { "run branch": "issue/1-x", root: ROOT }, { cwd: ROOT, env: process.env, pluginRoot: PLUGIN });
  assert.notEqual(out.status, 0, line);
  assert.match(out.stdout + out.stderr, /unknown (flag|argument) --zzz/, `${line} -> ${out.stdout}${out.stderr}`);
});

test("solve-issue sends a light run to Light path in one bullet before the board bullet, and triages only with light false", () => {
  const bullets = sectionOf(I.body, "Differences").split("\n").filter((l) => l.startsWith("- "));
  const light = bullets.filter((l) => l.includes("## Light path"));
  assert.equal(light.length, 1);
  contains(light[0], [
    "Before step 3, before each pass of step 9 and after compaction, read `light` of `<run folder>/options.json` with the Read tool.",
    "With `light` true, steps 3, 4, 5 and 9 follow `## Light path` of",
    OPTIONS_REF,
  ]);
  assert.ok(bullets.indexOf(light[0]) < bullets.findIndex((b) => b.startsWith("- The board lists the one issue")), "before the board bullet");
  assert.ok(bullets.some((b) => b.startsWith("- With `light` false, steps 3 and 4 triage the one issue.")), "the triage bullet applies only with light false");
});

test("the README describes the light path in What a run does", () => {
  contains(sectionOf(read(path.join(PLUGIN, "README.md")), "What a run does"), [
    "`solve-issue` takes `--until pr` and `--light`",
    "`/milestone-driver:solve-issue <n> --light` is for work that an agent or person judges small.",
    "with no triage, no code review and no `e2eTestCmd` run",
    "while `unitTestCmd`, `preflightCmd` and the destination tests run as on a full run",
    "`Light run: <reason>. No triage, code review or full test suite ran.`",
  ]);
});
