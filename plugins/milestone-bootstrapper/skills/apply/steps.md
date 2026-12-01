# Steps

`apply` and `update` run these nine steps in this order, so a change here reaches both. A step holds its target, its command, what each exit maps to and the read-only preview `update` prints before it writes. The statuses are `written`, `unchanged`, `skipped` and `failed`; an exit this file maps to a status is not a failed step, and an exit it does not map is. Every command names the repo root with `--repo "<root>"`, so it runs from any folder.

Labels and branches are create-only, so no call passes `--force` or `--default-branch`, and the default branch is never touched, because an owner may set it to the integration branch on purpose.

A branch name read from `driver.json` with a character other than a letter, a digit, `.`, `_`, `/`, `-`, `+`, `#` or `@` goes into no command, and its preview line names it as not read, because a git ref may hold `$(...)` or a backtick and double quotes do not stop them.

CI runs before protection, because protection requires only the checks a generated workflow file reports.

## docs

- Target: `.project/<doc>.md` for each of conventions, design-philosophy, design-system, environment, library-manifest and config-catalog, and `.project/tokens.json`.
- Command, once per doc to run, with `--map` only when the doc has an entry to pass: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-project-docs.js" <doc> --map "<map file>" --repo "<root>"`
- Command, once after the six docs, which takes no map: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-project-docs.js" tokens --repo "<root>"`
- Map: one file per doc, made with `mktemp` and written with the Write tool, holding a JSON object keyed by the heading text without the doc name. A `captured` block is `{"state": "captured", "content": "<text>"}`, a `none` block that holds text is the same with state `none`, and a `[TBD]` block is `{"state": "tbd"}`. A `none` block with no text is left out. A doc with no entry to pass is run without `--map` when its file is absent, so a fresh repo ends with all 36 headings, and is not run when the file exists.
- Stdout: `seeded .project/<doc>`, `updated .project/<doc>` or `unchanged .project/<doc>`, then one `left [TBD]: <heading>` line per `tbd` entry.
- Exit 0: `seeded` and `updated` are written, `unchanged` is unchanged, and each `left [TBD]` heading is reported as unwritten.
- Exit 1: failed, the map or the arguments were bad.
- Exit 2: failed, a write did not complete.
- Exit 3: not a failed step. Stderr holds one `unmatched heading: <heading>` line per heading the doc lacks, and the doc is unchanged. Run the doc again with those headings omitted from the map, and report them as not in the doc.
- Exit 4: not a failed step. Stderr holds one `differs: <heading>` line per filled block that differs from the plan, and the doc is unchanged. Run the doc again with those headings omitted, keep each block as it is, report the headings as differing and name `/milestone-bootstrapper:update` as the way to change them.
- A run that exits 3 or 4 again is handled the same way. The omitted headings accumulate over the reruns of a doc, so each rerun holds fewer entries and the loop ends, and every other block is still filled.
- Preview: an absent doc is seed. A heading the plan holds as `captured`, or as `none` with text, is fill over an unfilled block, no change over an equal one and proposed replace over a filled one that differs. A `[TBD]` entry is left `[TBD]`. A heading of the doc that the plan does not name is live-only. Only the doc files are read.

## configs

- Target: `.milestone-config/driver.json`, `feeder.json` and `designer.json`.
- Rows: every `captured` row of the plan's configs table, grouped by its `File` cell, plus, for `driver.json`, the `protectedBranchProtection` and `integrationBranchProtection` rows of the plan's protection table when `captured`. The step never sets `permissionRules`. A `File` cell other than those three names is not run and is reported as unwritten. A row whose `Entry` is not an own key of `keys` in `${CLAUDE_PLUGIN_ROOT}/contracts/<kind>.schema.json` is put in no command, is reported as unwritten and is named, because the key sits inside the single quotes with the value. Each `Value` was parsed as JSON before the first write, so only the re-serialised JSON of that parse reaches `--set`.
- Command, once per file with at least one row, each row one `--set` argument in single quotes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" <driver|feeder|designer> --set '<key>=<json>' --repo "<root>"`
- Stdout: `wrote <path>` or `unchanged <path>`.
- Exit 0: `wrote` is written and `unchanged` is unchanged.
- Exit 1: failed, an unknown key, a wrong type, invalid JSON or an unreadable file, with the file unchanged.
- Preview: read the file. A plan key absent from it, or holding another parsed value, is set. A key of the file that the plan does not name is live-only. A key on the `retired` list of `${CLAUDE_PLUGIN_ROOT}/contracts/<kind>.schema.json` is proposed unset.

