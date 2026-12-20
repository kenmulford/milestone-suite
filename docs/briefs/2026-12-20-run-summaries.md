# Brief: run summaries (milestone-suite)

`plan` writes one short summary of a milestone. `create` and the driver print that same summary again as work moves, with what is done, what is next and what changed on the way.

**Source.** Ken, 2026-12-20: he reads "less and less of the plans" on larger bodies of work and wants the suite more transparent in "appropriate, not overwhelming/word vomit ways". He named the four moments of sections 1 to 4 and what each shows, and accepted the watcher "as long as it's token light and won't slow down the build".

**Gap,** verified 2026-12-20 on `develop` at `d81b7a0`:
- The last message of `plan` is `Plan file: <path>` and any unanswered departure question (`plugins/milestone-feeder/skills/plan/SKILL.md`, step 15).
- `create` prints tab-separated deploy rows and then starts the driver.
- The driver prints no progress while `build` runs. Its final board has one status line per issue and says nothing about what was built.
- `build` has no waves. It starts an issue as soon as its dependencies are folded (`workflows/build.js`, `pump`), because the old wave loop waited for the slowest issue of each wave (`2026-11-30-suite-rewrite.md`, 4.5).

One milestone, `Run summaries`. It ships as milestone-feeder 2.5.0 and milestone-driver 2.9.0.

## Goals and limits

- Each summary is a check-in, like one a developer gives a dev manager: what is done, what is next and what changed. Ken, 2026-12-20: "i don't want to bloat the context window or exhaust the user reading the notes". A line that does not serve that is left out.
- A person who reads only the last message of each turn knows what is being built, how far it is and what differed from the plan.
- The caps of each section keep a summary short: at most 8 wave lines, 3 notes in an update and 3 lines in each section of the final board. A list over its cap ends with `and <k> more`. No other line limit applies.
- The summary adds no document to read, no agent call and no question.
- The build starts, orders and finishes issues exactly as it does today.
- A summary never gates a run. A failure to make one prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on.
- No summary line starts with 🔴, because that marker means a person must act.

## Approaches

| Approach | Trade-off | Verdict |
| --- | --- | --- |
| A background script watches the run branch and wakes the session when a wave is complete | One short main-session turn per wave. Waves can overlap. | Picked by Ken, 2026-12-20 |
| `build` is launched once per wave | Cleaner updates, but each wave waits for its slowest issue | Rejected, it slows the build |
| `build` calls `log()` per wave | Costs nothing, but shows only in the workflow progress view and not in the chat | Rejected, a reader of last messages never sees it |

## 1. `plan` writes the summary and ends with it

The main session writes it at step 14 from the candidates it already holds, so no agent runs for it.

- The render input of `plan-file.js` gains `summary`: `{ goal, added, changed, removed, waves }`.
  - `goal` is one or two sentences that restate the goal, at most 240 characters.
  - `added`, `changed` and `removed` are arrays of short developer-level names, such as `ImportController` or `Account model (cleared balance)`. Each entry is at most 60 characters. An empty array prints no line.
  - `waves` is one label per `- Wave` line, in order, each at most 80 characters, such as `statement view models`.
- `render` refuses a `summary` whose `waves` count differs from the `- Wave` lines, or a value that is over its limit or holds a line break or `#`, because `deploy.js` rewrites `#<tag>` text in the description. The skill shortens the value and renders once more. A second refusal renders without `summary`, with the skipped line.
- `render` writes the block below at the top of `## Milestone description (Wave order)`, above the `- Wave` lines, with one blank line between. The `- Wave` lines keep their bytes, because consumer repos hold them.

```
Goal: <goal>
Added: <name>, <name>
Changed: <name>
Wave 1: <label>
Wave 2: <label>
```

- `deploy.js deploy` already writes that section to the GitHub milestone description, so the summary reaches GitHub and the driver with no new write. `deploy.js reconcile` does not write the description, so after `/milestone-feeder:update` the summary and the `- Wave` lines stay as first deployed, and a row the new plan added shows as added after the plan. `engine.js brief` already saves the description as `milestone.md` in the run folder, so the driver makes no new read.
- The last message of `plan` is the `Goal:` line, the `Added:`, `Changed:` and `Removed:` lines with at most 6 names each, then today's `Plan file: <path>` line and 🔴 lines.
- With repo groups, each entry of `repos` has its own `summary`, and the last message prints one block per repo under its `<owner>/<name>`.
- A roadmap plan writes a summary per milestone, and its last message prints one line per milestone, `<title>: <goal>`, above `Roadmap file:`.

## 2. `create` prints the waves

