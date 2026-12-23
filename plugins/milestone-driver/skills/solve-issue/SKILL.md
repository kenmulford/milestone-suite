---
name: solve-issue
description: This skill should be used when the user types "/milestone-driver:solve-issue <n>" or asks to "solve, fix or drive an issue autonomously". It drives one GitHub issue from triage to a merged pull request with nobody present, by the steps of solve-milestone with a list of one issue. Any agent or person may set its options, --until pr to stop at the open pull request and --light for work judged small, with no triage, code review or end-to-end test suite. Needs auto mode.
---

# solve-issue

`solve-issue` runs the 17 steps of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/SKILL.md` with a list of one issue. Read that file with the Read tool first and follow its step table, end and stop rules, task items, source rule, auto mode, values, steps, entries, launch tables, red lines and final board, with only the differences below. The Read tool substitutes no plugin-root variable, so a path that file writes with it is the same path under `${CLAUDE_PLUGIN_ROOT}`. An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt. Each difference holds in every step that reads the milestone, because an issue run has none. The check of the labels of `<n>` runs before step 1, and an issue labeled `md-epic` is a parent that takes the path of `## Epic parents`, which drives its milestones one at a time and builds nothing of its own.

## Differences

- The argument is `<n>`, an issue number that matches `^[1-9][0-9]*$`, and its options are `--until pr` and `--light`, which stand after it in either order. No argument or any other text is the usage line, and `<milestone>` does not exist. The usage line, the title line, the run branch check and the integration branch check end the run by the end rule.
- The list is the one issue, so the run is a list of one issue at width 1. The run branch is `issue/<n>-<slug>` and the run folder is `.milestone-config/.runtime/driver/` with that name and each `/` written `-`, as `state` and `begin` print them.
- `<issue>` is `<n>`, the issue of this run. Close-out step 1 reads its state with the `<issue>` line of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/close-out.md`, and the close-out makes no milestone call. Trello ends at its first step with `Trello: card skipped - no milestone`.
- No start section of `trello.md` runs at step 5 and nothing is printed for it, because the close-out already prints `Trello: card skipped - no milestone`.
- A `solve-issue` run prints no waves and starts no watcher, even when its issue sits in a milestone, because `progress` returns no `lines` and a false `watch` for an `issue/` run branch.
- `<title>` is the title of the issue, read with the line of the Values section below and used as in step 12 of the table. The Values rule for a title that holds a line break or a control character holds here, as the second title line of the red lines.
- Step 8 writes no CHANGELOG entry and sets no version, and runs no `changelog.js` or `version.js`: it runs the `save` line, the status line with its tracked-changes red line, then the switch line, and nothing after them.
- Where a red line holds `<number>`, the halt line and the second title line, the line is printed as it is and `<number>` is the issue number, because the brief fixes that text.
- With `light` false, steps 3 and 4 triage the one issue. The `brief` and `build` lines are those of `solve-milestone`, which pass `--run "<run branch>"`.
- Before step 3, before each pass of step 9 and after compaction, read `light` of `<run folder>/options.json` with the Read tool. With `light` true, steps 3, 4, 5 and 9 follow `## Light path` of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-options.md`, which is read with the Read tool.
- The board lists the one issue, from `gh issue view "<issue>" --json state,labels`, and no milestone line.
- The final board prints the two sections `Changed from the plan:` and `Added during the build:` of the summary and no goal or waves, because an `issue/` run branch has no waves, and keeps `#<n> shipped.` for its one issue.

## Epic parents

An issue labeled `md-epic` is a parent. This path runs before step 1, takes no run lock, makes no run branch and runs no table step for it, because each milestone it lists is a `solve-milestone` run that takes its own lock and branch. It never builds, labels or branches the parent, except for the park label and comment of item 4. It holds no lock, so each end of this path prints its red line and runs no step 16 or 17. `<root>` and `<integrationBranch>` are the values of `solve-milestone`, text from GitHub enters a command by its Values rule, and `<number>` here is a listed milestone, also in the second title line of the red lines.

