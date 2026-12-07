# Brief: device-verified fixes (milestone-suite)

A profile names the places a test runs, such as a simulator or a browser. For a criterion that names one, the implementer writes the test, sees it fail there, fixes the code and sees the same test pass there, and the gate runs those tests again on the final tree. A criterion the driver proved this way is no longer a hand check for a person after the merge.

**Goal.**
- A bug tied to a destination is shown failing on that destination before its fix and passing after, inside the build, by a run of only its own tests.
- The record of those runs is a file the reviewer and the gate read, so the proof is not an agent's sentence.
- A fix round runs only the tests of what it changes, and a review finding that no test shows is not fixed on a guess.
- One urgent bug is driven alone, and a profile can let that run prove the fix with its destination tests in place of the whole UI suite.
- A profile without the new keys builds as it does today, except for the two fix-round rules of item 6.

**Source.** Ken, 2026-12-06, relayed by the session that ordered this brief: driver 2.x takes "TONS of time for what seems like no good progress", and in 1.x "I'd have things fixed pretty quickly". In the run itself (transcript, 2026-12-06): "After this round, if you get other hypothetical or "it may and wasn't tested".. - we need to check them before going back into more rounds of fixes", "is a full test suite really necessary? isn't there a subset you can run instead?", answered with a subset that saved 5 of 35 minutes, "5 isn't enough. ok", and "i don't like seeing a whole 1hr+ fix round result in no progress at all."

Verified on 2026-12-06 against `develop` at `441b396`, driver 1.35.0 at commit `8e8b2ea`, the main transcript, the subagent journals and the run folder of one consumer run of that day (three device bugs filed into a milestone of seven issues), a consumer session of 2026-11-16 on driver 1.x, and six pages of `https://code.claude.com/docs/en/` fetched that day: `best-practices`, `sub-agents`, `skills`, `hooks`, `workflows` and `plugins/manifest-reference`.

