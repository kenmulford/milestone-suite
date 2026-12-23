# Process contract

This file says what each step milestone-driver owns does in this version, so the process check can tell when a project's instruction files restate or replace one. The check hashes this file, so a change here makes it `due` in every project.

## Scanned files

The check reads these files under the repo root and no others. A file that does not exist is skipped, and so is a file that is a link.

- `CLAUDE.md`
- `AGENTS.md`
- `.claude/CLAUDE.md`
- `.project/*.md`

`.project/*.md` is every `.md` file whose name does not start with a dot, directly in `.project/` and not in a folder below it.

## What is never a finding

A repo choice that a profile key in the `Key` column exposes is never a finding, because it is the project's policy and not stale process. A row whose `Key` cell names keys applies to a line only when the line contradicts the row under the value those keys hold in `.milestone-config/driver.json`, and what a command key's command contains is always policy.

An absent key reads as its default: `testsAtEnd` is `false`, `maxParallelWorkers` is 4, `parallel` is unset, `testDestinations` is unset, `quickIssueGate` is `false`, and each command key is unset.

## The contract

| Row | What this version does | Key |
|---|---|---|
| Planning | There is no per-issue planner and no build packet, because the issue body holds the plan and the implementer reads the code once. The `planner` runs only at a milestone end, to group a fix list of more than 8 entries and to plan the redesign. | `none` |
| Packet content | The implementer works from `issue-<n>.md` in the run folder and reads no issue or comment from GitHub. | `none` |
| Implementer verify | The implementer runs only the unit test files the issue touches, in the foreground, and runs none when `testsAtEnd` is `true`. A test of a criterion that names a `testDestinations` key runs through `destination.js` before and after the fix when `testsAtEnd` is `false`. When it is `true` the build writes the test and records it with `--defer` and `gate.js` runs it once, but a bug with an unproven cause still runs its device tests in the build, because only a run settles a cause. | `testsAtEnd`, `testDestinations` |
| Integration and build cadence | A Wave builds as wide as `parallel` and `maxParallelWorkers` set, and the build moves the run branch only through `engine/fold.js`, which `engine.js land` runs for the implementer. The groups of a split fix list run at the same width. | `parallel`, `maxParallelWorkers` |
| Test gates | `gate.js` runs `unitTestCmd` and `preflightCmd`, and `e2eTestCmd` when a folded issue has the `ui` label, and the recorded tests of each `testDestinations` entry, once over the run branch, and writes `gates.json`. With `unitTestRerunCmd` set, a fix of a red unit gate that changed documents alone since the full run reruns only the failed test files with that command. With `quickIssueGate` `true`, `e2eTestCmd` is not run when every folded `ui` issue has a destination test of its own, and the key assumes the consumer runs its full suite after the merge, as a CI job on the integration branch, because a selective gate with no full run after it lets a break in a flow no issue touched go unseen. | `unitTestCmd`, `unitTestRerunCmd`, `e2eTestCmd`, `preflightCmd`, `testDestinations`, `quickIssueGate` |
| Mid-build check | With `testsAtEnd` `true` and `unitTestCmd` or `preflightCmd` set, the driver runs them during the build after every 10 folded issues, with `gate.js --check` on a snapshot of the run branch, and the build is never held. A failed check gets one `fix`, which spends none of the 3 fix rounds of the milestone end. A `solve-issue` run has no check. | `testsAtEnd`, `unitTestCmd`, `preflightCmd` |
| Review cadence | One full-range review runs per run, and `fix` then runs inside a bound of 3 implementer dispatches and 1 planner dispatch per milestone end. The groups of a split fix list count as one implementer dispatch and the grouping call as none, because the bound counts rounds. | `none` |
| Park labels | A park posts a `🔴 Parked - ` comment and applies `needs decision`, and `needs design` and `blocked` read as the same. | `none` |