## labels

- Gate: gh.
- Target: the nine labels of `${CLAUDE_PLUGIN_ROOT}/contracts/labels.json` in the repo.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-labels.js" --repo "<root>"`
- Stdout: one `created label <name>` line per label made, then `labels: <n> created, <m> present`. A line starting `🔴 labels skipped` means the script found `gh` unusable.
- Exit 0: written when `<n>` is above 0, unchanged when it is 0, and skipped on the `🔴 labels skipped` line.
- Exit 1: failed, stderr starts with 🔴 and names the labels created before the failure.
- Preview: `gh label list --json name --limit 1000` against the contract file, case-insensitive. An absent label is create and an extra label is live-only.

## branches

- Gate: gh.
- Target: the `protectedBranch` and `integrationBranch` of `driver.json` on the remote.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-branches.js" --repo "<root>"`
- Stdout: one `created branch <name>` line per branch made, then `branches: <n> created, <m> present`. A line starting `🔴 branches skipped` means the script found `gh` unusable.
- Exit 0: written when `<n>` is above 0, unchanged when it is 0, and skipped on the `🔴 branches skipped` line.
- Exit 1: failed, stderr starts with 🔴, and an empty repo is named there.
- Preview: the two names of `driver.json`, each read with `gh api repos/<owner>/<name>/git/ref/heads/<branch>`, with the owner and name from `gh repo view --json nameWithOwner,defaultBranchRef`. A 404 is create. The default branch is shown and never changed.

## CI

- Target: `.github/workflows/ci.yml`.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/emit-ci-workflow.js" --repo "<root>"`
- Stdout: `Wrote <file>` or `<file> already matches the generated workflow; not rewritten.`
- Exit 0: `Wrote` is written and `already matches` is unchanged.
- Exit 1: failed, the arguments or `driver.json` were bad.
- Exit 2: failed, the file could not be written.
- Exit 3: unchanged, an existing file that differs is kept and its stderr line is reported.
- Exit 4: skipped, `integrationBranch`, `unitTestCmd` or `preflightCmd` is unset or `preflightCmd` is `github-ci`; report the stderr lines, which start with 🔴, and continue.
- Preview: an absent `ci.yml` is create. A present one is no change, and `node "${CLAUDE_PLUGIN_ROOT}/scripts/emit-ci-workflow.js" --check --branch "<integrationBranch>" --repo "<root>"` exits 0 when it is generated and 3 when it is hand-written.

## protection

- Gate: gh, only when a captured row holds `floor`. A row holding `none` or `external` needs no `gh`.
- Target: the branch protection of the protected and integration branches, from the two answers in `driver.json`.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-protection.js" --repo "<root>"`
- Stdout: one line per branch. `protection <branch>: wrote the <kind> floor, required checks: <list>` is written. `already meets the floor, nothing written`, `answer is <answer>, nothing written` and `no answer in driver.json, nothing written` are unchanged. `skipped, <reason>` is skipped and carries its reason. `🔴 protection on <branch> skipped` is skipped because `gh` is unusable.
- Exit 0: written, unchanged or skipped, as the line of each branch says.
- Exit 1: failed, stderr starts with 🔴 and the lines printed before it are the branches already handled.
- Preview: per branch whose answer is `floor`, `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-protection.js" --probe --branch "<branch>"`; `unavailable` is skipped. A `pull_request`, `required_status_checks` or `update` rule on `gh api repos/<owner>/<name>/rules/branches/<branch>` is skipped: ruleset. Otherwise `gh api repos/<owner>/<name>/branches/<branch>/protection` is read and the floor fields it does not meet are listed, the two checks only when the CI preview exits 0, and a 404 lists every field. `enforce_admins` true on the integration branch is refused: deadlock. `none` and `external` print the answer. A removal is never listed.

