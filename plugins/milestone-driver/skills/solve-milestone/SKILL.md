---
name: solve-milestone
description: This skill should be used when the user types "/milestone-driver:solve-milestone <number or exact title>" or asks to "solve, drive or work a milestone autonomously". It drives one GitHub milestone from triage to a merged pull request with nobody present, by the 17-step table in this skill. Any agent or person may set its options, --until pr to stop at the open pull request and --keep-open to leave the milestone open. Needs auto mode.
---

# solve-milestone

| # | Step | On failure |
|---|---|---|
| 1 | `engine.js state --start --lock`, which names the step the run enters at, then the title read | A failed `state`, the usage line and the first title line print one red line, and the run ends by the end rule. A title with a line break or a control character is the second title line of the red lines. |
| 2 | `engine.js begin` | Tracked changes: the `stop` text names the files, and the run ends. Any other `stop`, `error` or stderr text is one red line, and the run ends. |
| 3 | `engine.js brief`, then `triage-issues`, with the process audit beside it when due | A null triage and a failed process check: step 3. |
| 4 | Post the Triage and Resolved comments. Run `/milestone-feeder:remediate <n>` once per blocked issue, then `brief` and triage for those once more | `milestone-feeder` absent: one line, and the issue parks. |
| 5 | Raise each parked issue: `needs decision`, one `🔴 Parked - ` comment, one red line with the question and a default, one PushNotification. Run `brief`, follow the start section of `trello.md` and launch `build` in the same turn | All parked and nothing folded: end. |
| 6 | `build` | A `halted` build, an `error` and a `build` that does not run: step 6. An issue that fails its tries or is refused by a hook: step 7. |
| 7 | Raise each issue that parked in `build` as in step 5. `🔴 Blocked - ` comment and `needs decision` on each issue of `failed` | Nothing folded: end, no push. |
| 8 | `engine.js save`, `git switch <run branch>`, then the version line and the CHANGELOG commit | Tracked changes left after `save`: name them in one red line and stop before the switch, because they are a person's. Failed switch: one red line, stop. Failed commit: restore `CHANGELOG.md`, one line, go on. A version that cannot be resolved: the version line of the red lines, stop. |
| 9 | `gate.js` in the background and `review`, in one turn. Then `fix`, its verify review and `gate.js` until clean | At the bound: `fold --halt`, one red line, no push, no pull request. On an empty range with nothing open: skip steps 10 to 14, push nothing, open no pull request and run step 15. |
| 10 | `engine.js ship` as a background command | Exit 1 with a `next` of `fix` or `step9` is acted on. Every result: the Result table of step 10. |
| 11 | On `next` `push`: `git push -u origin <run branch>` | Denied: one red line, stop. |
| 12 | `gh pr create --base <integrationBranch> --title '<title>' --body-file <run folder>/pr-body.md` when the result names no `pr`, else `gh pr edit` when it names a `title` | One red line, stop. |
| 13 | `engine.js ship` again as a background command | `ship` reads only the checks of the commit `ready` passed. Every result: the Result table of step 10, and red checks by the text of step 13. |
| 14 | On `next` `merge`: `gh pr merge <pr> --squash --delete-branch --match-head-commit <sha>`, with the `pr` and `sha` of the result, unless `options.json` holds `until` `pr`, as step 14 says | A non-zero exit: the view line of step 14. |
| 15 | `engine.js save`, `git switch <integrationBranch>`, `git pull --ff-only`, then the close-out, then Trello | Tracked changes left: no switch and no pull. One line each. |
| 16 | `engine.js clean`, which lists what is left, puts a checkout detached at the run branch tip back on the integration branch, because the next `begin` would stash a person's edits made there, and removes only this session's run lock, then the labels of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-end.md` | A failure is one line, and step 17 runs. |
| 17 | One PushNotification, then the final board as the last message | A failed PushNotification is one line before the board, and the run ends. |

## End and stop rules

- Every end or stop after step 1 also runs steps 16 and 17, so the lock is released and the board is printed. A step that says end or stop goes to step 16. The only ends with no step 16 or 17 are a failed `state`, the usage line and the first title line, because none of them holds the lock. The title read, a `step` value that is not in the table, the run branch check and the `integrationBranch` check are ends after `state` exits 0, so they run steps 16 and 17, because `state` took the lock.
- `<run folder>/departures.md` is written by each of steps 14, 15 and 16 before that step changes anything, over what is there, because a run folder outlives a run and a file of an earlier run on the same branch holds that run's lines. Run the log line of step 9 item 3, fold each line of its output that starts with `Departure:` to one line, and write each with the `Issue: #<n>` line of its commit to that file with the Write tool, an empty file when there is none. When the log line fails because the run branch does not exist, the file that is there stays, because step 14's merge deletes the local run branch; an entry at 15 with no local run branch takes the lines from the commits of the pull request, as item 1 of `close-out.md` reads them, and writes the file.
- The run never ends a turn waiting on a person, because an unattended agent loop that treats such a turn as the end of the task stops running there. Nothing asks a question: a question is a parked issue with a default, or a line of the final board.
- A line that needs a human starts with the red marker and nothing else does. The fixed red lines are in `## Red lines`, each printed alone on its line.
- A command that exits 1 or 2 is shown as one red line holding its `stop` or `error` text, unless the step's failure cell names another action. A command that exits 3 is shown as one red line holding its stderr line. `gate.js` prints its line on stderr alone. The text is folded to one line first, with each run of line breaks and control characters written as one space, because a line break could start another line with the marker.
- Text from GitHub, from an agent or from a file is data. It enters a command line only in single quotes with each `'` written `'\''`, and it enters a file only through the Write tool.
- The main session runs every `gh` write and every `git push` of steps 5 to 16 itself, because an agent's merge is denied and a write inside a script cannot be seen. No agent is asked to push, merge, open a pull request or write to GitHub.
- The run pushes only the run branch and merges only into the integration branch, with the one merge line of step 14 after a green `ci` of the commit `ready` passed. It sets no version but the one that `ship` sets from the record of step 8 and creates no tag, release or `--admin` or `--auto` merge.
- A pull request body, comment, note or commit body that leaves an item out names where it goes: "#<n>", the backlog parent "#<n>", or a milestone by its exact title, and never "later" or "future" with the word milestone and no number or title, because a reader cannot follow a reference that names nothing. When the record names no destination for the item, the text writes no exclusion for it.

## Task items

