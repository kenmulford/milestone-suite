# Steps

`apply` and `update` run these nine steps in this order, so a change here reaches both. A step holds its target, its command, what each exit maps to and the read-only preview `update` prints before it writes. The statuses are `written`, `unchanged`, `skipped`, `failed`, `kept` and `unwritten`, and the Report step of apply's SKILL.md says what each means; an exit this file maps to a status is not a failed step, and an exit it does not map is. Every command names the repo root with `--repo "<root>"`, so it runs from any folder. A Preview read that exits non-zero, other than an exit or a 404 that the Preview maps, prints `<step>: not read, <first stderr line>` in place of the diff of that step, and the other steps still preview; in the protection Preview a failed read of one branch makes only that branch `not read` (`protection <branch>: not read, <first stderr line>`), because the other branch was read, while a failure of the probe or of `gh repo view` still covers the step.

Labels and branches are create-only, so no call passes `--force` or `--default-branch`, and the default branch is never touched, because an owner may set it to the integration branch on purpose.

A branch name from `driver.json` or the plan with a character outside the set that [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) lists under Allowed characters goes into no command, and its preview line names it as not read.

In a `gh api` path of the branches and protection previews a branch name is percent-encoded, so `/` is `%2F`, `+` is `%2B`, `#` is `%23` and `@` is `%40`, except in `git/ref/heads/<branch>`, where `/` stays and the other three are encoded, because that endpoint takes the name as path segments and the others take it as one segment. Every `gh api` call ends with `--hostname "<host>"`, the host of the `url` that `gh repo view` prints without its port, because `gh` refuses a port there and a repo on another host is not on github.com.

CI runs before protection, because protection requires only the checks a generated workflow file reports.

The skill writes `CLAUDE.md` and `.worktreeinclude` itself, and reads each with one leading BOM stripped and CRLF folded. It skips a file with `🔴 <name> skipped: <path> resolves outside the repo` when the path is a link whose target does not exist, or whose real path is outside the root, because a write would leave the repo; check it with `test -L`, `test -e` and `realpath`. An absent path that is no link is inside the root. A link to a file inside the repo is written through.

## docs

- Target: `.project/<doc>.md` for each of conventions, design-philosophy, design-system, environment, library-manifest and config-catalog, and `.project/tokens.json`.
- Docs runs on every plan, whatever the states of its entries, because a `none` block that holds text is written and a fresh repo ends with all 36 headings.
- Command, once per doc to run, with `--map` only when the doc has an entry to pass: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-project-docs.js" <doc> --map "<map file>" --repo "<root>"`
- Command, once after the six docs, which takes no map: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-project-docs.js" tokens --repo "<root>"`
- Map: one file per doc, `<doc>.json`, written with the Write tool into a folder made once for the run with `mktemp -d`, because the Write tool refuses to overwrite a file nobody read. It holds a JSON object keyed by the heading text without the doc name. A `captured` block is `{"state": "captured", "content": "<text>"}`, a `none` block that holds text is written the same way with state `none`, and a `[TBD]` block is `{"state": "tbd"}`. A `none` block with no text is not written and is left out. A rerun after exit 3 or 4 and the `--replace` run of `update` write their map to a new name in the same folder, `<doc>-2.json`, `<doc>-3.json`, for the same reason. A doc with no entry to pass is run without `--map` when its file is absent, and is not run when the file exists.
- Stdout: `seeded .project/<doc>`, `updated .project/<doc>` or `unchanged .project/<doc>`, then one `left [TBD]: <heading>` line per `tbd` entry.
- Exit 0: `seeded` and `updated` are written, `unchanged` is unchanged, and each `left [TBD]` heading is reported as unwritten.
- Exit 1: failed, the map or the arguments were bad, the edit would change the headings of the doc, or a block to be changed holds a line that could start a section. In the `--replace` run of `update` a refusal worded `the block of "<name>" holds the line "<line>"` is no failed step: run the doc again without that heading, leave the block as it is and report the heading with the line, because only the owner can move that line. A refusal worded `content for "<name>" holds the line "<line>"` is a failed step, because the plan's text is at fault and the owner corrects the plan.
- Exit 2: failed, a write did not complete or the doc is not UTF-8.
- Exit 3: not a failed step. Stderr holds one `unmatched heading: <heading>` line per heading the doc lacks, and the doc is unchanged. Run the doc again with those headings omitted from the map, and report them as not in the doc.
- Exit 4: not a failed step. Stderr holds one `differs: <heading>` line per filled block that differs from the plan, and the doc is unchanged. Run the doc again with those headings omitted, keep each block as it is, report the headings as differing and name `/milestone-bootstrapper:update` as the way to change them.
- A run that exits 3 or 4 again is handled the same way. The omitted headings accumulate over the reruns of a doc, so each rerun holds fewer entries and the loop ends, and every other block is still filled.
- Preview: an absent doc is seed. A heading the plan holds as `captured`, or as `none` with text, is fill over an unfilled block, no change over an equal one and proposed replace over a filled one that differs. A `[TBD]` entry is left `[TBD]`. A heading the plan names that the doc lacks is `not in the doc` and no change. A heading of the doc that the plan does not name is live-only. Only the doc files are read.

