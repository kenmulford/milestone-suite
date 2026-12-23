# Brief: a mid-build check, run options, loop limits and smaller prompts (milestone-driver 3.0.7)

With `testsAtEnd` on, the driver runs the unit and preflight commands on the run branch after every 10 folded issues, so a broken test or build is found during the build and not after the last issue. A person or an agent can also run one small issue on a light path, stop a run at the pull request or keep the milestone open. No single issue can hold a build for hours. Each implementer reads only the rules of its case, the issue body loses its file list, and the steps from the last gate to the merge become one call.

**Source.** Ken, 2026-12-23: "unit and preflight mid-build check - i agree with fable. start here." The interval of 10 folded issues is the one in the analysis Ken agreed with. On the light path, same day: "agents can def choose lightpath themselves.", "why would we defer light path?" and, on limits, "diff size is misleading if there's a whitespace change", "i don't want to implement any non-negotiables right now. we can tighten the control later if needed." On the run options and loop limits, same day: "i agree with your items 1,3,4. ... i didn't say to ignore implementing most of the feedback." On the release: "this should all be 3.0.7."

One milestone and one release, `Patch: mid-build check, run options and smaller prompts in driver 3.0.7`. It was built under that title and the driver ships as 3.1.0, because the new flags and the mid-build check are features and the repo uses semver (Ken, 2026-12-23). Code facts below were checked on `develop` at `877198a` on 2026-12-23.

Measured on one consumer run of 55 issues with `testsAtEnd: true`: the first gate ran after all 55 issues were built, and 15 of the 44 entries of its fix list were tests that had been written and never run. One-issue runs in this repo cost $4.01 to $6.22 and took 13 to 25 minutes, and the main session was 52 to 66% of that cost.

## 1. When a check is due

`scripts/engine/progress.js` decides, because it already reads the run branch during the build.

- The `board` result of `progress --wait` gains `check`, a boolean. It is true when all of these hold: `testsAtEnd` is `true`, `unitTestCmd` or `preflightCmd` is set, and at least 10 issues have an `Issue: #<n>` trailer on the run branch and are not in the `issues` list of `<run folder>/check.json`.
- A missing or unreadable `check.json` counts as an empty list, because the worst result is one extra check.
- `preflightCmd` with the value that defers to CI counts as unset, as `gate.js` reads it.
- The count is of issues and not of waves, because `build.js` has no wave barrier.
- No new profile key. A profile with `testsAtEnd` `false` or absent has no check, because its implementers run the tests they touch. A `solve-issue` run has no watcher and so no check.

## 2. The check

`gate.js` takes a flag `--check` with no value.

- It runs on a snapshot of the run branch tip: a detached git worktree that the script makes in the run folder and removes when it ends, because the main checkout can hold a person's work or, at width 1, the implementer's. A worktree that a killed check left is replaced by the next one. A worktree that cannot be made or removed is exit 2 and one line.
- It takes no `gate.lock`, because it does not touch the tree that the gate tests.
- It runs `unitTestCmd` and then `preflightCmd`, both even when the first fails. It never runs `e2eTestCmd` or a `testDestinations` command.
- Both commands together have 30 minutes. A command stopped by that limit has `status` `timeout`, which is no failure, because a slow machine is not a broken test.
- After each command the tree and HEAD are judged as the gate judges them, in the snapshot, with its detached HEAD at the tested commit in place of the run branch.
- The logs are `check-unit.log` and `check-preflight.log`, because the final gate writes `unit.log` and `preflight.log`.
- It writes `<run folder>/check.json` as `{commit, tree, issues, gates}`, with `issues` the folded issues of the tested commit and `gates` one `{name, command, status, exitCode, log}` for each command that is set. It is written whatever the status, so one group of issues is checked once.
- It prints that JSON. Exit 0 means no command failed, 1 means one failed, 2 and 3 are as today.
- It never reads or writes `gates.json`, so the final gate runs in full and `ready` accepts nothing from a check.
- `gate.js` without `--check` does not change.

## 3. What the run does with it

These rules go into the `## Watcher` section of `skills/solve-milestone/references/progress.md`, because `SKILL.md` is at 498 of 500 lines.

