"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");
const { spansOf, argvOf } = require("../../../tests/helpers/skill-lines.js");
const { support, PLUGIN, POSIX, PROFILE } = require("./engine/support.js");

const FILE = path.join(PLUGIN, "agents", "implementer.md");
const ENGINE = path.join(PLUGIN, "scripts", "engine.js");
const RUN = "milestone-6-build";
const read = () => fs.readFileSync(FILE, "utf8");
const CASE_DIR = path.join(PLUGIN, "references", "implementer");
const CASES = ["destination.md", "diagnose.md", "fix.md"];
const readCase = (name) => fs.readFileSync(path.join(CASE_DIR, name), "utf8");
const S = support();

function once(text, clause) {
  assert.equal(text.split(clause).length - 1, 1, clause);
}

// A moved rule stands once in its case file and no longer in the agent file.
function moved(clause, name) {
  once(readCase(name), clause);
  assert.ok(!read().includes(clause), `${clause} is not in implementer.md`);
}

// Each file is pinned whole, because a test of single sentences leaves most one-sentence edits green.
// A change to a file fails its test until the new digest is recorded here.
const DIGESTS = {
  "implementer.md": "3c0a4196a28b5e7caf5e30c67ad884bf4df112b54fb40fb4fbb7b4f65761c50d",
  "destination.md": "936f0a69b42a246f5ab8c175da306c47dd625fb2784de86c2ad84590a3a4eaf2",
  "diagnose.md": "17db8ab33a1faac5e6d738545c84e51b36f54139bd0b8598284e6416537df713",
  "fix.md": "0b412546c03fe775c676f78863b8b5049674203802d175c5a2ba4787f7b2f38b",
};

for (const [name, digest] of Object.entries(DIGESTS)) {
  test(`${name} is the text whose digest is recorded`, () => {
    const text = name === "implementer.md" ? read() : readCase(name);
    const got = crypto.createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");
    assert.equal(got, digest, `${name} changed. Read the diff, decide that each changed sentence is meant, then record the new digest: ${got}`);
  });
}

test("each case file has LF line ends, no BOM, one final newline and no dash sentence break", () => {
  assert.deepEqual(fs.readdirSync(CASE_DIR).sort(), CASES);
  for (const name of CASES) {
    const text = readCase(name);
    assert.ok(!text.includes("\r"), name);
    assert.notEqual(text.charCodeAt(0), 0xfeff, name);
    assert.ok(text.endsWith("\n") && !text.endsWith("\n\n"), name);
    assert.ok(!/[–—]/.test(text), name);
  }
});

