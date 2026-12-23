# Run options

`## Values` of `solve-milestone`, which `solve-issue` follows, reads this file when a word of the typed text starts with `--`. Any agent or person may set an option. `--until pr` stops the run at its open pull request. `--keep-open` leaves the milestone open, and its rules stand in step 8 of `close-out.md` and step 4 of `trello.md`, where it acts. `--light` runs one issue with no triage, code review or end-to-end test suite, and its rules stand in `## Light path`. The Read tool substitutes no plugin-root variable, so a path this file writes with it is the same path under `${CLAUDE_PLUGIN_ROOT}`.

## Arguments

- The argument, `<number or exact title>` or `<n>`, is the text before the first word that starts with `--`, so a title that holds such a word is run by its number.
- The options are the words from there on, in any order: `--until` followed by `pr`, `--keep-open`, which only `solve-milestone` takes, and `--light`, which only `solve-issue` takes and which has no value.
- The usage line of the skill's `## Red lines` answers any other word there, `--until=pr` included, an option given twice, `--until` with no value or a value other than `pr`, `--keep-open` on `solve-issue`, `--light` on `solve-milestone`, and options with no argument before them. It ends the run before step 1, with no run lock.
- The argument is then checked by the rules of `## Values` of the skill, and the epic lookup and the title reads take it without its options.

## Epic parents

`solve-issue` with an option on an issue labeled `md-epic` prints the line below, as the generic red line of `solve-milestone`, and ends with no lock, drive, label or comment, because an epic builds each milestone on the merge of the one before.

`🔴 #<n> is labeled md-epic, so it takes no option.`

## The options line

Step 1 of `solve-milestone` holds the options line of a start with no option. With an option set, do these two in place of it, for the same `step` values and at the same point of the run:

1. Write `<run folder>/options-reason.txt` with the Write tool, after a Read of it when it exists: one line that says why the option was set, or `Typed on the command, with no reason given.` when the session knows no reason. The reason goes in a file, so none of its text is typed into a command line.
2. Run the line below with only the flags that were typed.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" options --run "<run branch>" --until pr --keep-open --light --reason-file "<run folder>/options-reason.txt" --repo "<root>"`

A non-zero exit is one red line, and the run ends by the end rule, because a run with no recorded options could merge against the request.

## Stop at the pull request

Step 14 of `solve-milestone` follows this section in place of its merge line when `until` of `<run folder>/options.json` is `pr`. The pull request stays open, and the run merges nothing, closes nothing and runs no close-out.

1. Mark every task item from the merge to step 16 as skipped, which are those of steps 14 and 15.
2. Write `stopped at pull request #<pr>, as asked` into the task item of step 14, with `<pr>` the `pr` of the `ship` result, because a value held only in context is lost at compaction. The `Run:` line of the final board takes it as its outcome.
3. Go on at step 16, and step 17 follows it.

An empty range and a `ci` result that is not green never reach the merge line, so they are handled as without the option. A later run without `--until pr` records `until` `merge`, enters at step 10 and merges, because each start records its own options.

## Light path

`solve-issue` takes this path when `light` of `<run folder>/options.json` is `true`. The run reads that value with the Read tool before step 3 and before each pass of step 9, and again after compaction, because a value held only in context is lost there. With `light` false, or with no `options.json`, it follows the 17 steps as they are. The path is for work that an agent or person judged small, so the run checks neither the size of the diff nor what it touches and never moves itself to the full path.

- Steps 3 and 4 run only the read-config line of step 3 of `solve-milestone`, the `domainSkills` expansion and the `.project/**/*.md` Glob of the Profile step of `${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md`, and the brief line of step 3, once. The run launches no `triage-issues`, runs no process audit, posts no Triage or Resolved comment and calls no `milestone-feeder:remediate`. The Glob still runs because `build` refuses a `config` with no `projectPaths`.
- Of that brief, keep `issues`, `folded`, `edges` and `outside` and ignore `changed`, because this call records the text that step 5 compares with. A `folded` of `[]` still writes `folded: none` into the step 1 task item, and a brief with no open issue ends the run with the line `Nothing to triage: <target> has no open issue.`
- At step 5 an issue that neither `folded` nor `outside` lists counts as clean, for the label removal and for the launch. So an issue whose labels hold `needs decision`, `needs design` or `blocked`, and that no rule here parks or holds, is built, and each of those labels comes off as on a full run.
- An issue that `outside` lists parks with the question `Opened by <login>, who has no write access. Build it as written?`, the default `it stays parked until an account with write access edits it or comments` and the source `triage`, with `<login>` that of its `outside` entry.
- An issue that waits on a dependency that is not closed, or that step 5 finds in `changed`, is held with the notice of a full run.
- An issue that `folded` lists is built already, so no build starts, steps 6 and 7 are marked skipped and the run goes on at step 8.
- `build` gets the issue with `dependsOn` `[]` and its own labels, with no `risk:` label added, because no triage row holds either.
- A question from the implementer that `build` returns in `parked` parks the issue, and step 7 raises it with its question and default. No triage or remediation follows, because no triage answered it before.
- Each pass through step 9 runs `gate.js` and launches no `review`: the first, an entry at step 8 or 10, a `ship` result with `next` `step9` and the return of item 9 to item 1. `gate.js` reads `light` itself and gives `e2e` the status `n/a`, so `unitTestCmd`, `preflightCmd` and the destination tests run as on a full run. After the gate ends, or right after the range line on an empty range, the line below takes the place of item 4, the `finish.js write` line of round 1. It writes the `finish.json` with no finding that `ready` requires.

`node "${CLAUDE_PLUGIN_ROOT}/scripts/finish.js" light --run "<run branch>" --repo "<root>"`

- A `finish.js light` call that exits non-zero prints one red line holding its text, and the run ends with nothing pushed.
- `finish.js light` stops while the earlier `finish.json` holds an open must-fix finding or a `decision` finding, because a light run has no review to find it again. Such an issue is run again without `--light`.
- A later start of this run without `--light` removes `finish.json` and `gates.json` in its options line, because neither holds a review or an end-to-end run. So an entry at 10 reads no `<round>`, `ship` returns `step9`, and step 9 reviews and gates the change in full before it merges.
- Items 5 to 9 of step 9 stand, so a failed gate, a merge conflict and a red `ci` go through the fix loop of a full run, with the verify review of `fix` and the same bound and halt line.
- Steps 8 and 10 to 17 stand, so push, pull request, CI wait, merge and close-out are those of a full run. The pull request body and the final board show the notice `Light run: <reason>. No triage, code review or full test suite ran.`, because `finish.js light` writes it into the notices of `finish.json`.