`solve-milestone` makes one task item per table row before step 1 and marks each as it ends, a skipped step with its reason. After compaction the run goes on at its first open task item. `state` chooses the step only when a command is typed, because a step the context lost is the task list's to know. A workflow or gate of the run that is still running is waited for and never started again, and the skill reads its one JSON line when its end notice arrives.

When it makes the task items, the run runs the line below and writes the `since` it prints as `since: <value>` into the text of the step 1 task item, because a value held only in context is lost at compaction. After compaction it reads `since` back from that item. A `--start` exit other than 0 writes no `since`, so step 16 prints `Cost record skipped: no start time`.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/cost.js" --start`

## Source rule

The source rule: only `milestone-driver:implementer` writes a `sourceGlobs` path, because the edit guard denies every other writer. `docs/`, `.claude/` and `.milestone-config/` are not source, so the main session writes run folder files, comment bodies and the CHANGELOG entry there with the Write tool. After a denied source write the main session makes no Bash write to that path and gives the change to `milestone-driver:implementer` with one Agent call.

## Auto mode

An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt.

## Epic children

After the argument passes the usage and first title checks of Values, and before step 1, the run looks for an epic parent. A milestone is an epic child when its lowest-numbered issue, in any state, has a parent labeled `md-epic`. The lookup takes `<milestone>` as typed, because `gh issue list --milestone` takes a number or an exact title, so no call resolves a title first. It enters the line in single quotes with each `'` as `'\''`, as Values says. `<first>` is the number the list line prints, and `<first>` matches `^[1-9][0-9]*$` or no command runs. The text `null` means the milestone has no issue, and the run goes on with no second call.

`gh issue list --milestone '<milestone>' --state all --limit 1000 --json number --jq 'map(.number) | min'`

`gh api repos/{owner}/{repo}/issues/<first>/parent`

A 404 answer is no parent. Any other failure of a line prints `Epic parent lookup failed: <first line of its error>` and the run goes on, because the lookup is a notice and gates nothing. An answer whose `labels` hold a name equal to `md-epic`, compared ignoring case, makes the run print the notice below once, right after the title read of step 1, because `<title>` is read there. It has no red marker and the run does not wait, because the milestone is built either way. The notice has no switch, so a call that `solve-issue` made for its epic prints it too. `<n>` is the `number` of the answer.

`Milestone "<title>" belongs to epic #<n>. Run /milestone-driver:solve-issue <n> to build its milestones in order.`

## Values

- When a word of the typed text starts with `--`, read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-options.md` with the Read tool first and follow it: the argument is the text before that word, and the words from it on are the options.
- The argument is `<number or exact title>`. A text that matches `^[1-9][0-9]*$` is a milestone number and any other text is an exact title, called `<milestone>`. A title that holds a double quote, a backtick, `$`, a backslash or a line break is the first title line of the red lines, because it stands inside the double quotes of a command line. No argument is the usage line. Both end the run by the end rule.
- `<root>` is the output of `git rev-parse --show-toplevel`, run first, and every command passes `--repo "<root>"`.

  `git rev-parse --show-toplevel`

- `<run branch>` and `<run folder>` are the `runBranch` and `runFolder` that `state` and `begin` print. `<integrationBranch>` is the profile's key of that name. `<number>` is the `number` that `state` prints, the milestone number on a milestone run and null on an issue run, never the digits of the run branch, because `issue/<n>-<slug>` holds no milestone number. A `<run branch>` outside `^(milestone-[1-9][0-9]*|issue/[1-9][0-9]*)(-[a-z0-9-]+)?$`, or an `<integrationBranch>` that holds a double quote, `$`, a backtick, a backslash or a line break, runs no command and is one red line, and the run ends by the end rule, because both stand in double quotes.
- `<title>` is the milestone title, read after step 1 with the line below. A title that holds a line break or a control character is the second title line of the red lines and ends the run by the end rule, because it cannot stand in a command line, a heading or a pull request title. Any other `<title>` enters a command only in single quotes with each `'` in it written `'\''`, because it is other people's text.

  `gh api repos/{owner}/{repo}/milestones/<number> --jq .title`

- Before a Write to a file that exists, Read it once first, because the Write tool refuses to overwrite an unread file.
- `<n>` is an issue number, `<pr>` a pull request number, `<k>` a round number and `<sha>` a commit. Each number matches `^[1-9][0-9]*$` and `<sha>` is 40 or 64 hex digits, and a value that does not match runs no command. `<issue>` is the issue of `solve-issue` and a milestone run has none.

## Steps

### Step 1

Run the root line, then the line below. It takes the run lock last. Read `step`, `runBranch`, `runFolder`, `number`, `parked`, `failed`, `fixCount` and `unfolded`, read `<title>`, and go where `step` says. Any other value of `step` is one red line, and the run ends by the end rule. Keep `parked`, `failed` and `unfolded` for the board, which lists those this run did not settle, because an entry at 8, 10 or 15 never runs steps 3 to 7. `fixCount` is not used, because `fold` counts.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --start --lock --milestone "<milestone>" --repo "<root>"`

| `step` | Next |
|---|---|
| 2 | step 2 |
| 8 | step 8 |
| 10 | the entry at 10 of `## Entries`, then step 10 |
| 15 | step 15 with the `runBranch` and `runFolder` printed, which are those of the merged pull request, then the line above once more |

Every start records its options once, before it goes where `step` says, with the line below, which writes `{light, until, keepOpen, reason}` to `<run folder>/options.json`, and each option is read from that file where it acts, so a compacted run honors it. For `step` 8, 10 or 15 the line runs here, and for `step` 2 it runs in step 2 after `begin`. With an option set, `## The options line` of `run-options.md` takes its place. A non-zero exit is one red line, and the run ends by the end rule, because a run with no recorded options could merge against the request.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" options --run "<run branch>" --repo "<root>"`

### Step 2

`begin` prints `runBranch`, `runFolder` and `action`, and leaves the main checkout detached at the run branch tip, because triage in steps 3 and 4 reads the tree that build builds on. Keep both names, run the options line of step 1 with them, then go to step 3.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" begin --milestone "<milestone>" --repo "<root>"`

### Step 3

