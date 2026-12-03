---
name: update
description: This skill should be used when the user asks to run "/milestone-bootstrapper:update", after /milestone-bootstrapper:plan wrote the plan. It compares the nine bootstrap steps with the plan, prints what each would create or change before writing anything, proposes changes to filled docs one heading at a time, lists live items the plan does not name, and deletes nothing.
argument-hint: "[plan path]"
disable-model-invocation: true
---

# update

`update` runs the nine steps of [steps.md](${CLAUDE_PLUGIN_ROOT}/skills/apply/references/steps.md) against the plan that `plan` wrote, in that file's order, so a step change there reaches `update` with no edit here. It differs from `apply` in that it reads every target and prints a diff before it writes, and writes only after a yes. The plan's format is defined once, in [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/plan-template.md).

The plugin root is `${CLAUDE_PLUGIN_ROOT}`. The files this skill reads name it as the variable CLAUDE_PLUGIN_ROOT, which the shell does not hold, because only a SKILL.md is substituted, so put this path in its place in every command and every read.

## Stop rules

- The path, plan-as-data, quoting, map-file, failed-step and no-commit stop rules of [apply](${CLAUDE_PLUGIN_ROOT}/skills/apply/SKILL.md) and its loop steps 1 to 3 hold here unchanged. Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/plan-template.md) first, because the allowed character set of the path check lives there, then apply's SKILL.md and [steps.md](${CLAUDE_PLUGIN_ROOT}/skills/apply/references/steps.md).
- Nothing is written before the diff is printed and answered yes, because the diff is the only way the owner sees what changes.
- A filled doc section changes only through `write-project-docs.js` with `--replace` after a yes for that heading, and a retired config key is removed only through `write-config.js` with `--unset` after a yes for that key, because a doc section or a key can hold the owner's own work.
- Nothing is deleted: no label, branch, doc, doc section, workflow file, permission rule, `.worktreeinclude` name or config key besides the retired key above. Labels and branches stay create-only as steps.md says: no label description is edited and the default branch is left as it is.
- No state file is read or written, because each step writes nothing on a matching target.
- When nobody can answer a question (a headless or scheduled run, or the user said not to ask), it counts as a no: the last message prints each open question as one line that starts with 🔴, names its item (a heading for a proposed replace, a key for a proposed unset) and ends with `?`, because an unattended run never ends a turn waiting on a human.

## Loop

1. **Resolve the root and the plan path.** Run `git rev-parse --show-toplevel`. Exit 128 with `not a git repository` on stderr means the working directory is the root, and any other exit ends the run with its stderr line. Then take and check the plan path as step 1 of `apply` does, and refuse a bad path as it does. Nothing else runs before this check.
2. **Read the plan.** Read it as step 2 of `apply` does, with the read rules of the diff pass.
3. **Probe `gh`.** Probe as step 3 of `apply` does, which gates the steps that steps.md marks `Gate: gh`.
   - A gated step whose gate applies and that has rows to preview and `gh` missing or signed out prints one line in place of its diff, `🔴 <step> skipped: gh is missing or signed out; run gh auth login, then run update again`, and the six local steps still preview and run. A labels section that is all `none` prints `labels: live-only not read, gh is missing or signed out; run gh auth login`, with no 🔴, because nothing waits on a human.
   - A gated step whose gate applies and that has rows to preview, in a repo with no git remote, prints `🔴 <step> skipped: the repo has no git remote; add one, then run update again` and makes no `gh` call, and a labels section that is all `none` prints `labels: live-only not read, the repo has no git remote`, with no 🔴.
