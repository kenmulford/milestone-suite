# Changelog

## 3.2.2

- With `testsAtEnd` `true`, a guard refuses a device or end-to-end test that the implementer runs by hand, because the gate runs these tests.
- The implementer's rule says that this denial does not end the try, so it writes the test, finishes the build and returns, because a return that names a refusal and holds no folded commit ends the issue.
- The source-edit denial and the session text name the whole skill chain, because the denial sent a session straight to the implementer agent, which skips the triage and review that the skills run.

## 3.2.1

- A free build slot goes to the ready issue with the longest chain of issues waiting on it, and a tie goes to the lowest number, because a long chain ran alone at the end of a build with slots empty.
- Triage also rates an issue `heavy` when it can lose data or expose private data, because a `light` issue skips the failing-test-first step.
- A version step that cannot put a version file back names each file that kept the new version, because the stop named only the write that failed first.
- The Trello call table has a row for the `<p>trelloWriteCard` `update` call, because the driver and feeder copies of the table stay byte-equal.

## 3.2.0

- With the new `driver.json` key `unitTestRerunCmd`, a fix of a red unit gate that changed documents alone reruns only the failed test files, because a one-line README fix reran the whole suite.
- A rerun tree merges only on green pull request checks, because the failed files alone cannot show that the other tests still pass.
- A Windows refusal of a lock file that is being deleted is tried again, because it ended the wait for a lock that was about to be free.

## 3.1.0

- The implementer's rules for a destination test, a diagnosis and a fix are in `references/implementer/destination.md`, `references/implementer/diagnose.md` and `references/implementer/fix.md`, and a prompt names the ones its call needs, because a feature build with no destinations read 6,749 words of which about 3,300 applied to it.
- The implementer prepares and lands its work with `engine.js prepare` and `engine.js land` and still runs `git add` and `git commit` itself, because the two commands replace the git steps it ran one by one.
- Triage returns blockers, dependencies and risk only, with no advisories and no `advisory only` state, and the implementer may change a file that `Edit points:` does not name only when a criterion cannot be met without it, because a driver run reads no advisory.
- Steps 10 to 14 of `solve-milestone` run `engine.js ship`, and the push, the pull request create or edit and the merge stay commands of the main session, because those steps took about 11 turns of that session.
- `solve-milestone` takes `--until pr` and `--keep-open`, and `solve-issue` takes `--until pr` and `--light`, which builds one issue with no triage, no code review and no full test suite, because some runs must stop before the merge or the milestone close and a small issue needs no full checks.
- An issue gets at most 13 device runs per destination over the build phases and 13 more over the fix phases, an issue ends as `failed` at its third call with no result, a retry starts when no first-pass issue is ready and fewer than 2 calls are live (fewer than 1 at width 1), and `maxTurns` is 250 for the implementer, 80 for the reviewer, 60 for the triage reviewer, 50 for the blocker resolver, 40 for the planner and 40 for the process auditor, because an issue could take 39 device runs, an issue whose calls always died was dispatched without end and a call that never ends holds its slot.
- The `driver.schema.json` copy follows the contract, because `testsAtEnd` now also means that the driver runs the unit and preflight commands after every 10 folded issues.
- The progress board prints no time estimate and the estimate code is removed, because the estimate was far from the real run time.
- Existing users: with `testsAtEnd: true` a run of more than 10 issues runs the unit and preflight commands during the build, in a worktree of its own.

## 3.0.6

