# Run end

Step 16 of `solve-milestone` and `solve-issue`, after `clean` printed its line. It labels each open issue whose work exists and is not merged `in progress`, because nothing else on GitHub marks an issue whose commits sit on the run branch or in the last commit of a failed `build`, so it looks untouched. The main session makes every call here, because a script writes nothing to GitHub. The label is no park label, so a labeled issue builds on the next run. Step 7 of `close-out.md` removes it when the issue ships, and no step here does.

Values: `<n>` is an issue number and matches `^[1-9][0-9]*$`, and a value that does not match runs no command. `<error>` is the first line of the error of the call.

The issues are the numbers in `unmerged` of the `clean` line or in the `unmerged work:` text of the task item of step 7, each issue once. A `clean` that failed printed no `unmerged`, so the task item alone names them. With `unmerged` equal to `[]` and no `unmerged work:` text, this file makes no `gh` call and prints nothing.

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