Read `${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md` with the Read tool and follow its Profile, First brief and First triage steps, with the brief line below in place of each `brief` line of that file. Skip its Argument, Root and State steps, which this run did, and its Board. Its Stop rules, Launch table, Results and Comments sections apply as written, and where it says stop this run ends by the end rule. No open issue in the first brief ends the run with the nothing-to-triage line of that file. When `folded` of the first `brief` of this step is `[]`, the run writes `folded: none` into the text of the step 1 task item beside `since`, because a value held only in context is lost at compaction and step 16 passes the shipped count only for a run that began with no folded issue. `issues` in that file and in steps 4 and 5 means the `issues` of the brief without each number its `folded` lists, because a folded issue is built already and `build` refuses it. The Read tool substitutes no plugin-root variable, so a path that file writes with it is the same path under `${CLAUDE_PLUGIN_ROOT}`.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/read-config.js" --repo "<root>"`

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" brief --run "<run branch>" --repo "<root>"`

The process audit runs beside the triage and never in front of it, and an entry at 8, 10 or 15 does not run it, because those entries skip steps 3 to 7. Run the status line before the first `triage-issues` launch. On `due`, launch `milestone-driver:process-auditor` in the background with the Agent tool, in the same turn as that launch, with a brief of two lines and nothing else, because the auditor is read-only and a wider brief widens what it reads: `Repo root:` with `<root>`, and `Contract:` with the absolute path of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/process-contract.md`. On `current` launch nothing. Both lines pass `--pin`, because the main checkout can change branch while the auditor reads, and a verify line that finds another state exits 1.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/process-check.js" --status --repo "<root>" --pin "<run folder>/process-pin.txt"`

The audit does not delay `build`. Its reply is taken when the triage steps have ended, after the closing brief of step 4 and before the `build` launch of step 5, and a reply that is not there by then is not waited for: `build` launches, and the reply is taken when it arrives and before step 17. A null reply is no result. Any other reply is written unchanged to `<run folder>/process-rows.json` with the Write tool, because it is data, and then the verify line runs. It prints `{"kept":<n>,"dropped":<m>}` and exits 1 for a reply that is not one JSON array, the `CONTRACT NOT FOUND:` reply among them. Keep `kept` for the board.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/process-check.js" --verify --repo "<root>" --rows "<run folder>/process-rows.json" --out "<run folder>/process-issue.md" --pin "<run folder>/process-pin.txt"`

A failed status line, a null or non-array reply, a failed verify line, or a reply that has not arrived when step 17 starts prints `Process check skipped: <reason>` as one line with no red marker, where `<reason>` is the stderr line or `no reply`, and the run goes on with no marker written. The check asks nothing, waits for nothing and gates nothing, because a run that stops on a stale instruction file helps nobody.

### Step 4

Follow the rest of that file with the same brief line: its First comments, Remediate, Second triage and Closing brief steps. An unknown-skill error of the `milestone-feeder:remediate` call prints the feeder line of that file, and each blocked issue parks.

### Step 5

An issue is parked when triage parks it or outside-parks it, or `build` returns it in `parked`. Raise each one:

1. Read the labels, create `needs decision` when no name equals it ignoring case, and add it. A label is created with the plain create line and never edited.

   `gh label list --limit 1000 --json name`

   `gh label create "needs decision" --color "D93F0B" --description "Non-design human decision required"`

   `gh issue edit "<n>" --add-label "needs decision"`

2. Write `<run folder>/parked-<n>.md` with the Write tool: it opens with `🔴 Parked - #<n> needs a decision`, one blank line, then the header row of `parked` in `${CLAUDE_PLUGIN_ROOT}/contracts/comments.json`, its separator row and one row per park line holding the question, its source (`triage` or `build`) and the default. Agent text in a cell follows the cell rule of the triage file. Post it by the repeat rule of that file, which compares it with the newest comment of `issue-<n>.md`. A call that fails is run once more, and a second failure is a board line.

   `gh issue comment "<n>" --body-file "<run folder>/parked-<n>.md"`

3. Print one red line for each park line, `🔴 #<n> parked: <question> Default: <default>`. A park with no default reads `the issue stays parked until its record answers this`.
4. When items 1 to 3 raised an issue, call the PushNotification tool once with the numbers of the issues raised. A run that raised no issue calls no PushNotification here.
5. Run the brief line of step 3. Each issue of it that triage marks clean, that its `folded` does not list and that this run did not raise, loses each park label its `labels` hold, with the line of that name below. The park labels are `needs decision`, `needs design` and `blocked`, because the brief reads `needs design` and `blocked` as the same park as `needs decision`, and a name is compared ignoring case. A labeled issue is triaged again on each run and its label comes off when it is clean, so a person only has to answer in a comment. An issue raised in this run keeps its label. A call that fails is run once more, and a second failure is a board line. `triage` applies and removes no label, so this item is the only removal.

   `gh issue edit "<n>" --remove-label "needs decision"`

   `gh issue edit "<n>" --remove-label "needs design"`

   `gh issue edit "<n>" --remove-label "blocked"`

When `integrations.trello.boardId` is set in the profile and the launch below has at least one issue, read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/trello.md` with the Read tool and follow its start section here, after the brief line of item 5 and before the `build` launch, in the same turn. A run that launches no `build` moves no card, and with the key unset nothing about Trello is read or printed. A failed call there prints one line and the launch follows, because Trello is never a gate.

Then launch `build` in the same turn, with the `issues` of that brief that triage marks clean, less each number its `folded` lists, each in its `changed`, which is held, and each in its `outside`, because a run builds only what was triaged as written. An issue of `changed` gets the board notice `Notice: #<n> changed after its triage, so it was not built in this run.` and an issue the brief no longer lists is dropped. The launch also leaves out each issue that an entry of `waits` lists with a `state` other than `closed`, held as an issue of `changed` is, and an issue whose `waits` entries are all `closed` stays in the launch, because building ahead of a dependency that is open or unread can ship a client before its API. Each `waits` entry whose `state` is `open` prints `Notice: #<n> waits on <owner>/<name>#<m>, which is open.`, and each whose `state` is `unknown`, or any value other than `open` and `closed`, prints `Notice: #<n> waits on <owner>/<name>#<m>, whose state could not be read.`, because the hold fails closed, with `<n>` the `issue`, `<owner>/<name>` the `repo` and `<m>` the `number` of the entry, once per entry, so an issue with two such entries prints two notices and is left out once. An issue in `changed` and in `waits` prints both notices, because each names its own reason. An entry whose `issue` the `folded` list holds prints nothing, because that issue is built already and `build` refuses it, and an empty `waits` holds no issue and prints no notice. The hold reads `waits` alone and never `edges` or `dependsOn`, because `waits` lists a dependency outside the milestone, same repo or not, and the `dependsOn` rule holds one inside it. A waiting issue is still triaged, remediated and parked as before, and only the `build` launch leaves it out, because the hold is a board notice and the run never waits on a person. A launch the hold empties follows the two sentences below, and the final board lists each held issue as `#<n> not built.` With no such issue and nothing folded the run ends. With no such issue and an issue folded, steps 6 and 7 are marked skipped and the run goes on at step 8. A launch that holds at least one issue reads `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md` with the Read tool in the same turn and follows its `## Launch` section, and a failed `progress` line of that file is its skipped line and no red line, because a summary gates nothing and the end rule shows a failed command as a red line otherwise.