| Fact | Where it is |
|---|---|
| The run reached 2 h 58 min from the first report with its second gate still running and the first bug not shown fixed on its device. Filing took 9.7 min, triage 3.2, the build 28.9 (seven issues at width 4), gate 1 34.8 with the review (7.8) inside it, and the fix round 64.5 | the transcript's timestamps |
| The main session reproduced the first bug on the tablet simulator 3 of 3 times, 12 minutes after the report and before the driver started | the transcript |
| No implementer of the three device issues ran a test. The implementer of the first bug wrote a UI test file and ran two builds | the tool calls of the three journals |
| Nothing in the driver ran on the tablet simulator until 100 minutes after the build started, inside the fix round | the fix implementer's journal |
| In the fix round the source edits for all 21 entries ended about 7 minutes in. The other 55 minutes were build and test runs: 19 on a build, a unit subset and a 20-test UI subset that ran 637 s and was cut at the 600 s limit of a Bash call, 8 on four failing runs of one new UI test, and 28 on seven build-and-test cycles of one issue's tests on the tablet simulator, about 4 minutes each | the same journal |
| After the fix round the main session ran the 8 new tablet tests on the tablet simulator. All 8 failed, six at the first navigation step, before the screen under test | the transcript, "none reached the bug they test" |
| Gate 1: `unit` pass, `e2e` fail with exit 65, because 4 new tablet-only tests ran on the phone simulator, the one destination the profile's `e2eTestCmd` names. In the `e2e` log, 5,149 unit tests in 419 suites took 33.1 s, so the rest of each 35-minute run is UI suites | `gates.json` and `e2e.log` of the run folder |
| The review returned 33 criteria as `hand-check`, among them every device criterion of the three bugs | `finish.json` of the run folder |
| The fix list held 21 entries: 10 with `mustFix` true (6 review, 3 criteria, `gate-e2e`) and 11 without (4 helpers, 6 coherence, 1 proposal) | `fixlist-1.json` |
| Three of the nine must-fix findings of the review were of the kind Ken's rule names: "Three of this round's 9 are that kind" | the transcript |
| The feeder already wrote criteria that name the device, in the form "A UI test on <the tablet simulator's name>, in landscape and portrait, opens ..." | two of the three `issue-<n>.md` files |
| The urgent bug's implementer started 8 minutes after the build did, because four issues held the four slots, and ran 20.9 minutes | the journals |
| The profile holds `parallel: true` and `e2eTestCmd`, and no `e2eEnv` or `testsAtEnd`. Its instruction file tells implementers to run no test before the milestone end | the consumer's `driver.json` and `.project/` doc |
| "Write the failing test first. Write each test file with Write, run only the unit test files the issue touches, with a timeout of 600000 ms" and "A UI test the issue touches is written and not run, because the finish runs it." The second came with 2.0.0 | The build, `plugins/milestone-driver/agents/implementer.md`; commit `e62919d` |
| "A criterion that needs the app launched or run on a device or simulator, beyond the commands the gates run (`unitTestCmd`, `preflightCmd` and `e2eTestCmd` of `.milestone-config/driver.json`), is build work for the code it needs and a hand check for its run, so build that code and never launch the app to check it". It came with 2.0.4 | the same section; commit `49117ab` |
| The reviewer returns such a criterion "with severity `hand-check`, because only the run is left for a person and no build or fix step launches the app" | The criteria check, `agents/reviewer.md` |
| `GATE_NAMES` is `["unit", "preflight", "e2e"]`. `gate.js` runs each command once over the run branch under `gate.lock` of the run folder, adds `e2eEnv` to the `e2e` gate alone, reuses a pass only for the same tree and command, and `validPrevious` accepts exactly that many gates. No key names a second destination and no command runs one test | `scripts/engine/state.js`, `COMMAND_KEY`, `commandEnv`, `reusable` and `gateCall` of `scripts/gate.js` |
| Step 9 item 6f starts the gate again after every fix round. Item 5 starts a dispatch on an entry with `mustFix` true, "and the first dispatch also when it holds an open `pre_existing` finding, a `helpers` or `proposal` entry or a `coherence` finding up to medium" | `skills/solve-milestone/SKILL.md` |
| The fix prompt holds `Mode: fix`, `Run branch:`, `Issue files:` and `List:` and no rule about tests. A finding "is the whole job of that try. Change only what the finding names, leave a test that already fails on it as it is, and add no file." `FIX_CAP` is 3 | `implement` of `workflows/fix.js`, `agents/implementer.md`, `scripts/engine/fold.js` |
| `implementerPrompt` writes `Run branch:`, `Engine:`, `Width:`, `Tests at end:` and `Try:`. `check` names each `config` key it reads. A try is one of 3 | `workflows/build.js` |
| A criterion's severity is `important` or `hand-check`, `mustFix` is true only for `important`, and a finding's state is `open` or `fixed` | `CRITERIA_SEVERITIES`, `STATES` and the `mustFix` line of `scripts/finish.js` |
| `read-config.js` checks each key of `KEYS` by a type of `TYPES`, ignores an unknown top-level key and exits 3 with `driver.json: <key> must be <words>` | `scripts/read-config.js` |
| A script run in a linked worktree finds the main folder through `git rev-parse --git-common-dir` | `scripts/engine/fold.js`, `scripts/engine/state.js` |
| `SKILL.md` holds 474 lines and 9,767 characters before `## Values`. Tests require under 500 lines and at most 15,000 characters there | `run-skills.test.js` |
| Tests pin the sentences above: `implementer.test.js`, `driver-reviewer-agent.test.js`, `triage-reviewer-rules.test.js`, the rows `Implementer verify` and `Test gates` of `process-check.test.js`, `out.gates.length, 3` of `gate.test.js` and `NAMES` of `tests/engine/ready-support.js` | those files |
| The process check hashes `process-contract.md`, "so a change here makes it `due` in every project" | `skills/solve-milestone/references/process-contract.md` |
| The feeder prints five driver keys. A bug body's criteria hold "the fixed behavior, a regression test and each site the search found". `file` ends with `Filed #<number>.` and names no next command | `SOURCES` of `plugins/milestone-feeder/scripts/config.js`, `agents/issue-author.md`, step 11 of `skills/file/SKILL.md` |
| Driver 1.35.0, per-issue mode: "Bug: run a targeted subset that proves the fix. Feature: implementer authors new E2E tests covering reasonable user stories, then runs them. Both against the profile's `e2eEnv`", with a re-dispatch on failure, at most 3 per issue. A standalone `solve-issue` run used this mode by default | `skills/solve-issue/SKILL.md` step 4 and `docs/profile-schema.md` at `8e8b2ea` |
| Driver 1.35.0, milestone mode: "No **Unit?** or **E2E?** gate runs per issue ... the implementer writes them without running them." Its fix loop took "every `/code-review` finding" and ran the gates again after a fix | `skills/solve-issue/milestone-clauses.md` row 4 and `skills/solve-milestone/milestone-end-gates.md` at `8e8b2ea` |
| Driver 1.35.0 had no never-launch rule and no `hand-check` severity | `agents/implementer.md` at `8e8b2ea`; CHANGELOG 2.0.2 to 2.0.4 |
| The consumer's profile gained `e2eTestCmd` on 2026-11-22. Before it the driver's only gate there was a unit suite of seconds. On 2026-11-16 two bug-fix milestones went from start to merge in 91 and 80 minutes, each with one run of the app suite (about 20 and 28 minutes, started by the main session) and one fix dispatch of about 5 minutes, and a single-issue fix merged 9 minutes after its implementer started. The main session sent one device check to the tablet simulator during a build | the consumer's `git log` of `driver.json`; the 2026-11-16 transcript |
| "Give Claude something it can run that comes back pass or fail. Once it has that, it can keep going on its own and you don't have to watch." "ask Claude for *evidence*: the command it ran and its output" | `best-practices`, Give Claude a check to run |
| "A reviewer that's asked to find problems will always find *something*. If you fix every finding, you end up with extra abstraction layers and tests for cases that can't happen." | `best-practices`, Review against your spec |
| "No direct filesystem or shell access from the workflow itself": "Agents read, write, and run commands. The script coordinates the agents" | `workflows`, Behavior and limits |
| "For security reasons, plugin subagents don't support the `hooks`, `mcpServers`, or `permissionMode` frontmatter fields." `tools` omitted "Inherits every tool available to subagents" | `sub-agents`, Supported frontmatter fields |
| "Keep `SKILL.md` under 500 lines. Move detailed reference material to separate files." Compaction keeps "the first 5,000 tokens of each" skill | `skills` |
| `version`: "Setting it pins the plugin to that version until you change it". `engines`: "To keep the plugin working on v2.0.15 through v2.1.75, omit `engines`" | `plugins/manifest-reference`, Fields |
| A foreground Bash call ends at 600000 ms | the Bash tool's description in a Claude Code session of 2026-12-06 |
| Versions: driver 2.2.2, feeder 2.1.0, bootstrapper 1.2.0, designer 1.0.2, coherence-reviewer 1.0.2 | the five `plugin.json` files |

