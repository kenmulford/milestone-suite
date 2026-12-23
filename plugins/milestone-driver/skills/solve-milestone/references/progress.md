# Progress

Steps 5, 6, 9 and 15 to 17 of `solve-milestone` and `solve-issue` read this file. It holds the board and the watcher that show how far a run is while `build` works and the summary that opens the final board, and its rules stand here because `SKILL.md` stays under 500 lines. A summary gates nothing, so a failed `progress` line prints the skipped line below and the run goes on, with no red marker, because that marker means a person must act and a summary asks for nothing:

`Summary skipped: <reason>`

Values: `<run branch>` and `<root>` are those of the run, `<n>` is an issue number that matches `^[1-9][0-9]*$`, and a value that does not match runs no command. `<reason>` is the `stop`, `error` or stderr text of the failed line, folded to one line by the End and stop rules of `SKILL.md`, because a line break could start another line. The session writes no text of its own: the only lines it prints are the red lines of the turn, the `lines` of a `progress` result as they are, the skipped line, the mid-build skipped line of `## Watcher` and the next line of `## Review turn`.

## Launch

The line below runs once, in the turn that launches `build`, after the brief line and the Trello start section of step 5 and before the `build` launch. `<n>,<n>` is the `number` of each issue of that launch joined by commas, because the call replaces the whole `progress.json` of the run folder. Exit 0 prints `lines` and `watch`, which the turn keeps.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --launched "<n>,<n>" --repo "<root>"`

A launch that holds no issue runs no `progress` line and starts no watcher, because step 5 launches no `build` for it. A failed line prints the skipped line in place of the lines and starts no watcher, and the `build` launch follows as it would have.

When `watch` of the result is true, the same turn starts the line of `## Watcher` after the `build` launch. `watch` is true when at least 2 launched issues are left and the run branch is not an `issue/` branch, with or without waves, because the end of `build` reports the last one. With `watch` false or absent no watcher starts, and a `solve-issue` run has no `lines` and a false `watch`, because `progress` returns neither for an `issue/` run branch.

The last message of that turn holds, after the last tool call of the turn, the 🔴 lines the turn printed, each as step 5 printed it, then each entry of `lines` of the result as it is, one to a line, and no other text, because text before a tool call is not the last message.

## Watcher

The watcher reports finished issues while `build` runs. It is a separate background command, so the `build` launch keeps its fields and values and the build starts, orders and finishes issues as it does without it:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --wait --repo "<root>"`

The turn that starts it does so as a background Bash command with `run_in_background: true` and `timeout: 7200000`, as step 9 starts `gate.js`, and keeps the task id it is given for TaskStop. At its end notice the run reads its one JSON line, as for a gate, and never starts a second watcher while one runs. After compaction the run waits for the end notice of the watcher it started.

- A `board` result starts the next watcher with the line above when its `watch` is true and then prints its `lines` as the last message of that turn, and prints them with no new watcher when `watch` is false.
- A watcher that ends with `idle` is started again with the same line and prints nothing, because an unattended session stops a background command at 2 hours, and one that ends with `ended` starts none and prints nothing, because the run branch is checked out from step 8.
- A `progress` line that exits other than 0, a `--wait` `stop` included, prints `Summary skipped: <reason>` with `<reason>` the `stop`, `error` or stderr text folded to one line, and starts no further watcher.
- When `build` returns, an `error` and a `build` that does not run included, the run stops the watcher with TaskStop, and a watcher the run can no longer name ends by the `ended` rule, and an end notice that arrives after `build` returned starts no watcher and prints nothing, because step 9 prints the board.

A mid-build check runs the unit and preflight commands beside the build, so a broken one shows before the milestone end. A `board` result also carries `check`, which is true when a check is due, and the check is the line below:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/gate.js" --run "<run branch>" --check --repo "<root>"`

- A `board` result whose `check` is true starts it as a background Bash command with `run_in_background: true` and `timeout: 7200000`, whether its `watch` is true or false, and keeps the task id it is given for TaskStop. The timeout is needed because an unattended session otherwise stops a background command after 30 minutes, and `gate.js` gives the two commands of a check that long after it has made their worktree.
- The check starts in the turn of that `board` result, after the next watcher when one starts and before the `lines`, so the `lines` stay the last message of the turn and the `build` launch is never held.
- A `board` result whose `check` is false, an `idle` result and an `ended` result start no check, and a `solve-issue` run, which starts no watcher, starts none.
- One check or check fix runs at a time, and a `check` that is true while either runs starts nothing.
- At the end notice of a check the run reads its one JSON line, as for a gate. Exit 0 with no gate of `status` `timeout` prints nothing.
- Exit 1 launches `fix` once with `mode` `check`, printing nothing, with one list entry for each gate of the printed JSON with `status` `fail`: `{id: "check-<name>", source: "gate", severity: "important", where: <command>, text: "The <name> command failed during the build, log <log>", mustFix: true}`, where `<name>`, `<command>` and `<log>` are those of the gate.
- That launch passes `run`, `runFolder`, `runner`, `engine`, `rules` and `config` as the `fix` launch table of `SKILL.md` says, `list` as above, `issues` as the `<run folder>/issue-<n>.md` paths of the `issues` of the printed JSON, `destinations` `[]` because a check runs no device test, `round` 1, and no `range` or `redesign` because no review verifies a check fix.
- The run calls no `fold --fix`, `finish.js update` or `git switch` for a check fix, does not rerun the check after it and launches no second fix for the same check, so a check fix spends none of the 3 fix rounds of the milestone end.