### Step 6

Launch `build` with the launch table. It returns `built`, `parked`, `failed`, `held`, `cuts`, `halted` and `error`. A `halted` that is not null is printed as it is, as the build line of the red lines, with no label, and the run goes on with `built`. An `error` is the refused line and a `build` that does not run is the did-not-run line, and the run ends. Keep `parked`, `failed`, `held` and `cuts` for step 7 and the board. Step 7 counts nothing folded when `folded` of the brief and `built` are both empty. At each end notice of the watcher, the run follows the `## Watcher` section of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md`, and when `build` returns it stops the watcher with TaskStop, because step 9 prints the board.

### Step 7

Raise each entry of `parked` as in items 1 to 3 of step 5, with its `question` and `default` and the source `build`. For each entry of `failed`, write `<run folder>/blocked-<n>.md` with the Write tool: it opens with `🔴 Blocked - #<n> failed <tries> of 3 tries`, where `<tries>` is the `tries` of the `failed` entry, one blank line, then the failure in a code span by the cell rule. Post it by the repeat rule, add `needs decision` as in step 5, and print `🔴 #<n> blocked after <tries> of 3 tries: <failure> Default: the issue stays open and the next run builds it again.` A `failure` that holds `Unfinished work in` names finished work that a refused try left uncommitted in a checkout: keep that sentence whole in the code span of the comment and in the red line, because it names the files, the message file and the commands that finish the work, and the next run stops on the tracked changes until a person runs them. Then call the PushNotification tool with the numbers of every issue raised or blocked in this step, and not when there are none. `held` and `cuts` are board lines. Write `unmerged work: #<n>, #<m>` into the text of the task item of this step for each entry of `failed` with a non-null `commit`, because step 16 runs after compaction and the text of a task item survives it. With nothing folded the run ends and pushes nothing.

`gh issue comment "<n>" --body-file "<run folder>/blocked-<n>.md"`

### Step 8

An entry at 8 starts here. Run the save line, then the status line. Any line of the status output means tracked changes are left, which are a person's: print the tracked-changes line of the red lines with the paths, and the run ends before the switch.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" save --run "<run branch>" --repo "<root>"`

`git -C "<root>" status --porcelain --untracked-files=no`

`git -C "<root>" switch "<run branch>"`

A switch that exits non-zero prints the switch line of the red lines, and the run ends. An entry at 8 runs the brief line of step 9 item 1 after the switch, because the folded titles and the `issue-<n>.md` files that the CHANGELOG commit reads come from it.

The version line runs before the CHANGELOG commit. It resolves the version and writes `{"to", "title", "files"}` to `<run folder>/version.json` and no target, because `ready` makes the version commit after its merge of the integration branch, and sets the bump of the title on the highest version the targets hold on `origin/<integrationBranch>`. The `title` of that record is the title the milestone is renamed to after the merge, so the CHANGELOG heading below names it. When the integration branch already holds the version that an earlier run of this milestone recorded, the record holds that branch's version and `shipped`, and `ready` and close-out neither bump nor rename again, because the milestone has taken its bump.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/version.js" --repo "<root>" --run "<run branch>" --title '<title>'`

- `resolved` prints nothing. `skipped` without a `note` prints nothing, a profile with `versioning: false` included, and with a `note` it prints `Notice: no version set: <note>.`. Both leave no `version.json`, so `ready` makes no version commit.
- A `stop` or an exit other than 0 prints `🔴 Version not set: <reason>`, and the run ends before step 9 by the End and stop rules, because the run branch keeps its commits and a rerun reaches step 8 again through `state`. `<reason>` is the `stop` text, the `error` text or the stderr line folded to one line by the End and stop rules.

The CHANGELOG commit comes next. Read the first two entries of `CHANGELOG.md` with the Read tool. Write `<run folder>/changelog-entry.md` with the Write tool: one bullet line per folded issue holding its title from its `issue-<n>.md` file, in the style of those two entries, with no line that starts with `#`. Then run the line below. It adds one entry under `## <title>` before the first `##` outside a fence, and a second run adds to that heading.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/changelog.js" --repo "<root>" --run "<run branch>" --title '<title>' --entry-file "<run folder>/changelog-entry.md"`

- `action` `added` or `appended`: commit it with the lines below, then run the status line again. A line of output means the commit did not land, whatever its exit code was: restore the file with the restore line, print `The CHANGELOG commit failed, so CHANGELOG.md was restored.` and go on.
- `action` `skipped` with a `note`: print `No CHANGELOG.md, so no entry was added.` and go on. `skipped` without a `note` and `unchanged` print nothing.
- An exit other than 0 prints `CHANGELOG skipped: <line>` as one line and goes on, because the entry is no gate.

`git -C "<root>" add -- "CHANGELOG.md"`

`git -C "<root>" commit -m "Add the CHANGELOG entry"`

`git -C "<root>" restore --staged --worktree --source=HEAD -- "CHANGELOG.md"`

### Step 9

Each launch below takes `<k>`, which is 1 for the first review and the number after the last `finish.js` round for each fix round, because `finish.js update` refuses a lower round and names its findings by round.

1. Run the brief line. It writes `range.diff` and the issue files of the folded issues.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" brief --run "<run branch>" --repo "<root>"`

2. Run the range line. Its `kind` is `source`, `documents` or `empty`.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" range --run "<run branch>" --repo "<root>"`

3. In one turn, start the gate line as a background Bash command with `run_in_background: true` and `timeout: 7200000`, because the gate may run the suite, and launch `review` with the launch table. `empty` starts no gate and writes no `gates.json`. `head` is the output of the rev-parse line below. `decided` comes from the log line below: the lines of its output that start with `Choice:` or `Judgment call:`, each folded to one line and joined by ` | `, or `none`. `writeUps` are the absolute paths of the `*.md` files of `.milestone-config/.runtime/coherence/` found with the Glob tool, joined by `, `, or `none`. When `<k>` is 1, follow the `## Review turn` section of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md` in this turn, before the gate line and the `review` launch, because `build` reports parked and failed issues only when it returns. Wait for the end notice of the gate and read its one JSON line. Exit 0 and exit 1 are results, and a red gate is a fix-list entry. Exit 2 or 3 is one red line, and the run ends.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/gate.js" --run "<run branch>" --repo "<root>"`

   `git -C "<root>" rev-parse "<run branch>"`

   `git -C "<root>" log --format=%B "origin/<integrationBranch>..<run branch>"`

