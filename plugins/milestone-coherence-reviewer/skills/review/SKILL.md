---
name: review
description: Reviews a branch, pull request, range or the whole app for coherence, meaning whether the change fits how the rest of the app is already built, and hands the findings back. Starts when the user types /milestone-coherence-reviewer:review or asks for a coherence or fit review.
argument-hint: "[branch | #pr | range | app [pattern]]"
---

# review

`review` turns its argument into one scope, writes that scope's diff to a file and dispatches `milestone-coherence-reviewer:coherence-reviewer` once, because the agent cannot run git and reads no config file. It edits no source and starts no driver or feeder run.

## Stop rules

- A stop prints its one line and nothing else, and no stop is followed by a dispatch, because the caller reads the line and acts on it. A line that waits on a human carries the marker shown in its template. The nothing-to-review line carries none, because nobody has to act.
- The `driver.json` check runs first and the argument check second, and both end the run before any dispatch, because an agent cannot review a scope that is not resolved. A `driver.json` that is missing, is not valid JSON, has no string `integrationBranch` or has no `sourceGlobs` list stops with the problem that applies, written as `is missing`, `is not valid JSON`, `has no string integrationBranch` or `has no sourceGlobs list`:

  `🔴 <root>/.milestone-config/driver.json <problem>; run /milestone-bootstrapper:plan.`

- An argument that fits no form stops with this line, because the forms are the only scopes the skill can resolve:

  `🔴 Argument not recognized; use one of: no argument, branch, #<n> or a pull request URL, range (<base>..<head> or <base>...<head>), app [pattern].`

- An `integrationBranch` that is outside the safe set, starts with `-` or does not resolve stops with this line, because every scope but `app` and a pull request is cut from it:

  `🔴 integrationBranch "<name>" does not resolve to a commit here; fix it in driver.json or fetch it.`

- A pull request that `gh` cannot read, whose URL names another repository, whose `state`, `baseRefName` or oid is outside what the Resolve the scope step allows, or whose head is not in the clone after the fetch stops with this line naming the reason, because the number alone would review the wrong change:

  `🔴 PR <n> cannot be reviewed: <reason>.`

- A command that exits with a status this skill does not map or a runtime folder that cannot be made stops with this line, because a stale `range.diff` must never be reviewed:

  `🔴 <command> failed: <first stderr line>.`

- A scope whose diff is empty, which for `app` means `sourceGlobs` match no file, stops with this line, because there is nothing to read:

  `Nothing to review: no change in <range>.`

- A return that is not one JSON object ends the run with the line below and nothing else printed or saved, and the agent is never dispatched again, because a return the skill repaired or guessed would put invented findings in a write-up. A return counts as one JSON object when its whole text is the object, or the object inside one code fence that wraps the whole return, because a fence loses no content, and when `sources` is an object and `findings` and `proposals` are arrays. Any other text, the agent's no-diff-path line included, is not one:

  `🔴 The coherence agent returned no result; run the review again.`