`plan-file.js outline "<plan file>"` prints the block below from the plan file, and `create` prints it after the deploy. Parked and dropped rows are not counted, and a wave left with none is not listed.

```
Wave 1 (2 issues): helper classes
Wave 2 (3 issues): statement view models
Wave 3 (1 issue): connect views to view models

Total issues: 6
Estimated time: about 1 to 2.5 hours
```

- `create` always prints the block, also when it starts the driver in the same turn, because a driver run that ends before `build` prints no board.
- A manifest or a plan with repo groups prints one block per milestone, under its title or its repo. The block of a repo other than the home repo has no estimate line, because that repo's run records are not on hand.

**The estimate** comes from the repo's own runs, because the time per issue differs widely between repos and runs. Ken's recorded runs of 3 or more issues have a median near 20 minutes per issue, with the middle half at about 10 to 30.

- `cost.js` gains `--shipped <n>`, the count of shipped issues of close-out, and writes it as `shipped` in `cost-<stamp>.json`. The run passes it only when no issue was folded at its first `brief` of step 3, because a run that finishes an earlier run's work holds only part of the time. Step 3 writes that fact into the step 1 task item beside `since`, because a value held only in context is lost at compaction.
- `contracts/estimate.js` is shared by both plugins, as `contracts/runtime-dir.js` is. It reads `cost-*.json` under the repo's `.milestone-config/.runtime/driver/`, keeps the newest 10 records with `shipped` of 1 or more from the 30 days that `runtime-dir.js` keeps run folders, and takes `until` minus `since` over `shipped` for each.
- The estimate is the first to third quartile of those values times the issue count. The upper value picks the unit for both: under one hour it is minutes, rounded to 5, and from one hour up it is hours, rounded to half hours with a lowest value of 0.5.
- With fewer than 3 such records the line is `Estimated time: not enough past runs in this repo`. Older records have no `shipped` and are skipped, because reruns in them show under a minute per issue.

## 3. The driver prints the board as waves complete

A new command, `engine.js progress --run <branch>`, builds the board from the run folder and the `Issue: #<n>` trailers of the run branch, and prints it as JSON with the lines ready to print. It writes only `progress.json` in the run folder, which holds the launched issues, the waves already reported, the time of the last board, the done issues and the notes. Step 5 passes the issues of the `build` launch with `--launched <n>,<n>`. That call replaces the whole file, because the run folder outlives a run, and it marks each wave with no launched issue as reported. The main session prints the lines as they are and writes no text of its own, so an update costs little.

```
✅ Wave 1 (2 issues): helper classes
▶ Wave 2 (1 of 3 issues): statement view models
   Wave 3 (1 issue): connect views to view models
Note: #12 reuses DateParser instead of a new helper
3 of 6 issues left, about 0.5 to 1.5 hours
```

- An issue is done when it is folded on the run branch, or when GitHub shows it closed as completed, because an earlier run can have shipped it. `brief` writes `milestone-issues.json` in the run folder for this, with the number, title, `state` and `state_reason` of every issue of the milestone, from the list it already reads. An issue closed for any other reason is not counted and not listed.
- The issues of a wave are the tags outside its `(depends on ...)` groups, here and in the outline of section 2. A tag counts only when `milestone-issues.json` holds its number, because a parked row keeps its plan tag in that line and has no issue. A wave with no counted issue is not listed.
- A wave is ✅ when every issue of it is done. `▶` marks the first wave that is not ✅ and any other that has a done issue.
- `issues left` and the time count only launched issues that are not done. That line prints only from the `build` launch until `build` returns, because a parked or failed issue is not left to build. A wave with an open issue that was not launched says so: `▶ Wave 1 (1 of 2 issues, 1 not in this run): helper classes`.
- The board shows at most 8 wave lines. With more, finished waves fold into `✅ Waves 1-5 (12 issues)` first, then the last waves into `Waves 10-14 (9 issues)`. The outline of section 2 and the final board follow the same cap.
- An issue of the milestone that no `- Wave` line names goes in a last group, `Added after the plan (<k> issues)`.
- A wave with no label shows its issue numbers instead, so milestones made by an older feeder still work.
- A milestone with no `- Wave` lines shows one line, `Issues (<d> of <n> done)`, and has no added group and no watcher.
- A `solve-issue` run prints no waves and starts no watcher, even when its issue sits in a milestone.
- The first board prints as the last message of the turn that launches `build`, below that turn's 🔴 lines.

**The watcher.** `engine.js progress --run <branch> --wait` runs as a background Bash command with `timeout: 7200000`, as `gate.js` does.