- On a `board` result with `check` true, the turn starts `gate.js --check` as a background command beside the next watcher. The build is never held and the board still ends the turn.
- One check or check fix runs at a time. A `check` that is true while one runs starts nothing, and the next board asks again.
- At the end notice, exit 0 prints nothing. Exit 1 launches `fix` once in `check` mode with one entry for each gate with `status` `fail`: `{id: "check-<name>", source: "gate", severity: "important", where: <command>, text: "The <name> command failed during the build, log <log>", mustFix: true}`.
- A refusal, a timeout or a failed launch prints one line with no red marker, `Mid-build check skipped: <reason>`, and the run goes on, because the final gate runs the same commands.
- There is no rerun after the fix and no second fix for the same check. What still fails joins the fix list of step 9 through the final gate, which runs the same commands.
- When `build` returns, a running check is stopped with TaskStop and starts no fix, because the final gate comes next. A running check fix is waited for before step 8, because its fold is refused once the run branch is checked out.

## 4. The fix

`workflows/fix.js` takes a third `mode`, `check`.

- It makes one implementer call through `fixGroup`, in its own worktree with the `Engine:` line, and the commit lands with `fold --group`, because the other builds still fold onto the branch.
- It makes no planner call and no verify review, because the review of step 9 reads every commit of the run branch.
- It returns `{dispatched: true, ran}` with `ran` true when the commit landed.
- It takes `run`, `runFolder`, `list`, `issues`, `runner`, `destinations`, `round`, `engine` and `config` as `fix` mode does and no `range`. The caller passes `destinations` `[]` and `round` 1, because a check runs no device test.
- The run calls no `fold --fix` for it, so it spends none of the 3 fix rounds of the milestone end.
- The implementer's `Mode: fix` rules apply as written, so the check adds nothing to `agents/implementer.md`.

## 5. The run options

| Command | Options | Effect |
|---|---|---|
| `/milestone-driver:solve-milestone <n>` | `--until pr` | the run ends after a green `ci`, with the pull request open and nothing merged or closed |
| `/milestone-driver:solve-milestone <n>` | `--keep-open` | the issues close as today and the milestone stays open |
| `/milestone-driver:solve-issue <n>` | `--until pr` | as above |
| `/milestone-driver:solve-issue <n>` | `--light` | section 6 |

- Any agent or person may set one, and the `description` and usage line of both skills say so, because an agent with no option for what it wants runs the scripts by hand instead.
- The options stand after the number or title in any order. An option not in the table, one given twice and `--until` with a value other than `pr` are the usage line. An issue labeled `md-epic` takes no option: one red line and the run ends, because an epic builds each milestone on the merge of the one before.
- `engine.js options --run <branch> [--until pr] [--keep-open] [--light] [--reason-file <file>]` writes `<run folder>/options.json` as `{light, until, keepOpen, reason}`, with `until` `"pr"` or `"merge"`. It runs once right after step 1 or step 2 has printed the run folder, on every start and with no flag when none was typed, because a run folder outlives a run and the typed command decides. After compaction the run reads the file.
- The reason is one line that the caller writes to `<run folder>/options-reason.txt` with the Write tool, folded and cut to 200 characters by the script, because text enters no command line. It is required when an option is set.
- `scripts/engine/progress.js` prints one line, `Options: <options> - <reason>`, on the first board and the final board when an option is set, and nothing otherwise.
- `--until pr`: after `result` `green` of step 13 the run goes to step 16 with the outcome `stopped at pull request #<pr>, as asked`. The issues and the run branch stay, and a later run without the option enters at step 10 and merges, as `state` does today for an open run branch.
- `--keep-open`: step 8 of `close-out.md` makes no close call. The rename to the shipped version still runs. The Trello card gets its ticks and comment and stays in its list.
- The rules stand in a new file `skills/solve-milestone/references/run-options.md`, read only when an option was typed, because `SKILL.md` is at 498 of 500 lines.

## 6. The light path

`solve-issue <n> --light` runs one issue with no triage, no code review and no full test suite. It is for work an agent judges small, such as a text fix or a hotfix.

- The run checks neither the size of the diff nor what it touches, and never moves itself to the full path (Ken, above).
- Steps 3 and 4 run only the read-config line, the `domainSkills` expansion and one `brief` line. There is no `triage-issues`, no process audit, no Triage or Resolved comment and no `remediate`. The `build` launch passes the issue with `dependsOn` `[]` and its own labels.
- An issue that `brief` lists in `outside` still parks and one that waits on an open dependency is still held, because these guard who may steer the run and what order it ships in, and `brief` reads both with no agent. An issue whose labels hold a park label is built, and the label comes off as on a full run.
- An implementer question still parks the issue, because no triage answered it before.
- Step 9 runs `gate.js` and no `review`. When `light` of `options.json` is true `gate.js` skips `e2eTestCmd` as `n/a` and runs `unitTestCmd`, `preflightCmd` and the destination gate as today, because a destination test is recorded only when a criterion names the device.
- `finish.js light --run <branch>` takes the place of `finish.js write` for round 1. It refuses with exit 1 when `light` of `options.json` is not true, and writes `finish.json` for the commit and tree of HEAD with no findings, `coherence` null and one notice, `Light run: <reason>. No triage, code review or full test suite ran.`, because `ready` accepts only a `finish.json` of the pushed tree and prints its notices in the pull request body.
- A failed gate, a merge conflict and a red `ci` go through the fix loop as today. Push, pull request, CI wait, merge and close-out do not change.
- The driver `README.md` describes the options and the light path in `## What a run does`.