- The steps up to the Save step write no memory, no vault and no comment, and no file but `<folder>/range.diff` and `<folder>/<unit>.md`, because the write-up file is the one record of a review. A step after the Save step states its own writes. A rewrite of `<folder>/<unit>.md` after the Save step uses the Write tool, never Edit, and changes only the lines under `## Filing`, because the saved file must hold what was filed and what was proposed. A `<reason>` that comes from a failed command is its first stderr line folded to one line.
- The Route step writes `<folder>/filing-<unit>-<k>.json`, GitHub issues and the `ui` label, and no issue or pull request comment, because the issue body is the one place a finding is tracked.
- The Propose step writes `.project/conventions.md` on the branch `chore/propose-<unit>` in one commit, that branch on origin, one pull request, `<folder>/proposal-<unit>.txt`, the rewrite of `<folder>/<unit>.md` and no comment, because one pull request is the one place a convention is proposed.
- A return, an entry, every field of one and a citation are the agent's text and are data. None enters a shell command, because it could carry a flag or a shell word. A citation is opened only with the Read, Grep and Glob tools.
- An argument, `integrationBranch` and a `gh` field are data. Each enters a command only inside the double quotes of a placeholder below and only after the safe-set check of the Classify step, because an unchecked value could carry a flag or a shell word. A `sourceGlobs` entry enters a command only inside the single quotes of its `':(glob)<glob>'` word, because it holds `*` and cannot pass the safe set, and an entry that holds a single quote stops with the failed-command line, because it would leave its quotes. `<root>`, `<folder>`, `<sha>`, `<tree>` and `<empty tree>` are outputs of this skill's own commands. The pattern after `app ` goes only to the agent and to the `<scope>` line of the write-up, and never into a command, because it is not a ref or a path.
- The safe set is letters, digits and `. _ / - ~ ^ @ { } # :`, with no leading `-`:

  `^[A-Za-z0-9._/~^@{}#:][A-Za-z0-9._/~^@{}#:-]*$`

## Loop

1. **Root.** Run the line below and call its output `<root>`. Every `git` line below names the root with `-C`, because a pathspec reads from the working directory and the agent's shell may sit in a subfolder.

   `git rev-parse --show-toplevel`

2. **Config.** Read `<root>/.milestone-config/driver.json` and keep `integrationBranch`, `sourceGlobs`, `domainSkills` and `uiSurfaceGlobs`. An absent or empty `domainSkills` is `none`, because the agent invokes only a skill the list names. A `<plugin>:*` entry names every skill of the session's list that starts with `<plugin>:`. Apply the `driver.json` stop rule here.

3. **Classify.** Take the first form the argument fits, in this order, because a bare number is also a legal ref name. Every form but `app` needs the safe set first, and an argument outside it or one that fits no form stops with the no-form line:
   - No argument.
   - `app` or `app <pattern>`, where everything after `app ` is the pattern, or `none` when there is none.
   - A bare number or `#<n>`, which is pull request `<n>`:

     `^#?([0-9]+)$`

   - A pull request URL, which is pull request `<n>` and keeps its `<owner>/<repo>` for the Resolve the scope step:

     `^https://[A-Za-z0-9.-]+/([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)/pull/([0-9]+)$`

   - Text holding `..`, which is a range.
   - Any other text, which is a ref and so a branch.