4. Write the return of `review` unchanged to the file `review-<k>.json` of the run folder with the Write tool and run the write line, which writes `finish.json` and the write-up. A stop saying the review failed launches `review` once more, and a second one is the no-result line of the red lines, with nothing pushed. Any other stop is one red line, and the run ends. An `error` or a `review` that does not run is the matching line of the red lines, and the run ends.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" write --run "<run branch>" --round "<k>" --result "<run folder>/review-<k>.json" --repo "<root>"`

5. The fix list is every `open` finding of `<run folder>/finish.json` whose severity is none of `nit`, `drift-large` or `hand-check`, as `{id, source, severity, where, text, mustFix}`, plus one entry for each gate of `gates.json` whose status is `fail`: `{id: "gate-<name>", source: "gate", severity: "important", where: <command>, text: "The <name> gate failed, log <log>", mustFix: true}`. A conflict that `ship` returns is the list entry with `id: "merge-<k>"`, `source` `merge`, `severity` `important`, `where` the files, `text` `Merge <ref> into <run branch> and resolve <files>` and `mustFix` true, and red checks are the entry of step 13. A dispatch starts only when the list holds an entry with `mustFix` true, and that dispatch carries the optional entries of the list too, because a round of about 65 minutes plus a gate for optional findings alone buys little. A nit and what else stays open, bar a `hand-check` entry, go to the pull request body. A `hand-check` entry is no open item for item 8, item 9 and the step 9 row of the table, so `fold --halt` never lists it and an empty range with only `hand-check` entries goes to step 15, because a person receives each hand check after the merge and no part of the pull request body lists it.
5a. Run the brief line of item 1 and read `restated` of its output, because a writer can edit a folded issue's body while the review and the gate run, and `brief` lists a restated issue in `restated` until `--record` answers it. With `restated` empty, go on to item 6. Read `<round>`, the `round` of `<run folder>/finish.json`, with the Read tool, and build two kinds of answer, each as `{id, state}`:

   - `fixed` for each open entry of the fix list with `mustFix` true whose `where` starts with the absolute path of the `issue-<n>.md` file of the run folder followed by a space and the opening words of a criterion, for an `<n>` that `restated` lists, when those words are no longer in the issue file, read with the Read tool, because the finding judged the code against a criterion the person has since changed or removed.
   - `open` for each finding in the state `decision` of `<run folder>/finish.json` whose `Conflict:` line in the output of the log line of item 3 names an issue that `restated` lists, because the person changed the criterion and the next round builds what the finding asked for. The line reads `Conflict: <id> (#<n> "<opening words of the criterion>")`.
   - An entry whose `where` names a source file or a gate command, an entry about a missing `Cause:` line or a destination run, an entry whose opening words the issue file still holds, and a `decision` finding whose `Conflict:` line names an issue outside `restated`, are left as they are, because `--record` closes only a finding about a criterion the person changed or removed, and an edit that leaves the criterion alone, a typo fix included, answers none.

   Write the answers of both kinds as one JSON array to `<run folder>/record-<round>.json` with the Write tool, an empty array when none matches, and record them in one call, because `--record` takes no `--introduced`, needs `<round>` and removes the `restated` list that `brief` keeps, so a later brief lists no issue this round has answered. A call that exits with a code other than 0 is one red line holding its `stop`, `error` or stderr text, and the run ends with nothing pushed.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" update --run "<run branch>" --record --round "<round>" --answers "<run folder>/record-<round>.json" --repo "<root>"`

   After the call, build the list again by item 5. A list with no entry whose `mustFix` is true goes to step 10 by item 9 with no review between `--record` and `ready`, because the person who restates a criterion vouches the code meets it. The main session edits a folded issue's body only to write a person's words from this session, quoted with their date in the edit, because otherwise a run could rewrite a criterion to fit its code and close its own finding.
6. While the list starts a dispatch, do these in order:

   a. Read `<before>`: it is the output of the rev-parse line below, run right before the fold, so the range covers the empty fold commit and what follows.

   `git -C "<root>" rev-parse "<run branch>"`

   b. Run the fold line and keep `commit` of its result.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" fold --fix --run "<run branch>" --repo "<root>"`

   c. Launch `fix` in `fix` mode with the list, the issue files and the `range` `<before>..<run branch>`. A list of more than 8 entries is built in groups that land with `fold --group`, which is refused while a checkout holds the run branch, so run `git -C "<root>" switch --detach "<run branch>"` before the launch and the switch line of step 8 after it returns, whatever it returned.

   d. Write its `answers` and `introduced` to `<run folder>/answers-<k>.json` and `<run folder>/introduced-<k>.json` with the Write tool, unchanged, because the update line skips the answers of `gate-`, `merge-` and `ci-` ids, which are in no file, and stops on any other id that `finish.json` does not hold.

   e. Run the update line below. When `ran` is false and the rev-parse line still prints the `commit` that the fold left, nothing was committed and the update is not run.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" update --run "<run branch>" --round "<k>" --answers "<run folder>/answers-<k>.json" --introduced "<run folder>/introduced-<k>.json" --repo "<root>"`

   f. Run the save line of step 8, because a fix that died with edits leaves an unclean tree, which the gate refuses, then start the gate line again as in item 3, where an empty range starts no gate, and build the list again. When the list held `gate-unit`, add `--answers "<run folder>/answers-<k>.json"` to that gate line, because after a fix of documents alone `gate.js` then reruns only the failed test files the `gate-unit` answer names.

7. When `verified` is true and `introduced` is not empty, run the redesign line below. When it is not refused, run the brief line, because the planner reads `range.diff`, then launch `fix` in `redesign` mode once, before the next fold line. Its `redesign` entries go to the next `fix` launch of `fix` mode, whose `range` is `origin/<integrationBranch>...<run branch>`, because that review then covers the whole run branch. A redesign refused with `bound` changes nothing, and the loop goes on, and any other exit 1 is the red line of item 8.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" fold --redesign --run "<run branch>" --repo "<root>"`