## 7. Loop limits

Measured in the transcripts of two repos on 2026-12-23: 441 finished implementer calls took 33 turns at the median, 167 at the 99th percentile and 242 at most.

- Every agent file of the five plugins sets `maxTurns`, because none does and a call that never ends holds its slot. Each value is above the longest finished call on record:

| Agent | Longest finished call | `maxTurns` |
|---|---|---|
| implementer | 242 | 250 |
| triage-reviewer | 41 | 60 |
| blocker-resolver | 34 | 50 |
| reviewer | 24, and 58 in an unfinished one | 80 |
| planner | 19 | 40 |
| process-auditor | 13 | 40 |
| coherence-reviewer | 66 | 100 |
| issue-author | 90 | 120 |
| architect | 32 | 60 |
| roadmap-splitter | 5 | 40 |
| remediator | 12 | 40 |
| ux-architect | 20 | 40 |
| wireframer | 24 | 60 |

- `maxTurns` is a documented field and is not among the fields a plugin agent ignores (https://code.claude.com/docs/en/sub-agents, read 2026-12-23). The docs do not say what a workflow's `agent()` gives at the limit, so each workflow reads a null, a throw and a result of the wrong shape alike, as `build.js` does today.
- `build.js` counts null returns per issue beside the count in a row it has. The third null of one issue in the whole build ends that issue as `failed` with the failure `three calls returned no result` and its `tries` as they stand, because today another issue's result resets the one count and an issue that always dies is dispatched without end. Three nulls in a row still halt the build, because that is an outage.
- `build.js` starts a retry when no first-pass issue is ready and fewer than 2 calls are live, or fewer than 1 at width 1, in place of only when nothing is live, because retries one at a time leave the other slots empty.
- `destination.js` allows 13 runs per issue and destination over all `build-` and `diagnose-build-` phases together, and 13 more over all `fix-` and `diagnose-fix-` phases, because today each try gets its own 13 and one issue can take 39. The limits of 6 and 7 per phase stay. `left` is the lower of the two counts, a deferred entry counts in neither, and a diagnose phase replies `bound` when 1 run of the 13 is left, because the full run that proves a fix needs it.
- A `bound` reply that comes from the 13 holds `spent: true`. The implementer then starts its `failure` with `Device runs spent:`, and `build.js` ends the issue as `failed` at that try, because a new try has no run left.

## 8. Rules per case for the implementer

`agents/implementer.md` is 6,749 words and was 2,152 at 2.0.0. A feature build with no destinations carries about 3,300 words that apply to it. Five of its rules conflict only because every case stands in one prompt.

- `agents/implementer.md` keeps the rules every case needs. Three files in `plugins/milestone-driver/references/implementer/` hold the rest, moved and not rewritten: `destination.md` (the destination test rules), `diagnose.md` (the `## Diagnose` section) and `fix.md` (the `Mode: fix` rules, those of the git sequence included).
- `build.js` and `fix.js` take one new argument, `rules`, the absolute path of that folder. The prompt gains one line, `Case rules, read each with the Read tool before you change a file: <paths>`, or `none`.
- A build names `destination.md` when `testDestinations` has a name, and `diagnose.md` when the labels hold `bug`. A fix names `fix.md`, and `destination.md` when `destinations` is not empty. `fix.md` tells the implementer to read `diagnose.md` when an entry names no faulty step, because only the entry's text shows that.
- A workflow agent can read a file under the plugin root by its path: the architect read `references/implied-surfaces.md` that way on 2026-12-23.
- A test of each workflow checks the line for each case, because a case file that is not named is a rule the implementer never sees.
- The line `Think the problem through before you answer.` leaves every agent and every workflow of the five plugins, because `effort` is the documented control (https://code.claude.com/docs/en/sub-agents).

## 9. The implementer's git steps

- `engine.js prepare --repo <own checkout> --run <branch> --width <n> [--earlier <sha>]` replaces steps 1 to 4 of `## The git sequence`: save at width 1, note the start, detach on the tip and bring in the earlier commit.
- The implementer still runs `git add -- <paths>` and `git commit -F <file>` itself, because a Claude Code hook of the user judges those commands and does not see one inside a script.
- `engine.js land --repo <own checkout> --run <branch> --width <n> (--issue <n> | --group)` replaces steps 7 and 8 and the conflict text: fold, rebase and fold again at most 3 times, and return to the start. A conflict it cannot rebase leaves the commit and prints the files. The implementer resolves them and runs `land` again.
- Both print one JSON line and use `fold.js` and `save.js`. `engine.js fold` and `save` stay for the main session.
- The rule on a refused commit keeps its meaning and loses its repeated cases.

## 10. The issue body and triage

- The issue author stops writing the `Edits:` line, because about 6 of 16 triage blockers of a 55-issue run were that line contradicting `Edit points:` of the same body. `Edit points:` stays.
- `Edits:` stays in `contracts/issue-body.json` and `check-issue-body.js` accepts a body with or without it, because issues in consumer repos hold it. The architect's `edits` stay in the plan, because `build-order.js` orders by them.
- The implementer may change a file that `Edit points:` does not name only when a criterion cannot be met without it, and says so in a `Choice:` line.
- Triage stops producing advisories: a driver run reads none of them, and the board of `/milestone-driver:triage` is the only reader. The reviewer returns `blockers`, `dependsOn` and `risk`. An undeclared dependency is still returned in `dependsOn`. A clean issue is one with no surviving blocker, and the state `advisory only` goes.

## 11. From the last gate to the merge

Steps 10 to 14 of `solve-milestone` take about 11 turns of the main session, which is 52 to 66% of the cost of a small run.

- `engine.js ship --run <branch>` runs in the background and does in one call what the scripts of steps 10 and 13 and the reads of steps 12 and 14 do: `ready`, the look for the open pull request and its title, the wait for `ci`, and the save line of the final board before the merge.
- It prints one JSON line whose `next` is `push`, `fix`, `step9`, `merge` or `stop`, with the values that step needs (`sha`, `pr`, `title`, the failed gates, the conflict files, the red checks). The main session does that and runs `ship` again, until `merge` or a stop.
- The push, the pull request create or edit and the merge stay commands of the main session, because the user's hooks and the permission check judge those commands and do not see one inside a script. A normal run is then `ship`, push and create, `ship`, merge.
- `ship` calls `ready.js` and `ci.js` as they are, so their results and rules do not change. The entries at 10 and 13 both run `ship`.
- `SKILL.md` loses the text of the steps that `ship` does. That gives it room, so a rule of this brief that needs a line there gets one, still under 500 lines.

## 12. Texts that state the mid-build rule

- `testsAtEnd` in driver `docs/driver-config.md`, `contracts/driver.schema.json` and its copy in each of the five plugins, which stay byte-equal: implementers run none, the driver runs the unit and preflight commands after every 10 folded issues, and every test runs at the milestone end.
- Driver `README.md` (`## Progress board`) and `skills/solve-milestone/references/process-contract.md` (a row for the mid-build check, so the process check finds a project's own copy of this step).
- `skills/solve-milestone/SKILL.md`: the `mode` and `range` rows of the `fix` launch table, with no added line.

## Release

- The last issue sets `version` in `plugin.json` and adds the `CHANGELOG.md` entry of driver `3.0.7`, feeder `3.0.3`, bootstrapper `1.4.4`, designer `1.0.9` and coherence reviewer `1.1.6`, and updates `VERSIONS` in `tests/cut-over.test.js`. The last four ship the changed meaning of `testsAtEnd` and `maxTurns` (the bootstrapper has no agent and ships only the first), and an installed plugin only updates when its version changes (CLAUDE.md, Release rule).
- The driver entry holds one `Existing users:` line: with `testsAtEnd: true` a run of more than 10 issues runs the unit and preflight commands during the build, in a worktree of its own.
- The driver entry holds one line each for sections 8 to 11, and the feeder entry names the `Edits:` line. The driver entry holds one line for the options `--until pr`, `--keep-open` and `--light` and one for the loop limits. The entries of the other four name their `maxTurns` values.

## Open, and fenced

Not in this milestone: UI or device tests in the check, a limit on the light path and a lock on hand-run scripts (Ken, above).