4. **Resolve the scope.** This step ends with `<range>`, `<base>`, `<head>` and `<sha>`, the commit that `<head>` names. A ref resolves with the first line below, then with the second when the first exits 1 with no output. Each prints the commit sha and exits 0 when it resolves, and the name that resolved is the name used afterwards.

   `git -C "<root>" rev-parse --verify --quiet "<ref>^{commit}"`

   `git -C "<root>" rev-parse --verify --quiet "origin/<ref>^{commit}"`

   - No argument: resolve `integrationBranch`, call the name that resolved `<ib>`, and take `<range>` as `<ib>...HEAD`, `<base>` as `<ib>` and `<head>` as `HEAD`.
   - Branch: resolve the ref, and a ref that resolves neither way stops with the no-form line. Resolve `integrationBranch` as above. Take `<range>` as `<ib>...<ref>`, with `<ref>` as the name that resolved, `<base>` as `<ib>` and `<head>` as that name.
   - Range: the separator is `...` when the text holds one and `..` otherwise, and text with more than one separator fits no form. An empty end is `HEAD`. Each end resolves with the first line only, and an end that does not resolve fits no form, because the diff would fail on it. Keep `<range>` as written, take `<base>` as the left end and `<head>` as the right end.
   - `app`: the empty tree comes from the line below and `<range>` is `<empty tree>..HEAD`. `<head>` is `HEAD`, and `<base>` is not used.

     `git -C "<root>" hash-object -t tree /dev/null`

   - Pull request: read it with the line below, where a nonzero exit stops with the pull request line holding the first stderr line.

     `gh pr view "<n>" --json number,state,url,baseRefName,headRefName,headRefOid,isCrossRepository,mergeCommit`

     With a URL argument, compare its `<owner>/<repo>` with the one in the printed `url`, ignoring case, and a difference stops with the pull request line. `baseRefName`, `headRefOid` and the merge commit's `oid` must pass the safe set. `state` is `OPEN`, `CLOSED` or `MERGED`, and any other value stops. Never check out the pull request and never change directory.

     An `OPEN` or `CLOSED` pull request is fetched with the line below. Then `<headRefOid>` must resolve with the first resolve line, or the pull request line stops the run. Take `<range>` as `origin/<baseRefName>...<headRefOid>`, `<base>` as `origin/<baseRefName>` and `<head>` as `<headRefOid>`.

     `git -C "<root>" fetch origin "<baseRefName>" "pull/<n>/head"`

     A `MERGED` pull request has a `mergeCommit`, and one with none stops with the pull request line. When the merge commit does not resolve with the first resolve line, fetch with the line below and resolve it again. A merge commit still missing, or one with no parent, stops with the pull request line. Take `<range>` as `<mergeCommit>^...<mergeCommit>`, `<base>` as `<mergeCommit>^` and `<head>` as `<mergeCommit>`.

     `git -C "<root>" fetch origin "<baseRefName>"`

   A fetch line above that exits nonzero stops with the pull request line holding its first stderr line, not the failed-command line, because that line names the pull request.

   `<sha>` is the output the resolve line printed for `<head>`. For no argument and `app`, resolve `HEAD` with the first resolve line.

   Then run the line below before any dispatch, so a failed command never follows one. It exits 0 when the checked-out commit contains `<sha>` and 1 when it does not, and any other exit stops with the failed-command line. Keep the exit for the Save step.

   `git -C "<root>" merge-base --is-ancestor "<sha>" HEAD`

   On exit 1, call the output of the line below `<head commit>`, where a nonzero exit stops with the failed-command line.

   `git -C "<root>" rev-parse --verify --quiet "HEAD^{commit}"`

5. **Runtime folder.** Run the line below and call its output `<folder>`. It creates the folder, keeps it out of git and removes a write-up older than 30 days.

   `node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" coherence`

