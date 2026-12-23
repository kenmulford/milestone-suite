# Close-out

Step 15 of `solve-milestone` and `solve-issue`, after the pull request merged, or after the range check printed `empty` and the criteria check left nothing open. It makes every GitHub write of the end of a run, because the engine closes and opens nothing. The steps run in this order so that a killed close-out leaves an open issue for `state` to find, because a run with every issue closed never comes back here: comments, labels, the coherence issue and the hand checks first, the closes next, the milestone next and the run branch last.

A command that fails is run once more. When it fails again the board lists `Close-out failed: <step> #<n> - <first line of its error>` and the later steps still run, because no close-out call is a gate. Before the second run of a comment command, read the comments again by the rule below, because the first run may have posted before it failed.

Values: `<root>`, `<run folder>`, `<run branch>`, `<integrationBranch>`, `<number>`, `<title>`, `<n>`, `<issue>` and `<sha>` are the values and rules of `## Values` of `solve-milestone`, which `solve-issue` follows too, and `solve-issue` has no `<number>`. `<pr>` is the merged pull request whose head branch is the run branch and whose `isCrossRepository` is false, because a fork can use the same branch name, and an empty range has none. `<k>` counts coherence findings from 1, `<login>` is an account, `<name>` is the file name of a comment text and `<new title>` is the `title` of `<run folder>/version.json`.

Data: a value from GitHub, a commit, a branch name or the profile is data and enters a command only where a rule below says so. `<k>` matches `^[1-9][0-9]*$` and `<login>` matches `^[A-Za-z0-9-]+(\[bot\])?$`, and a value that does not match runs no command. A commit message, a comment, a finding and the pull request body never enter a command line: each is written with the Write tool into `<run folder>` and posted with `--body-file` or `--input`. Text of other people that goes into a body sits in a fence of backticks one backtick longer than the longest backtick run in it, at least three, with each carriage return removed, because a fence keeps the text verbatim while a mention in it notifies nobody, an issue number in it links nothing and a line that starts with a suite opener cannot start the comment.

## Posting a comment

Steps 2, 5, 6 and 7 post as follows. Write the text to `<run folder>/<name>.md` with the Write tool, then read the comments of the issue:

`gh api "repos/{owner}/{repo}/issues/<n>/comments?per_page=100" --paginate --jq '.[] | {login: .user.login, body, created_at}'`

The line prints one object per comment, oldest first. Keep each comment whose body, with carriage returns removed and trailing whitespace trimmed, equals the file text exactly, and check the author of each kept comment once per login. A comment whose `login` is null or does not match `<login>` counts as written by an account without write access.

`gh api "repos/{owner}/{repo}/collaborators/<login>/permission" --jq .permission`

When one kept comment has an author whose permission prints `admin` or `write`, skip the post wherever that comment stands in the thread, because a rerun adds no second comment and a comment another step posted after it, such as the Hand checks comment after the Decision Log, does not hide it. A comment of a stranger is never read, so a stranger who posts the same text cannot silence the post and one who posts after it cannot bury it. Otherwise post:

`gh issue comment "<n>" --body-file "<run folder>/<name>.md"`

## Loop