- With `testsAtEnd` `true`, a build with a proven cause or no bug records its device tests with `destination.js run --defer` and runs none, and the gate runs them once, because the gate already runs every recorded selector in one command per destination.
- The review judges a deferred device test on its test and code, because the gate runs the test before the merge.
- The gate stops when `<run folder>/destinations.json` cannot be read, or when a deferred test names a destination that `testDestinations` no longer holds, because the test would not run and the run would still merge.
- The gate kills a destination command that runs longer than its `timeoutSeconds` for each issue it tests, or past the time the gate's call has left, and records a fail, because a test that hangs stopped the run with no result. A destination with no time left is not started and is a fail.
- In a fix round, a deferred test that is itself broken is repaired with no source change, because the gate is its first run.
- An unproven bug gets one build for its red run, its breadcrumbs and a suspected fix behind a runtime switch, because the red run, the breadcrumbs and the candidate fixes each took a build of their own.
- The gate, and a rerun outside a `diagnose-` phase, take no test list from a `diagnose-` run, because a diagnosis that ends in `Not diagnosed:` leaves a run that lists a deleted temporary test.
- The progress watcher ends with a `board` result when an issue has finished and 10 minutes have passed since the last board, with or without waves, because a long build of a milestone with no waves printed nothing.
- Existing users: with `testsAtEnd: true` device tests now run at the gate, so a profile that dropped `testDestinations` to save time can set it again.
- Existing users: an entry of `<run folder>/destinations.json` can hold `"status": "deferred"`, which marks tests that are recorded and not run.
- Existing users: the board prints at most every 10 minutes, whenever an issue has finished, also in a milestone with no waves.

## 3.0.5

- A fix list of more than 8 entries at a milestone end is split into groups by file and likely cause, and the groups run in parallel at the width of `build`, because one implementer works through a long list one entry at a time.
- Existing users: the progress view shows one line per group of a fix list of more than 8 entries.

## 3.0.4

- The cost record prices `claude-haiku-5-5` in two tiers, the higher one for a message whose prompt is over 100,000 tokens, because a run on that model left its messages out of `totalUsd`.
- The cost line holds `(partial)` when a message has no price, because a run on a new model otherwise reads as a complete total, or as $0.
- A try of a fix reruns only the failing device tests with `--rerun`, one full run then proves the fix and the gate reads full runs only, because each try reran device tests that already passed, at minutes a run.
- Existing users: the cost line can hold `(partial)`, which means that its total leaves out a message.
- Existing users: an entry of `<run folder>/destinations.json` can hold `"rerun": true`, which marks a run of only some of the tests.

## 3.0.3

- The cost record prices `claude-opus-5-6` and `claude-sonnet-5-6`, because a run on those models recorded a cost of $0.
- The cost line says that its figure is at API token prices and that a Pro, Max or Ultra subscriber pays far less, because the record is not a bill.
- Existing users: a run on `claude-opus-5-6` or `claude-sonnet-5-6` now records its dollars, and the cost line reads `Cost: $<totalUsd> at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`.

## 3.0.2

- A `Depends on #<n>` that names an issue outside the milestone being driven now holds the issue until that issue is closed, `engine.js brief` lists it in `waits` with the state it reads, and the log line of an edge to an issue that is not open in the run reads `#<b> is not open in this run`, because a consumer models a human gate as an issue outside the milestone and its dependents built as if the gate were closed.
- Existing users: an issue that names an open issue outside its milestone with `Depends on #<n>` now waits until that issue is closed.

## 3.0.1

- A `<d> of <n>` count on the progress board always ends in `issues`, as in `0 of 1 issues` and `1 of 1 issues left`, because the noun belongs to the whole and not to the number `n` alone. A bare count still agrees with its number, as in `1 issue` and `2 issues`.

## 3.0.0

- The delorenj server is no longer supported and the steps call only the tools of the official Trello server, because each step calls only the tools of the official server's call table.
- `integrations.trello.customField` is no longer supported and a shared board marks a project with `integrations.trello.labels`, because `integrations.trello.customField` has no reader.
- Existing users: a project on the delorenj server connects the official server once with `claude mcp add --transport http <name> https://mcp.trello.com/v1` and signs in through `/mcp`, and a project with `integrations.trello.customField` set marks its cards with `integrations.trello.labels` instead.

## 2.9.0