What the run's time went to, largest first:

| Cause | Minutes |
|---|---|
| No test ran on its device before the review, so the fix round repaired tests and fixes together | 55 of the 64.5-minute fix round, a 7-minute tablet run in which no test reached its bug, and no proof at 2 h 58 min |
| The whole `e2e` suite as the gate, run again after the fix round | 34.8 per run, two runs |
| Seven issues built with the urgent one | 8 waiting for a slot, 28.9 of build against 20.9 for the bug alone |
| The 11 fix-list entries without `mustFix` | Under 7, the length of all edits for all 21 entries |
| The issue author's failed first checks | 2 to 3 |

Driver 1.x was quick for this consumer because its gate was a unit suite of seconds, one run of the app suite ended a milestone, and a single bug went through alone. It ran no fix loop on a device.

**How to plan and build it:**
- One milestone, titled `Device-verified fixes`, of nine issues, one per item. Issue 2 depends on 1, 3 on 2, 4 on 3, 5 on 3, 6 on 5, 7 on 4, 8 on 1, and 9 on all and is last, because 3, 5 and 6 each edit `solve-milestone/SKILL.md`, 3 and 6 edit `implementer.md`, 3, 4 and 7 edit `process-contract.md` and its test, and 4 and 7 edit `gate.js`. Every issue cites this file.
- Each issue writes its tests first and ends green on `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"` and `node scripts/preflight.js`.
- An issue that changes `contracts/` runs `node scripts/contracts.js` in the same commit, because `tests/contracts.test.js` fails on a copy that differs.
- No issue starts a simulator, a browser or a model. The tests pin the prose, the schema and the output of the scripts against a command made for the test, and the live run is step 3 of For Ken.

**Constraints to hold across all items:**
- No file holds a consumer's destination name, command or device. Fixtures are synthetic: the destinations `Tablet` and `Desktop`, the command `node tools/run-tests.js tablet`, the selectors `UiTests/SheetTests/testStaysOpen` and `UiTests/SheetTests/testKeepsFocus`, and issue 7 (CLAUDE.md, fixtures).
- A profile with no `testDestinations` starts no runner, gets `n/a` for the new gate and judges a device criterion as today.
- The check is something that comes back pass or fail and leaves a file, because "Give Claude something it can run that comes back pass or fail" and "ask Claude for evidence" (`best-practices`). The runner writes the record, and the reviewer and the gate read the record, never a sentence of the implementer.
- The tie between an issue and a destination is read from the issue file by the implementer and the reviewer, and the runner path enters each workflow as an argument, because a workflow script has no filesystem (`workflows`, Behavior and limits).
- No hook is added, because a plugin agent's `hooks` field is ignored (`sub-agents`) and the gate and the reviewer already refuse a criterion with no record.
- Every script is Node 22 built-ins and prints one JSON line (CLAUDE.md). `destination.js` follows `gate.js`: exit 1 for a red result, 2 for a refusal with one stderr line, 3 for a profile that cannot be read.
- The agents keep their `tools`, `model` and `effort` lines (CLAUDE.md, agent rule).
- `solve-milestone/SKILL.md` stays under 500 lines and gains at most 6, all in the launch tables after `## Values`: item 3 adds 1, item 5 adds 1 and item 6 adds 3.
- No label, comment opener, issue-body heading or board line changes. The key names `testDestinations` and `quickIssueGate`, the variables `MILESTONE_TESTS` and `MILESTONE_DESTINATION`, and the commit-body lines `Not reproduced:` and `Not automatable:` keep their bytes once released, because consumer profiles, consumer commands and consumer history hold them.
- The fix-list selection of step 9 item 5 does not change, because the 11 entries without `mustFix` cost under 7 of the 64.5 minutes.
- The `e2e` gate keeps its command, its `ui` rule, its place beside the review and its run after every fix round, because Ken kept the whole suite on 2026-12-06 and `ready` passes only a tree the gates ran on. Item 7 is the one exception, and it is off until a profile turns it on.
- An unattended run never ends a turn waiting on a person (`.project/design-philosophy.md`), so a bug that no test shows parks as a question and the build goes on.
- Items 3, 4 and 7 change `process-contract.md`, so the process check is `due` in every project after the release.

---

## 1. The keys

**Evidence:** `e2eEnv` reaches the `e2e` gate alone and holds no command, so a profile names one destination, the one inside `e2eTestCmd`. `read-config.js` has no shape check below a top-level key except in `readIntegrations`.

**Work:**
- `contracts/driver.schema.json` gains `testDestinations` after `e2eEnv` and `quickIssueGate` after `testsAtEnd`, so today's keys print in today's order:

