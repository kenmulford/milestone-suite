# Changelog

## 2.2.2

- The `PATH` line of the session env file writes the shim folder in MSYS form on Windows (`/c/Users/<user>/...`, not `C:/Users/<user>/...`), because Git Bash reads the drive colon as the `PATH` separator, so the entry split in two and the canary of `engine.js state --start`, which runs `gh` in a child process that inherits `PATH` but not the `gh` function, found the real `gh` and failed every run before the lock was taken.
- `build` ends an issue after the try in which the implementer returns `refused`, the first line of the message of a Claude Code hook that blocked a command of its git sequence, and each `failed` entry carries `tries`, the count of tries the issue spent, so the Blocked comment and the red line read `failed <tries> of 3 tries` and name the hook, because a hook that asks a person to approve refuses the same command on every retry and three builds were spent on a refusal the board did not name. A git hook that runs and fails is no refusal and the issue keeps its three tries.
- Existing users: a run whose commit gate asks a person to approve now ends that issue after one try, with a `🔴 Blocked - ` comment that names the hook, because the implementer stops at the hook and never retries the command or goes around it.
- Existing users: on Windows start a new session after the update, because the env file is sourced once per session and a session that sourced the 2.2.1 line keeps the split entry.

## 2.2.1

- Triage, the blocker resolver and `/milestone-feeder:remediate` read the run branch tip, the tree build builds on, so an issue that names code an earlier build round of the same run added is no longer blocked as "does not exist", because `begin` leaves the repo's working folder detached at the run branch tip instead of on the integration branch, stops with `git switch: cannot detach at <run branch> (<git's first line>)` when the detach fails and moves no branch other than the run branch.
- Existing users: `begin` now leaves the repo's working folder detached at the run branch tip and moves no branch other than the run branch, so a person who runs a command there after `begin` is on no branch until step 8, step 15 or the `engine.js clean` of step 16 switches, and `clean` switches only a working folder that holds no tracked change and sits at the run branch tip, because the next `begin` stashes the edits of a working folder detached there.

## 2.2.0

- The start move and the close-out skip a card that lacks a mark of `integrations.trello.customField` or `integrations.trello.labels`, and call three more tools: `get_board_labels`, `get_board_custom_fields` and `get_card`, because a card of another project on a shared board was ticked, moved and commented on. The driver creates and changes no label, field, option or mark, and a profile that sets none of the keys calls none of them.
- `read-config.js` keeps the three keys, `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels`, because the Trello steps read them from its output.
- Existing users: a profile that sets the mark keys needs feeder 2.1.0 and driver 2.2.0, because earlier versions ignore the keys and act on the board unfiltered, so update both before you set them.

## 2.1.0

- The card of the milestone moves to `integrations.trello.lists.inProgress`, `In Progress` when unset, when a build starts, and an open issue with unmerged work gets the label `in progress`, which the close-out removes when the issue ships, because nothing on the board or on GitHub showed work that was started and not done.
- `versioning` sets the version of the root `.claude-plugin/plugin.json` from the milestone title in step 8 as one commit after the CHANGELOG commit, and every run writes a cost record to its run folder and prints its cost line, because a run's version and price were otherwise recorded nowhere.
- `version.js` stops with `.claude-plugin is not a folder or is a link` when `.claude-plugin` is a link or no folder, because a write through a link lands outside the repo, and installed plugins get the stop with this release.
- The detail files of `solve-milestone` moved to a `references/` folder, and the descriptions of `solve-milestone` and `solve-issue` are in the third person, because the plugin skill layout keeps detail files there and names a skill's use in the third person.
- Existing users: a Trello board needs a list named `In Progress` or a `lists.inProgress` value, because the driver creates no list and skips the move when the list is missing, and a profile with `versioning` set to a non-boolean now exits 3, because the key is a boolean.

## 2.0.4

- The implementer builds the code a criterion that needs the app run on a device or simulator requires and never launches the app to check it, because only the run is beyond the gate commands and a person makes it after the merge. The reviewer returns such a criterion as `important` when the range lacks its code and as `hand-check` when the range holds it, and its criteria array holds each `hand-check` criterion, because a criterion whose code is unbuilt is still build work. The triage reviewer treats the run alone as neither a blocker nor an advisory.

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
