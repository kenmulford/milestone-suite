# Brief: device tests at the end, one diagnose build and 10-minute progress (milestone-driver 3.0.6, milestone-feeder 3.0.2)

With `testsAtEnd` on, device tests run once at the milestone end, an unproven bug needs one build to show and find its cause, and a long build reports its finished issues every 10 minutes.

**Source.** Ken, 2026-12-22, on a consumer run of 37 bugs: "determine if there are any fixes to be made in the way we drive/feed issues and how we keep excessive builds/test suite runs to a minimum without being careless." and "if you find anything worthy, add it to a milestone, drive, and get to develop".

One milestone, `Patch: device tests at the end, one diagnose build and 10-minute progress in driver 3.0.6 and feeder 3.0.2`. Code facts below were checked on `develop` at `805d406` on 2026-12-22.

Measured on that run:

| Fact | Value |
| --- | --- |
| Device test runs in the build | one at a time under `gate.lock`, about 9 to 20 minutes per issue |
| Issues with a proven cause | 2 to 14 minutes each with no app test run |
| Issues with an unproven cause that ran the app tests | mostly 24 to 95 minutes each, typically 2 to 7 runs |
| Issues whose criteria name a device | 21 of 37, many with behavior that is the same on every device |

The profile had `testsAtEnd: true`. The device tests still ran in the build, so the consumer deleted `testDestinations`, which also removed the device run of the gate.

## 1. Defer device tests with `testsAtEnd`

`agents/implementer.md` runs a destination test "whatever `Tests at end:` holds". This replaces that rule, because Ken's rule is "all testing should hit end of milestone" (2026-11-22) and `gate.js` already runs every recorded selector in one command per destination.

- `destination.js run` takes a flag `--defer` with no value. It records the selectors of the issue and starts no command: the entry in `destinations.json` has `status` `deferred`, `exitCode` null, `log` an empty string and no `rerun` key. The reply is `{"status":"deferred","exitCode":null,"log":null,"left":<n>}` with exit 0.
- `--defer` is refused with exit 2 and one line when `testsAtEnd` of the main folder's profile is not `true`, when the phase does not start with `build-`, and together with `--rerun`, because a deferral is allowed only while a later gate still runs the tests in full.
- The entry is written under `gate.lock` as every entry is, because `destinations.json` has one writer at a time. A deferred entry does not count toward the bound of 6, because it ran nothing.
- `selectorsOf` in `gate.js` takes the newest entry with no `rerun` key whatever its status, so a deferred entry needs no change there. A test holds that a deferred entry reaches `MILESTONE_TESTS`. `judgeRerun` takes a deferred entry as the full set for the same reason.
- `agents/implementer.md`, a build brief with `Tests at end: true`, an issue that `## Diagnose` does not call unproven: write the destination tests, change the source, then make one `--defer` call per destination with every selector of the issue. No red run and no green run is made, because the cause is already proven or there is no bug, and the gate runs the test before the merge.
- An unproven issue keeps its red run, its diagnosis and its passing full run in the build, because only a run settles a cause (Ken, 2026-12-06).
- With `Tests at end: false` nothing changes.
- `Mode: fix`, entry `gate-destination`: the failing gate run is the red run, so the first runner call comes after the source change and runs the failing selectors with `--rerun`, then one full run proves the fix. When every selector of the issue failed, that first call is the full run. An entry whose log shows no faulty step is diagnosed by `## Diagnose` as today.
- `agents/reviewer.md`, destination criterion: runs that end in a `deferred` entry are judged on the test and the code of the range and need no `fail` and no `pass`, because the gate runs the test before the merge. The reviewer checks that the test asserts the behavior of the criterion, because no red run showed it. Runs that hold a `deferred` entry and end in a `pass` of a full run count as runs with a `fail`, because a deferred issue had no red run in the build. An issue with the label `bug` whose `Cause:` line is missing or unproven still needs a `fail` and a passing full run.
- These texts state the new rule: driver `README.md` (`## Destination tests`), `docs/driver-config.md` (`testsAtEnd`), `skills/solve-milestone/references/process-contract.md` (row "Implementer verify") and `testsAtEnd.meaning` in `contracts/driver.schema.json` with its copy in each of the five plugins, which stay byte-equal.

## 2. One build for the red run and the breadcrumbs

`## Diagnose` in `agents/implementer.md` makes a red run, then a second build with breadcrumbs, then a third with the candidate fixes. Ken, 2026-12-07: "for each variant, make a button that calls the distinct code. then build once. saves time."