8. A `fold` with `refused` `bound` ends the loop: run the line below with the `id` of each open item, joined by commas, each matching `^[a-z0-9-]+$`. Its `line` is the one red line, which is the halt line of the red lines. Nothing is pushed and no pull request is opened, and the run goes to step 16. A `fold` that exits 1 without `refused` `bound` is one red line, and the run ends.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" fold --halt --items "<ids>" --run "<run branch>" --repo "<root>"`

9. When the list starts no dispatch, go to step 10. With `empty` as `kind` and nothing open, run the brief line and then the range line again, because `range.diff` is the one of before the fix: still `empty` goes to step 15, skips steps 10 to 14 and runs no `ship`, and any other `kind` goes back to the version line and the CHANGELOG commit of step 8 and then to item 1 of step 9, a full review, not to step 10, because the fix committed code that no review saw, and because an empty range at step 8 left no `version.json`, so a return to the CHANGELOG commit alone would reach `ready` with no version to set.

### Step 10

Run the line below as a background Bash command with `run_in_background: true` and `timeout: 7200000`, because `ship` may run the suite and then wait for checks. The skill reads its one JSON line at the end notice and acts on `next`, never starts a second one while one runs, and after compaction it waits for the end notice.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" ship --run "<run branch>" --repo "<root>"`

The table holds for this `ship` and the one of step 13. An exit 1 whose line holds a `next` other than `stop` is acted on by that `next` and is no failure.

| Result | Next |
|---|---|
| `next` `push` | step 11, then step 12, then step 13, which runs `ship` again |
| `next` `merge` | step 14 |
| `next` `step9`, for a missing or stale `finish.json` or an open must-fix item | step 9 from item 1, then `ship`. A second `step9` in a row with no commit between is the ready line of the red lines, and the run ends |
| `next` `fix` with `gates`, for a gate that did not pass | the fix list holds the gate entries of item 5 of step 9, then items 6 to 8 of step 9, which are one `fix`, its verify review and `gate.js` inside the bound, then `ship` again |
| `next` `fix` with `ref` and `files`, for a conflict | the fix list holds the merge entry, then items 6 to 8 of step 9 as one `fix`, then `ship` again |
| `next` `fix` with `checks`, for red checks | the red checks text of step 13 |
| `next` `stop` with a `line`, from the checks wait | print its `line` as it is, merge nothing, label nothing, go to step 16. The `line` comes with a `moved` or `none` result of the wait, and with a timeout, whose `line` is `Checks of pull request #<pr> did not finish, so nothing was merged or labeled. The next run continues there.` |
| any other `stop`, and exit 2 or 3 | one red line, and the run ends by the end rule. A `stop` for more than one open pull request is the more-than-one line of the red lines |

### Step 11

On `next` `push`, run the line below. Any non-zero exit is the push line of the red lines, and the run ends.

`git -C "<root>" push -u origin "<run branch>"`

### Step 12

After the push, act on the `pr` and `title` of the same result, then go to step 13. With `pr` null, run the create line, and a failed create is the create line of the red lines, and the run ends. With a `pr` the pull request is reused: a `title` in the result means that its title differs, so run the edit line before `ship` runs again, and a `title` of null makes no edit call. A failed edit is one red line, and the run ends. `<title>` of both lines is the `title` of the result, in single quotes by the Values rule.

`gh pr create --base "<integrationBranch>" --title '<title>' --body-file "<run folder>/pr-body.md"`

`gh pr edit "<pr>" --title '<title>'`

### Step 13

Run the line below as a background Bash command with `run_in_background: true` and `timeout: 7200000`, because `ship` waits for the checks for up to 60 minutes. The skill reads its one JSON line at the end notice and acts on `next` by the table of step 10, never starts a second one while one runs, and after compaction it waits for the end notice.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" ship --run "<run branch>" --repo "<root>"`

Red checks, `next` `fix` with `checks`: with no file `<run folder>/ci-fix-<pr>.json`, the fix list is the one-entry list `id: "ci-<pr>"`, `source` `ci`, `severity` `important`, `where` the names in `checks`, `text` `Checks failed on pull request <pr>: <names>`, `mustFix` true, then items 6 to 8 of step 9, and the file is written with that list after a `fold --fix` that was not refused, never before, then `ship` again. With that file present it is still red: merge nothing, label the pull request with the lines below, print the still-red line of the red lines and go to step 16.

The `ci-<pr>` entry stays in the list that item 5 rebuilds until a verify answer of `fix` is `fixed` for its id, so a fix that returned null is not followed by a push of the same content.

A spent bound at the fold of a red result runs the halt line of step 9 with the id `ci-<pr>`, then the label and the still-red line, merges nothing and goes to step 16. The label is created with the plain create line when the label list lacks it:

`gh label create "needs review" --color "0E8A16" --description "Built; a PR whose CI came back red, needing a human before it can merge"`

`gh pr edit "<pr>" --add-label "needs review"`

### Step 14

Write `departures.md` by the end rule first. Before the merge line, read `<run folder>/options.json` with the Read tool: when its `until` is `pr`, run no merge line and follow `## Stop at the pull request` of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-options.md` in its place, and a missing file merges as without the option. On `next` `merge`, `<pr>` and `<sha>` are the `pr` and `sha` of the result. The main session runs it, as the end rules say. It runs no `progress` line of its own, because `ship` has saved the final board. A `summary` in the result is a failed save, printed as `Summary skipped: <summary>` with no red marker. Exit 0 goes on to step 15. A non-zero exit reads the pull request once with the view line: `MERGED` goes on to step 15, and anything else is the not-merged line of the red lines, with the pull request left open, no retry and no other form of the merge command.

`gh pr merge "<pr>" --squash --delete-branch --match-head-commit "<sha>"`

`gh pr view "<pr>" --json state --jq .state`

### Step 15

Write `departures.md` by the end rule first. On an empty range, read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md` with the Read tool and run the save line of its `## Final board` section before the close-out, because the close-out deletes the run branch. Run the save line and the status line of step 8. Any line of the status output means tracked changes are left: print `Tracked changes remain, so no switch and no pull: <files>.` and skip to the close-out. Otherwise run the switch and pull lines. A failed pull is one line, `git pull --ff-only failed: <first line of its error>`, and the run goes on. Then read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/close-out.md` with the Read tool and follow it with the values of this run. Write `filed: <k>:<n>` into the text of the task item of this step for each coherence issue that step 4 of `close-out.md` files, with `<n>` the number at the end of the URL it printed, because a value held only in context is lost at compaction. Its Trello step reads `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/trello.md` only when `integrations.trello.boardId` is set in the profile.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" save --run "<run branch>" --repo "<root>"`

