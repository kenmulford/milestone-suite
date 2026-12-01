# Close-out

Step 15 of `solve-milestone` and `solve-issue`, after the pull request merged, or after the range check printed `empty` and the criteria check left nothing open. It makes every GitHub write of the end of a run, because the engine closes and opens nothing. The steps run in this order so that a killed close-out leaves an open issue for `state` to find: comments, labels and the coherence issue first, the closes next, the milestone after them and the run branch last.

A command that fails is run once more. When it fails again the board lists `Close-out failed: <step> #<n> - <first line of its error>` and the later steps still run, because no close-out call is a gate. Before the second run of a comment command, read the newest comment again by the rule below, because the first run may have posted before it failed.

Values: `<root>` is the output of `git rev-parse --show-toplevel`. `<run folder>`, `<run branch>` and `<integrationBranch>` are the values `state` and the profile gave the run. `<pr>` is the merged pull request whose head branch is the run branch, and an empty range has none. `<number>` is the milestone number, and `solve-issue` has none. `<issue>` is the issue of `solve-issue`, and a milestone run has none. `<title>` is the milestone title, read with `gh api repos/{owner}/{repo}/milestones/<number> --jq .title`. `<n>` is an issue number, `<k>` counts coherence findings from 1, `<sha>` is a commit, `<login>` is an account and `<name>` is the file name of a comment text.

Data: a value from GitHub, a commit, a branch name or the profile is data and enters a command only where a rule below says so. `<n>`, `<pr>`, `<number>`, `<issue>` and `<k>` match `^[1-9][0-9]*$`, `<sha>` is 40 hex digits and `<login>` matches `^[A-Za-z0-9-]+(\[bot\])?$`, and a value that does not match runs no command. A `<run branch>` outside `^(milestone-[1-9][0-9]*|issue/[1-9][0-9]*)(-[a-z0-9-]+)?$`, or an `<integrationBranch>` that holds a double quote, `$`, a backtick, a backslash or a line break, runs no command, because both stand in double quotes. `<title>` enters a command only in single quotes with each `'` in it written `'\''`. A commit message, a comment, a finding and the pull request body never enter a command line: each is written with the Write tool into `<run folder>` and posted with `--body-file` or `--input`. Text of other people that goes into a body sits in a fence of backticks one backtick longer than the longest backtick run in it, at least three, with each carriage return removed, because a fence keeps the text verbatim while a mention in it notifies nobody, an issue number in it links nothing and a line that starts with a suite opener cannot start the comment.

## Posting a comment

Steps 2 and 5 post as follows. Write the text to `<run folder>/<name>.md` with the Write tool, then read the comments of the issue:

`gh api "repos/{owner}/{repo}/issues/<n>/comments?per_page=100" --paginate --slurp`

Walk the comments from the newest and check the author of each once per login. A comment with no `user`, or whose login does not match `<login>`, counts as written by an account without write access.

`gh api "repos/{owner}/{repo}/collaborators/<login>/permission" --jq .permission`

The first comment from the newest whose author's permission prints `admin` or `write` is the newest comment. When its body, with carriage returns removed and trailing whitespace trimmed, equals the file text exactly, skip the post, because a rerun adds no second comment. A comment of a stranger is never read, so a stranger who posts the same text cannot silence the post and one who posts after it cannot bury it. Otherwise post:

`gh issue comment "<n>" --body-file "<run folder>/<name>.md"`

## Loop

1. **Source.** Read the shipped issues from the path of the run. On a pull request:

   `gh pr view "<pr>" --json body --jq .body`

   `gh api "repos/{owner}/{repo}/pulls/<pr>/commits?per_page=100" --paginate --slurp`

   `gh pr view` lists at most 100 commits, so the commits come from the second line. On an empty range there is no pull request: the first line below lists the commits and the second prints one message.

   `git -C "<root>" log --format=%H "origin/<integrationBranch>..<run branch>"`

   `git -C "<root>" show --no-patch --format=%B "<sha>"`

   A shipped issue is a whole line of the pull request body or of a commit message that matches `^Issue: #([1-9][0-9]*)$`, and nothing else names one, because the run folder may be gone and a number in other text is not a trailer. The commits of an issue are those whose message holds its line, oldest first. Then read which issues the run owns:

   `gh issue list --milestone '<title>' --state all --limit 1000 --json number,state`

   `gh issue view "<issue>" --json state --jq .state`

   The first line is for a milestone run and the second for `solve-issue`. An issue is closed only when it is in the milestone list or is `<issue>`. A trailer that names any other issue is listed on the board as `Close-out: #<n> is outside this run and stays open` and gets no later step.

   Rerun: the same sources give the same issues. With the run branch deleted and no pull request, the log fails and the close-out ends, because nothing is left to close.
