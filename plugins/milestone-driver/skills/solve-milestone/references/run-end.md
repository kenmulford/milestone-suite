# Run end

Step 16 of `solve-milestone` and `solve-issue`, after `clean` printed its line. It has two parts, the labels and then the cost record. The labels part labels each open issue whose work exists and is not merged `in progress`, because nothing else on GitHub marks an issue whose commits sit on the run branch or in the last commit of a failed `build`, so it looks untouched. The main session makes every call here, because a script writes nothing to GitHub. The label is no park label, so a labeled issue builds on the next run. Step 7 of `close-out.md` removes it when the issue ships, and no step here does.

Values: `<n>` is an issue number and matches `^[1-9][0-9]*$`, and a value that does not match runs no command. `<error>` is the first line of the error of the call.

The issues are the numbers in `unmerged` of the `clean` line or in the `unmerged work:` text of the task item of step 7, each issue once. A `clean` that failed printed no `unmerged`, so the task item alone names them. With `unmerged` equal to `[]` and no `unmerged work:` text, the labels make no `gh` call and print nothing, and the cost record below still runs.

Read each issue once:

`gh issue view "<n>" --json state,labels --jq '{state, labels: [.labels[].name]}'`

A `CLOSED` issue is skipped, because a squash-merged issue's commits stay in the range and the close-out closed it. An `OPEN` issue that already has the label gets no list, create or edit call. An issue that the view line reports `OPEN` with no label equal to `in progress` ignoring case gets the add line below.

Only when an issue needs the label, read the labels once:

`gh label list --limit 1000 --json name`

When no name equals `in progress` ignoring case, create it once, with a plain create and no edit, because a label is never edited:

`gh label create "in progress" --color "1D76DB" --description "Branch open with partial or parked work; not yet done"`

A repo that kept the 1.x label gets no `gh label create` call, because its name matches ignoring case. Then, for each issue that needs it:

`gh issue edit "<n>" --add-label "in progress"`

A failed view, list, create or edit call prints `Label skipped: #<n> in progress: <error>` for the issue the call was for, and the run goes on to the rest of step 16 and step 17, because a label gates nothing. A failed list or create call is that line for each issue that needs the label, because the add needs the label to exist.

## Cost record

It prices this session's transcripts from the start of the run, and a run with no issue to label still has a cost. It runs after the `clean` line of step 16 and after the label calls above. `<root>` is the root of the run, `<run branch>` is the `runBranch` that `state` printed and `<since>` is the value after `since:` in the text of the step 1 task item, because a value held only in context is lost at compaction.

With no run branch from `state`, run no `cost.js` line and print `Cost record skipped: no run branch`. With no `since` in the step 1 task item, which is the case for a run that began under an earlier driver version, run no `cost.js` line and print `Cost record skipped: no start time`. Otherwise run:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/cost.js" --repo "<root>" --run "<run branch>" --since "<since>"`

Append `--shipped "<shipped>"` after `--since "<since>"` only when the text of the step 1 task item holds `folded: none` and `<shipped>` matches `^[1-9][0-9]*$`, because a run that began with no folded issue holds the whole time of its issues, which the estimate divides by the count. `<shipped>` is the count of the issues that step 1 of `close-out.md` lists as shipped, each once and without an issue it lists as outside this run, because `<n>` above is an issue number and not a count. A run that shipped nothing, ended before the close-out, or whose close-out listed no shipped issue appends no `--shipped`, so its record has no `shipped` key and the estimate never sees it. A run whose first `brief` of step 3 listed a folded issue wrote no `folded: none`, and neither did a run that entered at step 8, 10 or 15, which ran no step 3, or one that began under an earlier driver version, so each appends no `--shipped`, because it holds only part of the time.

An exit 0 prints `ok`, `file`, `totalUsd`, `mainUsd` and `unpriced`. Print exactly one of the two `Cost:` lines below, with `<totalUsd>` and `<mainUsd>` at two decimals and `<file>` the `file` that was printed. `<asOf>` is `asOf` of `${CLAUDE_PLUGIN_ROOT}/contracts/prices.json`, which the Read tool reads at the same path under the plugin root, because it substitutes no plugin-root variable. `unpriced` alone chooses the line and `totalUsd` never does, because a total of `$0.00` is complete when no message was counted and partial when no counted message has a price.

Print the line below only when `unpriced` is empty:

`Cost: $<totalUsd> at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`

Print the line below only when `unpriced` is not empty, because its total leaves a message out and would otherwise read as complete:

`Cost: $<totalUsd> (partial) at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`

Print the line below only when `unpriced` is not empty, with `<models>` the names joined by `, `, after the partial cost line, because it names what is missing:

`Unpriced: <models>`

An exit other than 0 prints `Cost record skipped: <line>`, where `<line>` is its `stop`, `error` or stderr text folded to one line, and the run goes on to step 17, because the record gates nothing.