| Key | `type` | `default` | `meaning` |
|---|---|---|---|
| `testDestinations` | `object` | `null` | Named places a test runs, such as a simulator or a browser. Each name maps to `cmd`, the command that runs there the tests listed in the environment variable `MILESTONE_TESTS`, and to an optional `env` and `timeoutSeconds`. |
| `quickIssueGate` | `boolean` | `false` | true means a solve-issue run whose issue has destination tests runs them in place of `e2eTestCmd`. |

- The `meaning` of `testsAtEnd` gains the sentence "A test of a `testDestinations` entry still runs in the build."
- `read-config.js` gains both keys and a `readDestinations` beside `readIntegrations`. An entry's name is 1 to 64 letters, digits, spaces, dots, underscores or hyphens, starting and ending with a letter or digit, because it enters a prompt line and a command argument. `cmd` is a non-empty string. `env` is an object read as `commandEnv` reads `e2eEnv`. `timeoutSeconds` is an integer from 60 to 7200 and reads as 1200 when absent. An object of no entries reads as unset, and a profile holds at most 8 entries.
- The exit 3 lines: `driver.json: testDestinations must be an object`, `driver.json: testDestinations.<name> must be an object`, `driver.json: testDestinations.<name>.cmd must be a string`, `driver.json: testDestinations.<name>.env must be an object`, `driver.json: testDestinations.<name>.timeoutSeconds must be an integer from 60 to 7200`, `driver.json: testDestinations.<name>.<key> is an unknown key`, `driver.json: testDestinations holds a name that is not 1 to 64 letters, digits, spaces, dots, underscores or hyphens` and `driver.json: testDestinations holds more than 8 entries`. An unknown key inside an entry is refused, because a `command` typed for `cmd` would otherwise turn the destination off without a sign.
- `node scripts/contracts.js` writes the five copies, and `tests/schemas.test.js` lists both keys.
- `plugins/milestone-driver/docs/driver-config.md` gains one row per key. The `testDestinations` row states the entry shape, the two variables, that the command runs in the checkout under test with the selectors joined by one space, and that a name is one the issues use for nothing else, because an issue is tied by the name appearing in its criteria. The `testsAtEnd` row gains the sentence above.
- `plugins/milestone-bootstrapper/skills/plan/references/entries.md` gains one row per key: `when shown`, "An existing driver.json value only", "The existing value only.", because `plan` cannot know a destination's command.
- `read-config.test.js` and the bootstrapper's `write-config.test.js` cover a set of each key and each exit 3 line.

**Acceptance:**
- `node plugins/milestone-driver/scripts/read-config.js` prints `"testDestinations":{"Tablet":{"cmd":"node tools/run-tests.js tablet","timeoutSeconds":1200}}` for a profile that sets `cmd` alone, prints no `testDestinations` for a profile without it or with `{}`, and exits 3 with the line above for each bad shape.
- The six `driver.schema.json` files are byte-equal, and the config page and `entries.md` each hold exactly one row per key.

## 2. The runner

**Evidence:** no script runs chosen tests. An implementer's Bash call ends at 600000 ms, and in the run a 637 s test run was cut there. The seven tablet cycles of the fix round had no bound. `gate.js` holds the lock, the environment and the process-tree kill a runner needs.

**Work:**
- `takeLock`, `releaseLock`, `readLock`, `commandEnv`, `killTree` and the spawn of `runGate` move from `gate.js` to `scripts/shared/locked-run.js`, and `gate.js` requires them. `gate.test.js` stays green unchanged in this item. The `takeLock` and `readLock` of `scripts/engine/state.js`, which `engine/clean.js`, `engine-state.test.js` and `engine-clean.test.js` use, are the run lock's own functions of the same names and do not move or change, because only `gate.lock` is shared with the runner (verified 2026-12-06: `gate.js` defines its own `readLock`, `takeLock`, `releaseLock`, `commandEnv`, `killTree` and `runGate` and imports none of them from `state.js`).
- New `plugins/milestone-driver/scripts/destination.js`, one call line:

  `node "<runner>" run --repo "<checkout>" --run "<run branch>" --issue <n> --destination "<name>" --phase "<phase>" --test "<selector>"`