## CLAUDE.md pointer

- Target: `CLAUDE.md` at the repo root.
- Command: none, the skill writes the file.
- Skip with `🔴 CLAUDE.md skipped: <path> resolves outside the repo` when the path is a link whose target does not exist, or whose real path is outside the root. Check it with `test -L`, `test -e` and `realpath`. An absent path that is no link is inside the root.
- A link to a file inside the repo is written through.
- Read the file with one leading BOM stripped and CRLF folded. A file that already names `.project/` is unchanged and nothing is asked.
- Otherwise build the block below with one line per doc that exists in `.project/` after the docs step and none for a doc that does not, show it, and ask once whether to add it. A yes appends it after one blank line at the end of the file, or creates `CLAUDE.md` holding only the block when the file is absent. A no, or a question nobody answered, leaves the file as it is.
- The block names the docs as words and paths and never as an `@` import, because an import loads the whole doc at launch.
- Preview: an absent file is create with the block, a file naming `.project/` is no change, and any other file is append the block.

```markdown
## Standing docs

Read the doc that matches the task before you change code.

- `.project/conventions.md`: naming, layout, test patterns, commit format and versioning
- `.project/design-philosophy.md`: what the system optimizes for, its layers, its one-way doors and its failure rules
- `.project/design-system.md`: color, type, spacing and component rules for UI work
- `.project/environment.md`: environments, data stores, services and deployment targets
- `.project/library-manifest.md`: the pinned runtime, the approved libraries and the rule for adding one
- `.project/config-catalog.md`: configuration keys and their shapes, never their values
- `.project/tokens.json`: the design tokens of design-system.md as data
```

## permission rules

- Target: `.claude/settings.local.json` and `info/exclude` of the clone, holding the rules of `${CLAUDE_PLUGIN_ROOT}/contracts/permission-rules.json`; the declined answer is in `driver.json`.
- Compare first, with reads only. `driver.json` holding `permissionRules` as `declined`, or `permissions.allow` and `permissions.deny` of the settings file holding every rule, makes the step unchanged and nothing is asked.
- Otherwise show the rules and ask once per run whether to add them to `.claude/settings.local.json`.
- Yes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/add-permission-rules.js" --repo "<root>"`, which merges the rules and adds the file to `info/exclude` when nothing ignores it. Stdout is `permission rules added: <n>`, written when `<n>` is above 0 and unchanged when it is 0.
- No: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" driver --set 'permissionRules="declined"' --repo "<root>"`. The settings file stays unchanged, the step is written, and the run never asks again because the compare finds `declined`. Exit 1 of this command is a failed step.
- Unanswered: neither command runs, the step is skipped and the question is reported.
- Exit 0: written when `<n>` is above 0 and unchanged when it is 0, as above.
- Exit 1: failed, stderr is one line naming the file or the git call that failed.
- Exit 2: failed, a usage error.
- Preview: `declined` prints declined, not asked. Otherwise each missing `allow` or `deny` string is add, the exclude line is add when `git check-ignore -q --no-index .claude/settings.local.json` exits 1, and a rule the contract file does not hold is live-only.

## .worktreeinclude

- Target: `.worktreeinclude` at the repo root, one file name per line.
- Command: none, the skill writes the file.
- Skip with `🔴 .worktreeinclude skipped: <path> resolves outside the repo` when the path is a link whose target does not exist, or whose real path is outside the root. Check it with `test -L`, `test -e` and `realpath`. An absent path that is no link is inside the root.
- A link to a file inside the repo is written through.
- Names: the plan row's JSON array. A name that is not a string, is empty, is absolute (it starts with `/` or `\`, or with a drive letter and `:`), has a `..` part when split on `/` and `\`, or holds a line break is not written and is named in the report.
- Read the file with one leading BOM stripped and CRLF folded. Append each valid name the file lacks, in plan order, one per line, and remove or reorder none. With no name to append the step is unchanged and the file is not written. Write the result with LF ends and a final newline.
- Preview: a missing name is add and an extra name is live-only.
