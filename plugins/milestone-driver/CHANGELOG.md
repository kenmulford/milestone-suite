# Changelog

## 2.0.4

- The implementer and the reviewer share one definition of a hand check: a criterion that needs the app launched or run on a device or simulator, beyond the commands the gates run, is a hand check for the implementer's empty-commit rule as well as `hand-check` for the reviewer, the implementer never launches the app for it, and the reviewer's criteria array holds each `hand-check` criterion, because the implementer still defined a hand check as a person acting outside the repo, so an app-run issue took no empty-commit path and an agent could launch the app for a criterion only a person can meet after the merge. A UI test the e2e gate runs stays build work.

## 2.0.3

- A criterion that needs the app launched or run on a device or simulator, beyond the commands the gates run, is returned by the reviewer with severity `hand-check` and recorded in `finish.json` with `mustFix` false, because no build or fix step launches the app and an `important` entry would stay open through ready and the fix bound. A criterion the gate commands meet, such as a UI test inside the `e2e` command, is judged as usual.

## 2.0.2

- The `gh` shim skips every file that carries its marker line and stops a call that re-enters it at depth 1, and the session env line drops stale shim directories from `PATH` before it prepends its own, because after `/reload-plugins` from 1.35.0 two shim copies on `PATH` took each other for the real `gh` and called each other without end.
- A criterion that only a person can meet (a hand or device check, a purchase, a result a person records) is returned by the reviewer with severity `hand-check` and recorded in `finish.json` with `mustFix` false, so it never enters the fix list, parks an issue or halts the milestone, and the pull request body leaves it out, because a person runs it after the merge.
- An issue whose every criterion only a person can meet is built as one empty commit with a `Hand check:` line per criterion and is never a failure or a question, close-out posts each check on its issue as a `## Hand checks` comment and gathers those comments into `.milestone-config/.runtime/hand-checks/<run branch>.md`, and the final board prints `Hand checks: <path>`, so a person's checks reach them after the merge. Triage, the reviewer and `state` skip a comment that opens `## Hand checks`, because it gates nothing.

## 2.0.1

- The guards judge every call by the profile of the repo the session was started from (`CLAUDE_PROJECT_DIR`), and read the payload `cwd` only when it is unset. A checkout under `.claude/worktrees/` and a linked worktree outside the repo folder are judged by that same profile.

## 2.0.0

- The driver is rewritten: workflow scripts hold the loops, git and GitHub hold the state, five guards and a session hook replace 11 hooks, and the same command resumes a run.
- `/milestone-driver:solve-milestone` takes `<number or exact title>` and `/milestone-driver:solve-issue` takes `<n>`. Both need auto mode, because in any other mode the first commit or test command waits at a prompt. Both run the same 17 steps, `solve-issue` for a list of one issue at width 1 on the branch `issue/<n>-<slug>`, with no CHANGELOG entry and no milestone close.
- `/milestone-driver:triage` takes an issue number or an exact milestone title. It posts the Triage and Resolved comments, remediates each blocked issue once, and takes no run lock and applies no label.
- A run keeps its state in git, GitHub, and `gates.json` and `finish.json` in `.milestone-config/.runtime/driver/`, so typing the same command again continues it. It opens one pull request per run into `integrationBranch`, and the main session merges it with `--match-head-commit`.
- `engine.js` holds `state`, `begin`, `save`, `brief`, `fold`, `ready`, `ci` and `clean`. `gate.js` runs the unit, preflight and E2E commands once over the run branch, and the workflows `triage-issues`, `build`, `review` and `fix` hold the counters and the bounds.
- The width of a build follows `parallel` and `maxParallelWorkers`. With `unitTestCmd` set and `parallel` unset, issues build one at a time and one line names the key.
- `preflightCmd` set to `github-ci` leaves the decision to the pull request's own CI. With no checks on the pull request after 90 seconds, `ci.js` merges nothing and prints its own red line. With any other `preflightCmd`, no checks merge only when a local gate passed on the same tree.
- Two keys are new: `testsAtEnd` and `permissionRules`. `docs/driver-config.md` lists every key of `driver.json` and every retired one.
- `state --start` stops the run with one line naming the bootstrapper when a rule of `contracts/permission-rules.json` is in none of the settings files, unless `permissionRules` is `declined`.
- The hooks are the git pre-push hook, the `gh` shim, the GitHub MCP guard, the source-edit guard, the PermissionRequest guard and the SessionStart hook. The README lists the known limits of the guards.
- `solve-issue` on an `md-epic` parent drives its listed milestones in order, and `solve-milestone` on a child milestone prints a notice that names the parent.
- The process check is `due` or `current` and never gates a run. A `process-auditor` finding is printed on the final board with one command that files it as an issue, and a person runs it, never the run.
- Triage blocks a `ui` or `bug` issue that has no `Platform source:` line, or an empty one or a bare `none found:`, because a hand-filed issue skips the feeder's checker, so an existing install's hand-filed issue now parks at triage until the line is added. The `triage-reviewer` also reads each design file an issue cites under `Config pointers:`, treats their layout and words as outranking its own preference, and blocks a cite whose file or heading does not exist.
- `engine.js` stops with one line when a milestone's issue list holds fewer items than the milestone's `open_issues` plus `closed_issues`, which count its pull requests too, because a list GitHub cut short would build only part of the milestone.
- Removed: 70 `.ps1` and 42 `.sh` files, `run-hook.cmd` and the Codex layer, because every hook and script is now Node and the suite is Claude Code only.
- Removed: `setup` (the skill `/milestone-driver:setup`), `notices.md` and the notice files, because the bootstrapper owns setup.
- Removed: the hooks `dispatch-cap`, `code-review-gate`, `tests-green`, `no-bom` and `no-push`, the git shim and seven `CLAUDE_HOOK_DISABLE_*` switches, because workflow counters, `gates.json` and the guards replace them.
- Removed: per-issue planner and build packets, because the issue body holds the plan and the implementer reads the code once.
- Removed: `wave` and `issue` granularity, the triage cache, the file index, cost records, visual capture, the `/simplify` pass, attribution and revert by bisect, and the version bump, because each had no reader, one way to run remains, or the bound of the finish step covers it.
- Removed: `output-style.md`, `citation-format.md`, five prose checkers and 14 retired script pairs, which are now contracts and root CI.
- Removed: 721 fixture files, 37 PowerShell test runners and 9 case tables, because their features are gone.
- Removed: `docs/architecture.md`, `consumer-setup.md`, `profile-schema.md`, old specs and CHANGELOG entries, which the README and `docs/driver-config.md` replace.
- Removed: the label `in progress` and the keys `integrationGranularity`, `versioning`, `visualCapture`, `ciWorkflow`, `projectDocs`, `standingDocs`, `trello.lists.inProgress` and the agent-name keys, because nothing reads them.
- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.