- The breadcrumbs of step 1 go in before the first run, so the red run is the breadcrumb run. A breadcrumb changes no behavior, so a test that passes on that build still reads as a test that passes before any source change.
- For a destination test that first run is a full run with `--phase diagnose-<Phase value>`, and no red run is made in the `build-` or `fix-` phase before it. It is the 1 breadcrumb run of the bound of 7.
- When the `Cause: unproven:` line names a suspect, or an entry of a fix list does, the first build also holds the candidate fix behind a runtime switch that is off by default, and a second temporary test that turns it on. One run then gives both answers.
- The cause is proven when the test fails with the switch off, passes with it on, and the breadcrumbs show the faulty step at the code the switch changes. All three are needed, because a fix that passes for another reason hides the symptom.
- When the switch does not turn the test green, the breadcrumbs of the same run name the point of failure and step 1 goes on from there with its 6 narrowing runs.
- Steps 2 and 4 stay: the platform doc is read before the fix is final, every breadcrumb, switch and temporary test is removed, and one full run in the `build-` or `fix-` phase on the clean source proves the fix. That full run lists no temporary test, because the gate runs its list.
- `selectorsOf` in `gate.js` skips entries whose phase starts with `diagnose-`, and `judgeRerun` in `destination.js` skips them for a call outside a `diagnose-` phase, because a diagnosis that ends in `Not diagnosed:` leaves a run that lists a deleted temporary test.
- A destination entry that ends in `Not reproduced:` removes its breadcrumbs and makes one full run in the `fix-` phase that lists the kept test, because the gate no longer reads the diagnose run.
- Where a platform tool observes the running build with no rebuild, step 1 still uses it first.

## 3. Progress every 10 minutes

`pollWave` in `scripts/engine/progress.js` reports only a finished wave, and a bug milestone filed by `feeder:file` has no waves. Ken asked "how bout those 10m messages?" during a build that showed none.

- The watcher ends with a board when at least one launched issue has finished since the last board, 10 minutes (`QUIET_MS`) have passed since that board, and another launched issue is left. The issues of the last board are the `done` list of `progress.json`, which every call that prints a board saves.
- With no newly finished issue it stays quiet, because the same board twice says nothing.
- `watch` is true when at least 2 launched issues are left and the run branch is not an `issue/` branch, with or without waves, because the end of `build` reports the last one. The stop line of a first poll reads `no watcher is needed: fewer than 2 launched issues are left`.
- The result is `{result: "board", lines, watch}` in place of `wave`. Its notes are those of the issues finished since the last board, at most 3.
- The key `reported` of `progress.json` goes, because `done` replaces it. A file that still holds it is read and the key is ignored.
- `skills/solve-milestone/references/progress.md`, the header comment of `progress.js` and the driver `README.md` state the new rule.

## 4. Name a device only when the behavior differs there

`agents/issue-author.md` of the feeder names a destination when the report ties the bug to a platform, so a wrong text seen on a tablet cost a tablet test run.

- The regression criterion names a destination only when the behavior itself depends on that destination: its size class, a fold or rotation, its hardware, its browser engine or its OS version. A bug that was only seen there gets the criterion with no name, and the place it was seen goes into the issue as a fact of the report.
- A criterion that names a destination states behavior a test can assert on that destination. A criterion that a unit test meets names none, because the driver ties a device run to the name.
- When the report does not show whether the behavior depends on the destination, the author reads the code the bug sits in: code with no branch or layout that depends on it gets no name.
- The feeder `README.md` paragraph on `testDestinations` states the same rule.

## Release

- The last issue sets `version` in `plugin.json` and adds the `CHANGELOG.md` entry of driver `3.0.6`, feeder `3.0.2`, bootstrapper `1.4.3`, designer `1.0.8` and coherence reviewer `1.1.5`, and updates `VERSIONS` in `tests/cut-over.test.js`. The last three ship only the changed meaning of `testsAtEnd` in their copy of `driver.schema.json`, and an installed plugin only updates when its version changes (CLAUDE.md, Release rule).
- The driver entry holds three `Existing users:` lines: with `testsAtEnd: true` device tests now run at the gate, so a profile that dropped `testDestinations` to save time can set it again. `destinations.json` can hold `"status": "deferred"`. The board prints at most every 10 minutes, whenever an issue has finished, also in a milestone with no waves.
- The feeder entry holds one: a bug report that names a device gets a device test only when the behavior depends on it.

## Open, and fenced

Not in this milestone: a driver key for one shared compile per wave, a rule for flaky device tests, a longer subagent cache and a dollar limit per issue.