- It reads local git every 30 seconds and never calls GitHub, takes a lock or writes a ref, so it cannot delay a fold.
- It exits when a wave that `progress.json` does not list as reported has every launched issue folded, at least one other wave still has launched issues left, and 10 minutes have passed since the last board. Waves that finish close together share one update, which caps the cost of a run with many short waves.
- Before it exits, it writes the waves it reports and the time to `progress.json` and puts the board lines in its JSON line, so the next watcher never reports a wave twice. The main session starts the next watcher and prints those lines, in one turn.
- A wave held back by a failed issue does not stop later waves from being reported.
- It exits with `idle` after 110 minutes, and the session starts it again and prints nothing, because an unattended session stops a background command at 2 hours.
- It exits with `ended` when the run branch is checked out, which first happens at step 8. The session prints nothing.
- No watcher starts when one wave or none has launched issues left, because the end of `build` reports that one. A milestone with one wave therefore has no watcher.
- When `build` returns, the main session stops the watcher with TaskStop. A watcher it can no longer name ends itself by the `ended` rule.
- The turn that waits for the review and the gate of step 9 ends with the board and the line `Next: review and checks`. Issues that parked or failed have their 🔴 lines above it, because `build` reports them only when it returns.

**Notes.** The implementer's commit body gains one optional line, `Note: <text>`, at most 120 characters, in plain words with no citation. It is written only when the result differs from what the issue says or adds something the issue does not name, and only when a dev manager would want to hear it. Most issues have none. `Choice:` and `Judgment call:` lines stay as they are and are not shown, because real ones run 230 to 390 characters and explain internals. An update shows the notes of the waves that just completed, at most 3.

## 4. The final board opens with the completed summary

After the `Run:` line, the final board prints the goal, the waves and two sections. Each section holds at most 3 lines and is left out when empty.

```
Goal: <goal>
✅ Wave 1 (2 issues): helper classes
✅ Wave 2 (3 issues): statement view models

Changed from the plan:
- #12 reuses DateParser instead of a new helper

Added during the build:
- #18 Add an empty state to the import screen
- Fix: import kept the old balance after a cancel
- Filed #21: Coherence: two date formatters
```

- `Changed from the plan` holds the `Note:` lines of issue commits.
- `Added during the build` holds the shipped issues that no `- Wave` line names, when the milestone has such lines, the `Note:` lines of milestone-end fix commits as `Fix:`, and the coherence issues that close-out filed. The driver files no issue for a gap it finds. It fixes the gap on the run branch, so the fix is what the line shows.
- In `Mode: fix`, the implementer writes one `Note:` line per `mustFix` entry whose fix changes what a user or caller sees.
- The one line per issue of today's board stays only for issues that did not ship, because the waves already show the rest. A milestone with no `- Wave` lines and a `solve-issue` run keep today's line for every issue. Every other line of the board is unchanged.
- `progress` runs once more before the merge of step 14, before the close-out on an empty range, and at step 16 before `clean` when the run branch still exists, because the first two delete the run branch and a run that stops earlier reaches only step 16. It saves the done issues and the notes to `progress.json`, and the final board is built from them. A run that enters at step 15 has no run branch to read, so without a saved `progress.json` the two sections hold only what GitHub shows.
- A `solve-issue` run prints the two sections and no goal or waves.

## Where the rules live

The board and watcher rules go in a new `skills/solve-milestone/references/progress.md`, and `SKILL.md` only points to it, because `SKILL.md` has 496 lines and `tests/run-skills.test.js` fails at 500.

## Safety

Titles, labels, notes and the milestone description are data. Each is folded to one line, cut to its limit and stripped of a leading 🔴 before it is printed, and none enters a command line.

## Release

- The last issue sets milestone-feeder to `2.5.0` and milestone-driver to `2.9.0` in `plugin.json` and adds both `CHANGELOG.md` entries (CLAUDE.md, Release rule).
- Both READMEs show one example of the summary.
- `Existing users:` lines: a milestone made by an older feeder shows issue numbers in place of labels, and the estimate appears after 3 recorded runs of the new driver within 30 days.

## Outside this repo

After the release, Ken's `~/.claude/CLAUDE.md` section "Do not speak on turns the user did not trigger" gets one exception, because it would silence the wave updates: "4. A milestone-driver progress board, printed as the driver gives it."

## Names consumer repos will hold

- The lines `Goal:`, `Added:`, `Changed:`, `Removed:` and `Wave <k>: <label>` in a milestone description.
- The `Note:` line of a commit body.
- `progress.json` and `milestone-issues.json` in the run folder, and `shipped` in `cost-<stamp>.json`.

## Left to the builder

The JSON keys of `progress` and the split of the work into issues.