- `engine.js progress` prints the board of a run, one line per wave with the issues done of it, and the last message of the turn that launches `build` shows it, because nothing showed how far a run was while `build` worked.
- A background watcher, `engine.js progress --wait`, reads local git every 30 seconds and reports a finished wave while another wave still has issues left, at most once every 10 minutes, with the `Note:` lines of that wave, because a person reading only the last message of each turn learns what is done and what is next without a poll of GitHub.
- The commit body of an implementer takes an optional `Note:` line of at most 120 characters, written when the result differs from what the issue says, because the board needs one plain line for what changed from the plan.
- The final board opens with the `Goal:` line, the waves and the sections `Changed from the plan:` and `Added during the build:`, and keeps one line per issue only for an issue that did not ship, because the waves already show each shipped issue.
- `cost.js --shipped <n>` writes `shipped` into the cost record, and the estimate on the board and in the outline of `create` reads the newest 10 records with `shipped` of 1 or more from the last 30 days, because the time per issue differs between repos and only the repo's own runs predict it.
- Existing users: a milestone made by an older feeder shows issue numbers in place of labels on the board.
- Existing users: the estimate appears after 3 recorded runs of the new driver within 30 days, and until then the board prints no time.

## 2.8.3

- The pull request body holds a `Closes #<n>` line beside each `Issue: #<n>` line for an issue of the run's milestone list, close-out counts an issue that GitHub closed at the merge as done and still removes `in progress`, and it posts `Shipped in #<pr> (<merge sha>)` on an issue it closes itself, or a note that no pull request shipped it on an empty range, because an issue closed by hand names no pull request on its own page.
- A pull request body, comment, note or commit body that leaves an item out names where it goes, as an issue number, the backlog parent or a milestone's exact title, and writes no exclusion for an item whose destination the record does not name, because a reader cannot follow "later" or "future" with the word milestone and no number or title.
- The version of a run is the bump the milestone title names (major, minor or patch) applied to the highest version that `origin/<integrationBranch>` holds, `ready` makes the one version commit after its merges, and close-out renames the milestone to that version after the merge, the pull request takes the same title, and a milestone that ships in two runs is bumped once, because a patch merged to the integration branch while an earlier milestone was still running left the run with a version the branch already held.
- The blocker resolver ranks a documented platform or framework convention above a constraint in the suite's own code, which it turns into acceptance criteria the change meets, and asks a question with the issue's own ask as the default when a resolution drops or reverses what the issue's `## Summary` asks for, because the suite builds on tool conventions and only the product owner changes an issue's core.

## 2.8.2

- Step 5 of the implementer agent stages with one `git add -- <path> ...` command that lists literal paths, and every command of the git sequence is one plain command, because a guard hook commonly allows a plain command and refuses a loop, variable, pipe, `;`, `&&`, `||` or redirection that could build a protected name such as `.env.example`.
- A hook block of a compound command is answered once with the same operation as one plain command, as the allowed-form case of step 6, and a refusal of the plain form still ends the try as `refused`.
- A refused try that left finished work uncommitted starts its `failure` with the files, the message file, the stage, commit and fold commands that finish it and the stash that a later try at width 1 makes of the work, so the 2000-character cut of a failure takes the hook text and not the sentence, and step 7 and the final board of `solve-milestone` keep that sentence whole, because the uncommitted work stopped the next run and a person had to find the commands.
- Existing users: a guard hook that refuses a compound `git add` no longer loses a finished build, and a build that is still refused names how to commit and fold it by hand.

## 2.8.1

- `brief` reads the state of a cross-repo `Depends on` reference only when its issue is not outside and its body was not edited by an account without write access, and only when the reference's owner equals, ignoring case, the owner of the repo the run reads, because the read runs with the operator's token and an outsider's text could aim it at any repo.
- Every other cross-repo reference is a `waits` entry with state `unknown`, so the issue is held as for a state that cannot be read.
- `brief` reads the owner once per run with `gh api repos/{owner}/{repo}`, and a failed read makes every cross-repo reference `unknown`.
- Existing users: a cross-repo `Depends on` line in an issue an outsider wrote or edited, or naming another owner, now holds the issue as `unknown` instead of reading the other repo.

## 2.8.0

- `parseEdges` reads `Depends on <owner>/<name>#<n>` as a cross-repo edge, and `brief` returns `waits` with the state of each, read with `gh api repos/<owner>/<name>/issues/<n> --jq .state`, because earlier versions dropped such a line silently.
- Step 5 of `solve-milestone` holds an issue whose cross-repo dependency is open or cannot be read, with the board notices `Notice: #<n> waits on <owner>/<name>#<m>, which is open.` and `Notice: #<n> waits on <owner>/<name>#<m>, whose state could not be read.`, because building ahead of an unknown dependency can ship a client before its API, and `solve-issue` follows the same steps.
- The README describes the hold and its two notices, because a person reading the board needs to know why an issue did not start.
- Existing users: an issue whose body holds `Depends on <owner>/<name>#<n>` waits until that issue is closed, and an issue with no such line builds as before.

