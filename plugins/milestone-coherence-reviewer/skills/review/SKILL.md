---
name: review
description: Reviews a branch, pull request, range or the whole app for coherence, meaning whether the change fits how the rest of the app is already built, hands the findings back, files them as issues and opens and merges one convention pull request. Starts when the user types /milestone-coherence-reviewer:review or asks for a coherence or fit review.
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

- For no argument and a branch, an `integrationBranch` that is outside the safe set or does not resolve stops with this line, because only those scopes are cut from it, and a range never resolves it:

  `🔴 integrationBranch "<name>" does not resolve to a commit here; fix it in driver.json or fetch it.`

- A pull request that `gh` cannot read, whose URL names another repository, whose `state`, `baseRefName` or oid is outside what the Resolve the scope step allows, or whose head or base is not in the clone after the fetch stops with this line naming the reason, because the number alone would review the wrong change:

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
- After a compaction, read this file and the file of the step in progress again before the next command, because a compaction keeps only the first part of a skill and the rules of a step in progress are lost. In what the Read tool returns, `${CLAUDE_PLUGIN_ROOT}` is the folder two levels above this skill's base directory, because the Read tool substitutes no variable and the shell does not hold it.
- The safe set is letters, digits and `. _ / - ~ ^ @ { } # :`, with no leading `-`:

  `^[A-Za-z0-9._/~^@{}#:][A-Za-z0-9._/~^@{}#:-]*$`

- `git fetch` reads `:` and `^` in a name as a refspec, so a `baseRefName` and, in the Propose step, an `integrationBranch` must also match the fetch set:

  `^[A-Za-z0-9._][A-Za-z0-9._/-]*$`

- Agent text that enters an issue or pull request body is made inert, because GitHub would notify a person or link and close an issue: in the Summary and Acceptance lines of an issue and in the heading, rule and sites lines of a proposal body, outside a code span, every `&` is written `&amp;` first, because GitHub reads an entity such as `&num;12` as its character before it links or notifies, and then an `@` before a letter or digit, a `#` before a digit, the `-` of a `GH-` in any case before a digit and the `:` of a `://` carry `<!-- -->` behind them, because GitHub shows the marks as text inside a code span. Every citation, in the Design line of an issue and in the citation line of a proposal body too, is in a code span whose backtick run is one longer than the longest run in the citation, with one space inside each end, because a shorter run would end the span inside the citation.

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