6. **Unit and lookup.** This step sets `<unit>`, `<tree>` and `<scope>`. Then it does one of three things: ends the run, narrows `<range>` and `<base>`, or leaves them as they are. It runs before the diff is written, because a repeat run needs no diff and no agent.

   The branch is, for no argument or a range, the output of the line below, which is empty on a detached HEAD; for a branch argument, the argument as typed without a leading `refs/heads/`, `refs/remotes/` or `origin/`, each removed at most once in that order; for a pull request, its `headRefName`, which enters no command; for `app`, none.

   `git -C "<root>" branch --show-current`

   `<unit>` is the first of these that fits, because a driver branch and its pull request must share one write-up:
   - A pull request whose `isCrossRepository` is `true` is `pr-<n>`, because anyone can name a fork's branch.
   - A branch matching the first pattern below is `milestone-<number>` and one matching the second is `issue-<n>`, with the captured digits as the number:

     `^milestone-([0-9]+)-.+$`

     `^issue/([0-9]+)-.+$`

   - A pull request whose branch is neither is `pr-<n>`.
   - Any other branch is its slug. The branch slug is lowercase, one hyphen per run of characters other than letters and digits, trimmed of hyphens, cut at 80, then trimmed of trailing hyphens. Letters and digits are ASCII.
   - No branch, or a slug that comes out empty, is `app`.

   `<unit>` is made only of `a-z0-9-`, so it may stand in a path.

   Take `<tree>` from the line below, where a nonzero exit stops with the failed-command line. `<scope>` is `change` for no argument, a branch or a pull request, `app` for `app`, `app <pattern>` with the pattern folded to one line, and the range text as typed for a range.

   `git -C "<root>" rev-parse --verify --quiet "<sha>^{tree}"`

   Read `<folder>/<unit>.md` with the Read tool. `Reviewed:`, `Tree:` and `Scope:` count only when they stand at the start of a line above the first `## ` heading, because the text below it is the agent's. Call the `Reviewed:` value `<recorded>`. A recorded sha that does not match the line below counts as a missing line, because it is file text and is about to enter a command. A file with no `Scope:` line counts as scope `change`, because the driver's file has none.

   `^[0-9a-f]{40}([0-9a-f]{24})?$`

   Take the first case that fits:
   - No file, a missing `Reviewed:` or `Tree:` line, or a scope other than `<scope>` reviews the full scope.
   - `Reviewed:` equals `<sha>` or `Tree:` equals `<tree>`: print the file's text unchanged as the final message, outside any code fence, and end with no agent run, no save and nothing filed, because the saved write-up already answers this commit or this tree.
   - `<scope>` is `change` and the line below exits 0: narrow, unless the line after it prints a sha. Exit 1 or 128 reviews the full scope, because 128 means the clone holds no such commit. Any other exit stops with the failed-command line.

     `git -C "<root>" merge-base --is-ancestor "<recorded>" "<sha>"`

     Run the line below next. A printed sha reviews the full scope, because a merge brings other changes into the diff and they are not this change's drift. A nonzero exit stops with the failed-command line.

     `git -C "<root>" rev-list --merges --max-count=1 "<recorded>..<sha>"`

   - Scope `app` or a range reviews the full scope, because only a change has newer commits to isolate.

   Narrowing takes `<range>` as `<recorded>..<sha>` and `<base>` as `<recorded>`, unless the line below exits 0, where the full scope is already narrower than the recorded commit and `<range>` and `<base>` stay. Exit 1 narrows and any other exit stops with the failed-command line.

   `git -C "<root>" merge-base --is-ancestor "<recorded>" "<base>"`

7. **Diff file.** Run the emptiness line for the scope first: exit 0 means no change and stops with the nothing-to-review line, exit 1 means a change, and any other exit stops with the failed-command line. Then write the diff with the write line for the scope, where a nonzero exit stops with the failed-command line. Two lines because a configured external diff writes past `--output`, and `--no-color` keeps the file plain text.

   For every scope but `app`:

   `git -C "<root>" diff --no-ext-diff --quiet "<range>"`

   `git -C "<root>" diff --no-color --no-ext-diff --output="<folder>/range.diff" "<range>"`

   For `app`, where the file holds the names of every file `sourceGlobs` match, because a pattern split across folders must be seen in one run. The `':(glob)<glob>'` word repeats once per `sourceGlobs` entry.

   `git -C "<root>" diff --no-ext-diff --quiet "<empty tree>" HEAD -- ':(glob)<glob>' ...`

   `git -C "<root>" diff --no-color --no-ext-diff --name-only --output="<folder>/range.diff" "<empty tree>" HEAD -- ':(glob)<glob>' ...`

8. **Earlier write-ups and decided items.** Earlier write-up paths are every `*.md` directly in `<folder>`, as absolute paths, or `none`. Decided items are the lines between each commit's subject and its `Issue: #<n>` trailer in the output of the line below, or `none` when there are no such lines, and always `none` for `app`.

   `git -C "<root>" log --format=%B "<base>..<head>"`

9. **Dispatch.** Dispatch `milestone-coherence-reviewer:coherence-reviewer` once, with exactly these lines as its prompt, and never a second time, because one dispatch sees the whole scope. Write paths separated by `, `, decided items separated by ` | `, and `sourceGlobs` and `domainSkills` as JSON arrays, where each `<plugin>:*` entry of `domainSkills` is replaced by the names it stands for in the Config step and an entry that stands for none stays as written, because the agent invokes only a name the list holds. Leave out the `Pattern` line for every scope but `app`.

   ```
   Diff path: <folder>/range.diff
   Head sha: <sha>
   Range: <range>
   Earlier write-up paths: <paths, or none>
   Decided items: <items, or none>
   sourceGlobs: <sourceGlobs>
   domainSkills: <domainSkills, or none>
   Pattern: <pattern, or none>
   ```

