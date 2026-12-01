Run the bullets in order, except Failure, Restore and Restore failure, which apply where a later condition names them. A bullet that opens nothing, and the Failure bullet once its lines ran, go to the Last bullet.

- With no kept proposal, nothing in this step runs and the saved file stays as it is, because there is nothing to propose.
- No failure in this step is a stop line and the run always ends normally, because the review itself succeeded. Each kept proposal that was not opened is one line `- Not opened: <heading>: <reason>`, where the reason is the failed command's reason or the words of the bullet that ended the step. These lines go under `## Filing` after the finding lines, in return order. When a pull request was opened or found open, one line follows them: `- Merged: <url>` for a merged pull request, or the line below for one left open, which holds its URL once and says a human has to merge it, because only a human can.

  `🔴 <url> is open: <reason>; merge it.`
- A branch `chore/propose-<unit>` that is left with no open pull request adds once, under `## Filing` after the `- Not opened:` lines, the line below, unless the `gh pr list` failed, because a failed list does not show that no pull request is open, and because the branch opens nothing on later runs until a human acts. That is a branch the existing-branch lines found with no open pull request, or the branch this run leaves after no remote, a wrong list, a failed push or a failed create. It replaces no `- Not opened:` line and cuts or opens nothing, and its `<reason>` is the reason of those lines.

  `🔴 chore/propose-<unit> has no open pull request: <reason>; open one from it or delete it.`
- Start. Run the branch line of the Unit and lookup step and call a non-empty output `<start>`. An empty output is a detached HEAD, and `<start sha>` is then the output of the line below. A branch outside the safe set, or an `integrationBranch` outside the fetch set, opens nothing, because both enter the commands below and the Resolve the scope step does not check `integrationBranch` for `app`, a range and a pull request, and a range never resolves it.

  `git -C "<root>" rev-parse HEAD`
- A tree with changes opens nothing, because the commit must hold only the entries. The line below must print nothing, and `<folder>` is ignored by git, so the files written there do not count.

  `git -C "<root>" status --porcelain`
- Base. Run the remote line of the Route step, because that step runs nothing without a finding. When it prints something, run the fetch line below and take `<proposal base>` as `origin/<integrationBranch>`, so a stale local branch never decides what the pull request holds. A failed fetch, or an `origin/<integrationBranch>` that does not resolve with the first resolve line after it, opens nothing, because a single-branch clone fetches without it. With no remote, `<proposal base>` is the local `<integrationBranch>`.

  `git -C "<root>" fetch origin "<integrationBranch>"`
- Conventions. A missing `.project/conventions.md` on the base opens nothing, and the line below exits nonzero for it. It names the file with `./`, because Git Bash on Windows rewrites `<rev>:.project` as a path list. An entry is skipped with its `- Not opened: <heading>: <reason>` line when its heading equals an ATX heading of that text outside a code fence, with both trimmed, closing hashes removed and case ignored, or when it repeats an earlier entry of this run, because a heading already there is already proposed. An entry whose exemplar does not resolve as a `path (anchor)` citation of the Check the return step is skipped as `- Not opened: <heading>: the exemplar is not a file reference`, because an exemplar is a free string and one that starts with `## ` would open a section of its own. An entry that the body text stop rule leaves out is skipped too. Every entry skipped cuts nothing and goes to the Last bullet.

  `git -C "<root>" show "<proposal base>:./.project/conventions.md"`
- An existing branch or pull request opens nothing, because a second proposal would race the first. Run the first line below, where exit 0 means the branch exists, 1 means none and any other exit is a failed command. With a remote, also run the second, where exit 0 exists, 2 none and any other exit is a failed command, and the third, which prints the URL of an open pull request or nothing, because `--head` matches a fork's branch of that name, so a pull request from a fork is dropped. The pull request read runs also when the branch exists, so an open one's URL is always found. A failed `gh pr list` opens nothing. An open pull request already there is the open line above, once, with the reason that a pull request from this branch is already open.

  `git -C "<root>" show-ref --verify --quiet "refs/heads/chore/propose-<unit>"`

  `git -C "<root>" ls-remote --exit-code --heads origin "refs/heads/chore/propose-<unit>"`

  `gh pr list --head "chore/propose-<unit>" --state open --json url,isCrossRepository --jq '[.[] | select(.isCrossRepository | not)][0].url // empty'`
- Cut with the first two lines below in order, the first making the branch and the second checking it out. The second refuses to overwrite an ignored file of the working tree that the base tracks and to leave a paused merge, because either would destroy local work. The first is not a `switch -c`, because that writes the base's files before it fails on a ref name git refuses, such as a local branch `chore`. A first line that exits nonzero opens nothing and undoes nothing, because it touches no file. A second line that exits nonzero runs the branch line of the Unit and lookup step: when it prints `chore/propose-<unit>`, the Failure bullet applies with the reason `the cut exited nonzero after it switched`, because a hook can fail after git switched, and any other output runs the delete line of the Failure bullet, because a switch can fail before or while it writes files, then the status line of the Tree-with-changes bullet. An output there, or a status line that exits nonzero, adds the last line below once under `## Filing` after the `- Not opened:` lines, with the reason of the cut, because the tree was clean at Start, so what it prints is this run's, and the skill restores nothing there. After the cut, an entry whose exemplar does not resolve in the checkout, or whose path is not a line of the output below, read as the Conventions bullet reads it, is skipped as `- Not opened: <heading>: the exemplar is not on <proposal base>`, because a merged rule must name a file that is there and an ignored file stays on disk after the switch. When the tool saves a long output to a file, that file is searched for the line with the Grep tool, every regex character of the path escaped and the pattern set between `^` and `$`, so a longer path never counts, because the tool shows only its start. With none left, the Failure bullet's lines run and nothing is appended. Then append each surviving entry to `.project/conventions.md` with the Edit tool, matching the shape of its existing entries: `## <heading>`, a blank line, `> <rule>`, a blank line and the `<exemplar>`, with every field folded to one line, a blank line between entries and the file's final newline kept. The `## ` and `> ` marks are the only markup this step adds, because a field with markup could open a section of its own.

  `git -C "<root>" branch --no-track "chore/propose-<unit>" "<proposal base>"`

  `git -C "<root>" switch --no-overwrite-ignore "chore/propose-<unit>"`

  `git -C "<root>" -c core.quotePath=false ls-files`

  `🔴 <root> has files of <proposal base> in the working tree: <reason>; restore them.`