A check and its fix gate nothing, so each case below that prints the skipped line prints one line with no red marker and the run goes on, because the final gate runs the same commands:

`Mid-build check skipped: <reason>`

- A check that exits other than 0 or 1, a check that does not start, and a check `fix` that returns `{error}` or does not run print that line in place of any red line, with `<reason>` the `stop`, `error` or stderr text folded to one line.
- A check `fix` whose `ran` is false prints that line with `<reason>` `the fix did not land`.
- A check whose printed JSON holds a gate with `status` `timeout` prints that line once with `<reason>` `timed out: <names>`, the names of those gates joined by `, `, and on exit 1 the fix still launches for the gates with `status` `fail` alone.
- When `build` returns, an `error` and a `build` that does not run included, a running check is stopped with TaskStop, a watcher end notice that arrives afterwards starts no check, and an end notice of a check that arrives after `build` returned launches no fix and prints nothing.
- A running check fix is waited for before step 8, and before step 16 on a run that ends before step 8, because its fold is refused once the run branch is checked out and step 16 releases the run lock.
- After compaction the run waits for the end notice of the check or check fix it started and starts no second one.

## Review turn

The line below runs in the turn of item 3 of step 9 with `<k>` 1, before the gate line and the `review` launch:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --repo "<root>"`

The last message of that turn holds, after its last tool call, the 🔴 lines that step 7 printed for the entries of `parked` and `failed` of `build`, then each entry of `lines`, then `Next: review and checks`, because `build` reports parked and failed issues only when it returns. A run that entered at step 8 ran no step 7 and has no such line.

`Next: review and checks`

A failed `progress` line in that turn, a missing `progress.json` of a run that entered at step 8 included, prints `Summary skipped: <reason>` in place of the lines, and `Next: review and checks` still follows it.

## Final board

Steps 15, 16 and 17 of `SKILL.md` each read this file with the Read tool before their `progress` line, because an entry at step 15 runs no earlier step and a file read before compaction is lost with it. The save line below writes the done issues and the notes of the run to `progress.json`, and the board line reads them back after the run branch is gone, because the merge of step 14 and the close-out on an empty range at step 15 delete the run branch and a run that stops earlier reaches only step 16. `ship` saves the board before `merge`, so step 14 runs no `progress` line. `<k>` is the number of a coherence finding and `<n>` the number of an issue:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --final --repo "<root>"`

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --final --filed "<k>:<n>,<k>:<n>" --shipped "<n>,<n>" --repo "<root>"`

- The save line prints nothing of its result, because `progress` saves the done issues and the notes to `progress.json` on each call and the board line reads them back after the run branch is gone.
- The board line runs at step 17 before the PushNotification, and its `lines` open the final board right after the `Run:` line, as the `Run:` bullet of `SKILL.md` says.
- Each `filed: <k>:<n>` entry of the task item of step 15 goes into one `--filed` value joined by commas, with `<k>` the number of the finding as `close-out.md` counts it from 1 and `<n>` the number of the issue it filed. A finding that close-out skips because its title exists prints no number and is not passed, and a run that filed none leaves `--filed` out.
- A run that entered at step 15 passes the shipped issues of close-out as `--shipped "<n>,<n>"` on the save line of step 16 and on the board line, so the sections hold what GitHub shows when no `progress.json` was saved, because the save line of step 16 writes `progress.json` before the board line reads it and a saved `progress.json` wins over `--shipped`. A run that entered earlier leaves `--shipped` out, because its `progress.json` holds them.
- With no run branch from `state`, no `progress` line runs and the board prints `Summary skipped: no run branch`, as `run-end.md` does for the cost record.
- The failure rule above holds for each `progress` line of steps 15 to 17, a save line included: a failure to make one prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on, because the end rule would show a failed command as a red line. A failed board line prints that line in place of `lines`, and a run folder of an earlier driver version, which holds no `milestone-issues.json`, makes a `--final` call exit 1, so its board prints the skipped line and the per-issue line for every issue, which is the discovery path for an existing run.
- The summary is skipped when no board line ran or the board line failed, and the per-issue line then stays for every issue, shipped ones included, because no wave line shows them. A failed save line alone skips nothing more, because the board line reads what earlier calls saved.
- No summary line starts with 🔴, because that marker means a person must act, and the `lines` print as returned because `progress` strips a leading 🔴 before it returns them.