10. **Check the return.** Apply the no-result stop rule to the return. Then drop each entry of `findings` and `proposals` that does not fit its item of `${CLAUDE_PLUGIN_ROOT}/contracts/coherence-result.json`, meaning a field is missing, of another type or outside what the contract allows, or whose citation does not resolve, because an entry the contract rejects or a citation nobody can open is a claim nobody can check. Keep the count as `<dropped>`. A citation resolves by its form, taken in this order:
    - `.project/<doc>.md#<Heading>` resolves when `<root>/.project/<doc>.md` holds an ATX heading outside a code fence whose text, trimmed and without closing hashes, equals `<Heading>`.
    - `domainSkills:<skill>` resolves when `domainSkills` from the Config step names `<skill>`.
    - `path (anchor)` ends its path at the first ` (` and takes the text from there to the final `)` as the anchor. It resolves when the file holds the anchor as literal text on one line, found with a Grep whose pattern escapes every regex character of the anchor.

    A path resolves from `<root>`, and an absolute path, one with a `..` part or one outside `<root>` does not resolve, because a citation must not read past the repo.

    Then list the reduced grounding, one item per line below, because the reader must know what the review could not read. A doc is every key of `${CLAUDE_PLUGIN_ROOT}/contracts/standing-docs.json` with no file of that name in `<root>/.project/`. A skill is a `domainSkills` entry neither in the session's skill list nor a file `<root>/.claude/skills/<name>/SKILL.md`, and a `<plugin>:*` entry is available when it names a skill.
    - `.project/<doc> is missing`
    - `skill <name> is not available`
    - `driver.json names no domainSkills`, when `domainSkills` is `none`

11. **Save.** Fill [write-up.md](${CLAUDE_PLUGIN_ROOT}/skills/review/write-up.md) and write it to `<folder>/<unit>.md` with the Write tool, never Edit and never a shell command, because the text holds the agent's words. It overwrites any file there, because one file holds the latest review of the unit. Fill every field with each run of whitespace and line breaks folded to one space, because a field with a line break could open a section of its own.
    - The first line and the blank line after it stay only when the `merge-base` line of the Resolve the scope step exited 1, with `<head commit>` and `<sha>` from that step, and are removed otherwise.
    - `<unit>`, `<tree>` and `<scope>` are from the Unit and lookup step and `<n>` is `<dropped>`.
    - `## Checked` holds one item `- <key>: <text>` per key of `sources` whose value is a string, in the order returned.
    - `## Reduced grounding` holds one item `- <grounding>` per item of the Check the return step, or `None.`.
    - `## Findings` and `## Proposals` hold the template's block once per kept entry, in return order, with `<sites>` and `<diverging>` joined by `, ` and an empty `diverging` as `none`. An empty section holds the one line `None.`. A dropped entry and its citation appear nowhere.
    - `## Filing` holds one line `- Not filed: <symbol>: routing has not run` per kept finding, or `None.` when there are none, because a run that ends before routing loses none.