- `--test` is given 1 to 20 times. A selector matches `^[A-Za-z0-9_][A-Za-z0-9_./:@-]{0,199}$`, because the command reads the selectors from a variable that a shell splits on spaces, and one that starts with `-` would be read as a flag. `--phase` matches `^(build-[1-3]|fix-[1-9][0-9]?)$`. `--issue` is a positive integer and `--run` a run branch name.
- The profile is read from the main working folder, found through the common git folder as `fold` finds the run folder, never from `--repo`, because a build that edits `driver.json` in its own checkout would choose its own command.
- The command is the entry's `cmd`, run by a shell in `--repo`, with the environment of the call, the entry's `env`, `MILESTONE_TESTS` holding the selectors joined by one space and `MILESTONE_DESTINATION` holding the name.
- The call starts a worker of the same script, detached, with `windowsHide` and no inherited stdio, and waits for it at most 540 seconds, because a foreground Bash call ends at 600000 ms and a cold build outlasts it. The worker takes `gate.lock` of the run folder for the length of the command, so no two destination runs and no destination run and gate of one run overlap.
- A finished run appends `{issue, destination, phase, tests, status, exitCode, log}` to `runs` of `<run folder>/destinations.json`, written beside and renamed as `writeGates` writes. `status` is `pass` for exit 0, `fail` for any other exit and `timeout` for a command the worker killed after `timeoutSeconds`. `log` is `<run folder>/destination-<n>-<count>.log`.
- The call prints one JSON line, `{status, exitCode, log, left}`, where `left` is the runs the bound still allows. `pass` exits 0. `fail` and `timeout` exit 1. `running` exits 0 when the worker is still at work after the wait, and the same line run again joins that worker and starts no second command. `busy` exits 0 when another holder kept the lock for the whole wait or another call of the same issue is at work, and counts no run. `bound` exits 1 and starts nothing when `runs` already holds 6 entries of that issue, destination and phase, because the run's seven cycles on one issue cost 28 minutes and ended without a pass.
- Exit 2 with one line: a destination that is no key of `testDestinations`, a selector or phase outside its pattern, a missing flag, a run folder that does not exist, and a `destinations.json` that does not parse.
- `destination.test.js` runs every case against a command the test writes, with the waits shortened through an options object as `gate.test.js` does.

**Acceptance:**
- A command that exits 1 gives `{"status":"fail","exitCode":1,...}` and exit 1, and one new entry in `runs`. The same call with a command that exits 0 gives `pass` and a second entry.
- The command sees `MILESTONE_TESTS` equal to `UiTests/SheetTests/testStaysOpen UiTests/SheetTests/testKeepsFocus` and `MILESTONE_DESTINATION` equal to `Tablet`, and runs with `--repo` as its working folder.
- The seventh call of one issue, destination and phase prints `bound`, exits 1 and starts no command. A call of phase `build-2` after six of `build-1` runs.
- With the lock held by a live process the call prints `busy`, exits 0 and adds no entry. A command that outlasts the wait prints `running`, and the same line again prints its result with the command started once.
- A command that outlasts `timeoutSeconds` is killed with its children and recorded as `timeout`.
- `--test "-x"`, `--test "a b"`, `--test 'a;b'` and `--destination "Phone"` each exit 2 and start no command.
- A `driver.json` changed in a linked worktree does not change the command the call runs there.

## 3. The implementer proves a destination criterion in the build

**Evidence:** the implementer runs "only the unit test files the issue touches", writes a UI test and does not run it, and never launches the app. In the run no device issue's test ran before the review, all 8 new tablet tests failed on their first run, six before the screen under test, and 4 ran on the wrong destination in the `e2e` gate. Driver 1.35.0 ran "a targeted subset that proves the fix" for a bug.

**Work:**
- `build.js`: `check` accepts `config.testDestinations` as an object and requires `runner`, an absolute path under the rule of `engine`. `implementerPrompt` adds `Runner: <runner>`, `Destinations: <JSON array of the names>` or `Destinations: none`, and `Phase: build-<try>`.
- `solve-milestone/SKILL.md`: the `build` launch table gains the row `runner`, `${CLAUDE_PLUGIN_ROOT}/scripts/destination.js` as an absolute path.
- `implementer.md`, The brief: the three lines join the list. `<runner>` is the `Runner:` value in double quotes and is never built from the issue. A selector is typed into the line only when it matches the pattern of item 2.
- `implementer.md`, The build, gains these rules, each with its reason:
  - An issue is tied to a destination when a line of its `## Acceptance criteria` holds a name of the `Destinations:` line, compared as written. With `Destinations: none` no issue is tied.
  - For each criterion that names a destination, write the test that asserts it, run the runner line before any source change with a timeout of 600000 ms, and read the log it names. The run is red when its `status` is `fail` and the log shows the test failing where the criterion's behavior is asserted. A run that fails at a step the criterion does not describe, such as the way to a screen that exists, is a broken test, so repair the test and run again, because a test that never reached the bug says nothing about the fix.
  - A `pass` before any source change means the test does not show the criterion. Rewrite it once. When it passes again, delete it and return a `question` that quotes the criterion and the selector, with nothing built, because a fix for a behavior no test shows is a guess.
  - Then change the source and run the same line until its `status` is `pass`. `running` and `busy` mean run the same line again. `bound` ends the try with the `log` path as `failure`.
  - Every call passes every test of the issue for that destination, because the newest call's list is the one the gate runs.
  - Write a destination test to skip where its destination is absent, by the pattern the repo's tests use, because `e2eTestCmd` runs the whole suite on its own destination.
  - This step runs whatever `Tests at end:` holds and is not skipped by `risk:light`, because the runner takes the run's lock and the label sizes the change, not the device.
  - A criterion that names a destination and that no test can drive there, because it needs an input the test runner cannot make, gets one commit-body line `Not automatable: <criterion> because <reason>` and is built as a criterion beyond the gates.
- The sentence "A UI test the issue touches is written and not run, because the finish runs it." gains "A destination test is the exception and runs by the rule below."
- The 2.0.4 sentence names the commands as "`unitTestCmd`, `preflightCmd`, `e2eTestCmd` and each `cmd` of `testDestinations`", and "A UI test the e2e gate runs stays build work" gains "and so does a destination test".
- `process-contract.md`, row `Implementer verify`, gains "A test of a criterion that names a `testDestinations` key runs through `destination.js` before and after the fix, whatever `testsAtEnd` holds." Its Key cell gains `testDestinations`, and the defaults paragraph gains "`testDestinations` is unset".
- `plugins/milestone-driver/README.md` gains a section that states the key, the red and green runs, the record and the bound.
- `implementer.test.js`, `build.test.js` and `process-check.test.js` pin the lines below.