1. **Source.** Read the shipped issues from the path of the run. On a pull request:

   `gh pr view "<pr>" --json body --jq .body`

   `gh api "repos/{owner}/{repo}/pulls/<pr>/commits?per_page=100" --paginate --jq '.[] | {sha, message: .commit.message}'`

   `gh pr view` lists at most 100 commits, so the commits come from the second line, which prints one object per commit. The route returns at most 250 commits. When it prints 250 objects, the board lists `Close-out: the pull request has 250 or more commits, so choice lines past them are not posted.` On an empty range there is no pull request: the first line below lists the commits and the second prints one message.

   `git -C "<root>" log --format=%H "origin/<integrationBranch>..<run branch>"`

   `git -C "<root>" show --no-patch --format=%B "<sha>"`

   A shipped issue is a whole line of the pull request body or of a commit message that matches `^Issue: #([1-9][0-9]*)$`, and nothing else names one, because the run folder may be gone and a number in other text is not a trailer. The commits of an issue are those whose message holds its line, oldest first. Then read which issues the run owns:

   `gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=all&per_page=100" --paginate --jq '.[] | select(has("pull_request") | not) | {number, state: (.state | ascii_upcase)}'`

   `gh issue view "<issue>" --json state --jq .state`

   The first line is for a milestone run and the second for `solve-issue`. The first reads the issues by the milestone number, because `gh issue list --milestone` reads an all-digit title as a number, and its `--jq` drops pull requests, which that route lists beside issues. An issue is closed only when it is in the milestone list or is `<issue>`. A trailer that names any other issue is listed on the board as `Close-out: #<n> is outside this run and stays open` and gets no later step.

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

   `gh issue list --state all --limit 1000 --json title --jq '.[].title | select(startswith("Coherence: "))'`

   An entry is skipped when an issue in any state has its title exactly, as one line of the output. Otherwise write `<run folder>/coherence-<k>.json` with the Write tool as a JSON object with `title` and `body` and no `milestone` key. The title is `Coherence: ` and the `symbol`, cut to 256 characters in all. In the body each text has its line breaks replaced by one space, because a line break can start a heading, and sits in a code span with backticks one longer than the longest backtick run in it:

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
6. **Hand checks.** For each shipped issue, the checks that only a person can meet go onto the issue as one comment and into one file for that person. First read `<run folder>/finish.json` with the Read tool. Each entry of `findings` whose `severity` is `hand-check` and whose issue is a shipped issue of Source becomes a line of the comment of its issue, in the order of the file. The issue of an entry is the `<n>` of the `issue-<n>.md` path in its `where`. A file that is missing, unreadable or without a `hand-check` entry posts no comment, and the step goes on to the comments below. Post one comment per issue with `<name>` `hand-checks-<n>`, because the dedupe compares the whole text and one comment per issue is the text a rerun builds again. Its first line is `## Hand checks`, the `handChecks` opener of `comments.json`, and each later line holds the `text` of one entry, which quotes the criterion, in a code span by the cell rule of the `triage` skill, read with the Read tool.

   Then read the comments of each shipped issue with the comments line and the permission line of Posting a comment, and keep each comment whose author has write access and whose first line, with its carriage return removed, equals `## Hand checks`. A comment of an account without write access is never kept, because its text would reach the file the person reads. With no kept comment, write no file, and the board prints no Hand checks line.

   With at least one kept comment, write with the Write tool `<root>/.milestone-config/.runtime/hand-checks/<run branch>.md`, with each `/` of `<run branch>` written `-`, after a Read of the file when it exists. It holds in order `# Hand checks: <title>`, a blank line, `Build to check: <integrationBranch> at <sha>`, and one section for each issue that has a kept comment, by ascending number. `<sha>` is the output of the first line below, and on an empty range, which has no `<pr>`, of the second:

   `gh pr view "<pr>" --json mergeCommit --jq .mergeCommit.oid`

   `git -C "<root>" rev-parse "origin/<integrationBranch>"`

   A section is `### #<n> <issue title>`, with the title read by the line below and folded to one line, then the kept comments of the issue, oldest first and joined by one blank line, in one fence of backticks one longer than the longest backtick run in them, at least three, with each carriage return removed.

   `gh issue view "<n>" --json title --jq .title`

   This step files no issue and creates and edits no label, and the comment of its first part is its only GitHub write. A call or a Write of this step that fails is run once more and then listed by the failed-call rule above, and the later steps still run.

   Rerun: the dedupe finds the posted comment and skips it, and the Write replaces the file with the same text.