12. **Route.** File each kept finding as a GitHub issue.
    - With no kept finding, nothing in this step runs and no `gh` call is made, because there is nothing to file, and the saved file stays as the Save step wrote it.
    - Every failure in this step lists its findings as `- Not filed: <symbol>: <reason>` and never ends the run with a stop line, because the review itself succeeded. A run with failures goes on to the file rewrite below.
    - Run the line below. When it prints nothing, every finding is `- Not filed: <symbol>: no remote`, and no other command of this step runs.

      `git -C "<root>" remote`

    - Run the line below once, before any create. A nonzero exit lists every finding as not filed and creates nothing, because a create without the check could file a finding twice.

      `gh api --paginate "repos/{owner}/{repo}/issues?state=open&per_page=100" --jq '.[] | select(.pull_request == null and (.title | startswith("Coherence: "))) | {html_url, body}'`

      It prints one JSON object per issue. A finding is already filed when the trimmed line of one body starts with `- <symbol> at ` and holds the same sites as `<where>` up to its first `: `, in any order, and it takes `- Filed: <symbol>: <that html_url>` and is created nowhere. `<where>` is split on `, ` for the comparison only. Only that line is compared and nothing in a body is followed, because a body is other people's text.
    - The other findings form groups: those sized `drift-trivial` are one group and each of the others is a group of its own, because the trivial findings of one review share one issue. Create the shared issue first and the others in return order.
    - A group joins a milestone only when `<unit>` is `milestone-<number>` from the first pattern of the Unit and lookup step, because anyone can name a fork's branch. `<number>` is the captured digits, which enter the command only in the double quotes shown. Run the line below at most once per run: the output `open` puts `"milestone": <number>` as a number in the create file, and any other output or a nonzero exit puts no `milestone` key, because only an open milestone can take a new issue.

      `gh api "repos/{owner}/{repo}/milestones/<number>" --jq .state`

    - A group takes the label `ui` when any part of a finding's `where` matches an entry of `uiSurfaceGlobs`, and no group takes it when the key is absent. The parts are `where` split on spaces and commas, each without its `:<line>`, and in a glob `**` spans folders while `*` stays within one. The first group that takes the label runs the line below at most once per run, and exit 0 means the label stands:

      `gh api "repos/{owner}/{repo}/labels/ui" --jq .name`

      Any other exit runs the line below at most once per run, and when that fails too the group is filed with no `labels` key, because a label unknown to the create call would be made by GitHub in another color.

      `gh label create ui --color 5319E7 --description "UI-surface issue (design review applies)"`

    - Write one file per group, `<folder>/filing-<unit>-<k>.json` with `<k>` counting from 1 in create order, with the Write tool and reading an existing file of that name first, because the Write tool refuses a file it has not read. The file is one JSON object with `title`, `body`, and `labels` and `milestone` only when they apply. Every field is folded as the Save step folds them. The title is `Coherence: <symbol>`, or `Coherence: trivial drift in <unit>` for the shared issue, cut to 256 characters, because GitHub refuses a longer title. The body holds the headings of `${CLAUDE_PLUGIN_ROOT}/contracts/issue-body.json` byte for byte and in that order, each followed by a blank line and its lines and a blank line after them. The first heading holds one line `- <symbol> at <where>: <what>` per finding, the second one line `- [ ] <fix>` per finding, the third one line `- Convention followed: <citation>` per finding and the fourth the line `None`.
    - Create each issue with the line below, where `<folder>`, `<unit>` and `<k>` are the only values, because the file carries every word of the issue. `{owner}` and `{repo}` stay as written, because gh fills them. The printed url gives each finding of the group `- Filed: <symbol>: <url>`. A failed create lists its findings as not filed and the next create still runs.

      `gh api "repos/{owner}/{repo}/issues" --input "<folder>/filing-<unit>-<k>.json" --jq .html_url`

    - Then rewrite `<folder>/<unit>.md` with one line under `## Filing` per kept finding in return order, each `- Filed: <symbol>: <url>` or `- Not filed: <symbol>: <reason>`.