1. Read the labels after the usage check. A name equal to `md-epic`, compared ignoring case, makes the issue an epic. An issue without it runs the steps of the table with a list of one issue, with its body never parsed, because only a parent holds a milestone list. A failed read is one red line holding its error, and the run ends. An epic with an option typed is refused as `## Epic parents` of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/references/run-options.md` says, and the path ends here.

   `gh issue view "<n>" --json labels --jq '.labels[].name'`

2. Read the profile for `<integrationBranch>`: exit 3 is one red line holding its stderr line, and the path ends. Then run the epic line, which reads the body itself and gives it unchanged to `parse` of `${CLAUDE_PLUGIN_ROOT}/contracts/md-epic-order.js`, because a body retyped by this session is not the body, and the body never enters a command line. Exit 1 or 2 is one red line holding its text, with no label and no comment, because a failed read is no verdict on the block, and an outside parent, whose text is not the owner's, is an exit 1 of the same kind. Exit 0 prints one JSON line: `{"numbers": [<number>, ...], "file": "<file>"}` is the list in order, and `{"park": "<cause>", "file": "<file>"}` is a block that `parse` rejected or threw on, with the cause folded to one line. `<file>` is the absolute `epic-<n>.md` in the runtime folder that `runtimeDir` checked, and a folder it refuses is a `stop`, which is exit 1. Only a `number: <n>` entry is a milestone.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/read-config.js" --repo "<root>"`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" epic "<n>" --repo "<root>"`

3. Before the first drive, read each number in order with the line below and keep its `title`. Only a 404 answer, which `gh` marks with `(HTTP 404)` in its error, is an unknown milestone, and it parks the parent by item 4 with the cause `milestone <number> does not exist` and the number as evidence. Any other failure, another HTTP status or no answer at all, is one red line holding its error and parks nothing, because it says nothing about the list. A `title` that holds a line break or a control character is the second title line of the red lines, ends this path before any drive and parks nothing, because it cannot stand in a command line. No command runs with it.

   `gh api repos/{owner}/{repo}/milestones/<number>`

4. A park raises the parent. First add `needs decision` to it as item 1 of step 5 of `solve-milestone` does, with this issue as `<n>`. Then write `<file>` with the Write tool and name no other path, because only that folder was checked. Read `${CLAUDE_PLUGIN_ROOT}/contracts/comments.json` with the Read tool and write `openers.parked` and `tableHeaders.parked` as the file holds them, because the run skills and the feeder find a comment by its opener. The body is the opener `🔴 Parked - ` followed by `the md-epic-order block of #<n> cannot be driven`, one blank line, the header row, the separator row and one row holding the cause in the Reason cell, the milestone number or the failing line in the Evidence cell, and `Fix the md-epic-order block of #<n>` in the What unblocks it cell. A text from the block or from GitHub stands in a cell by the cell rule of `${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md`. Read the newest comment of the issue with the read line below, because a rerun of a bad block posts nothing when its body equals that comment, where equal means the same text after each line end is read as a line feed and the white space at the end of each text is trimmed. Otherwise post it with the post line below, after a Read of `<file>` when an earlier run wrote it, because the Write tool refuses to overwrite an unread file.

   `gh issue view "<n>" --json comments --jq '.comments[-1].body // ""'`

   `gh issue comment "<n>" --body-file "<file>"`

   Then print the parked line of the red lines, with the cause as `<question>` and `the parent stays parked until its md-epic-order block is fixed` as `<default>`, and call the PushNotification tool once with the number of this issue. A call that fails is run once more, and a second failure is one line. The path ends there.

5. `needs decision` comes off the parent only when the labels read in item 1 hold `needs decision`, compared ignoring case, and only after item 3 resolved every entry, because a labeled issue is read again on each run and its label comes off when it is clean. It comes off before the first drive. A call that fails is run once more, and a second failure is one line.

   `gh issue edit "<n>" --remove-label "needs decision"`

