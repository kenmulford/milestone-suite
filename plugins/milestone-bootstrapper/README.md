# milestone-bootstrapper

Reads a repo, proposes a value for each setup entry and writes one plan file you confirm once. Applying the plan writes standing docs, config, labels, branches, CI and protection. Nothing that exists is overwritten without a yes.

Needs Claude Code 2.1.299 or later and Node 22 or later.

    /plugin install milestone-bootstrapper --marketplace kenmulford/milestone-suite

## Skills

| Skill | Started by | What it does |
| --- | --- | --- |
| `/milestone-bootstrapper:plan` | you or Claude | Reads the repo, proposes every entry, asks what the repo does not show and the six answers below, and writes the plan file. |
| `/milestone-bootstrapper:apply` | you only (user-only) | Writes the plan into the repo in nine steps and ends with one report. |
| `/milestone-bootstrapper:update` | you only (user-only) | Compares the same nine steps with the plan, prints the diff, and writes only after a yes. |
| `/milestone-bootstrapper:check` | you or Claude | Reports where the runtime versions and `domainSkills` no longer match the repo, and writes nothing. |

`plan`, `apply` and `update` each take one optional plan path, and `check` takes none. The default is `.milestone-config/bootstrap-plan.md`, and a path outside the repo is refused.

## The plan

Each entry of the plan is `captured`, `none` or `[TBD]`. `captured` is written, `none` is a decision to write nothing except its own reason text in a doc block, and a `[TBD]` entry is left unwritten and reported with its question. `plan` never guesses a value.

`integrationBranch`, `protectedBranch`, `sourceGlobs`, `unitTestCmd` and both protection answers are captured only after you answer, because they decide where the driver pushes and what it edits. `plan` also asks whether the tests share one database or device, which a yes records as `parallel: false`, and, only when it finds gitignored env files, whether to write a `.worktreeinclude` naming them. Read the plan before you run `apply`: starting it confirms the plan, and it asks only the two questions of steps 7 and 8.

With no plan, `apply` prints one line, `No plan at <path>. Run /milestone-bootstrapper:plan to write one.`, and writes nothing. `update` does the same.

## The nine steps

`apply` and `update` run these in order:

1. docs: seeds `.project/`, fills `[TBD]` blocks and keeps every filled block, which only `update` changes, after a yes.
2. configs: sets the planned keys in `.milestone-config/` and keeps every other key.
3. labels: creates the missing labels of the nine and edits none.
4. branches: creates the missing branches and leaves the default branch as it is.
5. CI: writes `.github/workflows/ci.yml` when it is absent and never overwrites one.
6. protection: applies the floor to a branch whose answer is `floor`, and nothing to one whose answer is `none` or `external`.
7. CLAUDE.md pointer: shows a `## Standing docs` block and asks once, unless `CLAUDE.md` already names `.project/`.
8. permission rules: shows the rules and asks once. A yes adds them to `.claude/settings.local.json`. A no writes `permissionRules: "declined"` to `driver.json`, and no later run asks again.
9. `.worktreeinclude`: adds the planned names of gitignored env files, never their contents.

A step whose target already matches writes nothing. A failed step stops the run, and the report names it and lists what was written before it. No step commits, pushes, opens a pull request or writes `.claude/settings.json`.

## `update`

With no change to make, `update` asks nothing. Otherwise it asks one yes for the diff, one for each filled doc heading that differs from the plan, one for each retired config key, and the two questions of steps 7 and 8 when they apply. A no to the diff writes nothing. It lists the live items the plan does not name and leaves them in place. It deletes nothing except a retired key you said yes to.

## Without `gh`

Labels, branches and protection with a `floor` answer need `gh`. With `gh` missing or signed out, the local steps still run and each remote step that has work prints one line naming `gh auth login`. `update` also prints one when it cannot read the labels to list. `plan` skips its protection probe, prints one line naming `gh auth login`, and still asks both protection answers. In a repo with no git remote, `apply` and `update` print one line saying so for each remote step that has work and make no `gh` call.

## Unattended runs

When nobody can answer, `plan` leaves each open entry `[TBD]`, `apply` skips each question without writing, and `update` writes nothing. Each open question is a line in the last message that starts with 🔴.