13. **Propose.** Open one pull request that adds every kept entry of `proposals` to `.project/conventions.md`, because one reviewed change holds a review's conventions together. Run the bullets in order, except Failure, Restore and Restore failure, which apply where a later condition names them.
    - With no kept proposal, nothing in this step runs and the saved file stays as it is, because there is nothing to propose.
    - No failure in this step is a stop line and the run always ends normally, because the review itself succeeded. Each kept proposal that was not opened is one line `- Not opened: <heading>: <reason>`, where the reason is the failed command's reason or the words of the bullet that ended the step. These lines go under `## Filing` after the finding lines, in return order. When a pull request was opened or found open, one line follows them: `- Merged: <url>` for a merged pull request, or the line below for one left open, which holds its URL once and says a human has to merge it, because only a human can.

      `🔴 <url> is open: <reason>; merge it.`
    - A branch `chore/propose-<unit>` that is left with no open pull request adds once, under `## Filing` after the `- Not opened:` lines, the line below, because the branch opens nothing on later runs until a human acts. That is a branch the existing-branch lines found with no open pull request, or the branch this run leaves after no remote, a wrong list, a failed push or a failed create. It replaces no `- Not opened:` line and cuts or opens nothing, and its `<reason>` is the reason of those lines.

      `🔴 chore/propose-<unit> has no open pull request: <reason>; open one from it or delete it.`
    - Start. Run the branch line of the Unit and lookup step and call a non-empty output `<start>`. An empty output is a detached HEAD, and `<start sha>` is then the output of the line below. A branch outside the safe set, or an `integrationBranch` outside it, opens nothing, because both enter the commands below and the Resolve the scope step does not check `integrationBranch` for `app` and a pull request.

      `git -C "<root>" rev-parse HEAD`
    - A tree with changes opens nothing, because the commit must hold only the entries. The line below must print nothing, and `<folder>` is ignored by git, so the files written there do not count.

      `git -C "<root>" status --porcelain`
    - Base. When the remote line of the Route step prints something, run the fetch line below and take `<proposal base>` as `origin/<integrationBranch>`, so a stale local branch never decides what the pull request holds. A failed fetch opens nothing. With no remote, `<proposal base>` is the local `<integrationBranch>`.

      `git -C "<root>" fetch origin "<integrationBranch>"`
    - Conventions. A missing `.project/conventions.md` on the base opens nothing, and the line below exits nonzero for it. An entry is skipped with its `- Not opened: <heading>: <reason>` line when its heading equals an ATX heading of that text outside a code fence, with both trimmed, closing hashes removed and case ignored, or when it repeats an earlier entry of this run, because a heading already there is already proposed. An entry whose exemplar does not match the pattern below is skipped as `- Not opened: <heading>: the exemplar is not a file reference`, because an exemplar is a free string and one that starts with `## ` would open a section of its own. Every entry skipped cuts nothing.

      `git -C "<root>" show "<proposal base>:.project/conventions.md"`

      `^\x60?[A-Za-z0-9._/]`
    - An existing branch or pull request opens nothing, because a second proposal would race the first. Run the first line below, where exit 0 means the branch exists, 1 means none and any other exit is a failed command. With a remote, also run the second, where exit 0 exists, 2 none and any other exit is a failed command, and the third, which prints the URL of an open pull request or nothing. The pull request read runs also when the branch exists, so an open one's URL is always found. A failed `gh pr list` opens nothing. An open pull request already there is the open line above, once, with the reason that a pull request from this branch is already open.

      `git -C "<root>" show-ref --verify --quiet "refs/heads/chore/propose-<unit>"`

      `git -C "<root>" ls-remote --exit-code --heads origin "refs/heads/chore/propose-<unit>"`

      `gh pr list --head "chore/propose-<unit>" --state open --json url --jq '.[0].url // empty'`
    - Cut with the line below, then append each surviving entry to `.project/conventions.md` with the Edit tool, matching the shape of its existing entries: `## <heading>`, a blank line, `> <rule>`, a blank line and the `<exemplar>`, with every field folded to one line, a blank line between entries and the file's final newline kept. The `## ` and `> ` marks are the only markup this step adds, because a field with markup could open a section of its own.

      `git -C "<root>" checkout --no-track -b "chore/propose-<unit>" "<proposal base>"`
    - Commit. The status line above must print exactly ` M .project/conventions.md`. Then run the stage, commit and list lines below in order, where the list must print exactly `.project/conventions.md`, because the pull request changes that file only. A list that prints anything else keeps the commit, pushes nothing and lists each entry as not opened with that reason. The last line prints `<proposal sha>`, taken before the restore.

      `git -C "<root>" add .project/conventions.md`

      `git -C "<root>" commit -m "docs: propose conventions from <unit>"`

      `git -C "<root>" diff --name-only "<proposal base>" "chore/propose-<unit>"`

      `git -C "<root>" rev-parse "chore/propose-<unit>^{commit}"`
    - **Failure.** A failure from the cut to the commit undoes only this run's own edit with the first line below, then restores the starting branch and deletes the empty branch this run made with the second, because a branch with no commit would block the next run. A commit that worked is never undone.

      `git -C "<root>" restore --staged --worktree -- .project/conventions.md`

      `git -C "<root>" branch -D "chore/propose-<unit>"`
    - **Restore.** The starting branch is restored with the first line below, or the second for a detached start, right after the create whether it worked or not, and on every path that ran the cut line and ends before the create (no remote and a wrong list included).

      `git -C "<root>" switch "<start>"`

      `git -C "<root>" checkout --detach "<start sha>"`
    - **Restore failure.** A restore that exits nonzero runs no push, create, checks or merge after it, because `gh pr merge --delete-branch` on the checked-out branch would move the checkout. It adds the line below as one line under `## Filing`, and a pull request already created is also left open with the open line above.

      `🔴 <root> is still on chore/propose-<unit>: <reason>; check out the starting branch.`
    - With no remote, each entry is `- Not opened: <heading>: no remote`, and the local branch and its commit stay.
    - Push with the first line below, write the body of the pull request to `<folder>/proposal-<unit>.txt` with the Write tool, reading an existing file of that name first, and create with the second. The file ends in `.txt`, because a `.md` there would be read as an earlier write-up by the Earlier write-ups and decided items step. The body is one line naming the unit, then per entry `- <heading>: <rule>`, `  - Sites: <sites>` and `  - Citation: <citation>`. The printed URL must match the pull request URL pattern of the Classify step, and `<proposal n>` is its trailing digits. A failed push or create leaves the local commit and gives each entry its not-opened line.

      `git -C "<root>" push origin "chore/propose-<unit>"`

      `gh pr create --base "<integrationBranch>" --head "chore/propose-<unit>" --title "docs: propose conventions from <unit>" --body-file "<folder>/proposal-<unit>.txt"`
    - **Checks.** Run the line below with the Bash tool's timeout at 600000 ms. Exit 0, or a nonzero exit whose output says `no required checks reported` or `no checks reported`, goes on to the merge. A failed check, a timeout or any other exit leaves the pull request open.

      `gh pr checks "<proposal n>" --watch --required`
    - **Merge.** Run the line below. No `--auto` and no `--admin`, because the required checks decide and not this skill.

      `gh pr merge "<proposal n>" --squash --delete-branch --match-head-commit "<proposal sha>"`
    - **Merged or denied.** A merge that exits nonzero is not yet a denied merge, because `gh` also exits nonzero when the merge worked and deleting a branch failed. After a nonzero exit, and before the re-run or the open line, run the line below, where `MERGED` counts as merged and anything else or a failed read counts as denied. A merge denied after a no-checks answer runs the checks line and the merge line once more, because a new pull request's checks start a moment after it opens. Any other denied merge leaves it open.

      `gh pr view "<proposal n>" --json state --jq .state`
    - Last, rewrite `<folder>/<unit>.md`. `None.` goes away once a line is added.

14. **Print.** Print the text of `<folder>/<unit>.md` as last written, unchanged, because the saved file and the printed text must never differ. Print it as the final message's text, outside any code fence, because the reader reads plain lines. It prints on every run that reaches this step, a run where every entry was dropped included, because the reader needs `Dropped: <n>` to judge the list.