4. **Resolve the scope.** This step ends with `<range>`, `<base>`, `<head>` and `<sha>`, the commit that `<head>` names. A ref resolves with the first line below, then with the second when the first does not resolve, and the name that resolved is the name used afterwards. A line resolves when it exits 0 and prints a sha that matches the pattern below, so an output outside the pattern and an exit of 128 do not resolve, because `^feature` and `^a..HEAD` print a rev-list word or fail and fit no form. The pattern is stated once, below the lines.

   `git -C "<root>" rev-parse --verify --quiet "<ref>^{commit}"`

   `git -C "<root>" rev-parse --verify --quiet "origin/<ref>^{commit}"`

   The pattern of a sha:

   `^[0-9a-f]{40}([0-9a-f]{24})?$`

   For `integrationBranch`, call the name that resolved `<ib>`. When the local name and `origin/<integrationBranch>` both resolve and the line below exits 0, `<ib>` is `origin/<integrationBranch>`, because a local branch behind its remote would put the other commits into the diff. Exit 1 keeps the local name and any other exit stops with the failed-command line.

   `git -C "<root>" merge-base --is-ancestor "<integrationBranch>" "origin/<integrationBranch>"`

   - No argument: resolve `integrationBranch` as above and take `<range>` as `<ib>...HEAD`, `<base>` as `<ib>` and `<head>` as `HEAD`.
   - Branch: resolve the ref, and a ref that resolves neither way stops with the no-form line. Resolve `integrationBranch` as above. Take `<range>` as `<ib>...<ref>`, with `<ref>` as the name that resolved, `<base>` as `<ib>` and `<head>` as that name.
   - Range: the separator is `...` when the text holds one and `..` otherwise, and text with more than one separator fits no form. An empty end is `HEAD`, and `<range>` is written with `HEAD` in its place, because git reads `..` alone as a path. Each end resolves with the first line only, and an end that does not resolve fits no form, because the diff would fail on it. Keep `<range>` as written apart from that, take `<base>` as the left end and `<head>` as the right end.
   - `app`: the empty tree comes from the line below and `<range>` is `<empty tree>..HEAD`. `<head>` is `HEAD`, and `<base>` is not used.

     `git -C "<root>" hash-object -t tree /dev/null`

   - Pull request: read it with the line below, where a nonzero exit stops with the pull request line holding the first stderr line.

     `gh pr view "<n>" --json number,state,url,baseRefName,headRefName,headRefOid,isCrossRepository,mergeCommit`

     With a URL argument, compare its `<owner>/<repo>` with the one in the printed `url`, ignoring case, and a difference stops with the pull request line. `headRefOid` and the merge commit's `oid` must pass the safe set, and `baseRefName` must pass the fetch set. `state` is `OPEN`, `CLOSED` or `MERGED`, and any other value stops. Never check out the pull request and never change directory.

     An `OPEN` or `CLOSED` pull request is fetched with the line below. Then `<headRefOid>` and `origin/<baseRefName>` must each resolve with the first resolve line, or the pull request line stops the run. Take `<range>` as `origin/<baseRefName>...<headRefOid>`, `<base>` as `origin/<baseRefName>` and `<head>` as `<headRefOid>`.

     `git -C "<root>" fetch origin "<baseRefName>" "pull/<n>/head"`

     A `MERGED` pull request has a `mergeCommit`, and one with none stops with the pull request line. When the merge commit does not resolve with the first resolve line, fetch with the line below and resolve it again. A merge commit still missing, or one with no parent, stops with the pull request line. Take `<range>` as `<mergeCommit>^...<mergeCommit>`, `<base>` as `<mergeCommit>^` and `<head>` as `<mergeCommit>`.

     `git -C "<root>" fetch origin "<baseRefName>"`

   A fetch line above that exits nonzero stops with the pull request line holding its first stderr line, not the failed-command line, because that line names the pull request.

   `<sha>` is the output the resolve line printed for `<head>`. For no argument and `app`, resolve `HEAD` with the first resolve line. A `HEAD` that does not resolve stops with the failed-command line and the reason `HEAD has no commit`, because that line prints no stderr.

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
   - A branch matching the first pattern below is `milestone-<number>` and one matching the second is `issue-<n>`, with the captured digits without leading zeros as the number:

     `^milestone-([0-9]+)-.+$`

     `^issue/([0-9]+)-.+$`

   - A pull request whose branch is neither is `pr-<n>`.
   - Any other branch is its slug. The branch slug is lowercase, one hyphen per run of characters other than letters and digits, trimmed of hyphens, cut at 80, then trimmed of trailing hyphens. Letters and digits are ASCII.
   - No branch, or a slug that comes out empty, is `app`.

   `<unit>` is made only of `a-z0-9-`, so it may stand in a path.

   Take `<tree>` from the line below, where a nonzero exit stops with the failed-command line. `<scope>` is `change` for no argument, a branch or a pull request, `app` for `app`, `app <pattern>` with the pattern folded to one line, and the range text as typed for a range.

   `git -C "<root>" rev-parse --verify --quiet "<sha>^{tree}"`

   Read `<folder>/<unit>.md` with the Read tool. `Reviewed:`, `Tree:` and `Scope:` count only when they stand at the start of a line above the first `## ` heading, because the text below it is the agent's. Call the `Reviewed:` value `<recorded>`. A recorded sha that does not match the pattern of the Resolve the scope step counts as a missing line, because it is file text and is about to enter a command. A file with no `Scope:` line counts as scope `change`, because the driver's file has none.

   Take the first case that fits:
   - No file, a missing `Reviewed:` or `Tree:` line, or a scope other than `<scope>` reviews the full scope.
   - `Reviewed:` equals `<sha>` or `Tree:` equals `<tree>`: print the file's text unchanged as the final message, outside any code fence, and end with no agent run, no save and nothing filed, because the saved write-up already answers this commit or this tree.
   - `<scope>` is `change` and the line below exits 0: narrow, unless the line after it prints a sha. Exit 1 or 128 reviews the full scope, because 128 means the clone holds no such commit. Any other exit stops with the failed-command line.

     `git -C "<root>" merge-base --is-ancestor "<recorded>" "<sha>"`

     Run the line below next. A printed sha reviews the full scope, because a merge brings other changes into the diff and they are not this change's drift. A nonzero exit stops with the failed-command line.

     `git -C "<root>" rev-list --merges --max-count=1 "<recorded>..<sha>"`

   - Scope `app` or a range reviews the full scope, because only a change has newer commits to isolate.

   `<scope base>` is the `<base>` the Resolve the scope step ended with, kept before narrowing changes `<base>`, because the decided items of the whole scope are read from it. Narrowing takes `<range>` as `<recorded>..<sha>` and `<base>` as `<recorded>`, unless the line below exits 0, where the full scope is already narrower than the recorded commit and `<range>` and `<base>` stay. Exit 1 narrows and any other exit stops with the failed-command line.

   `git -C "<root>" merge-base --is-ancestor "<recorded>" "<base>"`

