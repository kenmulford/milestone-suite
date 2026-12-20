# Progress

Step 5, step 6 and step 9 of `solve-milestone` and `solve-issue` read this file. It holds the board and the watcher that show how far a run is while `build` works, and its rules stand here because `SKILL.md` stays under 500 lines. A summary gates nothing, so a failed `progress` line prints the skipped line below and the run goes on, with no red marker, because that marker means a person must act and a summary asks for nothing:

`Summary skipped: <reason>`

Values: `<run branch>` and `<root>` are those of the run, `<n>` is an issue number that matches `^[1-9][0-9]*$`, and a value that does not match runs no command. `<reason>` is the `stop`, `error` or stderr text of the failed line, folded to one line by the End and stop rules of `SKILL.md`, because a line break could start another line. The session writes no text of its own: the only lines it prints are the red lines of the turn, the `lines` of a `progress` result as they are, the skipped line and the next line of `## Review turn`.

## Launch

The line below runs once, in the turn that launches `build`, after the brief line and the Trello start section of step 5 and before the `build` launch. `<n>,<n>` is the `number` of each issue of that launch joined by commas, because the call replaces the whole `progress.json` of the run folder. Exit 0 prints `lines` and `watch`, which the turn keeps.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --launched "<n>,<n>" --repo "<root>"`

A launch that holds no issue runs no `progress` line and starts no watcher, because step 5 launches no `build` for it. A failed line prints the skipped line in place of the lines and starts no watcher, and the `build` launch follows as it would have.

When `watch` of the result is true, the same turn starts the line of `## Watcher` after the `build` launch. With `watch` false or absent no watcher starts, because a milestone with one wave has none, and a `solve-issue` run has no `lines` and a false `watch`, because `progress` returns neither for an `issue/` run branch.

The last message of that turn holds, after the last tool call of the turn, the 🔴 lines the turn printed, each as step 5 printed it, then each entry of `lines` of the result as it is, one to a line, and no other text, because text before a tool call is not the last message.

## Watcher

The watcher reports each finished wave while `build` runs. It is a separate background command, so the `build` launch keeps its fields and values and the build starts, orders and finishes issues as it does without it:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --wait --repo "<root>"`

The turn that starts it does so as a background Bash command with `run_in_background: true` and `timeout: 7200000`, as step 9 starts `gate.js`, and keeps the task id it is given for TaskStop. At its end notice the run reads its one JSON line, as for a gate, and never starts a second watcher while one runs. After compaction the run waits for the end notice of the watcher it started.

- A `wave` result starts the next watcher with the line above when its `watch` is true and then prints its `lines` as the last message of that turn, and prints them with no new watcher when `watch` is false.
- A watcher that ends with `idle` is started again with the same line and prints nothing, because an unattended session stops a background command at 2 hours, and one that ends with `ended` starts none and prints nothing, because the run branch is checked out from step 8.
- A `progress` line that exits other than 0, a `--wait` `stop` included, prints `Summary skipped: <reason>` with `<reason>` the `stop`, `error` or stderr text folded to one line, and starts no further watcher.
- When `build` returns, an `error` and a `build` that does not run included, the run stops the watcher with TaskStop, and a watcher the run can no longer name ends by the `ended` rule, and an end notice that arrives after `build` returned starts no watcher and prints nothing, because step 9 prints the board.

## Review turn

The line below runs in the turn of item 3 of step 9 with `<k>` 1, before the gate line and the `review` launch:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" progress --run "<run branch>" --repo "<root>"`

The last message of that turn holds, after its last tool call, the 🔴 lines that step 7 printed for the entries of `parked` and `failed` of `build`, then each entry of `lines`, then `Next: review and checks`, because `build` reports parked and failed issues only when it returns. A run that entered at step 8 ran no step 7 and has no such line.

`Next: review and checks`

A failed `progress` line in that turn, a missing `progress.json` of a run that entered at step 8 included, prints `Summary skipped: <reason>` in place of the lines, and `Next: review and checks` still follows it.