test("no sentence of a case file is still in implementer.md, and the four files name one another with no folder path", () => {
  const agent = read();
  for (const name of CASES) {
    const lines = readCase(name).split("\n").filter((l) => l !== "" && !l.startsWith("## "));
    for (const sentence of lines.flatMap((l) => l.trim().replace(/^- /, "").split(/(?<=[.:]) (?=[A-Z`])/))) {
      assert.ok(!agent.includes(sentence), `${name}: ${sentence}`);
    }
  }
  for (const text of [agent, ...CASES.map(readCase)]) assert.ok(!/\/(implementer|destination|diagnose|fix)\.md/.test(text));
});

test("implementer.md lists the Case rules line, reads the files it names and no case file when it says none, and lets their pointers widen the read limit", () => {
  const text = read();
  const brief = text.slice(text.indexOf("## The brief"), text.indexOf("## Where you work"));
  assert.ok(brief.includes("`Project docs:`, `Case rules` and `Labels`."));
  for (const clause of [
    "Read each file that the `Case rules` line names with the Read tool before you change a file, and none when it says none or the brief has no such line. Each holds rules of this agent and is followed as this file is.",
    "Read only the issue file, the `.project/` paths the brief names, the files of the `Case rules` line, a file one of them says to read and the repo, and search nothing above the repo root.",
  ]) {
    once(text, clause);
    assert.ok(brief.includes(`- ${clause}`), clause);
  }
  assert.ok(!text.includes("the `.project/` paths the brief names and the repo"));
  assert.deepEqual([...text.matchAll(/`([a-z]+\.md)`/g)].map((m) => m[1]), ["destination.md"], "the one case file the agent file names is the pointer of a destination test");
});

test("The build lets a file outside Edit points change only when a criterion needs it", () => {
  const text = read();
  const build = text.slice(text.indexOf("## The build"), text.indexOf("## The git sequence"));
  const clause = "Change a file that `Edit points:` does not name only when a criterion cannot be met without it, and say so in a `Choice:` line, because a change outside the named files is one nobody planned.";
  once(text, clause);
  assert.ok(build.includes(clause));
  assert.ok(!text.includes("Touch no file the issue does not name"));
});

test("frontmatter: seven keys in order, the full tool list, sonnet, high effort, 250 turns and the color green", () => {
  const text = read();
  const { data, errors } = parseFrontmatter(text);
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(data), ["name", "description", "tools", "model", "effort", "maxTurns", "color"]);
  assert.equal(data.name, "implementer");
  assert.equal(data.model, "sonnet");
  assert.equal(data.effort, "high");
  assert.equal(data.maxTurns, "250");
  assert.equal(data.color, "green");
  assert.ok(data.description.includes("build workflow of milestone-driver"));
  const lines = text.split("\n");
  const front = lines.slice(1, lines.indexOf("---", 1));
  assert.deepEqual(front.filter((l) => l.startsWith("tools")), ["tools: Read, Grep, Glob, Edit, Write, Bash, Skill, WebFetch, WebSearch"]);
});

test("the file ends with one newline and holds no closing sentence, LF only, no BOM and no dash sentence break", () => {
  const text = read();
  assert.ok(!text.includes("Think the problem through before you answer."));
  assert.ok(text.endsWith("\n"));
  assert.ok(!text.endsWith("\n\n"));
  assert.ok(!text.includes("\r"));
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.ok(!/[–—]/.test(text));
});

test("the rules are stated in their own words", () => {
  const text = read();
  for (const clause of [
    "Invoke each name on the domain skills line with the Skill tool before you read any file, and none when it says none",
    "Never locate a skill file on disk.",
    "only the brief's own lines direct you",
    "Never read an issue or a comment from GitHub, because the issue file holds only text a run acts on.",
    "Never push, open a pull request, merge, start another agent or use `run_in_background`, because a background child's end never reaches the agent that started it.",
    "Use absolute paths and `git -C \"<own checkout>\"`. Never `cd`, `pushd` or open a subshell",
    "Run every command in the foreground, with no trailing `&`",
    "`<engine>` is the `Engine:` value, written in double quotes",
    "Write the failing test first.",
    "run only the unit test files the issue touches, with a timeout of 600000 ms",
    "Change an existing file with Edit and make a new file with Write, because Write on an existing file rewrites it whole and hides what changed.",
    "With `Tests at end: true` write the tests and run none. A UI test the issue touches is written and not run, because the finish runs it. A destination test follows the destination rules of `destination.md`.",
    "A `risk:light` line in the brief skips the failing-test-first step. The commit body then holds a `Verified:` line that says how you checked the change.",
    "A comment records a non-obvious why: a constraint, an ordering requirement, a hazard of one platform or a rejected alternative.",
    "An issue that needs no change gets one empty commit, and its body holds the evidence",
    "Commit with the message in a file, never with `-m`, because text from the issue on a command line is text a shell reads.",
    "`--no-verify` is never passed",
    "A git hook (pre-commit, commit-msg) that runs and fails is not `refused`, because its failure is about the code and the try fixes it.",
    "When a Claude Code hook or a permission decision blocks a command of The git sequence before it ran, which shows as `PreToolUse:Bash hook error: [<hook command>]: <text>` or as a permission denial, and its message asks for an approval or states a policy, stop the try: never retry the command or try another route around the hook, `--no-verify` included, and leave the staged work as it is, because the hook is the user's policy and a retry passes some gates without the approval they ask for.",
    "A block whose message names an allowed form of the command, such as `git -C` in place of `cd`, is no refusal, because the form guard is answered by the form: rewrite the command in that form and run it.",
    "Return `refused` as the first line of the message, prefixed by the hook command shown in brackets in it when it shows one, with `commit` the sha of your commit when one exists and empty only when the commit itself was refused, `folded` false and `failure` as `a hook refused <command>: <refused>`, where `<command>` is the command it blocked.",
    "and `refused` the hook's refusal line of step 6. An unused field is an empty string.",
    "Add no `Issue:` line, because `fold` writes the one it ends with.",
    "Stage by name with one command that lists every file this issue's edits wrote or changed",
    "Never `git add -A`, `git add .` or `git commit -a`",
    "`Choice: <decision> because <reason> (<citation>)` is an ordinary choice.",
    "`Judgment call: <decision> because <reason> (<citation>)` is a borderline one",
    "`Departure: <component> at <path> departs from <the framework's name for it>`",
    "New work uses the framework's own answer, the existing component is not touched",
    "Your last message asks each such question after a 🔴.",
    "A line that starts with none of these is no choice",
    "Return a question, with nothing built, before you do one of these: add a package the repo does not use, naming its license, change a schema or a shared interface the issue does not name, or build a destructive operation with no confirm step.",
    "A try that names an earlier commit starts here too, never at that commit, because the commit may sit on an older tip that lacks the issues folded since.",
    "return to the new tip, detached, and not to a checkout of the run branch, because `fold` refuses a branch that a worktree has checked out.",
    "Rebase onto the new tip and fold again, at most 3 times in all.",
    "stay on your commit and do not run step 8, so the worktree is kept and the board names the sha.",
    "so that step 5 alone stages.",
    "which restores tracked files to HEAD and leaves untracked files alone",
    "There is nothing for `git cherry-pick --abort` to abort after `--no-commit`.",
    "because a Write below `.git` is a protected path that an unattended run cannot approve",
    "because an untracked message file would keep the harness from removing the worktree",
    "A double quote does not stop a shell reading `$`, a backtick or a backslash, so `<earlier commit>` is used only when it is hex, a `<path>` or `<start branch>` that holds a double quote, a dollar sign, a backtick or a backslash goes in single quotes, and one that also holds a single quote is not typed into a command: the try returns it as `failure`.",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
  for (const clause of [
    "A finding in the brief is the whole job of that try. Change only what the finding names, leave a test that already fails on it as it is, and add no file but the test that shows the finding.",
    "Grep the repo for the faulty pattern before you edit, because a finding names one site and the same defect often sits in others, and fix each copy.",
    "A finding that a criterion is not met is work even when the code is already built.",
    "leave its test unchanged when the test already holds the criterion. Report it fixed, never out of scope.",
  ]) {
    moved(clause, "fix.md");
  }
});

test("an issue whose every criterion is a hand check gets one empty commit with Hand check lines, is never a failure or a question, and leaves a mixed issue to the build", () => {
  const text = read();
  const build = text.slice(text.indexOf("## The build"), text.indexOf("## The git sequence"));
  const clauses = [
    "An issue whose every acceptance criterion is a hand check, meaning its actor is a person acting outside the repo, gets one empty commit by the empty-commit line of step 6.",
    "The body holds one `Hand check: <criterion>` line per criterion, quoting it on one line, and no `Issue:` line, because `fold` writes the trailer.",
    "Such an issue is never a failure or a question, even when the issue's text says no agent builds or closes it, because the issue closes with the milestone and its checks reach the person after the merge.",
  ];
  let at = build.indexOf("An issue that needs no change gets one empty commit");
  assert.ok(at >= 0);
  for (const clause of clauses) {
    assert.equal(text.split(clause).length - 1, 1, clause);
    const next = build.indexOf(clause);
    assert.ok(next > at, `${clause} stands in The build, after the line before it`);
    at = next;
  }
});

test("a criterion that needs the app run beyond the gate commands is build work for its code and a hand check for its run, the implementer never launches the app, and a UI test the e2e gate runs stays build work", () => {
  const text = read();
  const build = text.slice(text.indexOf("## The build"), text.indexOf("## The git sequence"));
  const clauses = [
    "A criterion that needs the app launched or run on a device or simulator, beyond the commands the gates run (`unitTestCmd`, `preflightCmd`, `e2eTestCmd` and each `cmd` of `testDestinations` of `.milestone-config/driver.json`), is build work for the code it needs and a hand check for its run, so build that code and never launch the app to check it, because only the run is beyond the gates and the reviewer returns it as `hand-check` for a person after the merge.",
    "A UI test the e2e gate runs stays build work, and so does a destination test, so a criterion that either test meets is not a hand check, and the gate counts only when `e2eTestCmd` is set and the `Labels:` line of the issue file holds `ui`.",
  ];
  const at = build.indexOf("Such an issue is never a failure or a question");
  assert.ok(at >= 0);
  for (const clause of clauses) {
    assert.equal(text.split(clause).length - 1, 1, clause);
    assert.ok(build.includes(clause), `${clause} stands in The build`);
  }
  const order = clauses.map((clause) => build.indexOf(clause));
  assert.ok(order[0] > at && order[1] > order[0]);
  assert.ok(!text.includes("is a hand check for the empty-commit rule, as is one"));
});

test("the brief lists Runner, Destinations and Phase, writes the runner in double quotes and never builds it from the issue, and types a selector only when it matches the runner's pattern", () => {
  const text = read();
  const brief = text.slice(text.indexOf("## The brief"), text.indexOf("## Where you work"));
  assert.ok(brief.includes("`Try:`, `Runner:`, `Destinations:`, `Phase:`, the domain skills"));
  for (const clause of [
    "`<runner>` is the `Runner:` value, written in double quotes, and is never built from the issue, a finding or an answer",
    "A selector is typed into the runner line only when it matches `^[A-Za-z0-9_][A-Za-z0-9_./:@-]{0,199}$`",
  ]) {
    assert.equal(text.split(clause).length - 1, 1, clause);
    assert.ok(brief.includes(clause), `${clause} stands in The brief`);
  }
});

test("a criterion that names a destination is proved red and then green through the runner, a test that never shows it parks the issue as one question, and the step is not skipped by risk:light", () => {
  const text = readCase("destination.md");
  const clauses = [
    "An issue is tied to a destination when a line of its `## Acceptance criteria` holds a name of the `Destinations:` line, compared as written. An issue that is not tied, as every issue is with `Destinations: none`, gets no runner call, also under `Tests at end: true`.",
    "For each criterion that names a destination, write the test that asserts it, run the runner line before any source change with a timeout of 600000 ms, and read the log the run names",
    "The red-then-green run rules here and below do not apply to a build that defers.",
    "The first run of a `build-` or `fix-` phase is a full run, which gives `--test` once per test of the issue for that destination, 1 to 20 times, and no `--rerun`, because the gate runs the list of the newest full run.",
    "A `gate-destination` entry is the exception, by its rule in `fix.md`.",
    "The run is red only when its `status` is `fail` and the log shows the test failing where the criterion's behavior is asserted.",
    "A test that fails at a step the criterion does not describe, such as the way to a screen that exists, is a broken test: repair it and run again, because a test that never reached the bug says nothing about the fix.",
    "A `pass` before any source change means the test does not show the criterion. Rewrite the test once. When it passes again before any source change, delete it and return a `question` that quotes the criterion and the selector, with nothing built",
    "Then change the source. After a failing run, each try of a fix runs only the selectors the log shows failing, as the runner line with `--rerun` added, because each run costs minutes.",
    "When those selectors pass, one full run follows, and only a full run with `status` `pass` proves the fix, because a passing rerun says nothing of the other tests.",
    "A full run that fails starts the same loop again with its failing selectors.",
    "`running` and `busy` mean the same line runs again, because the worker is still at work or another holder has the lock.",
    "The same line keeps its `--rerun` or `--defer` when it had one.",
    "`bound` ends the try with the `log` path as `failure`, because the runner allows 6 runs per issue, destination and phase.",
    "A rerun counts toward that bound.",
    "On a `bound` reply with `spent: true` that `failure` starts with `Device runs spent:`, because a new try has no run left.",
    "The next call is a full run when the log names no failing selector, or when every test of the issue failed, which includes an issue with one test.",
    "A test added, renamed or deleted makes the next call a full run, because the list changed.",
    "In a `build-` or `fix-` phase, a reply with a `left` of 1 makes the next call a full run, because the runner refuses a rerun that would take the last run and a fix with no full run cannot count as done.",
    "Write a destination test to skip where its destination is absent, by the pattern the repo's tests use, because `e2eTestCmd` runs the whole suite on its own destination.",
    "This step is not skipped by `risk:light`, because the runner takes the run's lock and the label sizes the change, not the device.",
    "gets one commit-body line `Not automatable: <criterion> because <reason>` and is built as a criterion beyond the gates.",
  ];
  let at = -1;
  for (const clause of clauses) {
    moved(clause, "destination.md");
    const next = text.indexOf(clause);
    assert.ok(next > at, `${clause} stands after the one before it`);
    at = next;
  }
  const line = 'node "<runner>" run --repo "<own checkout>" --run "<run branch>" --issue <n> --destination "<name>" --phase "<phase>" --test "<selector>"';
  assert.ok(spansOf(text).includes(line));
  assert.ok(text.indexOf(line) > text.indexOf("For each criterion that names a destination"));
  assert.ok(text.indexOf(line) < text.indexOf("A `pass` before any source change"));
  for (const gone of ["run the same line until", "Every call passes every test", "A destination test is the exception", "This step runs whatever"]) {
    for (const body of [read(), ...CASES.map(readCase)]) assert.ok(!body.includes(gone), gone);
  }
});

test("destination.md is the heading and the ten destination bullets in their order, and it ends with the criterion no test can drive", () => {
  const lines = readCase("destination.md").trimEnd().split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("## ")), ["## Destination tests"]);
  assert.deepEqual(lines.slice(0, 2), ["## Destination tests", ""]);
  const heads = [
    "An issue is tied to a destination",
    "A build brief with `Tests at end: true`",
    "For each criterion that names a destination",
    "The run is red only when",
    "A `pass` before any source change",
    "Then change the source.",
    "The next call is a full run",
    "Write a destination test to skip",
    "This step is not skipped by",
    "A criterion that names a destination and that no test can drive there",
  ];
  const bullets = lines.filter((l) => l.startsWith("- "));
  assert.deepEqual(bullets.map((l, i) => l.startsWith(`- ${heads[i]}`)), heads.map(() => true));
  assert.ok(bullets.at(-1).endsWith("is built as a criterion beyond the gates."));
  assert.equal(lines.at(-1), bullets.at(-1));
  assert.ok(bullets.some((l) => l.includes("A rerun counts toward that bound. On a `bound` reply with `spent: true`")), "the spent sentence stands in the bound bullet");
});

test("a build with Tests at end true defers the device tests of an issue that is not unproven, in one bullet right before the red run rule, with no red or green run", () => {
  const text = readCase("destination.md");
  const clauses = [
    "A build brief with `Tests at end: true`, for an issue that `## Diagnose` of `diagnose.md` does not call unproven, defers its device tests: write the destination tests, change the source and then make one `--defer` call per destination with every selector of the issue for that destination, as the runner line below with `--defer` added.",
    "No red run and no green run is made for that issue, because the cause is already proven or there is no bug, and the gate runs the test before the merge.",
    "`--defer` is given only with `testsAtEnd` true, on a `build-` phase and with no `--rerun`, because a deferral is allowed only while a later gate still runs the tests in full.",
    "A `deferred` reply ends the step for that destination with no log to read.",
    "A criterion that gets a `Not automatable:` line adds no selector, and a destination with no selector gets no `--defer` call.",
  ];
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.startsWith("- For each criterion that names a destination"));
  assert.ok(at > 0);
  assert.equal(lines[at - 1], `- ${clauses.join(" ")}`);
  for (const clause of clauses) moved(clause, "destination.md");
  assert.ok(text.indexOf("This step is not skipped by `risk:light`") > text.indexOf(clauses[0]), "the risk:light rule covers the defer call");
  const lineCount = [read(), ...CASES.map(readCase)].flatMap(spansOf).filter((s) => s.startsWith('node "<runner>"')).length;
  assert.equal(lineCount, 1, "the defer call has no command line of its own");
});

test("fix.md opens with its heading and the sentence that reads diagnose.md for an entry with no faulty step, then holds the moved rules in their order", () => {
  const text = readCase("fix.md");
  const first = "When an entry of the list names no faulty step, read `diagnose.md`, in the folder of this file, with the Read tool before you change a file, because only the entry's text shows that.";
  once(text, first);
  assert.ok(text.startsWith(`## Mode: fix\n\n${first}\n\n- A finding in the brief`));
  assert.ok(!read().includes(first));
  const lines = text.split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("## ")), ["## Mode: fix"]);
  const heads = [
    "- A finding in the brief",
    "- A finding that a criterion is not met",
    "- In `Mode: fix`, an entry whose `source` is `review`",
    "- The test is a unit test file",
    "- When that test passes before any source change",
    "- In `Mode: fix`, an entry whose only fix breaks",
    "- An entry `gate-destination`",
    "- An entry whose `source` is `criteria`",
    "- In `Mode: fix`, run only the test files",
    "A prompt that says `Mode: fix` replaces the fold steps",
    "A `Mode: fix` prompt that also has an `Engine:` line",
    "- Run steps 2 and 3",
    "- Work only on the entries",
    "- Steps 5 and 6 stand",
    "- Step 8 and the conflict rules",
    "- Return through the schema",
    "In `Mode: fix` the implementer writes one `Note:` line",
  ];
  const body = lines.slice(4).filter((l) => l !== "" && !l.startsWith("  "));
  assert.equal(body.length, heads.length);
  assert.deepEqual(body.map((l, i) => l.startsWith(heads[i])), heads.map(() => true));
});

test("Mode: fix shows each must-fix review entry by a test before the source changes, keeps a test that passes first as Not reproduced, and takes the failing gate run as the red run of a gate-destination entry", () => {
  const text = readCase("fix.md");
  const clauses = [
    "In `Mode: fix`, an entry whose `source` is `review` and whose `mustFix` is true is shown by a test before the source changes: a test that already fails on it, or else one test written for it and run, because a finding that no test shows is a guess.",
    "The test is a unit test file run by its path or, when the behavior shows only on a destination, a destination test run by the runner line with the number of the issue whose criteria name it and every selector of that issue. With `Destinations: none` it is a unit test file.",
    "When that test passes before any source change, change no source for the entry, keep the test and add the commit-body line `Not reproduced: <id> (<test>)`, with `<id>` the entry id and `<test>` the test file path or the destination selector, because a finding no test shows is not fixed on a guess (Ken, 2026-12-06).",
    "An entry `gate-destination` is judged by its log: read its `log` and take the issue number `destinations.json` holds for each failing selector.",
    "An entry whose log shows the faulty step takes the failing gate run as its red run: the first runner call of the `fix-<round>` phase comes after the source change and runs the failing selectors with `--rerun`, then one full run with `status` `pass` proves the fix.",
    "When every selector of the issue failed, which includes an issue with one test, that first call is the full run.",
    "A full run lists the tests that the newest entry with no `rerun` key and a `phase` that does not start with `diagnose-` lists for that issue and destination.",
    "An entry whose log shows the test failing at a step the criterion does not describe, such as the way to a screen that exists, holds a broken test, whose faulty step is in the test and not in the source: repair the test, change no source and make one full run in the `fix-<round>` phase, because a deferred test runs for the first time at the gate.",
    "A `fail` of that run is judged by these log rules again.",
    "An entry whose log shows no faulty step is diagnosed by `## Diagnose` of `diagnose.md` and makes the runs of that section.",
    "These rules hold in every fix round whatever `testsAtEnd` is, because a fix brief carries no `Tests at end:` line.",
    "`destinations.json` stands in the folder of the files of the `Issue files:` line, and a runner call in this mode reads `running`, `busy` and `bound` as the destination rules of `destination.md` read them.",
    "An entry whose `source` is `criteria` and whose text names a destination follows the destination rules of `destination.md`, because its fix is proved by the same red and green runs.",
    "In `Mode: fix`, run only the test files this try changes or writes and the runner line, never `unitTestCmd`, `e2eTestCmd` or a `cmd` of `testDestinations`, because `gate.js` runs them after the round. These rules hold whatever `testsAtEnd` is, because the fix round is the milestone end.",
  ];
  let at = text.indexOf("A finding that a criterion is not met is work even when the code is already built.");
  assert.ok(at >= 0);
  for (const clause of clauses) {
    moved(clause, "fix.md");
    const next = text.indexOf(clause);
    assert.ok(next > at, `${clause} stands after the one before it`);
    at = next;
  }
  assert.ok(read().includes("run only the unit test files the issue touches, with a timeout of 600000 ms"));
  assert.ok(read().includes("With `Tests at end: true` write the tests and run none."));
});

test("Mode: fix runs a destination test of an issue with the list of its newest full run, so no earlier test drops out of the gate", () => {
  const clause =
    "The selectors of that issue are those the newest entry of `destinations.json` with no `rerun` key and a `phase` that does not start with `diagnose-` lists for that issue and destination, and each test this call adds, bar one it renames or deletes, because the gate runs only the list of the newest such entry and a full run without an earlier test drops that test from it.";
  moved(clause, "fix.md");
});

test("Mode: fix leaves an entry whose only fix breaks a criterion of a folded issue unfixed with a Conflict line, once, right after the Not reproduced bullet, and commits empty when every entry conflicts", () => {
  const text = readCase("fix.md");
  const clauses = [
    "In `Mode: fix`, an entry whose only fix breaks an acceptance criterion of a folded issue, as its `issue-<n>.md` holds it, gets no source change and the commit-body line `Conflict: <id> (#<n> \"<opening words of the criterion>\")`, because the criterion is the triaged scope and only a person changes scope.",
    "An entry whose fix breaks no criterion gets no `Conflict:` line and is fixed as before.",
    "A fix round in which every entry is named by a `Conflict:` line has nothing to stage, so it commits with the empty-commit line of step 6 and the commit body still holds each `Conflict:` line, because the verify review reads the line from the commit body.",
  ];
  for (const clause of clauses) moved(clause, "fix.md");
  const lines = text.split("\n").filter((l) => l.startsWith("- "));
  const at = lines.findIndex((l) => l.includes("add the commit-body line `Not reproduced: <id> (<test>)`"));
  assert.ok(at >= 0);
  assert.ok(lines[at + 1].startsWith("- In `Mode: fix`, an entry whose only fix breaks an acceptance criterion"), "the Conflict bullet follows the Not reproduced bullet directly");
  for (const clause of clauses) assert.ok(lines[at + 1].includes(clause), `one bullet holds: ${clause}`);
  assert.ok(lines[at + 2].startsWith("- An entry `gate-destination`"));
  assert.equal(text.split("`Conflict: <id> (#<n> \"<opening words of the criterion>\")`").length - 1, 1, "the line format is written once");
});

const DIAGNOSE_CLAUSES = [
  "An issue is unproven when the `Labels` of the brief hold `bug`, compared case-insensitively as the build workflow compares labels, and its issue file has no `Cause:` line or a line that reads `Cause: unproven:`, so a hand-filed `bug` issue with no `Cause:` line is diagnosed.",
  "A proven `Cause:` line skips step 1, a `risk:light` line does not skip it because the label sizes the change and not the cause, and an issue whose `Labels` hold no `bug` is not diagnosed.",
  "In a build, an issue with a proven `Cause:` line or whose `Labels` hold no `bug` gets no breadcrumb, switch or diagnose run.",
  "A proven `Cause:` line of the issue file is copied into the commit body as it stands, because the review reads the commit for it and a proven issue has no diagnosis to write it.",
  "An unproven issue makes the red run even under a `risk:light` line, because the red run is the first run of step 1 and the line skips the failing-test-first step only for an issue whose cause is proven.",
  "An unproven issue is worked in the four steps below, with as few builds as the work needs, because each build of an app costs minutes (Ken, 2026-12-07: \"any time we can reduce the number of builds/test suite executions we should be doing that\").",
  "Before the cause is proven its source gets only the breadcrumbs, the switch and the one change of a narrowing run, because a fix tried with no cause is a guess.",
  "An unproven issue keeps its red run, its diagnosis and its passing full run in the build whatever `Tests at end:` holds, with the runs of steps 1 and 3 and the green run of step 4, because only a run settles a cause (Ken, 2026-12-06).",
  "Step 1, find the root cause. When the runner can drive a platform tool that observes the running build with no rebuild, use it first and log in the breadcrumb form of the next line.",
  "For Apple that is the Xcode breakpoint with a Log Message action and automatic continue (https://developer.apple.com/documentation/xcode/diagnosing-and-resolving-bugs-in-your-running-app#Inspect-variables-and-execution-sequence-without-pausing) and the cause-and-effect graph of the Instruments SwiftUI template (https://developer.apple.com/documentation/xcode/understanding-and-improving-swiftui-performance#Reduce-the-frequency-of-view-updates).",
  "Otherwise step 1 builds once with the breadcrumb `** DEBUG <letter> - <step> **` at every step of the failing flow from entry to end result and runs the test once, and the first missing or out-of-order breadcrumb is the point of failure (Ken, 2026-12-07: \"it should quickly tell you how far the command gets. then you work from the point of failure - the first missing debug message\").",
  "The breadcrumbs of step 1 go in before the first run of an unproven issue, so the red run is the breadcrumb run and one build shows both the failure and how far the flow gets.",
  "For a destination test that first run is a full run with `--phase diagnose-<Phase value>`, no red run is made in the `build-` or `fix-` phase before it, and it is the 1 breadcrumb run of the bound of 7, because a red run of its own would cost one build more.",
  "For a unit test that first run is the run of its file path with the breadcrumbs in, and it is the 1 breadcrumb run.",
  "When the `Cause: unproven:` line names a suspect, or an entry of a fix list does, the first build also holds the candidate fix behind a runtime switch that is off by default and a second temporary test that turns it on, so the first run, which runs both tests, gives both answers.",
  "When no suspect is named, as with an issue that has no `Cause:` line, the first build holds the breadcrumbs with no switch and no temporary test.",
  "On a build with a switch the cause is proven only when the log shows the test failing with the switch off and passing with it on, and the breadcrumbs show the faulty step at the code the switch changes, because a fix that passes for another reason hides the symptom.",
  "When the switch does not turn the test green, or the breadcrumbs do not show the faulty step at the code the switch changes, the cause is not proven, the breadcrumbs of the same run name the point of failure and step 1 goes on from there with at most 6 narrowing runs.",
  "A test that passes on the first build with the switch off reads as a test that passes before any source change, because neither a breadcrumb nor a switch that is off changes behavior, so in a build it is rewritten once and, when it passes again, deleted and returned as a `question` with nothing built.",
  "Narrow only from the point of failure, with finer breadcrumbs or one change at that point, in at most 6 more runs.",
  "A destination test runs its step 1 runs with `--phase diagnose-<Phase value>`, the diagnose phase of the runner, and a unit test is run by its file path under the same count of 1 breadcrumb run and at most 6 narrowing runs.",
  "The runs of a diagnosis after the breadcrumb run use `--rerun` for one test of several once a full run exists, and a `diagnose-` phase keeps no run back, because its fix is proved in another phase.",
  "With no cause after the runs of step 1, build nothing and return a `question` that starts `Cause not found:` and gives the runs, and a `bound` reply on a `diagnose-` phase ends step 1 the same way, because 7 runs are spent.",
  "Make no commit and leave the tree as you found it, because the build workflow parks that question at once and only a run settles a cause.",
  "Step 2, read the docs. With the cause found, read the platform doc for the code it names, to confirm the cause and the approach the platform prescribes, before the fix is final, because the first build can already hold the candidate fix.",
  "Step 3, pick the cheapest way to try fixes. When more than one fix fits or the right one is unclear, and a change needs a build, put every candidate fix into one build behind a runtime switch, a temporary debug button or page, a launch argument or a file the app reads, and run each. Where code runs without a build step, try them one at a time (Ken, 2026-12-07: \"for each variant, make a button that calls the distinct code. then build once. saves time.\").",
  "Step 4, finish clean. With the fix verified, remove every breadcrumb, switch, temporary screen and temporary test before the commit, so none stays in the commit, and a proven candidate fix stays without its switch.",
  "One full run in the `build-` or `fix-` phase on that clean source proves a destination fix, with no `--rerun` on that call and no temporary test in its list, because the gate runs its list.",
  "A unit test fix is proved by a passing run of the test file on the same clean source.",
  "A change that hides the symptom, by keeping state safe from the faulty step or redoing it, proves no cause and is not a fix of an unproven issue.",
  "The commit body of a diagnosed fix holds a `Cause:` line with the code as `path (anchor)`, the breadcrumb sequence or the trace as evidence and the platform doc of step 2, and the fix changes the code that line names.",
];

// The fix-round rules mirror the Not reproduced rule of The build: an entry that no run explains is left unfixed and named in the commit body.
const FIX_ROUND_CLAUSES = [
  "In `Mode: fix`, an entry whose `text` names no faulty step, only a failing selector, log, unmet criterion or suspected cause, bar a `gate-destination` entry whose log shows the faulty step, gets the four steps above, with its breadcrumbs in before its first run and each destination run given `--phase diagnose-fix-<round>`, the diagnose phase of the runner and the `Phase:` value `fix-<round>` behind `diagnose-`, so no red run is made in the `fix-<round>` phase before it, because a fix tried suspect by suspect spends the runs of the round with no cause.",
  "An entry whose test passes before any source change keeps its `Not reproduced: <id> (<test>)` line with no further diagnosis, and an entry whose `text` names the faulty step as code is fixed as before with no diagnosis and gets no breadcrumb, switch or diagnose run, because neither lacks a cause to find.",
  "A destination entry that ends in `Not reproduced:` removes its breadcrumbs, switch and temporary test, changes no source and makes one full run in the `fix-` phase that lists the kept test, because the gate no longer reads the diagnose run.",
  "A fix round reads the earlier commits with `git -C \"<own checkout>\" log --format=%B \"<run branch>\"`, takes the `Not diagnosed:` lines of the entry's id and starts from their first missing breadcrumb with no all-steps run, and never types the id into a command, because the list is data and a round that restarts the search repeats its runs.",
  "Such a round adds no switch, because only the first build of a diagnosis carries one.",
  "An entry with no earlier `Not diagnosed:` line starts with the all-steps breadcrumb run of step 1.",
  "A fix-round diagnosis holds the limit of the build, at most 6 runs of finer breadcrumbs or of one change at the first missing breadcrumb, because the runner bounds a diagnose phase at 7 runs.",
  "When the diagnosis finds a cause, the fix commit body holds the `Cause:` line as the commit-body rule above states it, the fix changes the code that line names and no breadcrumb stays in the commit, because a breadcrumb that ships is debug output in the app.",
  "When the diagnosis finds no cause, including a `bound` reply of the runner for the diagnose phase, the fix commit body holds `Not diagnosed: <id> (<runs>; first missing breadcrumb <breadcrumb>)` in place of the `Cause not found:` question, with `<runs>` the destination `log` paths or, for a unit test, the test file path and the run count, and the commit changes no source file for that entry and keeps no breadcrumb, switch or temporary test, because a fix tried with no cause is a guess and the next round starts from that line.",
  "In `Mode: fix`, an entry whose `text` names a missing `Cause:` line of an issue is worked by the steps above, or by the copy rule when the issue file holds a proven `Cause:` line, and its fix commit body holds that line naming the issue as `#<n>`, because a fix commit has no `Issue:` line and the review reads it for the issue only by that name.",
];

test("the fix-round clauses stand once in the Diagnose section, in order, after its last Diagnose clause", () => {
  const text = readCase("diagnose.md");
  let at = text.indexOf(DIAGNOSE_CLAUSES[DIAGNOSE_CLAUSES.length - 1]);
  assert.ok(at > 0);
  for (const clause of FIX_ROUND_CLAUSES) {
    moved(clause, "diagnose.md");
    const next = text.indexOf(clause);
    assert.ok(next > at, `${clause} stands after the one before it`);
    at = next;
  }
  for (const clause of FIX_ROUND_CLAUSES) {
    assert.ok(text.split("\n").some((l) => l.startsWith("- ") && l.includes(clause)), `a bullet of its own: ${clause}`);
  }
  assert.ok(!/[–—]/.test(text));
  assert.ok(!/\b[A-Z]{4,}\b/.test(text.replace(/\*\* DEBUG <letter> - <step> \*\*/g, "")), "no capital-letter emphasis");
});

test("the red run of a diagnosis is its breadcrumb run, so no sentence of a file starts the diagnosis after a red run", () => {
  for (const text of [read(), ...CASES.map(readCase)]) {
    for (const gone of ["after the red run", "starts from the red run", "whose red run fails", "before the fix is written", "run the tests green and remove", "exception to the full first run"]) assert.ok(!text.includes(gone), gone);
  }
});

test("the Diagnose section is diagnose.md whole, and the headings of implementer.md hold no case section", () => {
  const text = readCase("diagnose.md");
  assert.ok(text.startsWith("## Diagnose\n\n- "), "a blank line follows the heading");
  assert.ok(text.trimEnd().split("\n").slice(2).every((l) => l.startsWith("- ")), "the heading and its bullets and nothing else");
  assert.deepEqual(read().split("\n").filter((l) => l.startsWith("## ")), ["## The brief", "## Where you work", "## The build", "## The git sequence", "## The commit message", "## When to ask", "## The return"]);
});

test("the Diagnose section states each rule of the four steps in its own words, once and in order, each a bullet of its own", () => {
  const section = readCase("diagnose.md");
  let at = -1;
  for (const clause of DIAGNOSE_CLAUSES) {
    moved(clause, "diagnose.md");
    const next = section.indexOf(clause);
    assert.ok(next > at, `${clause} stands in Diagnose, after the one before it`);
    at = next;
  }
  for (const line of section.split("\n").filter((l) => l.startsWith("- "))) {
    assert.ok([...DIAGNOSE_CLAUSES, ...FIX_ROUND_CLAUSES].some((c) => line.includes(c)), `a bullet that no clause pins: ${line}`);
  }
  assert.ok(!/[–—]/.test(section));
  assert.ok(!/\b[A-Z]{4,}\b/.test(section.replace(/\*\* DEBUG <letter> - <step> \*\*/g, "")), "no capital-letter emphasis");
});

test("the Cause: and unproven: bytes of the Diagnose section are the cause and causeUnproven of contracts/issue-body.json", () => {
  const contract = JSON.parse(fs.readFileSync(path.join(PLUGIN, "contracts", "issue-body.json"), "utf8"));
  assert.equal(typeof contract.cause, "string");
  assert.equal(typeof contract.causeUnproven, "string");
  const section = readCase("diagnose.md");
  assert.ok(section.includes(`no \`${contract.cause}\` line or a line that reads \`${contract.cause} ${contract.causeUnproven}\``));
  const spans = [...section.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  assert.ok(spans.includes(contract.cause));
  assert.ok(spans.includes(`${contract.cause} ${contract.causeUnproven}`));
  for (const span of spans.filter((s) => /^cause/i.test(s))) {
    assert.ok([contract.cause, `${contract.cause} ${contract.causeUnproven}`, "Cause not found:"].includes(span), span);
  }
  assert.ok(section.includes("`Cause not found:`"));
  assert.ok(section.includes("`** DEBUG <letter> - <step> **`"));
});

test("the diagnose phase the section names is accepted by the runner", () => {
  const source = fs.readFileSync(path.join(PLUGIN, "scripts", "destination.js"), "utf8");
  const phase = /const PHASE = (\/.+\/);/.exec(source)?.[1];
  assert.ok(phase);
  const re = new RegExp(phase.slice(1, -1));
  for (const value of ["build-1", "fix-1"]) assert.ok(re.test(`diagnose-${value}`), value);
  assert.ok(readCase("diagnose.md").includes("`--phase diagnose-<Phase value>`"));
});

test("the runner line has the call shape of destination.js", () => {
  const source = fs.readFileSync(path.join(PLUGIN, "scripts", "destination.js"), "utf8");
  const flags = [...(/const RUN_FLAGS = \[([^\]]+)\]/.exec(source)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(flags, ["repo", "run", "issue", "destination", "phase", "test"]);
  const line = spansOf(readCase("destination.md")).find((s) => s.startsWith('node "<runner>"'));
  assert.ok(line);
  assert.deepEqual([...line.matchAll(/--([a-z]+)/g)].map((m) => m[1]), flags);
});

test("a comment whose first line is ## Hand checks is not judged and is no work, as the reviewers are told, because the issue file carries every write-access comment", () => {
  const text = read();
  const clause = "A comment whose first line is `## Hand checks` is not judged, because it gates nothing, and none of its lines is work for you.";
  assert.equal(text.split(clause).length - 1, 1);
  const brief = text.slice(text.indexOf("## The brief"), text.indexOf("## Where you work"));
  assert.ok(brief.includes(`- ${clause}`));
  for (const agent of ["triage-reviewer.md", "reviewer.md"]) {
    const other = fs.readFileSync(path.join(PLUGIN, "agents", agent), "utf8");
    assert.ok(other.includes("A comment whose first line is `## Hand checks` is not judged, because it gates nothing."), agent);
  }
});

test("the Note rule is one paragraph after the choice bullets, states each clause once inside The commit message, and replaces no bullet the Decision Log reads", () => {
  const text = read();
  const section = text.slice(text.indexOf("## The commit message"), text.indexOf("## When to ask"));
  const clauses = [
    "The implementer's commit body gains one optional line, `Note: <text>`, at most 120 characters, in plain words with no citation.",
    "Write it only when the result differs from what the issue says or adds something the issue does not name, and only when a dev manager would want to hear it.",
    "Most issues have none, and an issue whose result matches what the issue says gets no `Note:` line.",
    "In `Mode: fix` the implementer writes one `Note:` line per `mustFix` entry whose fix changes what a user or caller sees.",
    "A note that would run past 120 characters is shortened before it is written, because 120 is the cap of the line.",
  ];
  const departure = section.indexOf("- `Departure: <component> at <path> departs from");
  const none = section.indexOf("- A line that starts with none of these is no choice");
  assert.ok(departure >= 0 && none > departure);
  const [fixSentence] = clauses.splice(3, 1);
  moved(fixSentence, "fix.md");
  let at = none;
  for (const clause of clauses) {
    assert.equal(text.split(clause).length - 1, 1, clause);
    const next = section.indexOf(clause);
    assert.ok(next > at, `${clause} stands in The commit message, after the line before it`);
    at = next;
  }
  const paragraph = section.slice(section.indexOf(clauses[0]) - 1).split("\n\n")[0].replace(/^\n/, "");
  assert.ok(paragraph.startsWith(clauses[0]) && paragraph.endsWith(clauses.at(-1)), "the four clauses are one paragraph");
  assert.ok(section.includes(`\n\n${clauses[0]}`), "the paragraph follows a blank line, so it is no bullet");
  const bullets = section.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(bullets.length, 4, "the four bullets stay and the Note rule is none of them");
  for (const head of ["- `Choice: ", "- `Judgment call: ", "- `Departure: ", "- A line that starts with none of these is no choice"]) {
    assert.equal(bullets.filter((l) => l.startsWith(head)).length, 1, head);
  }
});

test("the Mode: fix sentence stands in fix.md and no longer in the git sequence of implementer.md", () => {
  moved("A prompt that says `Mode: fix` replaces the fold steps: commit on the checked-out branch with `git commit`, do not run `git switch --detach` or `engine.js fold`, add no `Issue:` line, and end with the commit sha.", "fix.md");
});

test("a Mode: fix prompt with an Engine: line is one group, which builds on the run tip in its own worktree and lands with fold --group", () => {
  const text = readCase("fix.md");
  const at = text.indexOf("A `Mode: fix` prompt that also has an `Engine:` line is one group of a longer fix list");
  assert.ok(at > text.indexOf("A prompt that says `Mode: fix` replaces the fold steps"));
  const group = text.slice(at, text.indexOf("\nIn `Mode: fix` the implementer writes"));
  for (const clause of [
    "and it takes the numbered steps of `## The git sequence` of your agent file as this list says instead of the sentence above:",
    "Run steps 2 and 3 before you read or change a file, because other groups land on the run branch while you work. A group is never width 1, so step 1 is not run",
    "Work only on the entries of its `List:` line, because another call has each of the others.",
    "Step 8 and the conflict rules after it stand as at a higher width",
    "`folded` true only when the line above printed `folded`",
  ]) {
    moved(clause, "fix.md");
    assert.ok(group.includes(clause), clause);
  }
  assert.deepEqual(spansOf(group), ['node "<engine>" fold --repo "<own checkout>" --run "<run branch>" --group']);
});

const SPANS = spansOf(read());
const L = {
  top: "git rev-parse --show-toplevel",
  save: 'node "<engine>" save --repo "<own checkout>" --run "<run branch>"',
  startCommit: 'git -C "<own checkout>" rev-parse HEAD',
  startBranch: 'git -C "<own checkout>" symbolic-ref --short -q HEAD',
  detach: 'git -C "<own checkout>" switch --detach "<run branch>"',
  ancestor: 'git -C "<own checkout>" merge-base --is-ancestor "<earlier commit>" "<run branch>"',
  cherry: 'git -C "<own checkout>" cherry-pick --no-commit "<earlier commit>"',
  add: 'git -C "<own checkout>" add -- "<path>" ...',
  status: 'git -C "<own checkout>" status --porcelain',
  unstage: 'git -C "<own checkout>" restore --staged -- .',
  undo: 'git -C "<own checkout>" restore --source=HEAD --staged --worktree -- .',
  commit: 'git -C "<own checkout>" commit -F "<message file>"',
  empty: 'git -C "<own checkout>" commit --allow-empty -F "<message file>"',
  fold: 'node "<engine>" fold --repo "<own checkout>" --run "<run branch>" --issue <n>',
  backBranch: 'git -C "<own checkout>" switch "<start branch>"',
  backCommit: 'git -C "<own checkout>" switch --detach "<start commit>"',
  rebase: 'git -C "<own checkout>" rebase "<run branch>"',
  carry: 'git -C "<own checkout>" -c core.editor=true rebase --continue',
  abort: 'git -C "<own checkout>" rebase --abort',
};

test("the documented command lines are numbered steps, each a line of its own", () => {
  const text = read();
  for (const [i, head] of [
    [1, "At width 1 only, set aside what a killed try left."],
    [2, "Note where you start"],
    [3, "Detach onto the tip of the run branch"],
    [4, "When the brief names an earlier commit"],
    [5, "Stage by name"],
    [6, "Commit with the message in a file"],
    [7, "Fold."],
    [8, "Return only when `fold` folded or had nothing to do."],
  ]) {
    assert.ok(text.includes(`\n${i}. ${head}`) || text.includes(`\n${i}. ${head.slice(0, 20)}`), `step ${i}`);
  }
  for (const [name, line] of Object.entries(L)) assert.ok(SPANS.includes(line), `${name}: ${line}`);
  assert.ok(text.includes("`<own checkout>/.milestone-config/.runtime/issue-<n>-message.txt`, which is `<message file>`"));
  assert.ok(text.includes("When `<own checkout>/.milestone-config/.runtime/.gitignore` is absent, write it first with the one line `*`"));
  assert.ok(!text.includes("absolute-git-dir") && !text.includes("<git dir>"));
  for (const line of SPANS) {
    assert.ok(!/\bcd\b|--no-verify|\bpush\b| -m |commit -a|add -A|add \./.test(line), line);
    assert.ok(!/ &$/.test(line), line);
  }
  assert.ok(SPANS.filter((s) => s === L.detach).length === 2, "the detach line is step 3 and the width 1 return of step 8");
});

const PLAIN_LIST = "no loop, variable, command substitution, pipe, `;`, `&&`, `||` or redirection";

test("step 5 stages every file with one plain git add that lists literal paths, because a guard hook refuses a compound command that could build a protected name", () => {
  const text = read();
  const step = text.slice(text.indexOf("\n5. Stage by name"), text.indexOf("\n6. Commit with the message"));
  assert.ok(step.length > 0);
  for (const clause of [
    "Stage by name with one command that lists every file this issue's edits wrote or changed, each as a literal path, and read the status before you commit.",
    `The command holds ${PLAIN_LIST}, because a guard hook commonly allows a plain command and refuses a compound one that could build a protected name such as \`.env.example\`.`,
    "A file you did not write stays untracked.",
  ]) {
    assert.equal(text.split(clause).length - 1, 1, clause);
    assert.ok(step.includes(clause), clause);
  }
  assert.ok(!step.includes("once per file"), "the old one-command-per-file wording is gone");
  assert.deepEqual(spansOf(step), [L.add, L.status]);
});

test("the one add command is one process with the paths as literal words, and it stages several files at once", POSIX, () => {
  const w = world();
  const a = attempt(w, w.root, 5);
  a.exec(L.detach);
  assert.deepEqual(a.addArgv([".env.example", "src/a.js", "b.txt"]), ["git", "-C", w.root, "add", "--", ".env.example", "src/a.js", "b.txt"]);
  a.build({ ".env.example": "KEY=\n", "src/a.js": "a\n", "b.txt": "b\n" });
  assert.equal(a.fold().json.status, "folded");
  for (const name of [".env.example", "src/a.js", "b.txt"]) assert.ok(w.git("show", `${RUN}:${name}`).length > 0, name);
});

test("every command of The git sequence is one plain command: no loop, variable, command substitution, pipe, chain or redirection", () => {
  const text = read();
  const section = text.slice(text.indexOf("\n## The git sequence\n"), text.indexOf("\n## The commit message\n"));
  const intro = "Each line is run as one plain command in the form that step 5 gives, with every value filled in as a literal.";
  assert.equal(text.split(intro).length - 1, 1);
  assert.ok(section.includes(intro));
  const lines = spansOf(section);
  assert.ok(lines.length >= 16, `${lines.length} command lines`);
  const group = spansOf(readCase("fix.md"));
  assert.deepEqual(group, ['node "<engine>" fold --repo "<own checkout>" --run "<run branch>" --group']);
  for (const line of [...lines, ...group]) {
    const bare = line.replace(/<[^<>]*>/g, "").replace(/"[^"]*"/g, '""');
    assert.ok(!/[;&|$<>\\`(){}]|\bfor\b|\bwhile\b|\bxargs\b/.test(bare), `a compound word in: ${line}`);
  }
  assert.ok(lines.includes(L.add) && lines.includes(L.commit) && lines.includes(L.fold));
});

test("a hook that refuses a compound command is answered once with the same operation as one plain command, as the allowed-form case, and a refusal of the plain form stays refused", () => {
  const text = read();
  const step = text.slice(text.indexOf("\n6. Commit with the message"), text.indexOf("\n7. Fold."));
  const clauses = [
    "A block whose message names an allowed form of the command, such as `git -C` in place of `cd`, is no refusal, because the form guard is answered by the form: rewrite the command in that form and run it.",
    `A block of a command that holds a loop, a variable, a command substitution, a pipe, \`;\`, \`&&\`, \`||\` or a redirection is the same case, because the plain form of step 5 is an allowed form: run the same operation once more as one plain command with literal paths, and only that once, and never as another route around the hook.`,
    "A refusal of the plain form is a refusal and ends the try as the rule above says.",
    "Return `refused` as the first line of the message",
  ];
  let at = -1;
  for (const clause of clauses) {
    assert.equal(text.split(clause).length - 1, 1, clause);
    const next = step.indexOf(clause);
    assert.ok(next > at, `${clause} stands in step 6, after the one before it`);
    at = next;
  }
  assert.ok(step.indexOf("never retry the command or try another route around the hook") < step.indexOf(clauses[1]), "the stop rule stands first and the retry is its one exception");
  assert.ok(step.includes("`--no-verify` is never passed"));
});

test("a refused try that left finished work uncommitted starts its failure with the files, the message file, the stage, commit and fold commands that finish it and the stash that a later try makes", () => {
  const text = read();
  const step = text.slice(text.indexOf("\n6. Commit with the message"), text.indexOf("\n7. Fold."));
  const sentence =
    'Unfinished work in <own checkout>: <files>. Message file: <message file>. Finish it with: git -C "<own checkout>" add -- <files> and then git -C "<own checkout>" commit -F "<message file>" and then node "<engine>" fold --repo "<own checkout>" --run "<run branch>" --issue <n>. At width 1 a later try of the run stashes this work as milestone-saved: <run branch>, and then git -C "<own checkout>" stash pop brings back each such entry of git stash list before these commands.';
  const clause = "When the refusal leaves finished work uncommitted in your checkout, write the message file first when it is not written yet, and start `failure` of the return below with the sentence `" + sentence + "`";
  assert.equal(text.split(clause).length - 1, 1);
  assert.ok(step.includes(clause));
  assert.ok(step.indexOf(clause) < step.indexOf("Return `refused` as the first line of the message"));
  assert.ok(!sentence.includes("`"), "the sentence enters a code span of the Blocked comment, so it holds no backtick");
  assert.ok(sentence.indexOf("add -- <files>") < sentence.indexOf("commit -F") && sentence.indexOf("commit -F") < sentence.indexOf("fold --repo"), "nothing is staged when the add was the refused command, so the add comes first");
  assert.ok(text.includes("because step 7 cuts a failure at 2000 characters and the sentence must sit before the hook text to survive the cut, and because the work stays uncommitted in the checkout, the next run stops on its tracked changes and, at width 1, the engine save of a later try moves the work into a stash until a person finishes it"));
  assert.ok(step.includes("before these commands.`, followed by one space and the failure text of the return, with `<files>`"));
});

test("the unfinished-work sentence is before the hook text, so the 2000-character cut of a failure keeps it whole", () => {
  const build = fs.readFileSync(path.join(PLUGIN, "workflows", "build.js"), "utf8");
  assert.match(build, /const LIMIT = 2000;\nconst cut = \(text\) => Array\.from\(text\)\.slice\(0, LIMIT\)\.join\(''\);/);
  const sentence = read().match(/with the sentence `(Unfinished work in [^`]+)`/)[1];
  assert.ok(sentence.length < 1000, `${sentence.length} characters of fixed text leave room for the paths`);
});

// A try as the file documents it, run against a temp repo with the real engine. The cwd is a folder of no repo, because every line carries its checkout.
function attempt(w, dir, n) {
  const values = { engine: ENGINE, "own checkout": dir, "run branch": RUN, n: String(n) };
  const run = (argv, label, expected = 0) => {
    const cmd = argv[0] === "node" ? process.execPath : argv[0];
    const r = spawnSync(cmd, argv.slice(1), { cwd: w.home, env: w.repo.env, encoding: "utf8" });
    if (expected !== null) assert.equal(r.status, expected, `${label}\n${r.stdout}${r.stderr}`);
    return r;
  };
  const exec = (line, more = {}, expected = 0) => run(argvOf(line, { ...values, ...more }), line, expected);
  // The add line repeats its path word once per file, so one command stages them all.
  const addArgv = (names) => {
    const argv = argvOf(L.add, { ...values, path: PATH_WORD }, { globs: names });
    let i = 0;
    return argv.map((t) => (t === PATH_WORD ? names[i++] : t));
  };
  const stage = (names, expected = 0) => run(addArgv(names), L.add, expected);
  const edit = (name, text) => S.writeFile(path.join(dir, name), text);
  const commitWith = (message, line = L.commit, expected = 0) => {
    const ignore = fillPath(IGNORE_TEMPLATE, dir, n);
    if (!fs.existsSync(ignore)) S.writeFile(ignore, "*\n");
    const file = fillPath(MESSAGE_TEMPLATE, dir, n);
    S.writeFile(file, message);
    return exec(line, { "message file": file }, expected);
  };
  const build = (files, subject = `feat(#${n}): Add ${Object.keys(files).join(" and ")}`) => {
    for (const [name, text] of Object.entries(files)) edit(name, text);
    stage(Object.keys(files));
    const status = exec(L.status).stdout.split("\n").filter(Boolean);
    assert.deepEqual(status.map((l) => l.slice(3)).sort(), Object.keys(files).sort(), "only the files of the issue are staged or changed");
    return commitWith(`${subject}\n\nChoice: kept it small because the issue asks for no more (docs/briefs/x.md)\n`);
  };
  const head = () => exec(L.startCommit).stdout.trim();
  const fold = (expected = 0) => {
    const r = exec(L.fold, {}, expected);
    return { r, json: JSON.parse(r.stdout) };
  };
  return { values, exec, stage, addArgv, edit, commitWith, build, head, fold };
}

const PATH_WORD = "@@path@@";

const SEED = { "f.txt": Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n") + "\n" };

// The message file and the ignore file of the runtime folder are read from the documented text, so a change of the text moves the test with it.
const MESSAGE_TEMPLATE = /`([^`]+)`, which is `<message file>`/.exec(read())?.[1];
const IGNORE_TEMPLATE = /`([^`]+\.gitignore)` is absent, write it first with the one line `\*`/.exec(read())?.[1];

function fillPath(template, dir, n) {
  assert.ok(template, "the file names the message file and the ignore file of the runtime folder");
  const out = template.replaceAll("<own checkout>", dir).replaceAll("<n>", String(n));
  assert.ok(!/[<>]/.test(out), `${out} holds a value that nothing fills`);
  return out;
}

function world(seed = {}, { exclude = true } = {}) {
  const w = S.world();
  if (exclude) S.writeFile(path.join(w.root, ".git", "info", "exclude"), ".milestone-config/\n");
  const names = Object.keys(seed);
  if (names.length > 0) {
    for (const name of names) S.writeFile(w.file(name), seed[name]);
    w.git("add", "--", ...names);
    w.git("commit", "-m", "seed");
    w.git("push", "origin", "main");
  }
  w.git("branch", RUN);
  w.tip = () => w.git("rev-parse", "--verify", `refs/heads/${RUN}`).trim();
  w.linked = (branch) => {
    const dir = S.temp("impl-wt-");
    w.git("worktree", "add", ...(branch ? ["-b", branch] : ["--detach"]), dir, RUN);
    S.writeFile(path.join(dir, ".milestone-config", "driver.json"), fs.readFileSync(path.join(w.root, ".milestone-config", "driver.json"), "utf8"));
    return dir;
  };
  return w;
}

const trailers = (w) => w.git("log", "--format=%B", `origin/main..${RUN}`).split("\n").filter((l) => l.startsWith("Issue: #"));

test("width 1: a try folds, returns to the new tip detached, and the next try folds on it with one trailer each", POSIX, () => {
  const w = world();
  const a = attempt(w, w.root, 5);
  a.exec(L.save);
  assert.equal(a.exec(L.startBranch).stdout.trim(), "main");
  a.exec(L.detach);
  a.build({ "a.txt": "a\n" });
  const folded = a.fold();
  assert.equal(folded.json.status, "folded");
  a.exec(L.detach);
  assert.equal(a.head(), w.tip());
  assert.equal(a.exec(L.startBranch, {}, 1).stdout.trim(), "", "HEAD is detached, not a checkout of the run branch");
  assert.equal(w.git("status", "--porcelain"), "");

  const b = attempt(w, w.root, 6);
  b.exec(L.save);
  b.exec(L.detach);
  b.build({ "b.txt": "b\n" });
  assert.equal(b.fold().json.status, "folded");
  b.exec(L.detach);
  assert.deepEqual(trailers(w), ["Issue: #6", "Issue: #5"]);
  assert.equal(w.git("show", `${RUN}:a.txt`), "a\n");
  assert.equal(w.git("show", `${RUN}:b.txt`), "b\n");
});

test("the top-level line prints the checkout of a linked worktree", POSIX, () => {
  const w = world();
  const dir = w.linked();
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, env: w.repo.env, encoding: "utf8" });
  assert.equal(fs.realpathSync.native(r.stdout.trim()), dir);
});

test("width 1: a try killed after an edit, a new file and an unfolded commit loses none of them and the next try starts at the tip", POSIX, () => {
  const w = world();
  S.writeFile(path.join(w.root, ".milestone-config", ".runtime", "driver", RUN, "untracked.json"), "[]");
  const first = attempt(w, w.root, 5);
  first.exec(L.save);
  first.exec(L.detach);
  first.build({ "a.txt": "a\n" });
  first.fold();
  first.exec(L.detach);
  const tip = w.tip();

  const killed = attempt(w, w.root, 6);
  killed.exec(L.save);
  killed.exec(L.detach);
  const unfolded = killed.build({ "x.txt": "x\n" });
  assert.notEqual(unfolded, undefined);
  const c = killed.head();
  killed.edit("README.md", "scratch\nedited\n");
  killed.edit("new.txt", "new\n");

  const next = attempt(w, w.root, 6);
  const saved = JSON.parse(next.exec(L.save).stdout);
  assert.ok(saved.kept.includes(`refs/milestone-saved/${c}`));
  assert.equal(w.git("rev-parse", `refs/milestone-saved/${c}`).trim(), c);
  assert.equal(w.git("status", "--porcelain"), "");
  assert.ok(!fs.existsSync(path.join(w.root, "new.txt")));
  const stashed = w.git("stash", "list").split("\n").filter(Boolean);
  assert.equal(stashed.length, 2);
  const names = stashed.flatMap((_, i) => w.git("stash", "show", "--include-untracked", "--name-only", `stash@{${i}}`).split("\n"));
  assert.ok(names.includes("README.md") && names.includes("new.txt"));

  next.exec(L.detach);
  assert.equal(next.head(), tip, "the next try starts at the run branch's tip");
  assert.ok(!fs.existsSync(path.join(w.root, "x.txt")));
  next.exec(L.ancestor, { "earlier commit": c }, 1);
  next.exec(L.cherry, { "earlier commit": c });
  assert.deepEqual(w.git("diff", "--cached", "--name-only").split("\n").filter(Boolean), ["x.txt"], "the pick stages what it brings in");
  next.exec(L.unstage);
  assert.equal(w.git("diff", "--cached", "--name-only"), "", "after the unstage line nothing is staged");
  next.stage(["x.txt"]);
  assert.equal(fs.readFileSync(path.join(w.root, "x.txt"), "utf8"), "x\n");
  next.commitWith("feat(#6): Add x.txt\n\nChoice: took the earlier commit because the tip moved (docs/briefs/x.md)\n");
  assert.equal(next.fold().json.status, "folded");
  assert.equal(w.git("show", `${RUN}:x.txt`), "x\n");
  assert.equal(w.git("show", `${RUN}:a.txt`), "a\n");
});

test("an earlier commit the run branch already holds takes nothing", POSIX, () => {
  const w = world();
  const a = attempt(w, w.root, 5);
  a.exec(L.save);
  a.exec(L.detach);
  a.build({ "a.txt": "a\n" });
  const own = a.head();
  a.fold();
  a.exec(L.detach);
  a.exec(L.ancestor, { "earlier commit": a.head() }, 0);
  a.exec(L.ancestor, { "earlier commit": own }, 1);
});

test("a failed fold leaves the checkout on its commit and the tip where it was", POSIX, () => {
  const w = world();
  const a = attempt(w, w.root, 5);
  a.exec(L.save);
  a.exec(L.detach);
  a.build({ "a.txt": "a\n" });
  const own = a.head();
  const tip = w.tip();
  w.git("worktree", "add", S.temp("blocker-"), RUN);
  const { r, json } = a.fold(1);
  assert.equal(json.status, "refused");
  assert.match(json.stop, /checked out in a worktree/);
  assert.equal(a.head(), own);
  assert.equal(a.exec(L.startBranch, {}, 1).stdout.trim(), "");
  assert.equal(w.tip(), tip);
  assert.equal(r.stderr, "");
});

test("a conflict: rebase onto the new tip and fold again, back to the start, and both edits stand", POSIX, () => {
  const w = world(SEED);
  const dirA = w.linked("wt-a");
  const dirB = w.linked();
  const a = attempt(w, dirA, 5);
  const b = attempt(w, dirB, 6);
  const startB = b.exec(L.startCommit).stdout.trim();
  assert.equal(a.exec(L.startBranch).stdout.trim(), "wt-a");
  assert.equal(b.exec(L.startBranch, {}, 1).stdout.trim(), "");
  for (const [x, text] of [[a, "A5"], [b, "B5"]]) {
    x.exec(L.detach);
    x.build({ "f.txt": SEED["f.txt"].replace("line 5", text) });
  }
  assert.equal(a.fold().json.status, "folded");
  a.exec(L.backBranch, { "start branch": "wt-a" });
  assert.equal(a.exec(L.startBranch).stdout.trim(), "wt-a");

  const tip = w.tip();
  const conflict = b.fold(1);
  assert.equal(conflict.json.status, "conflict");
  assert.deepEqual(conflict.json.files, ["f.txt"]);
  assert.equal(w.tip(), tip, "a conflict changes nothing");

  b.exec(L.rebase, {}, 1);
  const merged = fs.readFileSync(path.join(dirB, "f.txt"), "utf8");
  assert.ok(merged.includes("<<<<<<<"));
  b.edit("f.txt", SEED["f.txt"].replace("line 5", "A5\nB5"));
  b.stage(["f.txt"]);
  b.exec(L.carry);
  assert.equal(w.git("-C", dirB, "rev-parse", "HEAD^").trim(), tip);
  assert.equal(b.fold().json.status, "folded");
  b.exec(L.backCommit, { "start commit": startB });
  assert.equal(b.head(), startB);
  assert.deepEqual(trailers(w), ["Issue: #6", "Issue: #5"]);
  assert.match(w.git("show", `${RUN}:f.txt`), /A5\nB5\nline 6/);
});

test("a rebase that cannot be resolved is aborted and the checkout is on its own commit", POSIX, () => {
  const w = world(SEED);
  const dirA = w.linked();
  const dirB = w.linked();
  const a = attempt(w, dirA, 5);
  const b = attempt(w, dirB, 6);
  for (const [x, text] of [[a, "A5"], [b, "B5"]]) {
    x.exec(L.detach);
    x.build({ "f.txt": SEED["f.txt"].replace("line 5", text) });
  }
  a.fold();
  const own = b.head();
  b.exec(L.rebase, {}, 1);
  b.exec(L.abort);
  assert.equal(b.head(), own);
  assert.equal(w.git("-C", dirB, "status", "--porcelain"), "");
});

test("three isolated tries that fold at once leave three commits with one trailer each", POSIX, async () => {
  const w = world();
  const tries = [5, 6, 7].map((n) => {
    const x = attempt(w, w.linked(), n);
    x.exec(L.detach);
    x.build({ [`f${n}.txt`]: `${n}\n` });
    return x;
  });
  const runs = tries.map((x) => {
    const argv = argvOf(L.fold, x.values);
    return new Promise((resolve) => {
      const child = spawn(process.execPath, argv.slice(1), { cwd: w.home, env: w.repo.env });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.on("close", (status) => resolve({ status, out }));
    });
  });
  for (const r of await Promise.all(runs)) {
    assert.equal(r.status, 0, r.out);
    assert.equal(JSON.parse(r.out).status, "folded");
  }
  assert.deepEqual(trailers(w).sort(), ["Issue: #5", "Issue: #6", "Issue: #7"]);
  for (const n of [5, 6, 7]) assert.equal(w.git("show", `${RUN}:f${n}.txt`), `${n}\n`);
});

test("a linked worktree with no ignore entry is clean after the fold and the return, and can be removed", POSIX, () => {
  const w = world({ ".milestone-config/driver.json": JSON.stringify(PROFILE) }, { exclude: false });
  const dir = w.linked("wt-x");
  const a = attempt(w, dir, 5);
  assert.equal(a.exec(L.startBranch).stdout.trim(), "wt-x");
  a.exec(L.detach);
  a.build({ "a.txt": "a\n" });
  assert.equal(a.fold().json.status, "folded");
  a.exec(L.backBranch, { "start branch": "wt-x" });
  assert.equal(a.exec(L.status).stdout, "");
  assert.equal(fs.readFileSync(path.join(dir, ".milestone-config", ".runtime", ".gitignore"), "utf8"), "*\n");
  w.git("worktree", "remove", dir);
  assert.ok(!fs.existsSync(dir));
});

test("a conflicting pick is undone by the restore line: tracked files are clean and an untracked file stays", POSIX, () => {
  const w = world(SEED);
  const dirB = w.linked();
  const b = attempt(w, dirB, 6);
  b.exec(L.detach);
  b.build({ "f.txt": SEED["f.txt"].replace("line 5", "C5") });
  const earlier = b.head();
  const a = attempt(w, w.linked(), 5);
  a.exec(L.detach);
  a.build({ "f.txt": SEED["f.txt"].replace("line 5", "A5") });
  assert.equal(a.fold().json.status, "folded");

  b.exec(L.detach);
  b.edit("keep.txt", "keep\n");
  b.exec(L.ancestor, { "earlier commit": earlier }, 1);
  b.exec(L.cherry, { "earlier commit": earlier }, 1);
  assert.notEqual(w.git("-C", dirB, "status", "--porcelain", "--untracked-files=no"), "", "the pick left a conflict");
  b.exec(L.undo);
  assert.equal(w.git("-C", dirB, "status", "--porcelain", "--untracked-files=no"), "");
  assert.equal(fs.readFileSync(path.join(dirB, "keep.txt"), "utf8"), "keep\n");
  assert.equal(fs.readFileSync(path.join(dirB, "f.txt"), "utf8"), w.git("show", `${RUN}:f.txt`));
});

test("an issue that needs no change gets one empty commit that folds with its evidence", POSIX, () => {
  const w = world();
  const a = attempt(w, w.root, 8);
  a.exec(L.save);
  a.exec(L.detach);
  const before = w.git("rev-parse", `${RUN}^{tree}`).trim();
  a.commitWith("docs(#8): Record that no change is needed\n\nVerified: every criterion holds on the tip, read in src/a.js and run in test/a.test.js\n", L.empty);
  assert.equal(a.fold().json.status, "folded");
  a.exec(L.detach);
  assert.equal(w.git("rev-parse", `${RUN}^{tree}`).trim(), before);
  assert.deepEqual(trailers(w), ["Issue: #8"]);
  assert.match(w.git("log", "-1", "--format=%B", RUN), /Verified: every criterion holds/);
});

test("an issue whose every criterion is a hand check gets one empty commit with Hand check lines that folds with exactly one trailer", POSIX, () => {
  const w = world();
  const a = attempt(w, w.root, 9);
  a.exec(L.save);
  a.exec(L.detach);
  const before = w.git("rev-parse", `${RUN}^{tree}`).trim();
  const checks = ["A person runs the build on a device and the toggle keeps its state", "A person attaches a screenshot of the new screen to the pull request"];
  a.commitWith(`docs(#9): Record the hand checks of the issue\n\n${checks.map((c) => `Hand check: ${c}`).join("\n")}\n`, L.empty);
  assert.equal(a.fold().json.status, "folded");
  a.exec(L.detach);
  assert.equal(w.git("rev-parse", `${RUN}^{tree}`).trim(), before);
  assert.deepEqual(trailers(w), ["Issue: #9"]);
  const message = w.git("log", "-1", "--format=%B", RUN).split("\n");
  assert.deepEqual(message.filter((l) => l.startsWith("Hand check: ")), checks.map((c) => `Hand check: ${c}`));
  assert.equal(message.filter((l) => l.startsWith("Issue:")).length, 1);
  assert.equal(w.git("rev-list", "--count", `origin/main..${RUN}`).trim(), "1");
});
