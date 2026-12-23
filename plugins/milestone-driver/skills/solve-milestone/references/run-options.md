# Run options

`## Values` of `solve-milestone`, which `solve-issue` follows, reads this file when a word of the typed text starts with `--`. Any agent or person may set an option. `--until pr` stops the run at its open pull request. `--keep-open` leaves the milestone open, and its rules stand in step 8 of `close-out.md` and step 4 of `trello.md`, where it acts. The Read tool substitutes no plugin-root variable, so a path this file writes with it is the same path under `${CLAUDE_PLUGIN_ROOT}`.

## Arguments

- The argument, `<number or exact title>` or `<n>`, is the text before the first word that starts with `--`, so a title that holds such a word is run by its number.
- The options are the words from there on, in any order: `--until` followed by `pr`, and, on `solve-milestone` only, `--keep-open`.
- The usage line of the skill's `## Red lines` answers any other word there, `--until=pr` included, an option given twice, `--until` with no value or a value other than `pr`, `--keep-open` on `solve-issue`, and options with no argument before them. It ends the run before step 1, with no run lock.
- The argument is then checked by the rules of `## Values` of the skill, and the epic lookup and the title reads take it without its options.

## Epic parents

`solve-issue` with an option on an issue labeled `md-epic` prints the line below, as the generic red line of `solve-milestone`, and ends with no lock, drive, label or comment, because an epic builds each milestone on the merge of the one before.

`🔴 #<n> is labeled md-epic, so it takes no option.`

## The options line

Step 1 of `solve-milestone` holds the options line of a start with no option. With an option set, do these two in place of it, for the same `step` values and at the same point of the run:

1. Write `<run folder>/options-reason.txt` with the Write tool, after a Read of it when it exists: one line that says why the option was set, or `Typed on the command, with no reason given.` when the session knows no reason. The reason goes in a file, so none of its text is typed into a command line.
2. Run the line below with only the flags that were typed.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" options --run "<run branch>" --until pr --keep-open --reason-file "<run folder>/options-reason.txt" --repo "<root>"`

A non-zero exit is one red line, and the run ends by the end rule, because a run with no recorded options could merge against the request.

## Stop at the pull request

Step 14 of `solve-milestone` follows this section in place of its merge line when `until` of `<run folder>/options.json` is `pr`. The pull request stays open, and the run merges nothing, closes nothing and runs no close-out.

1. Mark every task item from the merge to step 16 as skipped, which are those of steps 14 and 15.
2. Write `stopped at pull request #<pr>, as asked` into the task item of step 14, with `<pr>` the `pr` of the `ship` result, because a value held only in context is lost at compaction. The `Run:` line of the final board takes it as its outcome.
3. Go on at step 16, and step 17 follows it.

An empty range and a `ci` result that is not green never reach the merge line, so they are handled as without the option. A later run without `--until pr` records `until` `merge`, enters at step 10 and merges, because each start records its own options.
