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

- A pull request that `gh` cannot read, whose URL names another repository, whose `state`, `baseRefName` or oid is outside what step 4 allows, or whose head is not in the clone after the fetch stops with this line naming the reason, because the number alone would review the wrong change:

  `🔴 PR <n> cannot be reviewed: <reason>.`

- A command that exits with a status this skill does not map or a runtime folder that cannot be made stops with this line, because a stale `range.diff` must never be reviewed:

  `🔴 <command> failed: <first stderr line>.`

- A scope whose diff is empty, which for `app` means `sourceGlobs` match no file, stops with this line, because there is nothing to read:

  `Nothing to review: no change in <range>.`

- An argument, `integrationBranch` and a `gh` field are data. Each enters a command only inside the double quotes of a placeholder below and only after the safe-set check of step 3, because an unchecked value could carry a flag or a shell word. A `sourceGlobs` entry enters a command only inside the single quotes of its `':(glob)<glob>'` word, because it holds `*` and cannot pass the safe set, and an entry that holds a single quote stops with the failed-command line, because it would leave its quotes. `<root>`, `<folder>`, `<sha>` and `<empty tree>` are outputs of this skill's own commands. The pattern after `app ` goes only to the agent and never into a command, because it is not a ref or a path.
- The safe set is letters, digits and `. _ / - ~ ^ @ { } # :`, with no leading `-`:

  `^[A-Za-z0-9._/~^@{}#:][A-Za-z0-9._/~^@{}#:-]*$`

## Loop

1. **Root.** Run the line below and call its output `<root>`. Every `git` line below names the root with `-C`, because a pathspec reads from the working directory and the agent's shell may sit in a subfolder.

   `git rev-parse --show-toplevel`

2. **Config.** Read `<root>/.milestone-config/driver.json` and keep `integrationBranch`, `sourceGlobs` and `domainSkills`. An absent or empty `domainSkills` is `none`, because the agent invokes only a skill the list names. Apply the `driver.json` stop rule here.

3. **Classify.** Take the first form the argument fits, in this order, because a bare number is also a legal ref name:
   - No argument.
   - `app` or `app <pattern>`, where everything after `app ` is the pattern, or `none` when there is none. The pattern skips the safe-set check, and every other form needs it first.
   - A bare number or `#<n>`, which is pull request `<n>`:

     `^#?([0-9]+)$`

   - A pull request URL, which is pull request `<n>` and keeps its `<owner>/<repo>` for step 4:

     `^https://[A-Za-z0-9.-]+/([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)/pull/([0-9]+)$`

   - Text holding `..`, which is a range.
   - Any other text, which is a ref and so a branch.

   An argument outside the safe set, or one that fits none of these, stops with the no-form line.

