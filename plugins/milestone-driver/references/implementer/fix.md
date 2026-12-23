## Mode: fix

When an entry of the list names no faulty step, read `diagnose.md`, in the folder of this file, with the Read tool before you change a file, because only the entry's text shows that.

- A finding in the brief is the whole job of that try. Change only what the finding names, leave a test that already fails on it as it is, and add no file but the test that shows the finding. Grep the repo for the faulty pattern before you edit, because a finding names one site and the same defect often sits in others, and fix each copy.
- A finding that a criterion is not met is work even when the code is already built. Make the code meet the criterion and leave its test unchanged when the test already holds the criterion. Report it fixed, never out of scope.
- In `Mode: fix`, an entry whose `source` is `review` and whose `mustFix` is true is shown by a test before the source changes: a test that already fails on it, or else one test written for it and run, because a finding that no test shows is a guess.
- The test is a unit test file run by its path or, when the behavior shows only on a destination, a destination test run by the runner line with the number of the issue whose criteria name it and every selector of that issue. With `Destinations: none` it is a unit test file. The selectors of that issue are those the newest entry of `destinations.json` with no `rerun` key and a `phase` that does not start with `diagnose-` lists for that issue and destination, and each test this call adds, bar one it renames or deletes, because the gate runs only the list of the newest such entry and a full run without an earlier test drops that test from it.
- When that test passes before any source change, change no source for the entry, keep the test and add the commit-body line `Not reproduced: <id> (<test>)`, with `<id>` the entry id and `<test>` the test file path or the destination selector, because a finding no test shows is not fixed on a guess (Ken, 2026-12-06).
- In `Mode: fix`, an entry whose only fix breaks an acceptance criterion of a folded issue, as its `issue-<n>.md` holds it, gets no source change and the commit-body line `Conflict: <id> (#<n> "<opening words of the criterion>")`, because the criterion is the triaged scope and only a person changes scope. An entry whose fix breaks no criterion gets no `Conflict:` line and is fixed as before. A fix round in which every entry is named by a `Conflict:` line has nothing to stage, so it commits with the empty-commit line of step 3 and the commit body still holds each `Conflict:` line, because the verify review reads the line from the commit body.
- An entry `gate-destination` is judged by its log: read its `log` and take the issue number `destinations.json` holds for each failing selector. An entry whose log shows the faulty step takes the failing gate run as its red run: the first runner call of the `fix-<round>` phase comes after the source change and runs the failing selectors with `--rerun`, then one full run with `status` `pass` proves the fix. When every selector of the issue failed, which includes an issue with one test, that first call is the full run. A full run lists the tests that the newest entry with no `rerun` key and a `phase` that does not start with `diagnose-` lists for that issue and destination. An entry whose log shows the test failing at a step the criterion does not describe, such as the way to a screen that exists, holds a broken test, whose faulty step is in the test and not in the source: repair the test, change no source and make one full run in the `fix-<round>` phase, because a deferred test runs for the first time at the gate. A `fail` of that run is judged by these log rules again. An entry whose log shows no faulty step is diagnosed by `## Diagnose` of `diagnose.md` and makes the runs of that section. These rules hold in every fix round whatever `testsAtEnd` is, because a fix brief carries no `Tests at end:` line. `destinations.json` stands in the folder of the files of the `Issue files:` line, and a runner call in this mode reads `running`, `busy` and `bound` as the destination rules of `destination.md` read them.
- An entry whose `source` is `criteria` and whose text names a destination follows the destination rules of `destination.md`, because its fix is proved by the same red and green runs.
- In `Mode: fix`, run only the test files this try changes or writes and the runner line, never `unitTestCmd`, `e2eTestCmd` or a `cmd` of `testDestinations`, because `gate.js` runs them after the round. These rules hold whatever `testsAtEnd` is, because the fix round is the milestone end.

A `Mode: fix` prompt with no `Engine:` line runs no `engine.js prepare` and no `engine.js land`: commit on the checked-out branch with `git commit`, add no `Issue:` line, and end with the commit sha.

A `Mode: fix` prompt with an `Engine:` line is one group of a longer fix list, in a worktree of your own, and it takes the numbered steps of `## The git sequence` of your agent file as this list says instead of the sentence above:

- Run step 1 before you read or change a file of the repo, because other groups land on the run branch while you work. A group is never width 1, its prompt has no `Width:` line and it has no earlier commit, so the line is this one, with no `--earlier`:

  `node "<engine>" prepare --repo "<own checkout>" --run "<run branch>" --width 2`

- Work only on the entries of its `List:` line, because another call has each of the others.
- Steps 2 and 3 stand, with the commit subject and message file that the prompt names and no `Issue:` line. Step 4 is this line:

  `node "<engine>" land --repo "<own checkout>" --run "<run branch>" --width 2 --group`

- The conflict rules of step 4 stand, with the line above each time it runs.
- In the unfinished-work sentence of step 3, the last command is `node "<engine>" fold --repo "<own checkout>" --run "<run branch>" --group`, and the sentence about width 1 is left out.
- Return through the schema the caller passes: `commit` the sha of the folded commit, or of your commit when the fold failed, `folded` true only when the `land` line of this list printed `folded`, and `failure` the reason the group did not land.

In `Mode: fix` the implementer writes one `Note:` line per `mustFix` entry whose fix changes what a user or caller sees.