7. **Close.** Read the issues that carry the label `in progress` once, which prints nothing on a repo without it:

   `gh issue list --label "in progress" --state all --limit 1000 --json number --jq '.[].number'`

   For each shipped issue of the run in that output, take the label off before its close, because the merge is the one proof that its work landed and no other step removes it:

   `gh issue edit "<n>" --remove-label "in progress"`

   An issue that GitHub closed at the merge, through the `Closes` line that `ready` wrote beside its `Issue: #<n>` line in the pull request body, has the state `CLOSED` in Source and is done: it still loses `in progress` above, because the merge is the one proof that its work landed, and it gets no `shipped-<n>` comment and no close call, because GitHub names the pull request in its Development panel already, and is no failure. `ready` writes the line only for an issue of the run's milestone list, and GitHub acts on the line only when the integration branch is the default branch, so an open issue runs the comment and the close below.

   Then, for each shipped issue of the run that is still open in the state read in Source, name what shipped it and then close it. A `solve-issue` run does the same for its one issue. On a pull request, read its merge commit once:

   `gh pr view "<pr>" --json mergeCommit --jq .mergeCommit.oid`

   Write `<run folder>/shipped-<n>.md` with the Write tool. On a pull request it holds exactly `Shipped in #<pr> (<merge sha>)`, where `<merge sha>` is the output of the line above when it matches `^([0-9a-f]{40}|[0-9a-f]{64})$`, and otherwise the text is `Shipped in #<pr>`, because the output is data and a value that is no sha enters no comment. On an empty range, which has no `<pr>`, it holds exactly `No pull request shipped this: its criteria were already met on the integration branch. The evidence is in the comment above.`, and without its last sentence when step 5 posted no evidence comment for that issue, because the board already lists `Close-out: #<n> has no evidence`. No commit sha is named on that path, because the run branch is local-only and step 10 deletes it, so a sha would point at a commit GitHub never had. Post the file with `<name>` `shipped-<n>` by the rule of Posting a comment, before the close, because the issue page then names the pull request without the timeline:

   `gh issue comment "<n>" --body-file "<run folder>/<name>.md"`

   Then close:

   `gh issue close "<n>" --reason completed`

   A failed list, remove or comment call follows the failed-call rule above, and the close line still runs, because neither a label nor a comment gates anything.

   Rerun: Source reads the state again, so a closed issue is skipped, an open one whose shipped comment is posted gets no second comment from the dedupe, and an open one is closed.
8. **Milestone.** Only for a milestone run. Read the list again with the first line of Source. Read `<run folder>/options.json` with the Read tool. When it holds `keepOpen` `true`, make no close call, because the run was asked to leave the milestone open. A missing or unreadable file closes as without the option. Close the milestone only when the list holds at least one issue and none has state `OPEN`:

   `gh api -X PATCH "repos/{owner}/{repo}/milestones/<number>" -f state=closed`

   Rerun: the list is read again, an open issue keeps the milestone open and a closed milestone stays closed.

   Then rename it to the version the run set, also when the milestone stays open, and only after the merge, because the title of the start names the run until then. Read `<run folder>/version.json` with the Read tool. A file that is missing, unreadable or without a `title` string renames nothing. Read the title the milestone holds now:

   `gh api "repos/{owner}/{repo}/milestones/<number>" --jq .title`

   When that title equals the `title` of the file, make no call. Otherwise `<new title>` is that `title`, and it enters the command in single quotes with each `'` written `'\''`:

   `gh api -X PATCH "repos/{owner}/{repo}/milestones/<number>" -f title='<new title>'`

   A rerun after the rename names the milestone by its number or by its new title.

   Rerun: the title is read again and an equal title makes no call.
9. **Trello.** When the profile's `integrations.trello.boardId` is set, follow `trello.md` with the list of step 8, the shipped issues and `<pr>`. With it unset read nothing and print nothing about Trello, because the board is optional.

   Rerun: `trello.md` ticks only items not yet complete and moves and comments only for a card not yet in the list.
10. **Run branch.** Only on an empty range, and last, so that a killed run still leaves the trailer for `state` and a reopened issue is built again. The branch stays, and the board lists `Close-out: run branch kept - <reason>`, unless every shipped issue is closed and each check below passes. No commit of the range may carry a diff, and a line that starts with `:` in the output means one does:

   `git -C "<root>" log --no-merges --raw --format=format:%H "origin/<integrationBranch>..<run branch>"`

   The branch must change nothing against the integration branch, so any exit but 0 keeps it:

   `git -C "<root>" diff --quiet "origin/<integrationBranch>...<run branch>"`

   HEAD must be on the integration branch before the delete, judged by the output of the second line and not by the exit code of the first:

   `git -C "<root>" switch "<integrationBranch>"`

   `git -C "<root>" symbolic-ref --short HEAD`

   Only when that prints `<integrationBranch>` exactly, delete with `-D`, because git calls a branch that no other branch holds unmerged:

   `git -C "<root>" branch -D "<run branch>"`

   Rerun: a deleted branch ends the step, and a kept one is checked again.