## configs

- Target: `.milestone-config/driver.json`, `feeder.json` and `designer.json`.
- Rows: every `captured` row of the plan's configs table, grouped by its `File` cell, plus, for `driver.json`, the `protectedBranchProtection` and `integrationBranchProtection` rows of the plan's protection table when `captured`. The step never sets `permissionRules`. A `File` cell other than those three names is not run and is reported as unwritten. A row whose `Entry` is not an own key of `keys` in `${CLAUDE_PLUGIN_ROOT}/contracts/<kind>.schema.json` is put in no command, is reported as unwritten and is named, because the key sits inside the single quotes with the value. Each `Value` was parsed as JSON before the first write, so only the re-serialised JSON of that parse reaches `--set`.
- Command, once per file with at least one row, each row one `--set` argument in single quotes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" <driver|feeder|designer> --set '<key>=<json>' --repo "<root>"`
- Stdout: `wrote <path>` or `unchanged <path>`.
- Exit 0: `wrote` is written and `unchanged` is unchanged.
- Exit 1: failed, an unknown key, a wrong type, invalid JSON or an unreadable file, with the file unchanged.
- Preview: read the file. A plan key absent from it, or holding another parsed value, is set. A key on the `retired` list of `${CLAUDE_PLUGIN_ROOT}/contracts/<kind>.schema.json` is proposed unset and is not listed live-only. Any other key of the file that the plan does not name is live-only.

## labels

- Gate: gh.
- Target: the nine labels of `${CLAUDE_PLUGIN_ROOT}/contracts/labels.json` in the repo.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-labels.js" --repo "<root>"`
- Stdout: one `created label <name>` line per label made, then `labels: <n> created, <m> present`.
- Exit 0: written when `<n>` is above 0, unchanged when it is 0, and skipped on a `🔴 labels skipped` line, which means the script found `gh` unusable.
- Exit 1: failed, stderr starts with 🔴 and names the labels created before the failure.
- Preview: `gh label list --json name --limit 1000` against the contract file, case-insensitive. No output of the command means no label, because `gh` prints nothing for a repo with no label. An absent label is create and an extra label is live-only.

## branches

- Gate: gh.
- Target: the `protectedBranch` and `integrationBranch` of `driver.json` on the remote.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-branches.js" --repo "<root>"`
- Stdout: one `created branch <name>` line per branch made, then `branches: <n> created, <m> present`.
- Exit 0: written when `<n>` is above 0, unchanged when it is 0, and skipped on a `🔴 branches skipped` line, which means the script found `gh` unusable.
- Exit 1: failed, stderr starts with 🔴, and an empty repo is named there.
- Preview: the two names of `driver.json`, each read with `gh api repos/<owner>/<name>/git/ref/heads/<branch> --hostname "<host>"`, with the owner, name and host from `gh repo view --json nameWithOwner,url,defaultBranchRef`. A read counts as present only when its `ref` equals `refs/heads/<branch>`, because an answer for another ref is not this branch. A 404 is create. The default branch is shown and never changed.

## CI

- Target: `.github/workflows/ci.yml`.
- Command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/emit-ci-workflow.js" --repo "<root>"`
- Stdout: `Wrote <file>` or `<file> already matches the generated workflow; not rewritten.`
- Exit 0: `Wrote` is written and `already matches` is unchanged.
- Exit 1: failed, the arguments or `driver.json` were bad.
- Exit 2: failed, the file could not be written.
- Exit 3: unchanged, an existing file that differs is kept and its stderr line is reported.
- Exit 4: skipped, `integrationBranch`, `unitTestCmd` or `preflightCmd` is unset or `preflightCmd` is `github-ci`; report the stderr lines, which start with 🔴, and continue.
- Preview: an absent `ci.yml` is create, and `skipped` when `integrationBranch`, `unitTestCmd` or `preflightCmd` is unset or `preflightCmd` is `github-ci`, because the script exits 4 for those. A present one is no change, and `node "${CLAUDE_PLUGIN_ROOT}/scripts/emit-ci-workflow.js" --check --branch "<integrationBranch>" --repo "<root>"` exits 0 when it is generated and 3 when the file cannot stand for the required checks, and its reason is printed.

## protection