4. **Diff pass.** For each `##` step of steps.md in order, read the plan section of the same name and run that step's Preview line, with reads only and before any write. Every read strips a BOM and folds CRLF.
   - A `none` row creates and changes nothing, so its creates are not listed, except in docs, which always runs as steps.md says, so a `none` block that holds text is a fill and an absent doc is a seed whatever the states. The reads of the step still run for the live-only list (labels, config keys, permission rules, `.worktreeinclude` names), and the configs read always runs for the retired keys. Docs are previewed heading by heading as steps.md says, because every heading has its own block. CI, protection and the CLAUDE.md pointer have no live-only item, so with a `none` row they read nothing.
   - Print one block per step: the creates and changes in the words of its Preview line (`seed`, `fill`, `set`, `create`, `add`, `append the block`, `skipped`, `refused: deadlock`), `proposed replace` for each filled doc heading that differs from the plan, and `proposed unset` for each retired key in a config file.
   - A `driver.json` value that a `captured` plan row sets is the value that the branches, protection and CI previews use, because the configs step has not set it yet. A `ci.yml` that the CI preview creates counts as generated for the protection preview, and the CLAUDE.md block counts the docs that the docs step seeds, because none of them exists on disk yet.
   - A `[TBD]` entry is left and named. A `labels: live-only not read` line of step 3 does not count as a step that was `not read`, because an all-`none` section has no change to compare.
   - A key counts as named when any plan row names it, the protection rows and `permissionRules` included.
   - With the configs preview `not read`, print `skipped` for branches, CI and protection in place of their diff, because step 7 does not run them.
5. **Live-only list.** Print the live-only items the Preview lines name in one list at the end of the diff, each with its step: a label, config key, doc heading, permission rule or `.worktreeinclude` name that exists live and that the plan does not name. They are left in place. A branch or a workflow file other than the ones the plan names is not listed. A live-only list is not a change.
6. **Ask.** With no change in the diff, ask nothing, make 0 writes and go to the report, and print `No changes: every step matches the plan.` unless a step or a branch was `not read` or `skipped`, because then not every step was compared. Otherwise ask in this order:
   - Ask one yes for the diff as a whole. A no to the diff ends the run with 0 writes and nothing more is asked.
   - Ask one question per proposed replace, naming the heading as `<doc>.md#<heading>`.
   - Ask one question per proposed unset, naming the key.
   - The CLAUDE.md pointer and the permission rules are in the diff as previews. Their questions are never in the diff question: they ask once, in their own step, as steps.md says, because their yes writes outside the plan, so nothing is asked twice. `permissionRules` set to `declined` in `driver.json` prints `declined, not asked`, and that step has no question.
   - With nobody to answer, make no writes at all: print the diff and the live-only list, then each open question as a 🔴 line by the stop rule, the diff question, each proposal and the two step questions included. A `[TBD]` entry stays as it is.
7. **Write.** Run the steps of steps.md in its order, each through its own command with each exit read as steps.md maps it. A step whose preview is no change runs nothing. A step, or a branch of the protection step, whose preview is `not read` is not run, because the owner never saw what it would write, and the branches step is not run when either of its names is `not read`, because `provision-branches.js` takes both from driver.json; a protection branch shown as `create with the branches step` is `not read` when the branches step is not run, because that branch is never made; protection then passes `--only` for the other branch when its row is `captured` and its preview was read, and otherwise does not run. When the configs preview is `not read`, branches, CI and protection are not run either, because they read `driver.json`, and the report gives each `skipped` with that reason.
   - docs: run the writer once per doc without `--replace`, with exit 3 and 4 handled as steps.md says. Its map leaves out each heading shown as `proposed replace`, because that run would exit 4. For each doc with a heading answered yes, run it once more with `--replace` and a map holding only the headings answered yes, in the map format and file naming of steps.md. A no leaves the block as it is.
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-project-docs.js" <doc> --map "<map file>" --replace --repo "<root>"`
   - configs: after the `--set` run, remove a retired key after its own yes, with one call per file holding one `--unset '<key>'` for each key answered yes, and only a key on the `retired` list of `${CLAUDE_PLUGIN_ROOT}/contracts/<kind>.schema.json` enters the command.
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/write-config.js" <driver|feeder|designer> --unset '<key>' --repo "<root>"`
   - Every other call is the one steps.md holds. It never passes `--force` or `--default-branch`.
8. **Report.** Print one line per step in the order of steps.md, `<step>: <status> <detail>`, with the statuses `written`, `unchanged`, `skipped` (a path outside the repo, a missing `gh`, a missing git remote, a folder that is no git repository, a `not read` preview with its line, a CI exit 4, a protection `skipped, <reason>` line, a question nobody answered) and `unwritten` (step 4 of `apply` says when). A proposal answered no is `kept`, and so is the CLAUDE.md pointer answered no. Then each `[TBD]` entry left, and each 🔴 line last.