6. Make one task item per listed milestone after item 5, mark each as it ends. After compaction, while a task item of a driven `solve-milestone` run is open, the run goes on at the first open row item, and the epic path goes on at its first open milestone item only when no row item is open, because a drive that still runs would otherwise be started a second time. Each drive makes its row items fresh and its step 17 marks every row, so the rows of an earlier drive are all marked. A drive that ended with no step 17 leaves rows open, and the epic path marks them when the call returns. Drive the milestones in listed order, one at a time and each listed milestone at most once. For each one:

   a. Read it with the line of item 3. A milestone with `open_issues` of 0 is skipped with one line, `Epic #<n>: milestone <number> has no open issue, skipped.`, and the next one follows. Any other writes `closed_issues` into the text of the milestone's task item as `closed before: <count>`, because a count held only in context is lost at compaction. A failed read is one red line holding its error, and the path ends.
   b. Call the Skill tool with the skill `milestone-driver:solve-milestone` and the argument `<number>`, and wait for it. The run takes its own lock and branch and prints its own board. The return of that call is not the end of the turn: the path goes on in the same turn at the reads below, because a turn that ends there leaves the rest of the list undriven. The board of a driven run is printed, and it is the last message of that run only: the path goes on after it. A driven run that waits for a background command ends its turn there and resumes at the end notice, which is its own wait and not its return.
   c. Read the milestone again with the line of item 3, then its open issues and the count of its merged pull requests with the lines below. The `gh api` line reads the issues by the milestone number, because `gh issue list --milestone` reads an all-digit title as a number, and its `--jq` drops pull requests, which that route lists beside issues. The `gh pr list` line prints the number of merged pull requests whose `isCrossRepository` is false, whose base is `<integrationBranch>` and whose `headRefName` equals `milestone-<number>` or starts with `milestone-<number>-`, the digits followed by the hyphen, because a title with no letter or digit gives no slug and milestone 2 does not match `milestone-25-x`. A cross-repository pull request is not counted.

   `gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=open&per_page=100" --paginate --jq '.[] | select(has("pull_request") | not) | {labels: [.labels[].name]}'`

   `gh pr list --state merged --base "<integrationBranch>" --limit 10000 --json headRefName,isCrossRepository --jq '[.[] | select(.isCrossRepository == false and (.headRefName == "milestone-<number>" or (.headRefName | startswith("milestone-<number>-"))))] | length'`

   d. The milestone is shipped when no issue of it is open, or when every open issue carries `needs decision`, `needs design` or `blocked`, compared ignoring case, and either `closed_issues` rose over the `closed before` count in the text of its task item or the count of item c is above 0. A milestone that merged with parked issues, ended on an empty range, or was merged earlier and has open issues that all park again is shipped. A drive that ended in a stop is judged by the same test.
   e. A shipped milestone goes on to the next. A milestone that is not shipped stops the epic with the epic stop line of the red lines and gives the parent no label and no comment, because the next milestone can need its code, so no later milestone is driven.

   After the last milestone the path prints `Epic #<n>: every listed milestone is shipped or skipped.` and ends.

## Red lines

The usage line replaces that of `solve-milestone`, and every other red line is the one of `solve-milestone`.

`🔴 Usage: /milestone-driver:solve-issue <n> [--until pr] [--light]. Any agent or person may set an option.`

## Values

- `<title>` is read with the line below.

  `gh api repos/{owner}/{repo}/issues/<n> --jq .title`

## Steps

### Step 1

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --start --lock --issue "<n>" --repo "<root>"`

### Step 2

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" begin --issue "<n>" --repo "<root>"`

### Entries

An entry at 15 runs the step 1 line once more after it, which takes the lock again for the branch that is built next, goes on where that says, and a second 15 ends the run. The run branch and `<run folder>` of an entry come from the line below as in `solve-milestone`.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --issue "<n>" --repo "<root>"`