7. **Diff file.** Run the emptiness line for the scope first: exit 0 means no change and stops with the nothing-to-review line, exit 1 means a change, and any other exit stops with the failed-command line. Then write the diff with the write line for the scope, where a nonzero exit stops with the failed-command line. Two lines because a configured external diff writes past `--output`, `--no-color` keeps the file plain text, `--no-textconv` and `--submodule=short` keep the change where a configured textconv or submodule log replaces it, and `-c core.quotePath=false` writes a path that is not ASCII as it is, so the agent can open it.

   For every scope but `app`:

   `git -C "<root>" diff --no-ext-diff --no-textconv --submodule=short --quiet "<range>"`

   `git -C "<root>" -c core.quotePath=false diff --no-color --no-ext-diff --no-textconv --submodule=short --output="<folder>/range.diff" "<range>"`

   For `app`, where the file holds the names of every file `sourceGlobs` match, because a pattern split across folders must be seen in one run. The `':(glob)<glob>'` word repeats once per `sourceGlobs` entry. For `app`, an empty `sourceGlobs` entry is ignored, and with no entry left the run stops with the nothing-to-review line before the lines below, because a diff with no pathspec lists every file.

   `git -C "<root>" -c core.quotePath=false diff --no-ext-diff --no-textconv --submodule=short --quiet "<empty tree>" HEAD -- ':(glob)<glob>' ...`

   `git -C "<root>" -c core.quotePath=false diff --no-color --no-ext-diff --no-textconv --submodule=short --name-only --output="<folder>/range.diff" "<empty tree>" HEAD -- ':(glob)<glob>' ...`

8. **Earlier write-ups and decided items.** Earlier write-up paths are every `*.md` directly in `<folder>`, as absolute paths, or `none`. Decided items are the lines between each commit's subject and its `Issue: #<n>` trailer in the output of the line below, which lists only the commits that carry the trailer, so the decisions of commits a narrowed run skips stay and a commit with no trailer blends into no other, or `none` when there are no such lines, and always `none` for `app`. The line names its pattern type and drops signatures, because a user's `grep.patternType` can empty it and `log.showSignature` adds text.

   `git -C "<root>" log --format=%B --no-show-signature --basic-regexp --grep="^Issue: #[0-9]" "<scope base>..<head>"`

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

12. **Route.** File each kept finding as a GitHub issue whose body follows `<issue contract>`, which is `${CLAUDE_PLUGIN_ROOT}/contracts/issue-body.json`. Read and follow [route.md](${CLAUDE_PLUGIN_ROOT}/skills/review/route.md).

13. **Propose.** Open one pull request that adds every kept entry of `proposals` to `.project/conventions.md`, because one reviewed change holds a review's conventions together. Read and follow [propose.md](${CLAUDE_PLUGIN_ROOT}/skills/review/propose.md).

14. **Print.** Print the text of `<folder>/<unit>.md` as last written, unchanged, because the saved file and the printed text must never differ. Print it as the final message's text, outside any code fence, because the reader reads plain lines. It prints on every run that reaches this step, a run where every entry was dropped included, because the reader needs `Dropped: <n>` to judge the list.