- Commit. The first line below must print exactly ` M .project/conventions.md`, without the untracked files, because a file the feature branch ignores is untracked on the base, and without a submodule, because a switch does not update one. Then run the stage, commit and list lines in order, where the list must print exactly `.project/conventions.md`, because the pull request changes that file only. A list that prints anything else keeps the commit, pushes nothing and lists each entry as not opened with that reason. The last line prints `<proposal sha>`, taken before the restore.

  `git -C "<root>" status --porcelain --untracked-files=no --ignore-submodules=all`

  `git -C "<root>" add -u -- .project/conventions.md`

  `git -C "<root>" commit -m "docs: propose conventions from <unit>"`

  `git -C "<root>" diff --name-only "<proposal base>" "chore/propose-<unit>"`

  `git -C "<root>" rev-parse "chore/propose-<unit>^{commit}"`
- **Failure.** A failure after the cut, up to the commit, undoes only this run's own edit with the first line below, then restores the starting branch and deletes the empty branch this run made with the second, because a branch with no commit would block the next run. A commit that worked is never undone. A first line that exits nonzero counts as failed only when the status line of the Commit bullet still prints something, because a hook can fail after git restored the file. A failed one adds the line of the Restore failure bullet and runs no other line of this bullet.

  `git -C "<root>" restore --staged --worktree -- .project/conventions.md`

  `git -C "<root>" branch -D "chore/propose-<unit>"`
- **Restore.** The starting branch is restored with the first line below, or the second for a detached start, right after the create whether it worked or not, and on every path that left `chore/propose-<unit>` checked out and ends before the create (no remote and a wrong list included).

  `git -C "<root>" switch "<start>"`

  `git -C "<root>" checkout --detach "<start sha>"`
- **Restore failure.** A restore that exits nonzero counts as failed only when the branch line still prints `chore/propose-<unit>`, for the reason in the Cut bullet. A failed restore runs no delete, push, create, checks or merge after it, because `gh pr merge --delete-branch` on the checked-out branch would move the checkout. It adds the line below as one line under `## Filing`, and a pull request already created is also left open with the open line above.

  `🔴 <root> is still on chore/propose-<unit>: <reason>; check out the starting branch.`
- With no remote, each entry is `- Not opened: <heading>: no remote`, and the local branch and its commit stay.
- Push with the first line below, write the body of the pull request to `<folder>/proposal-<unit>.txt` with the Write tool, reading an existing file of that name first, and create with the second. The file ends in `.txt`, because a `.md` there would be read as an earlier write-up by the Earlier write-ups and decided items step. The body is one line naming the unit, then per entry `- <heading>: <rule>`, `  - Sites: <sites>` and `  - Citation: <citation>`, and the text after the key of each entry line follows the body text stop rule. The pattern is the pull request URL pattern of the Classify step. A printed URL that does not match the pattern is a failed create with the reason `the printed URL is not a pull request URL`, and `<proposal n>` is the trailing digits of one that does. A failed push or create leaves the local commit and gives each entry its not-opened line.

  `git -C "<root>" push origin "chore/propose-<unit>"`

  `gh pr create --base "<integrationBranch>" --head "chore/propose-<unit>" --title "docs: propose conventions from <unit>" --body-file "<folder>/proposal-<unit>.txt"`
- **Checks.** Run the line below with the Bash tool's timeout at 600000 ms. Exit 0, or a nonzero exit whose output says `no required checks reported` or `no checks reported`, goes on to the merge. A failed check leaves the pull request open with the reason `a required check failed`, a timeout with the reason `required checks did not finish in 10 minutes`, and any other exit with its first stderr line.

  `gh pr checks "<proposal n>" --watch --required`
- **Merge.** Before every merge line, run the first line below, and while it prints `UNKNOWN` run it again, at most five more times. Still `UNKNOWN`, or a failed read, counts as a denied merge, because `gh` sends a merge with no block of its own while GitHub has not computed the state. The reason for `UNKNOWN` is `GitHub has not computed the merge state`. Then run the second line. No `--auto` and no `--admin`, because the required checks decide and not this skill.

  `gh pr view "<proposal n>" --json mergeStateStatus --jq .mergeStateStatus`

  `gh pr merge "<proposal n>" --squash --delete-branch --match-head-commit "<proposal sha>" --body ""`
- **Merged or denied.** A merge that exits nonzero is not yet a denied merge, because `gh` also exits nonzero when the merge worked and deleting a branch failed. After a nonzero exit, and before the re-run or the open line, run the line below, where `MERGED` counts as merged and anything else or a failed read counts as denied. A merge denied after a no-checks answer runs the checks line, the merge state line and the merge line once more, because a new pull request's checks start a moment after it opens. Any other denied merge leaves it open.

  `gh pr view "<proposal n>" --json state --jq .state`
- Last, rewrite `<folder>/<unit>.md`. `None.` goes away once a line is added.