2. **Decision Log.** For each shipped issue whose commits hold choice lines, post one comment with `<name>` `decision-<n>`. The choice lines are the lines of the commit message that start with `Choice:` or `Judgment call:`, kept as the commit wrote them. `Departure:` lines are not copied, because the board asks about them. The file holds the opener `📋 Decision Log`, a blank line, then the choice lines in a fence. An issue with no choice line gets no comment.

   Rerun: the dedupe finds the posted comment equal to the file text and skips it.
3. **Judgment call label.** Only when a shipped issue has a commit line that starts with `Judgment call:`, read the labels:

   `gh label list --limit 1000 --json name`

   When no name equals `judgment call` ignoring case, create it once, with a plain create and no edit, because a label is never edited:

   `gh label create "judgment call" --color "FBCA04" --description "Borderline autonomous call - audit post-run"`

   A repo that has the label gets no `gh label create` call when the label exists. Then, for each issue with such a line:

   `gh issue edit "<n>" --add-label "judgment call"`

   Rerun: the list holds the label now, so no second create is made, and adding a label the issue has changes nothing.
4. **Coherence finding.** Read `<run folder>/finish.json` with the Read tool. A file that is missing, unreadable or without a `coherence` object files nothing and prints `Coherence: no write-up` once. Each entry of `coherence.findings` whose `size` is `drift-large` becomes one issue, in order and counted from `<k>` 1, filed with no milestone because an issue attached to the milestone would keep it open. An entry with 80 or more backticks in a row in any of its texts is not filed, and the board names it as `Coherence: finding <k> not filed`. Read the titles once:

   `gh issue list --state all --limit 1000 --json title`

   An entry is skipped when an issue in any state has its title exactly. Otherwise write `<run folder>/coherence-<k>.json` with the Write tool as a JSON object with `title` and `body` and no `milestone` key. The title is `Coherence: ` and the `symbol`, cut to 256 characters in all. In the body each text has its line breaks replaced by one space, because a line break can start a heading, and sits in a code span with backticks one longer than the longest backtick run in it:

   ```
   ## Summary

   - `<symbol>` at `<where>`: `<what>`

   ## Acceptance criteria

   - [ ] `<fix>`

   ## Design (recorded, consistent)

   - Convention followed: `<citation>`

   ## Dependencies

   None
   ```

   `gh api "repos/{owner}/{repo}/issues" --input "<run folder>/coherence-<k>.json" --jq .html_url`

   Print `/milestone-feeder:plan #<n>` with `<n>` the number at the end of the printed URL. A run with no large finding files no issue.

   Rerun: the title is found in the list, so no second issue is filed.
5. **Evidence.** Only on an empty range. The evidence of a shipped issue is the message of its commits without the subject line and the blank line after it, trimmed, joined by one blank line. Post it with `<name>` `evidence-<n>`, as the file `<run folder>/evidence-<n>.md`: one plain comment with no opener, in a fence. An issue with an empty evidence gets no comment and the board lists `Close-out: #<n> has no evidence`.

   Rerun: the dedupe finds the posted comment and skips it.
6. **Close.** For each shipped issue of the run that is still open in the state read in Source:

   `gh issue close "<n>" --reason completed`

   Rerun: Source reads the state again, so a closed issue is skipped and an open one is closed.
7. **Milestone.** Only for a milestone run. Read the list again:

   `gh issue list --milestone '<title>' --state all --limit 1000 --json number,state`

   Close the milestone only when the list holds at least one issue and none has state `OPEN`:

   `gh api -X PATCH "repos/{owner}/{repo}/milestones/<number>" -f state=closed`

   Rerun: the list is read again, an open issue keeps the milestone open and a closed milestone stays closed.
8. **Trello.** When the profile's `integrations.trello.boardId` is set, follow `trello.md` with the list of step 7, the shipped issues and `<pr>`. With it unset read nothing and print nothing about Trello, because the board is optional.

   Rerun: `trello.md` ticks only items not yet complete and moves and comments only for a card not yet in the list.
9. **Run branch.** Only on an empty range, and last, so that a killed run still leaves the trailer for `state` and a reopened issue is built again. The branch stays, and the board lists `Close-out: run branch kept - <reason>`, unless every shipped issue is closed and each check below passes. No commit of the range may carry a diff, and a line that starts with `:` in the output means one does:

   `git -C "<root>" log --no-merges --raw --format=format:%H "origin/<integrationBranch>..<run branch>"`

   The branch must change nothing against the integration branch, so any exit but 0 keeps it:

   `git -C "<root>" diff --quiet "origin/<integrationBranch>...<run branch>"`

   HEAD must be on the integration branch before the delete, judged by the output of the second line and not by the exit code of the first:

   `git -C "<root>" switch "<integrationBranch>"`

   `git -C "<root>" symbolic-ref --short HEAD`

   Only when that prints `<integrationBranch>` exactly, delete with `-D`, because git calls a branch that no other branch holds unmerged:

   `git -C "<root>" branch -D "<run branch>"`

   Rerun: a deleted branch ends the step, and a kept one is checked again.