## 2.7.1

- The versioning paragraph of the README names every target of `versionFiles`, the `🔴 Version not set: <reason>` stop of step 8 and the `ready` stop on a disagreeing version file, because it still said the version commit sets only a root `.claude-plugin/plugin.json`.
- The `versionFiles` meaning of `driver.schema.json` and the row of the config page say a non-empty value replaces the default and an empty object is the same as absent, because `read-config.js` prints no key for an empty object and `version.js` then takes the default target.
- The `*.xcconfig` example of `driver-config.md` is the anchored pattern `^MARKETING_VERSION = ([0-9][^\s/;]*)`, because the old `(.*)$` capture also took a trailing comment and spaces as part of the version.

## 2.7.0

- `driver.json` gains `versionFiles`, the files the version commit sets, with the default `.claude-plugin/plugin.json`, and `read-config.js` checks that every key is a relative path with no `..` segment and every entry names its version by exactly one of `json` and `pattern`, because a repo that keeps its version outside `.claude-plugin/plugin.json` had no way to name it.
- `version.js` sets the version in every `versionFiles` target and stops on a read failure before it writes any file, because a run that set one target and failed on the next left the targets disagreeing.
- Step 8 of `solve-milestone` commits every file `version.js` lists and ends the run with `🔴 Version not set: <reason>` before step 9 when the version cannot be set, because a run used to reach the review with a version it never set.
- `ready` stops before the pull request when a version file disagrees with the version in the milestone title, because the pull request would otherwise ship a release whose files name another version.
- Existing users: a repo that keeps its version outside `.claude-plugin/plugin.json` adds `versionFiles` to `driver.json` or runs `/milestone-bootstrapper:plan`, and the run sets those files in its version commit.
- Existing users: a version that cannot be set now ends the run before the review, and a mismatched version file stops `ready` before the pull request.
- Existing users: needs Node 26 or later.

## 2.6.1

- The two `tests/destination.test.js` tests that kill a command at its timeout, and the one that joins a worker whose word expires, wait on the state they assert instead of a wall-clock window, because they failed on loaded machines and on the Windows CI runner.

## 2.6.0

- Step 9 of `solve-milestone` gains a record step, item 5a: it runs the brief line and reads `restated`, the folded issues whose body a writer edited, then answers `fixed` each open must-fix finding that judged the code against a criterion of such an issue that the edit changed or removed, never one about a `Cause:` line or a destination run, and `open` each `decision` finding whose `Conflict:` line names one, and records both in one `finish.js update --record` call with no review before `ready`, because a run opened a fix round against a criterion a person had since restated. `brief` keeps a restated issue in `restated` until that call answers it, so a failed call or a killed session loses none. A `decision` finding is a fix that would break a criterion: the pull request body prints its conflict line, with the criterion quoted so it cannot mention an account or close an issue, and the final board repeats it as a red line. `finish.js update` writes a `decision` answer as `open` when the run branch log holds no `Conflict:` line for its id.
- Existing users: A writer's edit to a built issue's body now reaches the run's review.
- Existing users: A finding about a criterion a person changed or removed closes with `finish.js update --record`, with no fix round, and a typo fix elsewhere in the body closes none.
- Existing users: A fix that would break a criterion is a `decision` with a red line in the pull request, not another fix round.

## 2.5.0