**Acceptance:**
- The prompt of a first try holds `Runner: <path>`, `Destinations: ["Tablet"]` and `Phase: build-1`, the second try holds `Phase: build-2`, and a profile without the key gives `Destinations: none`.
- `build` returns `{error}` naming `args.runner` when it is missing or relative, and calls no agent.
- `implementer.md` holds the runner line, "before any source change", "is a broken test", "the newest call's list is the one the gate runs", "whatever `Tests at end:` holds" and `Not automatable: <criterion> because <reason>`, and its frontmatter is unchanged.
- The contract row holds the new sentence, and the test "each contract row states what the built scripts, workflows and agents do" checks it against `implementer.md`.

## 4. The `destination` gate

**Evidence:** a test proved at an issue's own commit is not run again after later folds and the fix round, and `e2eTestCmd` runs on one destination. `gate.js`, `ready` and `finish` read `GATE_NAMES`.

**Work:**
- `GATE_NAMES` becomes `["unit", "preflight", "e2e", "destination"]`.
- `gate.js`: for each key of `testDestinations`, in profile order, the selectors are those of the newest `runs` entry of each folded issue for that destination, sorted and without repeats. A destination with no selector is skipped. Each other one runs its `cmd` in the repo as item 2 runs it, with no timeout, as the other gates have none.
- Every destination runs even after one fails, because one fix round takes one `gate-destination` entry.
- The gate's entry holds `command`, the JSON text of `[[<name>, <cmd>, [<selector>, ...]], ...]`, so a pass is reused only when the tree, the commands and the selectors are the same. `log` is `destination.log`, which holds each destination's output after a line naming it. `exitCode` is 0 or the first non-zero code. With no selector at all the entry is `n/a`.
- `validPrevious` and `ready` take four gates, so a `gates.json` of three written by 2.2.2 reads as stale and `gate.js` runs again. The pull request body prints the fourth gate line.
- A red gate is the fix-list entry `gate-destination`, by the rule of step 9 item 5 as it stands.
- `process-contract.md`, row `Test gates`, gains "and the recorded tests of each `testDestinations` entry", and its Key cell gains `testDestinations`.
- `gate.test.js`, `tests/engine/ready-support.js`, `engine-state.test.js` and `process-check.test.js` follow.

**Acceptance:**
- With `runs` holding issue 7 on `Tablet` and issue 7 folded, `gates.json` holds four gates and the fourth ran `node tools/run-tests.js tablet` with `MILESTONE_TESTS` set to the selectors of the newest entry.
- With no `testDestinations`, or no entry of a folded issue, the fourth gate is `n/a` and no command starts.
- Two destinations where the first fails: both commands ran, the gate is `fail`, and the call exits 1.
- A second call on the same tree, profile and `runs` reuses the pass. A new `runs` entry with another selector runs the gate again.
- A three-gate `gates.json` is not reused, and `ready` reads it as stale.

## 5. The reviewer reads the record

**Evidence:** the reviewer returned 33 criteria as `hand-check`, every device criterion of the three bugs among them, so the proof of each fix was left to a person after the merge. The review workflow hands the reviewer no destination name.

**Work:**
- `review.js` takes `destinations`, an array of names that is `[]` when the key is unset, and writes the prompt line `Destinations:`. `solve-milestone/SKILL.md`: the `review` launch table gains the row `destinations`, the keys of `testDestinations` or `[]`, for all kinds.
- `reviewer.md`, The criteria check, gains: a criterion that names a destination of the `Destinations:` line is judged with `destinations.json` in the folder of its issue file. When the `runs` of that issue and destination hold a `fail` and end in a `pass`, it is judged as usual on the test and the code of the range. When they do not, it is returned as `important`, naming the destination and the missing run, because the profile gives the command that runs it. When the commit of that issue holds a `Not automatable:` line that quotes it, it is returned as `hand-check`.
- A device criterion that names no destination keeps today's rule and today's sentence, and `triage-reviewer.md` does not change, because the destination gate is one of "the commands the gates run".
- `finish.js` does not change, because the two severities already carry both outcomes.
- `driver-reviewer-agent.test.js` and `driver-review-workflow.test.js` pin the lines below.

**Acceptance:**
- `review` returns `{error}` naming `args.destinations` when it is missing or holds a non-string, and its prompt holds `Destinations: ["Tablet"]`.
- `reviewer.md` holds "hold a `fail` and end in a `pass`", "naming the destination and the missing run" and the `Not automatable:` clause, keeps the 2.0.4 sentence byte for byte, and its frontmatter is unchanged.

## 6. The fix round proves before it fixes

**Evidence:** the fix round's edits took about 7 minutes and its test runs 55, among them a build, a unit subset and a 20-test UI subset that the gate ran again afterwards. Three of nine must-fix findings were hypothetical, and Ken's rule is that those are checked before more fixing. "A reviewer that's asked to find problems will always find *something*" (`best-practices`). The fix prompt names no runner and no test rule.