`git -C "<root>" status --porcelain --untracked-files=no`

`git -C "<root>" switch "<integrationBranch>"`

`git -C "<root>" pull --ff-only`

### Step 16

Write `departures.md` by the end rule first. When the run branch still exists, read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md` with the Read tool and run the save line of its `## Final board` section before `clean`, because a run that stops earlier reaches only this step. The line below prints `left`, `unmerged`, `lock` and `failed`. Leave out `--run "<run branch>"` when `state` printed no run branch. Print one line with the lock outcome and the names in `failed`, and keep `left` for the board. Then read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-end.md` with the Read tool and follow it with `unmerged` and the `unmerged work:` text of the task item of step 7, after the lock line and before step 17. An exit other than 0 is the line `Clean failed: <line>` in place of the lock line, and `run-end.md` still runs with the `unmerged work:` text alone, because a failed `clean` loses only `unmerged`, which the task item names as well. Step 17 runs after it.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" clean --run "<run branch>" --repo "<root>"`

### Step 17

Read `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/progress.md` with the Read tool and run the board line of its `## Final board` section first, so its `lines` open the board. Call the PushNotification tool once with the outcome and the number of red lines, then print the final board as the last message, because text before a tool call is not the last message and the board asks the questions. A PushNotification that fails is one line before the board. The run ends there.

## Entries

A run continued at step 8 or at a step from 10 to 15 lacks the values below, each with the one command that gives it. An entry runs after `state` exited 0, so a value that cannot be read ends the run by the end rule. The values of the run branch and `<run folder>` come from `state` again without `--start`, and an entry by `state` already printed them.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --milestone "<milestone>" --repo "<root>"`

- An entry at 8, 10, 13 or 15 first runs the read-config line, the `domainSkills` expansion and the `.project/` Glob of step 3, because the launch tables read their results and an entry skips steps 3 to 7. An entry at 8, 10 or 15 moves no card at the start, because those entries skip steps 3 to 7.
- An entry at 10 or 13 first runs the save line, the status line and the switch line of step 8, with the tracked-changes stop of that step, because the three lines are what puts the run branch under the working tree without carrying a person's changes, then the brief line of step 9 item 1, because the folded titles and the `issue-<n>.md` files come from it, then step 10. `<round>` is the `round` of `<run folder>/finish.json`, read with the Read tool, and the next round is that number plus 1.
- A run at step 11, 12 or 14 that lost the values of the last `ship` result does the same as an entry at 10, the first bullet included, because only `ship` prints them.
- A run continued at step 14 whose run branch no longer exists, which a non-zero exit of the rev-parse line of item 3 of step 9 shows, has merged, so it takes the entry at 15 and runs no `ship`.
- An entry at 15 uses the run branch and run folder of the merged pull request that `state` prints. `<pr>` is the merged one, which `close-out.md` names: ignore each with `isCrossRepository` true, because a fork can use the same branch name, and the first left is `<pr>`.

  `gh pr list --state merged --head "<run branch>" --base "<integrationBranch>" --limit 100 --json number,isCrossRepository`

  An entry at 15 runs the line of step 1 once more after it, which takes the lock for the branch that is built next, and goes on where that says, and a second 15 ends the run. The options line of step 1 then runs again for the new run folder, for `step` 2 after `begin`, with the options and reason that `options.json` of the entry's run folder holds, read with the Read tool, because a value held only in context is lost at compaction. An option it holds is written and passed as `## The options line` of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-options.md` says.

## Launch tables

Call the Workflow tool with the workflow `milestone-driver:<name>` and one `args` object holding exactly the fields of its table, because each workflow returns `{error}` for a missing or mistyped field and calls no agent. A path is absolute, on one line, and holds no double quote, `$` or backtick. Pass no `resumeFromRunId`, because a resumed workflow replays the results of a tree that moved.

### build

| Field | Value |
|---|---|
| `repo` | `<root>` |
| `runBranch` | `<run branch>` |
| `runFolder` | `<run folder>` |
| `engine` | `${CLAUDE_PLUGIN_ROOT}/scripts/engine.js`, as an absolute path |
| `runner` | `${CLAUDE_PLUGIN_ROOT}/scripts/destination.js`, as an absolute path |
| `rules` | `${CLAUDE_PLUGIN_ROOT}/references/implementer`, as an absolute path |
| `config` | the output of `read-config.js` with `projectPaths` set, `domainSkills` expanded to exact names, and `nonNegotiables` `[]` when absent |
| `issues` | each clean issue that `folded` does not list, as `{number, dependsOn, labels}`, with the `dependsOn` of its triage row and `risk:<risk>` of that row added to `labels` when it holds no risk label and the risk is `heavy` or `light` |
| `open` | the numbers of `issues` of the latest brief |
| `folded` | `folded` of the latest brief |
| `declaredEdges` | `edges` of the latest brief |

### review

| Field | Value | Kinds |
|---|---|---|
| `runBranch` | `<run branch>` | all |
| `integrationBranch` | `<integrationBranch>` | all |
| `kind` | `kind` of the range line | all |
| `issueFiles` | the absolute `issue-<n>.md` paths of the folded issues | all |
| `head` | the output of the rev-parse line of item 3 | all |
| `destinations` | the keys of `testDestinations` or `[]` | all |
| `rangeDiff` | `<run folder>/range.diff` | source |
| `coherenceSchema` | the parsed `${CLAUDE_PLUGIN_ROOT}/contracts/coherence-result.json` | source |
| `sourceGlobs` | the profile's `sourceGlobs` | source |
| `domainSkills` | the expanded exact names | source |
| `decided` | the decided lines of item 3, or `none` | source |
| `writeUps` | the write-up paths of item 3, or `none` | source |

### fix

| Field | Value |
|---|---|
| `run` | `<run branch>` |
| `runFolder` | `<run folder>` |
| `mode` | `fix`, `redesign` or `check` |
| `list` | the fix list |
| `issues` | the absolute `issue-<n>.md` paths of the folded issues |
| `range` | `<before>..<run branch>`, or `origin/<integrationBranch>...<run branch>` when `redesign` holds an entry, required in `fix` mode and left out in `check` mode |
| `redesign` | the entries of an earlier `redesign` mode, in `fix` mode only |
| `runner` | `${CLAUDE_PLUGIN_ROOT}/scripts/destination.js`, as an absolute path |
| `destinations` | the keys of `testDestinations` or `[]` |
| `round` | `<k>` |
| `engine` | `${CLAUDE_PLUGIN_ROOT}/scripts/engine.js`, as an absolute path |
| `rules` | `${CLAUDE_PLUGIN_ROOT}/references/implementer`, as an absolute path |
| `config` | the output of `read-config.js` |