- Under `quickIssueGate`, `gate.js` skips the `e2e` gate on any run branch when each `ui` issue the run folded has a destination test, because the `destination` gate already runs that test on its device and the full suite then ran a second time.
- `gates.json` can hold the status `deferred`: `gate.js` starts no `e2eTestCmd` while `finish.json` holds the current tree and an open must-fix finding, and `engine.js ready` runs the gates again once none is open, because an `e2e` run on a tree that a fix round is about to change is a run spent on the wrong tree.
- Step 9 of `solve-milestone` starts a fix round only when the fix list holds an entry with `mustFix` true, and a round carries the optional entries of its list, because a round of about 65 minutes plus a gate bought little for optional findings alone, and those findings go to the pull request body with the nits.
- Existing users: under `quickIssueGate`, a milestone run whose `ui` issues each have a destination test now skips `e2e`. Add a full-suite CI job on the integration branch before setting the key.
- Existing users: `gates.json` can hold `deferred`.
- Existing users: optional findings alone no longer start a fix round.

## 2.4.0

- The build diagnoses a `bug` issue that has no proven `Cause:` line before it fixes it: the implementer builds once with `** DEBUG <letter> - <step> **` breadcrumbs, reads the first missing one as the point of failure, narrows in at most 6 more runs, reads the platform doc, tries every candidate fix in one build and removes each breadcrumb before the commit, because a fix tried suspect by suspect spent builds and could hide the symptom while the cause stayed. The commit body holds the `Cause:` line with the code as `path (anchor)`, the evidence and the doc, and the fix changes the code that line names.
- An issue with no cause after those runs is parked at once with a question that starts `Cause not found:` and gets no blocker-resolver answer, because only a run settles a cause. `destination.js` allows 7 runs per issue, destination and `diagnose-` phase, where any other phase keeps 6, because a diagnosis is 1 breadcrumb run and 6 narrowing runs and must not spend the runs of the fix.
- A fix-round entry whose red run fails with no named faulty step gets the same diagnosis, with its destination runs on the phase `diagnose-fix-<round>`. With no cause, the commit body holds `Not diagnosed: <id> (<runs>; first missing breadcrumb <breadcrumb>)` and no source file changes for the entry, and the next round reads those lines and starts from the first missing breadcrumb, because a round that restarts the search repeats its runs.
- The verify review answers `open` for an entry that a `Not diagnosed:` line names, because a diagnosis that found no cause fixed nothing.
- The criteria check returns a `bug` issue as `important` when its commit has no proven `Cause:` line (a `Cause: unproven:` line counts as none) or when its range changes none of the code that line names, because a fix that no named cause backs is a guess.
- The implementer and the reviewer set `color`, `green` and `cyan`, because the sub-agents documentation lists it as the field of a subagent's display and neither had it.
- Existing users: a `bug` issue without a proven `Cause:` line in its commit is returned `important` by the review, and a fix round which finds no cause leaves its entry open with a `Not diagnosed:` line, because the review now reads the commit for the cause and the verify review answers such an entry `open`.

## 2.3.0