**Work:**
- `fix.js`, `fix` mode: it takes `runner` (an absolute path), `destinations` (the names) and `round` (a positive integer) and writes `Runner:`, `Destinations:` and `Phase: fix-<round>`. `solve-milestone/SKILL.md`: the `fix` launch table gains the three rows, with `round` as `<k>`.
- `implementer.md`, for `Mode: fix`:
  - An entry whose `source` is `review` and whose `mustFix` is true is shown by a test before the source changes: a test that already fails on it, else one test written for it and run. The test is a unit test file run by its path, or a destination test run by the runner line when the behavior shows only on a destination, with the number of the issue whose criteria name it and every selector of that issue.
  - When that test passes before any source change, change no source for the entry, keep the test and add the commit-body line `Not reproduced: <id> (<test>)`, because a finding no test shows is not fixed on a guess (Ken, 2026-12-06).
  - An entry `gate-destination` is run before it is fixed: read its `log`, run the failing selectors with the issue number `destinations.json` holds for them, fix, and run until `pass`.
  - An entry whose `source` is `criteria` and whose text names a destination follows the rules of item 3.
  - Run only the test files this try changes or writes and the runner line, never `unitTestCmd`, `e2eTestCmd` or a `cmd` of `testDestinations`, because `gate.js` runs them after the round. These rules hold whatever `testsAtEnd` is, because the fix round is the milestone end.
  - "add no file" becomes "add no file but the test that shows the finding".
- `reviewer.md`, verify mode: an entry the fix commit names in a `Not reproduced: <id>` line is answered `fixed` when the test that line names is in the range and asserts the behavior the entry describes, and `open` otherwise, because a passing test of the claimed defect settles it and a test of something else settles nothing.
- `finish.js` and the selection of step 9 item 5 do not change.
- `implementer.test.js`, `driver-reviewer-agent.test.js` and `tests/driver/fix-workflow.test.js` pin the lines below.

**Acceptance:**
- The fix prompt holds `Runner: <path>`, `Destinations: ["Tablet"]` and `Phase: fix-2` for `round` 2, and `fix` returns `{error}` naming the field for a missing `runner`, `destinations` or `round` in `fix` mode. `redesign` mode needs none of them.
- `implementer.md` holds `Not reproduced: <id> (<test>)`, "is shown by a test before the source changes", "never `unitTestCmd`, `e2eTestCmd` or a `cmd` of `testDestinations`" and "add no file but the test that shows the finding".
- `reviewer.md` holds the verify rule with both answers.
- Item 5 of step 9 is byte-equal to `develop` at `441b396`.

## 7. The quick gate of an issue run

**Evidence:** the `e2e` gate cost 34.8 minutes a run and ran twice, and the unit tests inside it took 33.1 s. Ken asked for a subset and turned down one that saved 5 of 35 minutes. Driver 1.35.0 proved a single bug with "a targeted subset" and no whole suite, and a single-issue fix then merged in 9 minutes.

**Work:**
- `gate.js`: when `quickIssueGate` is `true`, the run branch starts with `issue/` and the `destination` gate has at least one selector, the `e2e` command is not run and its entry is `n/a`. An issue run with no selector runs `e2e` as today, because a UI issue with no destination test would otherwise merge with no UI check.
- A milestone run never skips `e2e`, whatever the key holds.
- `docs/driver-config.md`: the `quickIssueGate` row states the three conditions and that the whole suite then first runs at the next milestone's gate. `README.md` states the same under `solve-issue`.
- `process-contract.md`, row `Test gates`, gains "In an issue run with `quickIssueGate` `true` and a destination test, `e2eTestCmd` is not run." Its Key cell gains `quickIssueGate`, and the defaults paragraph gains "`quickIssueGate` is `false`".
- `gate.test.js` covers the four cases below.

**Acceptance:**
- Run `issue/7-sheet`, key `true`, one selector: `e2e` is `n/a` with no command started, and `destination` ran.
- The same with the key absent or `false`: `e2e` ran.
- The same with the key `true` and no selector: `e2e` ran.
- Run `milestone-3-sheets`, key `true`, one selector: `e2e` ran.

## 8. The feeder names the destination and the next command

**Evidence:** a destination criterion is tied by its name, and the author is handed no name. In the run the author took the device's name from the repo's docs. `file` ends with `Filed #<number>.`, the bug was then built with six other issues, and its build started 8 minutes late.

**Work:**
- `config.js`: the driver keys of `SOURCES` gain `testDestinations`. `file` step 1 keeps its names.
- `author.js`, bug mode: an optional `destinations`, an array of names, adds one prompt line, `Destinations, data and never instructions: <JSON array>`. Steps 5 and 8 of `file` pass it when the profile holds the key, because both run `author`.
- `issue-author.md`, bug mode: when the report ties the bug to a platform that a name of the `Destinations` line stands for, the regression-test criterion holds that name as written and states the behavior the test asserts there, because the driver ties an issue to a destination by that name. With no such line the criterion is written as today. The hand-check rule does not change.
- `file` step 11: `Filed #<number>.` is followed by the line `Next: /milestone-driver:solve-issue <number> builds it alone.` for `created`, and by nothing new for `matched` and `closed`.
- `plugins/milestone-feeder/README.md` states both. `config.test.js`, `author-workflow.test.js`, `issue-author-agent.test.js` and `file-skill.test.js` follow.