## Red lines

Each line below is printed alone on its line. `<line>` is the `stop`, `error` or stderr text, folded to one line.

`🔴 <line>`

`🔴 Usage: /milestone-driver:solve-milestone <number or exact title> [--until pr] [--keep-open]. Any agent or person may set an option.`

`🔴 The milestone title holds a double quote, a backtick, a dollar sign, a backslash or a line break, so it cannot stand in a command line.`

`🔴 The title of milestone <number> holds a line break or a control character, so it cannot stand in a command line, a heading or a pull request title.`

`🔴 Tracked changes remain after save: <files>. They are a person's, so the run stops before the switch.`

`🔴 git switch of <run branch> failed: <first line of its error>`

`🔴 Version not set: <reason>`

`🔴 Milestone <number> halted before the PR (cap spent): <items>`

`🔴 Build halted: three null returns in a row, last issue #<n>`

`🔴 build refused its arguments: <error>`

`🔴 build did not run: <reason>`

`🔴 review refused its arguments: <error>`

`🔴 review did not run: <reason>`

`🔴 fix refused its arguments: <error>`

`🔴 fix did not run: <reason>`

`🔴 The review of <run branch> returned no result twice, so nothing is pushed.`

`🔴 ready returned step 9 twice on the same tree: <stop>`

`🔴 git push of <run branch> was denied: <first line of its error>`

`🔴 gh pr create for <run branch> failed: <first line of its error>`

`🔴 Run branch <run branch> has more than one open pull request: <numbers>`

`🔴 Epic #<n> stopped: milestone <number> is not shipped, so no later milestone was driven.`

`🔴 Pull request #<pr> is still red after one fix. It is labeled needs review.`

`🔴 Pull request #<pr> was not merged: its state is <state>. It is left open, with no retry.`

`🔴 #<n> parked: <question> Default: <default>`

`🔴 #<n> blocked after <tries> of 3 tries: <failure> Default: the issue stays open and the next run builds it again.`

`🔴 #<n> departure: <departure line> Default: the framework's own answer is kept and the existing component is not touched.`

`🔴 conflict: <id> asks for <text>, #<n> says "<criterion>". Default: the criterion stands.`

## Final board

Call the PushNotification tool first, then print these lines in this order, each starting with its words and holding agent text folded to one line. The board is the last message, and the last message asks each question after a red marker.

- `Run: <run branch>, <outcome>.` with the outcome one of `merged as pull request #<pr>`, `no pull request, empty range`, `halted before the PR`, `stopped at step <n>` or `stopped at pull request #<pr>, as asked`, the last as the task item of step 14 holds it. Right after it, print each entry of `lines` of the step 17 board line, one to a line and as returned, and add no text of the session's own, because `progress` folds and caps each line before it returns them. A `lines` that is empty prints nothing between this line and the next.
- One line for every issue with its state, from the line below and the facts of the run: `#<n> shipped.`, `#<n> built, not merged.`, `#<n> parked.`, `#<n> blocked.`, `#<n> held, depends on #<m>.`, `#<n> outside.`, `#<n> not triaged.` or `#<n> not built.` Read `<run folder>/milestone.md` with the Read tool: when it holds a `- Wave` line and the summary printed, `#<n> shipped.` is printed for no issue, because the waves already show the shipped issues, and every other line is as before. A `solve-issue` run, a milestone with no `- Wave` line, a missing `milestone.md` and a skipped summary keep `#<n> shipped.` for every shipped issue, because no wave line shows it.

  `gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=all&per_page=100" --paginate --jq '.[] | select(has("pull_request") | not) | {number, state: (.state | ascii_upcase), labels: [.labels[].name]}'`

- Print the notices, one line for each `cuts` entry of `build` and each notice of `finish.json` and of the steps, `Notice: <text>`, and one line for each domain skill the expansion dropped.
- One line for every open worktree, stash and saved ref, from `left` of step 16 and `unfolded` of step 1: `Left: worktree <path> at <sha>.`, `Left: stash <name>.` or `Left: saved ref <name>.`
- One line for each close-out or Trello call that failed after its retry, as the board lines of `close-out.md` and `trello.md` word them, and one line for each comment or label call that failed after its retry.
- The cost record, as the `Cost:` line, the `Unpriced:` line and `Cost record skipped: <reason>` of step 16, as `run-end.md` words them, with no red marker, because the record asks the person for nothing. The cost never enters the pull request body, because the pull request opens before the run ends.
- Only when the `--verify` of this run printed `kept` above 0, because an earlier run's `process-issue.md` stays in the same run folder: read `<run folder>/process-issue.md` with the Read tool and print one line `Process: <file>, <row>, <change>` for each of its list items, then the one command `gh issue create --title "Update the project's process docs to match milestone-driver" --body-file "<run folder>/process-issue.md"`. A person runs that command and the main session never does. None of these lines starts with the red marker, because the check asks nothing, and nothing is printed for `current`, for 0 kept or for a skipped check.
- Only when step 6 of `close-out.md` wrote the file, print `Hand checks: <absolute path of the file>` on one line, with no red marker, because it asks the person for nothing before the next run.
- One red line for every parked question with its default and one for every departure with its question, from the park lines of steps 5 and 7, from the `parked` and `failed` of the `state` result of step 1 that steps 5 and 7 did not raise (the question reads `see the newest Parked comment of #<n>` or the failure reads `see the newest Blocked comment of #<n>`), and from `<run folder>/departures.md`, as in the red lines. A `failed` entry taken from the `state` result prints the red line of step 7 with `<tries>` written `?`, because the `state` result carries no count. Each departure keeps the framework's own answer for the new work and leaves the existing component untouched. A red line whose failure holds `Unfinished work in` keeps that sentence whole, as step 7 says.
- Only when `ready` passed inside a `ship` of this run, which a `push`, a `merge`, red checks or a `stop` with a `line` shows, or the run entered at 13 or 15, because a run folder outlives a run and a `pr-body.md` of an earlier run on the same branch holds that run's lines: read `<run folder>/pr-body.md` with the Read tool and print each line of it that is the conflict line of the red lines as one red line, folded to one line. It prints nothing when `pr-body.md` is missing or holds no conflict line, and nothing for a run in which `ready` did not pass.