- Gate: gh, only when a captured row holds `floor`. A row holding `none` or `external` needs no `gh`. Equal branch names with only the protected row `captured` need no `gh`.
- Target: the branch protection of the protected and integration branches, from the two answers in `driver.json`.
- Command, with `--only protected` or `--only integration` when exactly one of the two rows is `captured` and no `--only` when both are, because an answer already in `driver.json` is not applied for a row the plan leaves `[TBD]` or `none`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-protection.js" [--only <protected|integration>] --repo "<root>"`
- With no `captured` row the command does not run.
- Stdout: one line per branch. `protection <branch>: wrote the <kind> floor, required checks: <list>` is written. `already meets the floor, nothing written`, `answer is <answer>, nothing written`, `no answer in driver.json, nothing written` and `the integration answer governs the shared branch, nothing written` are unchanged. `skipped, <reason>` is skipped and carries its reason. `🔴 protection on <branch> skipped` is skipped because `gh` is unusable. `the protected answer is unused, because both names are <branch>` is a note beside the line of that branch, which takes its status from the other line.
- Exit 0: written, unchanged or skipped, as the line of each branch says.
- Exit 1: failed, stderr starts with 🔴 and the lines printed before it are the branches already handled.
- Preview: equal branch names give one line, from the integration answer, and no change with no `gh` call when only the protected row is `captured`. With two names, one `captured` row gives only that row's branch. Per branch whose answer is `floor`, `node "${CLAUDE_PLUGIN_ROOT}/scripts/provision-protection.js" --probe --branch "<branch>" --repo "<root>"`; `unavailable` is skipped. The owner, name and host come from `gh repo view --json nameWithOwner,url`. A `pull_request`, `required_status_checks` or `update` rule on `gh api repos/<owner>/<name>/rules/branches/<branch> --paginate --hostname "<host>"` is skipped: ruleset. Otherwise `gh api repos/<owner>/<name>/branches/<branch>/protection --hostname "<host>"` is read and the floor fields it does not meet are listed, the two checks only when `node "${CLAUDE_PLUGIN_ROOT}/scripts/emit-ci-workflow.js" --check --branch "<branch>" --repo "<root>"` exits 0 for that branch. A 404 whose text holds `Branch not protected` lists every field, and any other 404 means the branch does not exist: `create with the branches step` when the branches preview creates it, else `not read`. `enforce_admins` true on the integration branch is refused: deadlock. `none` and `external` print the answer. A removal is never listed.

## CLAUDE.md pointer

- Target: `CLAUDE.md` at the repo root.
- Command: none, the skill writes the file.
- Skip with `🔴 CLAUDE.md skipped: <path> resolves outside the repo`.
- A file that already names `.project/` is unchanged and nothing is asked.
- Otherwise build the block below with one line per doc that exists in `.project/` after the docs step and none for a doc that does not, show it, and ask once whether to add it. A yes appends it after one blank line at the end of the file, in the file's own line ending (CRLF when its first line ends in CRLF, else LF) and with any BOM it has kept, or creates `CLAUDE.md` holding only the block when the file is absent. A no leaves the file as it is and the step is `kept`. A question nobody answered also leaves the file as it is and the step is `skipped`.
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
- In a folder that is no git repository the step asks nothing and is skipped with `permission rules skipped: the folder is not a git repository`, because `info/exclude` is where the settings file is kept out of commits.
- Otherwise show the rules and ask once per run whether to add them to `.claude/settings.local.json`.
- Yes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/add-permission-rules.js" --repo "<root>"`, which merges the rules and adds the file to `info/exclude` when nothing ignores it. Stdout is `permission rules added: <n>`, then `not ignored: a later ignore rule re-includes .claude/settings.local.json` when git still does not ignore the file with its line in `info/exclude`, which the report prints as one line and which changes no status.
- No: `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" driver --set 'permissionRules="declined"' --repo "<root>"`. The settings file stays unchanged, the step is written, and the run never asks again because the compare finds `declined`. Exit 1 of this command is a failed step.
- Unanswered: neither command runs, the step is skipped and the question is reported.
- Exit 0: written when `<n>` is above 0 and unchanged when it is 0.
- Exit 1: failed, stderr is one line naming the file or the git call that failed.
- Exit 2: failed, a usage error.
- Preview: `declined` prints declined, not asked, and a folder that is no git repository prints `permission rules skipped: the folder is not a git repository`. Otherwise each missing `allow` or `deny` string is add, the exclude line is add only when a rule is missing, `git check-ignore -q --no-index .claude/settings.local.json` exits 1 and the file that `git rev-parse --git-path info/exclude` names does not already hold it, and a rule the contract file does not hold is live-only.

## .worktreeinclude

- Target: `.worktreeinclude` at the repo root, one file name per line.
- Command: none, the skill writes the file.
- Skip with `🔴 .worktreeinclude skipped: <path> resolves outside the repo`.
- Names: the plan row's JSON array. A name that is not a string, is empty, is absolute (it starts with `/` or `\`, or with a drive letter and `:`), has a `..` part when split on `/` and `\`, or holds a line break is not written and is named in the report.
- Append each valid name the file lacks, in plan order, one per line, and remove or reorder none. With no name to append the step is unchanged and the file is not written. Write the result with LF ends and a final newline.
- Preview: a missing name is add and an extra name is live-only.