- `testDestinations` is a new profile key: an object of destination names, each with a `cmd` that runs only the tests of `MILESTONE_TESTS`, an optional `env` and an optional `timeoutSeconds`, because a bug that shows only on one device was never proved there, and all 8 new tablet tests of a run failed on their first run. `quickIssueGate` is a new boolean key, `false` when absent. Both are in the profile schema and `read-config.js` checks them.
- `scripts/destination.js` is new (#243): `run --destination <name> --phase <phase> --test <selector>` runs the entry's `cmd` with `MILESTONE_TESTS` and `MILESTONE_DESTINATION` set under the `gate.lock` of the run, and appends each finished run to the destination record of the run folder, with at most 6 runs per issue, destination and phase, because 4 tests ran on the wrong destination in the `e2e` gate and nothing recorded which tests ran where. The profile is read from the main working folder and never from the build's checkout, because a build that edits `driver.json` would choose its own command, and a selector outside its pattern exits 2, because a shell splits the selectors on spaces.
- The build proves a destination criterion red, then green (#244): for a criterion that names a `testDestinations` key the implementer writes the test, runs it before any source change and reads the log, then changes the source and runs it until it passes, whatever `Tests at end:` holds and with `risk:light` too, because a test that never failed on the destination proves nothing and the runner takes the run's lock. A test that passes before any change is rewritten once, and when it passes again the try returns a question, because a fix for a behavior no test shows is a guess. A criterion no test can drive gets a `Not automatable:` line.
- The `destination` gate is the fourth gate of `gate.js` (#245): it reruns the newest recorded selectors of each folded issue on each destination, in profile order and all of them even after one fails, and a red one is the fix-list entry `gate-destination`, because a test proved at an issue's own commit was not run again after later folds and the fix round. A `gates.json` of three gates reads as stale and the gates run again.
- The reviewer's record rule (#246): a criterion that names a destination is judged by that record, and it is returned as `important` unless the runs of that issue and destination hold a `fail` and end in a `pass`, or as `hand-check` when the commit holds a `Not automatable:` line that quotes it, because the reviewer returned every device criterion of three bugs as `hand-check` and left the proof of each fix to a person after the merge.
- The two fix-round rules (#247): a must-fix review finding is shown by a test before the source changes, and one that the test does not show is left unfixed with the commit-body line `Not reproduced: <id> (<test>)`, because 3 of 9 must-fix findings of a run were hypothetical. The fix round runs only the test files it changes and the runner line, never `unitTestCmd`, `e2eTestCmd` or a `cmd` of `testDestinations`, because `gate.js` runs them after the round and a run of them inside the round was run again by the gate.
- `quickIssueGate` (#248): when it is `true`, the run is an issue run and the `destination` gate has a selector, the `e2e` gate is `n/a` with no command started, because the whole suite cost 34.8 minutes a run and ran twice. A milestone run, an issue run with no selector and a profile without the key run `e2e` as before, so a UI issue with no destination test keeps its UI check.
- Existing users: the process check is `due` once in every project after the update, because the process contract changed in the rows `Implementer verify` and `Test gates`, so run it once and read what it reports.
- Existing users: a fix round now shows a must-fix review finding with a test first and runs no whole suite, with or without the new keys, because the fix round is the milestone end and `gate.js` runs the suites after it.
- Existing users: a profile that sets `testDestinations` needs a command per entry that runs only the tests of `MILESTONE_TESTS`, and its tests run in the build whatever `testsAtEnd` holds, because the runner serializes them and the profile names the destination.

## 2.2.2

- The `PATH` line of the session env file writes the shim folder in MSYS form on Windows (`/c/Users/<user>/...`, not `C:/Users/<user>/...`), because Git Bash reads the drive colon as the `PATH` separator, so the entry split in two and the canary of `engine.js state --start`, which runs `gh` in a child process that inherits `PATH` but not the `gh` function, found the real `gh` and failed every run before the lock was taken.
- `build` ends an issue after the try in which the implementer returns `refused`, the first line of the message of a Claude Code hook that blocked a command of its git sequence, and each `failed` entry carries `tries`, the count of tries the issue spent, so the Blocked comment and the red line read `failed <tries> of 3 tries` and name the hook, because a hook that asks a person to approve refuses the same command on every retry and three builds were spent on a refusal the board did not name. A git hook that runs and fails is no refusal and the issue keeps its three tries.
- Existing users: a run whose commit gate asks a person to approve now ends that issue after one try, with a `🔴 Blocked - ` comment that names the hook, because the implementer stops at the hook and never retries the command or goes around it.
- Existing users: on Windows start a new session after the update, because the env file is sourced once per session and a session that sourced the 2.2.1 line keeps the split entry.

## 2.2.1

- Triage, the blocker resolver and `/milestone-feeder:remediate` read the run branch tip, the tree build builds on, so an issue that names code an earlier build round of the same run added is no longer blocked as "does not exist", because `begin` leaves the repo's working folder detached at the run branch tip instead of on the integration branch, stops with `git switch: cannot detach at <run branch> (<git's first line>)` when the detach fails and moves no branch other than the run branch.
- Existing users: `begin` now leaves the repo's working folder detached at the run branch tip and moves no branch other than the run branch, so a person who runs a command there after `begin` is on no branch until step 8, step 15 or the `engine.js clean` of step 16 switches, and `clean` switches only a working folder that holds no tracked change and sits at the run branch tip, because the next `begin` stashes the edits of a working folder detached there.

## 2.2.0

- The start move and the close-out skip a card that lacks a mark of `integrations.trello.customField` or `integrations.trello.labels`, and call three more tools: `get_board_labels`, `get_board_custom_fields` and `get_card`, because a card of another project on a shared board was ticked, moved and commented on. The driver creates and changes no label, field, option or mark, and a profile that sets none of the keys calls none of them.
- `read-config.js` keeps the three keys, `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels`, because the Trello steps read them from its output.
- Existing users: a profile that sets the mark keys needs feeder 2.1.0 and driver 2.2.0, because earlier versions ignore the keys and act on the board unfiltered, so update both before you set them.

## 2.1.0

- The card of the milestone moves to `integrations.trello.lists.inProgress`, `In Progress` when unset, when a build starts, and an open issue with unmerged work gets the label `in progress`, which the close-out removes when the issue ships, because nothing on the board or on GitHub showed work that was started and not done.
- `versioning` sets the version of the root `.claude-plugin/plugin.json` from the milestone title in step 8 as one commit after the CHANGELOG commit, and every run writes a cost record to its run folder and prints its cost line, because a run's version and price were otherwise recorded nowhere.
- `version.js` stops with `.claude-plugin is not a folder or is a link` when `.claude-plugin` is a link or no folder, because a write through a link lands outside the repo, and installed plugins get the stop with this release.
- The detail files of `solve-milestone` moved to a `references/` folder, and the descriptions of `solve-milestone` and `solve-issue` are in the third person, because the plugin skill layout keeps detail files there and names a skill's use in the third person.
- Existing users: a Trello board needs a list named `In Progress` or a `lists.inProgress` value, because the driver creates no list and skips the move when the list is missing, and a profile with `versioning` set to a non-boolean now exits 3, because the key is a boolean.

## 2.0.4

- The implementer builds the code a criterion that needs the app run on a device or simulator requires and never launches the app to check it, because only the run is beyond the gate commands and a person makes it after the merge. The reviewer returns such a criterion as `important` when the range lacks its code and as `hand-check` when the range holds it, and its criteria array holds each `hand-check` criterion, because a criterion whose code is unbuilt is still build work. The triage reviewer treats the run alone as neither a blocker nor an advisory.

## 2.0.3

- A criterion that needs the app launched or run on a device or simulator, beyond the commands the gates run, is returned by the reviewer with severity `hand-check` and recorded in `finish.json` with `mustFix` false, because no build or fix step launches the app and an `important` entry would stay open through ready and the fix bound. A criterion the gate commands meet, such as a UI test inside the `e2e` command, is judged as usual.

## 2.0.2

- The `gh` shim skips every file that carries its marker line and stops a call that re-enters it at depth 1, and the session env line drops stale shim directories from `PATH` before it prepends its own, because after `/reload-plugins` from 1.35.0 two shim copies on `PATH` took each other for the real `gh` and called each other without end.
- A criterion that only a person can meet (a hand or device check, a purchase, a result a person records) is returned by the reviewer with severity `hand-check` and recorded in `finish.json` with `mustFix` false, so it never enters the fix list, parks an issue or halts the milestone, and the pull request body leaves it out, because a person runs it after the merge.
- An issue whose every criterion only a person can meet is built as one empty commit with a `Hand check:` line per criterion and is never a failure or a question, close-out posts each check on its issue as a `## Hand checks` comment and gathers those comments into `.milestone-config/.runtime/hand-checks/<run branch>.md`, and the final board prints `Hand checks: <path>`, so a person's checks reach them after the merge. Triage, the reviewer and `state` skip a comment that opens `## Hand checks`, because it gates nothing.

## 2.0.1

- The guards judge every call by the profile of the repo the session was started from (`CLAUDE_PROJECT_DIR`), and read the payload `cwd` only when it is unset. A checkout under `.claude/worktrees/` and a linked worktree outside the repo folder are judged by that same profile.

## 2.0.0

- The driver is rewritten: workflow scripts hold the loops, git and GitHub hold the state, five guards and a session hook replace 11 hooks, and the same command resumes a run.
- `/milestone-driver:solve-milestone` takes `<number or exact title>` and `/milestone-driver:solve-issue` takes `<n>`. Both need auto mode, because in any other mode the first commit or test command waits at a prompt. Both run the same 17 steps, `solve-issue` for a list of one issue at width 1 on the branch `issue/<n>-<slug>`, with no CHANGELOG entry and no milestone close.
- `/milestone-driver:triage` takes an issue number or an exact milestone title. It posts the Triage and Resolved comments, remediates each blocked issue once, and takes no run lock and applies no label.
- A run keeps its state in git, GitHub, and `gates.json` and `finish.json` in `.milestone-config/.runtime/driver/`, so typing the same command again continues it. It opens one pull request per run into `integrationBranch`, and the main session merges it with `--match-head-commit`.
- `engine.js` holds `state`, `begin`, `save`, `brief`, `fold`, `ready`, `ci` and `clean`. `gate.js` runs the unit, preflight and E2E commands once over the run branch, and the workflows `triage-issues`, `build`, `review` and `fix` hold the counters and the bounds.
- The width of a build follows `parallel` and `maxParallelWorkers`. With `unitTestCmd` set and `parallel` unset, issues build one at a time and one line names the key.
- `preflightCmd` set to `github-ci` leaves the decision to the pull request's own CI. With no checks on the pull request after 90 seconds, `ci.js` merges nothing and prints its own red line. With any other `preflightCmd`, no checks merge only when a local gate passed on the same tree.
- Two keys are new: `testsAtEnd` and `permissionRules`. `docs/driver-config.md` lists every key of `driver.json` and every retired one.
- `state --start` stops the run with one line naming the bootstrapper when a rule of `contracts/permission-rules.json` is in none of the settings files, unless `permissionRules` is `declined`.
- The hooks are the git pre-push hook, the `gh` shim, the GitHub MCP guard, the source-edit guard, the PermissionRequest guard and the SessionStart hook. The README lists the known limits of the guards.
- `solve-issue` on an `md-epic` parent drives its listed milestones in order, and `solve-milestone` on a child milestone prints a notice that names the parent.
- The process check is `due` or `current` and never gates a run. A `process-auditor` finding is printed on the final board with one command that files it as an issue, and a person runs it, never the run.
- Triage blocks a `ui` or `bug` issue that has no `Platform source:` line, or an empty one or a bare `none found:`, because a hand-filed issue skips the feeder's checker, so an existing install's hand-filed issue now parks at triage until the line is added. The `triage-reviewer` also reads each design file an issue cites under `Config pointers:`, treats their layout and words as outranking its own preference, and blocks a cite whose file or heading does not exist.
- `engine.js` stops with one line when a milestone's issue list holds fewer items than the milestone's `open_issues` plus `closed_issues`, which count its pull requests too, because a list GitHub cut short would build only part of the milestone.
- Removed: 70 `.ps1` and 42 `.sh` files, `run-hook.cmd` and the Codex layer, because every hook and script is now Node and the suite is Claude Code only.
- Removed: `setup` (the skill `/milestone-driver:setup`), `notices.md` and the notice files, because the bootstrapper owns setup.
- Removed: the hooks `dispatch-cap`, `code-review-gate`, `tests-green`, `no-bom` and `no-push`, the git shim and seven `CLAUDE_HOOK_DISABLE_*` switches, because workflow counters, `gates.json` and the guards replace them.
- Removed: per-issue planner and build packets, because the issue body holds the plan and the implementer reads the code once.
- Removed: `wave` and `issue` granularity, the triage cache, the file index, cost records, visual capture, the `/simplify` pass, attribution and revert by bisect, and the version bump, because each had no reader, one way to run remains, or the bound of the finish step covers it.
- Removed: `output-style.md`, `citation-format.md`, five prose checkers and 14 retired script pairs, which are now contracts and root CI.
- Removed: 721 fixture files, 37 PowerShell test runners and 9 case tables, because their features are gone.
- Removed: `docs/architecture.md`, `consumer-setup.md`, `profile-schema.md`, old specs and CHANGELOG entries, which the README and `docs/driver-config.md` replace.
- Removed: the label `in progress` and the keys `integrationGranularity`, `versioning`, `visualCapture`, `ciWorkflow`, `projectDocs`, `standingDocs`, `trello.lists.inProgress` and the agent-name keys, because nothing reads them.
- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.