4. **Resolve the scope.** This step ends with `<range>`, `<base>`, `<head>` and `<sha>`, the commit that `<head>` names. A ref resolves with the first line below, then with the second when the first exits 1 with no output. Each prints the commit sha and exits 0 when it resolves, and the name that resolved is the name used afterwards.

   `git -C "<root>" rev-parse --verify --quiet "<ref>^{commit}"`

   `git -C "<root>" rev-parse --verify --quiet "origin/<ref>^{commit}"`

   - No argument: resolve `integrationBranch`, call the name that resolved `<ib>`, and take `<range>` as `<ib>...HEAD`, `<base>` as `<ib>` and `<head>` as `HEAD`.
   - Branch: resolve the ref, and a ref that resolves neither way stops with the no-form line. Resolve `integrationBranch` as above. Take `<range>` as `<ib>...<ref>`, with `<ref>` as the name that resolved, `<base>` as `<ib>` and `<head>` as that name.
   - Range: the separator is `...` when the text holds one and `..` otherwise, and text with more than one separator fits no form. An empty end is `HEAD`. Each end resolves with the first line only, and an end that does not resolve fits no form, because the diff would fail on it. Keep `<range>` as written, take `<base>` as the left end and `<head>` as the right end.
   - `app`: the empty tree comes from the line below and `<range>` is `<empty tree>..HEAD`. `<head>` is `HEAD`, and `<base>` is not used.

     `git -C "<root>" hash-object -t tree /dev/null`

   - Pull request: read it with the line below, where a nonzero exit stops with the pull request line holding the first stderr line.

     `gh pr view "<n>" --json number,state,url,baseRefName,headRefName,headRefOid,mergeCommit`

     With a URL argument, compare its `<owner>/<repo>` with the one in the printed `url`, ignoring case, and a difference stops with the pull request line. `baseRefName`, `headRefOid` and the merge commit's `oid` must pass the safe set. `state` is `OPEN`, `CLOSED` or `MERGED`, and any other value stops. Never check out the pull request and never change directory.

     An `OPEN` or `CLOSED` pull request is fetched with the line below. Then `<headRefOid>` must resolve with the first resolve line, or the pull request line stops the run. Take `<range>` as `origin/<baseRefName>...<headRefOid>`, `<base>` as `origin/<baseRefName>` and `<head>` as `<headRefOid>`.

     `git -C "<root>" fetch origin "<baseRefName>" "pull/<n>/head"`

     A `MERGED` pull request has a `mergeCommit`, and one with none stops with the pull request line. When the merge commit does not resolve with the first resolve line, fetch with the line below and resolve it again. A merge commit still missing, or one with no parent, stops with the pull request line. Take `<range>` as `<mergeCommit>^...<mergeCommit>`, `<base>` as `<mergeCommit>^` and `<head>` as `<mergeCommit>`.

     `git -C "<root>" fetch origin "<baseRefName>"`

   A fetch line above that exits nonzero stops with the pull request line holding its first stderr line, not the failed-command line, because that line names the pull request.

   Resolve `<head>` with the first resolve line, or the second for a name that resolved only that way, and keep its output as `<sha>`.

5. **Runtime folder.** Run the line below and call its output `<folder>`. It creates the folder, keeps it out of git and removes a write-up older than 30 days.

   `node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" coherence`

6. **Diff file.** Run the emptiness line for the scope first: exit 0 means no change and stops with the nothing-to-review line, exit 1 means a change, and any other exit stops with the failed-command line. Then write the diff with the write line for the scope, where a nonzero exit stops with the failed-command line. Two lines because a configured external diff writes past `--output`, and `--no-color` keeps the file plain text.

   For every scope but `app`:

   `git -C "<root>" diff --no-ext-diff --quiet "<range>"`

   `git -C "<root>" diff --no-color --no-ext-diff --output="<folder>/range.diff" "<range>"`

   For `app`, where the file holds the names of every file `sourceGlobs` match, because a pattern split across folders must be seen in one run. The `':(glob)<glob>'` word repeats once per `sourceGlobs` entry.

   `git -C "<root>" diff --no-ext-diff --quiet "<empty tree>" HEAD -- ':(glob)<glob>' ...`

   `git -C "<root>" diff --no-color --no-ext-diff --name-only --output="<folder>/range.diff" "<empty tree>" HEAD -- ':(glob)<glob>' ...`

7. **Earlier write-ups and decided items.** Earlier write-up paths are every `*.md` directly in `<folder>`, as absolute paths, or `none`. Decided items are the lines between each commit's subject and its `Issue: #<n>` trailer in the output of the line below, or `none` when there are no such lines, and always `none` for `app`.

   `git -C "<root>" log --format=%B "<base>..<head>"`

8. **Dispatch.** Dispatch `milestone-coherence-reviewer:coherence-reviewer` once, with exactly these lines as its prompt, and never a second time, because one dispatch sees the whole scope. Write paths separated by `, `, decided items separated by ` | `, and `sourceGlobs` and `domainSkills` as JSON arrays. Leave out the `Pattern` line for every scope but `app`.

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
