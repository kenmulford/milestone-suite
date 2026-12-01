---
name: solve-issue
description: Drives one GitHub issue from triage to a merged pull request with nobody present, by the steps of solve-milestone with a list of one issue. Starts when the user types /milestone-driver:solve-issue <n>, or asks to solve, fix or drive an issue autonomously. Needs auto mode.
---

# solve-issue

`solve-issue` runs the 17 steps of `${CLAUDE_PLUGIN_ROOT}/skills/solve-milestone/SKILL.md` with a list of one issue. Read that file with the Read tool first and follow its step table, end and stop rules, task items, source rule, values, steps, entries, launch tables, red lines and final board, with only the differences below. Each difference holds in every step that reads the milestone, because an issue run has none.

## Differences

- The argument is `<n>`, an issue number that matches `^[1-9][0-9]*$`. No argument or any other text is the usage line, and `<milestone>` does not exist. The usage line ends the run before `state`, with no step 16 or 17, and the title line, the run branch check and the integration branch check end it by the end rule, with steps 16 and 17.
- The list is the one issue, so the run is a list of one issue at width 1. The run branch is `issue/<n>-<slug>` and the run folder is `.milestone-config/.runtime/driver/` with that name and each `/` written `-`, as `state` and `begin` print them.
- `<issue>` is `<n>`, the issue of this run. Close-out step 1 reads its state with the `<issue>` line of `close-out.md`, and the close-out makes no milestone call. Trello ends at its first step with `Trello: card skipped - no milestone`.
- `<title>` is the title of the issue, read with the line of the Values section below and used as in step 12 of the table. The Values rule for a title that holds a line break or a control character holds here, as the second title line of the red lines.
- Step 8 writes no CHANGELOG entry and runs no `changelog.js`: it runs the `save` line, the status line with its tracked-changes red line, then the switch line, and nothing after them.
- Where a red line holds `<number>`, the halt line and the second title line, the line is printed as it is and `<number>` is the issue number, because the brief fixes that text.
- Steps 3 and 4 triage the one issue, and the `brief` and `build` lines are those of `solve-milestone`, which pass `--run "<run branch>"`.
- The board lists the one issue, from `gh issue view "<issue>" --json state,labels`, and no milestone line.
- `solve-issue` makes the same task items: one task item per table row before step 1, marked as each ends.

## Auto mode

An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt.

## Red lines

The usage line replaces that of `solve-milestone`, and every other red line is the one of `solve-milestone`.

`🔴 Usage: /milestone-driver:solve-issue <n>`

## Values

- `<title>` is read with the line below.

  `gh api repos/{owner}/{repo}/issues/<n> --jq .title`

## Steps

### Step 1

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --start --lock --issue "<n>" --repo "<root>"`

### Step 2

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" begin --issue "<n>" --repo "<root>"`

### Entries

An entry at 15 runs `state` once more after it with the line below, goes on where that says, and a second 15 ends the run. The run branch and `<run folder>` of an entry come from that line as in `solve-milestone`.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" state --issue "<n>" --repo "<root>"`