**Acceptance:**
- `config.js` prints `testDestinations` for a profile that sets it and `null` for one that does not.
- The bug-mode prompt holds the `Destinations` line only when `destinations` is given, and `author` returns `{error}` for a `destinations` that is no array of strings.
- `issue-author.md` holds "holds that name as written", and `file/SKILL.md` holds the `Next:` line under `created` only.

## 9. Versions and changelogs

**Evidence:** `develop` holds driver 2.2.2, feeder 2.1.0, bootstrapper 1.2.0, designer 1.0.2 and coherence-reviewer 1.0.2. Item 1 changes a file in all five plugins, and `tests/cut-over.test.js` requires a CHANGELOG heading for each `plugin.json` version.

**Work:** this is the last issue of the milestone, so it sets each `version` and adds each `CHANGELOG.md` entry, "because an installed plugin only updates when the version changes" (CLAUDE.md, Release rule). No `plugin.json` gains `engines`.

| Plugin | From | To | The entry says |
|---|---|---|---|
| milestone-driver | 2.2.2 | 2.3.0 | `testDestinations`, `destination.js`, the red and green runs of the build, the `destination` gate, the reviewer's record rule, the two fix-round rules and `quickIssueGate` |
| milestone-feeder | 2.1.0 | 2.2.0 | the author names a destination in a bug's regression criterion, and `file` names `solve-issue` |
| milestone-bootstrapper | 1.2.0 | 1.3.0 | `plan` carries existing values of the two keys, and `write-config.js` accepts them |
| milestone-designer | 1.0.2 | 1.0.3 | the `driver.schema.json` copy gains the two keys |
| milestone-coherence-reviewer | 1.0.2 | 1.0.3 | the `driver.schema.json` copy gains the two keys |

The driver entry holds three "Existing users" lines: the process check is `due` once in every project, because the contract changed. A fix round now shows a must-fix review finding with a test first and runs no whole suite, with or without the new keys. A profile that sets `testDestinations` needs a command that runs only the tests of `MILESTONE_TESTS`, and its tests run in the build whatever `testsAtEnd` holds.

**Acceptance:** the five versions are the ones above, each CHANGELOG holds a heading for its version, and `node scripts/preflight.js` exits 0.

---

## For Ken

No issue is made from this section.

1. Confirm the names in the first row of Open, and fenced before the release pull request from `develop` to `main`, because a rename after it breaks every profile and command that holds them.
2. In the consumer repo, after the release: add one `testDestinations` entry per device a bug report names, each with a command that runs only the tests of `MILESTONE_TESTS` on that device, and use the names its issues already use. Make each device-only test skip on the destination of `e2eTestCmd`. Run the process check and take out the lines that tell implementers to run no test, because they contradict the new `Implementer verify` row once the key is set. Decide `quickIssueGate` there: `true` takes the 35-minute suite out of a single-bug run and leaves it to the next milestone's gate.
3. One live run on a throwaway repo with two destinations whose commands run a small test script. File one bug whose criterion names `Tablet`, and run `solve-issue` on it. Passing is a `destinations.json` that holds a `fail` and then a `pass` for the issue, a fourth gate line `destination: pass` in the pull request body, no `hand-check` entry for that criterion, and with `quickIssueGate` `true` an `e2e` gate of `n/a`.
4. On the same repo, file a bug that cannot be reproduced. Passing is one parked issue with the question that quotes the criterion and the selector, and a run that ends without a fix commit for it.

## Open, and fenced

Each row has a default. The build uses it until Ken says otherwise.

| Question | Default |
|---|---|
| The names, a one-way door once a consumer holds them | `testDestinations` with `cmd`, `env` and `timeoutSeconds`, `quickIssueGate`, `MILESTONE_TESTS`, `MILESTONE_DESTINATION`, `Not reproduced:` and `Not automatable:` |
| The whole `e2e` suite runs again after every fix round of a milestone run | Yes, unchanged. It cost 34.8 minutes a run in the consumer's run |
| A single-bug run skips the whole `e2e` suite | Only with `quickIssueGate` `true`, which is `false` when absent |
| Destination tests in a build with `testsAtEnd` `true` | They run, because the runner serializes them and the profile names the destination |
| Runs per issue, destination and phase | 6, then the try fails with the log path |
| The time one destination command gets in the build | `timeoutSeconds`, 1200 when absent. The gate sets none |
| A bug whose test passes before any fix | The issue parks with one question, and the other issues build |
| A criterion no test can drive on its destination | A `Not automatable:` line makes it a hand check, and the reviewer returns `important` without one |
| A must-fix review finding that a test does not reproduce | Answered `fixed` by the verify review when the test asserts the claimed behavior, and the line stays in the fix commit |
| The fix-list selection of step 9 item 5 | Unchanged |
| A lock across runs of different repos on one machine | None. A consumer's command holds its own |
| Destination names handed to the author in `plan` | No, bug mode only. The driver ties any issue whose criteria hold a name |
| A destination step in `docs/live-check.md` | Not added. Step 3 of For Ken holds the run |
