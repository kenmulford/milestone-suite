# milestone-driver

Drives a GitHub milestone from triage to a merged pull request with nobody present. It checks each issue for gaps, builds the buildable ones with a test-first implementer agent, gates and reviews the result, opens one pull request into your integration branch and merges it when CI is green. An issue it cannot build is parked with a question and a default, and the run goes on with the rest.

Needs Claude Code 2.1.299 or later and Node 26 or later.

    /plugin install milestone-driver --marketplace kenmulford/milestone-suite

The driver reads `.milestone-config/driver.json`, which `/milestone-bootstrapper:apply` writes. Every key is on the [config page](docs/driver-config.md).

## Start

| Command | What it does |
| --- | --- |
| `/milestone-driver:solve-milestone <number or exact title>` | Runs every open issue of the milestone and merges one pull request. |
| `/milestone-driver:solve-issue <n>` | The same run for one issue, on the branch `issue/<n>-<slug>`. |
| `/milestone-driver:triage <issue number or exact milestone title>` | Triages the issues of a milestone or one issue, posts the Triage and Resolved comments and lists what is parked, held or outside. |

`triage` reads its argument by one rule. A number is an issue number and any other text is an exact milestone title. It takes no run lock and applies no label, branch or commit.

A milestone run works on the branch `milestone-<number>-<slug>`. Git, GitHub and three files in the run folder, `gates.json`, `finish.json` and `version.json`, are the only state it keeps. `progress.json` and `milestone-issues.json` hold board data and never decide a step. The run folder is `.milestone-config/.runtime/driver/<run branch>/`, with each `/` of the branch written `-`.

A milestone deployed from a cross-repo brief is built one repo at a time, and the `## Cross-repo milestones` section says what to run in each repo and what the driver holds.

## Auto mode

An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt.

Run `/milestone-bootstrapper:apply` and answer yes to the permission rules, so that your settings hold the rules of the driver. Without them `state --start` stops the run with one line naming the bootstrapper, unless `permissionRules` is `declined`.

## What a run does

The run is the 17 steps of `solve-milestone`. Each step names what happens when it fails, and a failure never waits for you.

`solve-milestone` takes `--until pr` and `--keep-open` after the number or exact title, in any order, and `solve-issue` takes `--until pr` and `--light` after the number, in either order. Any agent or person may set an option. `--until pr` runs to a green pull request and stops there, with nothing merged or closed, and a later run without it merges. `--keep-open` ships and closes the issues and leaves the milestone open. Each start records its options with `engine.js options` in the run folder, and each is read from that file where it acts, so a compacted run still honors it. An issue labeled `md-epic` takes no option.

`/milestone-driver:solve-issue <n> --light` is for work that an agent or person judges small. It builds the issue, gates it, opens the pull request, waits for CI, merges and closes out, with no triage, no code review and no `e2eTestCmd` run, while `unitTestCmd`, `preflightCmd` and the destination tests run as on a full run. The run checks neither the size of the diff nor what it touches and never moves itself to the full path. An issue opened by an account with no write access still parks, a dependency that is not closed still holds it, and a failed gate, a merge conflict or a red `ci` still goes through `fix` and its verify review. The pull request body and the final board show `Light run: <reason>. No triage, code review or full test suite ran.`

1. `engine.js state --start --lock` names the step the run enters at and takes the run lock. It stops with one line when another session holds the lock or a permission rule is missing.
2. `engine.js begin` cuts the run branch at `origin/<integrationBranch>`, so a commit nobody pushed is not shipped. Tracked changes in the checkout stop the run, with the files named.
3. `engine.js brief` writes the issues to the run folder and the `triage-issues` workflow triages them. The `triage-reviewer` agent finds blockers. When the process check is due, the audit runs beside it.
4. The main session posts one Triage or Resolved comment per issue. A `blocker-resolver` agent answers a blocker from the record or returns the question with one default, and each blocked issue is remediated once by the feeder. Without the feeder the issue parks.
5. A parked issue gets `needs decision`, one `🔴 Parked - ` comment and one red line with its question and default. Then `build` starts.
6. `build` runs one implementer agent per clean issue, at the width the profile gives, an issue gets three tries, and a hook refusal of a git command ends the issue after that try. Each commit folds onto the run branch with one `Issue: #<n>` line.
7. An issue that parked in `build` gets a `🔴 Parked - ` comment, an issue that failed gets a `🔴 Blocked - ` comment that names the tries spent of 3, and each parked and failed issue gets `needs decision`.
8. `engine.js save`, a switch to the run branch, then `version.js`, which records the version of the run in `version.json` and writes no target, then one CHANGELOG entry under `## <title of version.json>`.
9. `gate.js` runs the unit, preflight and E2E commands, and the destination tests the folded issues recorded, once over the run branch, in the background, while `review` reviews the whole range. Every must-fix finding and every red gate goes to one `fix`, then a verify review, then the gates again. A list of more than 8 entries is grouped by file and likely cause, and after any merge one implementer per group builds in its own worktree at the width of `build`, so the groups of one round count as one implementer dispatch. With `unitTestRerunCmd` set, a fix of a red unit gate that changed documents alone since the full run reruns only the failed test files, and the other gates that passed on that run keep their pass. At 3 implementer dispatches and 1 planner dispatch the run halts with one red line, pushes nothing and opens no pull request. An empty range skips steps 10 to 14.
10. `engine.js ship --run <branch>` is the one call of steps 10 to 14, and its `next` names what the main session does, because it pushes nothing and writes no pull request. It first runs `ready`, which merges the run branch and the integration branch where either holds a commit the other lacks, and makes the version commit `Set the version to <to>` after those merges when `version.json` exists and a target differs, and passes only when `gates.json` and `finish.json` match the tree and nothing is open. `ready` writes the pull request body with an `Issue: #<n>` line for each trailer and a `Closes #<n>` line beside it for each issue of the run's milestone list, so GitHub links the pull request to the issue and closes it at the merge when the integration branch is the default branch. `finish.json` moves to the tree of the version commit, so the review does not run again, and `gates.json` is stale, so `gate.js` runs again. `ship` then reads the open pull request of the run branch.
11. On `next` `push`: `git push -u origin <run branch>`.
12. The branch's open pull request is reused, else `gh pr create --base <integrationBranch>` opens one, titled with the `title` that `ship` returns, and a reused pull request whose title differs gets `gh pr edit --title`, because the squash commit takes the pull request title.
13. `ship` runs again and reads only the checks of the commit `ready` passed. Green continues. A different head ends with one red line, and red gets one more `fix`. With no check after 90 seconds, a local gate that passed on the same tree makes it green, and one red line ends the run when none did or when `preflightCmd` is `github-ci`. A rerun tree merges only on green pull request checks, so a unit gate that reran the failed tests alone is no passing local gate.
14. On `next` `merge`, which `ship` returns after it saves the final board: `gh pr merge <pr> --squash --delete-branch --match-head-commit <sha>`.
15. `engine.js save`, a switch to the integration branch, `git pull --ff-only`, then the close-out: the Decision Log comments, the `## Hand checks` comments gathered into `.milestone-config/.runtime/hand-checks/<run branch>.md` with each `/` written `-`, each shipped issue gets a `Shipped in #<pr>` comment, or a note that no pull request shipped it on an empty range, and is closed after it loses `in progress`, an issue that GitHub closed at the merge through its `Closes #<n>` line only loses `in progress`, the milestone closed when it has issues and none is open, and the Trello card when `integrations.trello.boardId` is set. `--keep-open` leaves the milestone open and the card in its list, with its ticks and the shipped comment.
16. `engine.js clean` lists what is left and releases this session's run lock, then `skills/solve-milestone/references/run-end.md` labels each open issue with unmerged work and writes the cost record of the run.
17. One PushNotification, then the board: the goal, the waves and the two sections `Changed from the plan:` and `Added during the build:`, then one line for each issue that did not ship, and one line for every issue of a milestone with no `- Wave` lines and of a `solve-issue` run, every parked question with its default, every open worktree, stash and saved ref, and the notices.

Step 5 removes `needs decision`, `needs design` and `blocked` from an issue that triage finds clean, because a labeled issue is triaged again on each run. `triage` applies and removes no label.

Step 16 adds the label `in progress` to an open issue with unmerged work, and the close-out removes it when the issue ships. Unmerged work is an `Issue: #<n>` trailer on the run branch above the integration branch, or the last commit of a failed `build`. The label is no park label, so a labeled issue builds on the next run. A repo that kept the 1.x label gets no create call, because its name matches ignoring case, and a repo without it gets the label at the first issue that needs it.

With `integrations.trello.boardId` set, the card of the milestone moves between three lists of the board: `Queue`, `In Progress` and `In Review`. It moves to `In Progress` when a build starts, at step 5 before the `build` launch, and to `In Review` at the close-out. The driver creates no list, so a board without the in-progress list prints `Trello: move skipped - list <inProgress> missing` once per run until its owner adds that list or names another in `integrations.trello.lists.inProgress`.

The official Trello MCP server `https://mcp.trello.com/v1` is the only Trello server the driver supports. Connect it once with `claude mcp add --transport http <name> https://mcp.trello.com/v1` and sign in through `/mcp`. A project that already runs the delorenj server removes that entry from `.mcp.json`, because the driver calls no tool of it. With the official server not connected, the card step prints `Trello: card skipped - the official Trello MCP server is not connected` and makes no call.

With `integrations.trello.labels` set, the start move and the close-out skip a card that lacks a mark, which its owner marks on the board, and print `Trello: card skipped - not marked for this project`, so a board shared by several projects keeps every other project's card as it is. With the key unset, the card is found by its back-link alone, as before.

The `versioning` key of `driver.json` governs the version of step 8. `false` never sets the version, absent sets the version when the milestone title names one version, and `true` also prints `Notice: no version set: <note>.` when it does not. The version is set in every target of `versionFiles`, whose default, when `versionFiles` is absent, is the root `.claude-plugin/plugin.json`, and the [config page](docs/driver-config.md) gives the shape of the key. A title with a plain `X.Y.Z` version names a bump: `X.0.0` is major, `X.Y.0` minor and `X.Y.Z` with `Z` above 0 patch. The version set is that bump applied to the highest version the targets hold on `origin/<integrationBranch>`, or the title's version when it is higher, so a milestone that began before another one merged sets the next version and never one that the integration branch holds, and the value on the run branch never enters. A title version with a prerelease part, a build part or other than three numeric parts is set as it stands, and `ready` stops with `version: <file> holds <value>, the title names <to>` when the integration branch holds a higher one. Step 8 runs `version.js`, which writes `{to, title, files}` to `version.json` and no target, and stops with `🔴 Version not set: <reason>` when a target cannot be read. `ready` inside `ship` makes the one commit `Set the version to <to>` after its merges, recomputes the version from the integration branch as it is then, and rewrites `version.json` with the final `to` and `title`, so a rerun makes no second commit. The CHANGELOG heading is the `title` of `version.json`, and `ready` renames the heading when the title moved. After the merge, close-out renames the milestone to that `title`, with every other byte of the title kept, and a title with two versions or none is never renamed. A rerun names the milestone by its number or its new title. A milestone that ships in two runs is bumped once: when `origin/<integrationBranch>` already holds the version that an earlier run of the milestone recorded in its own `version.json`, the later run's record holds the version of that branch and `shipped`, and neither `ready` nor close-out bumps or renames again.

Only the main session runs `git push`, `gh pr create`, `gh pr merge` and `gh issue close`. An agent never does.

`solve-issue` runs the same 17 steps for a list of one issue at width 1. It writes no CHANGELOG entry at step 8 and closes no milestone. It sets no version, because an issue run has no milestone title. Its halt line prints the issue number where a milestone run prints the milestone number. A milestone run prints `🔴 Milestone <number> halted before the PR (cap spent): <items>`.

With `quickIssueGate` `true`, `gate.js` does not run `e2eTestCmd`, and the `e2e` gate is `n/a`, when every folded `ui` issue has a destination selector of its own, on any run branch. The destination tests then prove each `ui` issue. A `ui` issue with no selector keeps `e2e`, a run with no `ui` issue skips `e2e` as before, and the key is `false` when absent. The key assumes the consumer runs its full suite after the merge, as a CI job on the integration branch, because a selective gate with no full run after it lets a break in a flow no issue touched go unseen.

## Resume

Typing the same command again continues a run. `state` reads git and GitHub and names the step the run enters at, so a run that was killed after the fold repeats no commit, comment or close. `state` enters the run at step 2, 8, 10 or 15. A workflow or gate of the run that is still running is waited for and never started again.

After compaction the run goes on at its first open task item.

## Epics

`/milestone-driver:solve-issue <n>` on an issue labeled `md-epic` drives the milestones listed in its `md-epic-order` block, in order, and never builds the parent. It takes no run lock and makes no run branch, because each milestone it drives is a `solve-milestone` run with its own. Only a `number: <n>` line is an entry.

A parent is outside when an account with no write access opened or last changed it and no account with write access has edited or commented on it since. An outside parent ends in one red line, with no label and no comment, and no milestone is driven.

`engine.js epic <n>` reads the body of the parent and prints the milestone list, or the cause that parks it. A block the parser rejects builds nothing and parks the parent with a `🔴 Parked - ` comment and `needs decision`. Only a 404 answer makes an entry an unknown milestone, and it parks the parent. Any other failed read is one red line and parks nothing.

A milestone with no open issue is skipped with one line. A milestone is shipped when no issue of it is open, or when every open issue carries `needs decision`, `needs design` or `blocked` and either its closed count rose during the drive or a pull request of its `milestone-<number>-` branch merged into `<integrationBranch>`. A milestone that is not shipped stops the epic, because the next milestone can need its code:

`🔴 Epic #<n> stopped: milestone <number> is not shipped, so no later milestone was driven.`

`/milestone-driver:solve-milestone` on a milestone that belongs to an epic prints the notice below and builds it:

`Milestone "<title>" belongs to epic #<n>. Run /milestone-driver:solve-issue <n> to build its milestones in order.`

## Cross-repo milestones

A brief whose last section is `## Repos` makes the feeder deploy one milestone per listed repo with the same title, and one parent issue in the home repo. The driver builds only the milestone of the repo its session runs in, because the driver works in the repo of its session. The feeder prints one line for each other repo that has issues, and it is run in a session of that repo:

`Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.`

`## Repos` may end with `Planning card: <url>`. The parent card named `Parent: <title>` links the parent issue, the planning card and each repo's milestone card, and no driver moves it, because each driver finds its card by the back-link in the description of its own milestone.

An issue whose body holds `Depends on <owner>/<name>#<n>` waits on that issue of an earlier repo. `engine.js brief` reads its state with `gh api repos/<owner>/<name>/issues/<n> --jq .state`, and `solve-milestone` holds an issue whose dependency is not closed, as it holds an issue changed after its triage, because building ahead of an unknown dependency can ship a client before its API. The board prints one notice for each dependency that holds the issue:

`Notice: #<n> waits on <owner>/<name>#<m>, which is open.`

`Notice: #<n> waits on <owner>/<name>#<m>, whose state could not be read.`

A `Depends on #<n>` that names an issue outside the milestone is read and held the same way, inside the milestone the `dependsOn` order applies, and `solve-issue` follows the same steps.

## Process check

The process check is `due` or `current` and never gates a run. It asks nothing and waits for nothing.

The check is `due` when the process contract, a `.project/*.md` file, `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md` or the value of `unitTestCmd`, `unitTestRerunCmd`, `e2eTestCmd` or `preflightCmd` changed since the last `--verify`. The marker is `.milestone-config/.runtime/process-check.json`, shared by every worktree.

When it is `due`, the read-only `process-auditor` agent runs beside triage and finds lines of your instruction files that restate or replace a driver step. For each kept row the final board prints one line:

`Process: <file>, <row>, <change>`

Then it prints one command that files them as an issue. A person runs that command and the run never does. The command is:

`gh issue create --title "Update the project's process docs to match milestone-driver" --body-file "<run folder>/process-issue.md"`

`--status` writes the hash of the state it read to `process-pin.txt` in the run folder, and `--verify` exits 1 when its own read is another state, so a file edited between the audit and `--verify` keeps no row.

A row is kept only when its quote occurs exactly once in its file, its replacement is `DELETE` or `See milestone-driver process-contract row "<row>".`, and it is within the caps of 300 characters of change and 1,000 of quote. The issue body stays under 60,000 characters, because the rows that would pass it are dropped.

## Destination tests

`testDestinations` of `.milestone-config/driver.json` names the places a test runs, such as a simulator or a browser. Each name maps to a `cmd` that runs there the tests listed in the variable `MILESTONE_TESTS`, and to an optional `env` and `timeoutSeconds` (see the [config page](docs/driver-config.md)). A profile with no `testDestinations` starts no runner, and a criterion that needs a device is judged as before.

An issue is tied to a destination when a line of its acceptance criteria holds the destination's name, and for each such criterion the implementer writes the test. With `testsAtEnd` `true` the test is written and recorded in the build with `--defer` of `scripts/destination.js` and runs once at the gate. A bug with an unproven cause still runs its device tests in the build, because only a run settles a cause.

In a build with `testsAtEnd` `false` or absent, and in the build of a bug with an unproven cause, the implementer runs the test through `scripts/destination.js` before the fix and reads the log, so the bug is shown failing, then changes the source. A test that passes before the fix does not show the criterion, so the implementer rewrites it once, and a second pass parks the issue with one question that quotes the criterion and the selector while the build goes on.

A fix reruns the failing tests alone with `--rerun` and then proves itself with one full run, a run of every test of the issue without the flag, so a test that passed is not run again on each try and the fix is still shown passing with the rest. Only a build defers, so a fix round runs its device tests whatever `testsAtEnd` holds.

The runner appends each finished run, with its issue, destination, phase, tests, status, exit code, log and, for a rerun alone, `rerun`, to `<run folder>/destinations.json`. It starts no command for the seventh run of one issue, destination and phase: it prints `bound` and exits 1, and the implementer ends the try with the log path as its failure. That is the bound of 6 runs per issue, destination and phase, because a loop of device runs that has not converged in 6 costs minutes a run and will not in a seventh. A `diagnose-` phase is bounded at 7, one breadcrumb run and six narrowing runs.

Beside the bound of each phase, one issue and destination has a total of 13 runs for its `build-` and `diagnose-build-` phases together and another total of 13 for its `fix-` and `diagnose-fix-` phases, because each try opens new phases and would otherwise get their runs again. The `left` of a reply is the lower of what the phase bound and the total leave that phase. A `diagnose-` phase leaves 1 run of its total for the full run that proves a fix. A `bound` reply that comes from the total also holds `"spent":true`, which says that the total leaves that phase no run.

The bound of each phase and the two totals count the entries made since the run of the driver started, because `<run folder>/destinations.json` outlives that run and an issue that spent its runs would otherwise stay bound after a person has fixed the cause. `engine.js state --start --lock` records in `<run folder>/destinations-start.json` how many entries the file held, and the runner leaves those out of its counts. A run folder with no such record counts every entry.

`<run folder>/destinations.json` can also hold an entry with `status` `deferred`, which a `--defer` call records: it starts no command and counts toward neither the bound of 6 nor the total, because it ran nothing.

The runner refuses a rerun with no full run of the same issue and destination, or with a test outside the newest one, because the full set must be known before part of it is run: it starts no command and exits 2 with one line. A rerun counts toward the bound and the total, and in a `build-` or `fix-` phase the last run of the phase and the last run of the total are kept for the full set, so a rerun that would take either is refused the same way, because a fix with no full run is not proved. The destination gate reads full runs only, so it still runs every test of each issue. The gate and a rerun take the tests of a deferred entry as they take those of a full run, so a deferred test still runs at the gate and a failing one can be rerun in the fix round. The gate and a rerun outside a `diagnose-` phase leave `diagnose-` runs out when they look up that full run, because a diagnosis can list a temporary test that it deletes. A rerun inside a `diagnose-` phase counts them, because a diagnosis reruns one test of its own full run.

## Cost record

Every run ends with a priced cost record and one board line. The record prices API token usage at list prices and is not a bill, and the cost is far less on a Pro, Max or Ultra subscription. The run writes its start time into the step 1 task item with `cost.js --start`, and step 16 runs `cost.js` after `clean` and the labels, so a run that went on after compaction still prices from its start. The board line is:

`Cost: $<totalUsd> at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`

A run with an unpriced message prints the partial line instead, because its total leaves that message out. A message is unpriced when `prices.json` lacks its model, or when it ran at a speed or in a region whose price differs from the standard one.

`Cost: $<totalUsd> (partial) at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`

`Unpriced: <models>` follows it and names the models. A record that fails prints `Cost record skipped: <reason>` and the run goes on, because the record asks nothing of you.

The record is `cost-<stamp>.json` in the run folder, where `<stamp>` is the start time without `-` and `:`. It holds the token counts and the dollars per model and per agent, so the run can be priced again. `<asOf>` is the price date of `prices.json`, which is updated by hand with a new `asOf`. The record leaves with its run folder after 30 days untouched (`MAX_AGE_MS` in `contracts/runtime-dir.js`).

The cost is never in the pull request body, because the pull request opens before the run ends. `solve-issue` writes the record the same way, because it makes the same task items and runs the same step 16.

`cost.js --shipped <n>` writes `shipped`, the count of issues the close-out shipped, into `cost-<stamp>.json`, because the record then shows the cost per issue. The run passes it only when no issue was folded at its first `brief` of step 3, because a run that finishes the work of an earlier run holds only part of the cost of its issues.

## Progress board

The board shows how far a milestone run is while `build` works. `engine.js progress` builds it from the run folder and the `Issue: #<n>` trailers of the run branch with no GitHub call, and the main session prints its lines as they are and writes no text of its own, so an update costs little. `brief` writes `milestone-issues.json` for it, and `progress` writes `progress.json`, which holds the launched issues, the time of the last board, the done issues and the notes.

The last message of the `build` launch turn prints the board, below the red lines of that turn. A wave is `✅` when every issue of it is done, and `▶` marks the first wave that is not and any other that has a done issue. A wave with no label shows its issue numbers, an issue that no `- Wave` line names goes in a last line, `Added after the plan (<k> issues)`, and a `Note:` line of a commit body shows as one `Note: #<n> <text>` line, at most 3 to an update. The board shows at most 8 wave lines and folds the rest into `Waves <first>-<last>` lines. For example:

    ✅ Wave 1 (2 issues): helper classes
    ▶ Wave 2 (1 of 3 issues): statement view models
       Wave 3 (1 issue): connect views to view models
    Note: #12 reuses DateParser instead of a new helper
    3 of 6 issues left

While `build` runs, a background watcher, `engine.js progress --run <run branch> --wait`, reads local git every 30 seconds and never calls GitHub. It ends with a board when at least one launched issue has finished since the last board, 10 minutes (`QUIET_MS`) have passed since that board, and another launched issue is left. The issues of the last board are the `done` list of `progress.json`, which every call that prints a board saves. Issues that finish close together share one update, and the session prints the board and starts the next watcher. It ends with `idle` after 110 minutes, and the session starts it again and prints nothing, because an unattended session stops a background command at 2 hours. It ends with `ended` when the run branch is checked out, which first happens at step 8, and the session starts none. `watch` is true when at least 2 launched issues are left and the run branch is not an `issue/` branch, with or without waves, because the end of `build` reports the last one. When `build` returns, the session stops the watcher, and the turn of step 9 ends with the board and the line `Next: review and checks`.

With `testsAtEnd` `true` and `unitTestCmd` or `preflightCmd` set, the driver runs them during `build` after every 10 folded issues, so a broken test or build shows before the milestone end. The check runs beside the board, in a worktree of its own, and never holds the build. A `solve-issue` run starts no watcher and so runs no check.

The final board of step 17 opens after the `Run:` line with the `Goal:` line and the waves, then `Changed from the plan:`, which holds the `Note:` lines of issue commits, and `Added during the build:`, which holds the shipped issues that no `- Wave` line names, the `Fix:` notes of fix commits and the coherence issues that close-out filed. Each section holds at most 3 lines, ends with `and <k> more` over that and is left out when empty. `progress` runs once more before the merge of step 14, before the close-out on an empty range and at step 16 before `clean`, and saves the done issues and the notes to `progress.json`, because the merge deletes the run branch.

A milestone with no `- Wave` lines shows `Issues (<d> of <n> done)` and gets a watcher by the same rule. A `solve-issue` run prints no waves and starts no watcher, even when its issue sits in a milestone, and its final board prints the two sections with no goal and no waves. A missing or damaged input of `progress`, such as the run folder of an earlier driver version, which holds no `milestone-issues.json`, prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on, because a summary never gates a run.

## Hooks

The hooks do nothing in a repo with no `.milestone-config/driver.json`. They are Node scripts, and the whole `hooks/` folder is copied to `${CLAUDE_PLUGIN_DATA}` at session start, so the path survives updates.

| Hook | Where it runs | What it does |
| --- | --- | --- |
| git pre-push hook | `hook.milestone-guard` in the local git config of the clone, beside any husky, lefthook or `core.hooksPath` hook | Refuses a push to a protected branch, judged on the resolved refs. |
| `gh` shim | `hooks/shim/gh`, first on `PATH` through `CLAUDE_ENV_FILE` | Refuses a pull request that is not into `integrationBranch`, and a `gh api` write to a protected branch. |
| GitHub MCP guard | PreToolUse on the GitHub MCP write tools | The same rules on the tool input, with `gh pr view` to find the base of a merge. It blocks when it cannot judge. |
| source-edit guard | PreToolUse on `Write`, `Edit` and `NotebookEdit` | Refuses an edit of a `sourceGlobs` path from the main session or from a suite agent other than `milestone-driver:implementer`. `docs/`, `.claude/` and `.milestone-config/` are not source. |
| device-test guard | PreToolUse on `Bash` | With `testsAtEnd` `true`, refuses a device or end-to-end test that `milestone-driver:implementer` runs by hand: `simctl`, the `xcodebuild` actions `test` and `test-without-building`, `e2eTestCmd`, the `cmd` of a `testDestinations` entry and a script file that such a command names. `scripts/destination.js` passes. |
| PermissionRequest guard | PermissionRequest | In auto mode only, denies the request of a `milestone-driver:` agent, so that a prompt never holds an unattended run. |
| SessionStart hook | SessionStart, every source | Installs the git hook and the shim, prints the source rule, the skill to run for an issue, a milestone, a plan or brief, an outside milestone and an epic, the rule that a skill is run whole, and the branch rule, and tells a session that holds the run lock to go on at the first open task item. |

The push denylist is `main`, `master`, `production`, `prod`, `staging`, `stage`, `testing`, `test`, `qa`, `uat`, `release/*`, `hotfix/*`, `protectedBranch` and `protectedBranches`. The integration branch always passes. On git older than 2.54 the git hook is a `pre-push` file in an untracked hooks folder, and one line is printed when the folder is tracked or already holds a `pre-push` hook.

The plugin ships these rules in `contracts/permission-rules.json`, and the bootstrapper writes them to your settings.

Allow, Bash: `Bash(gh pr merge * --squash --delete-branch --match-head-commit *)`, `Bash(gh issue close *)`

Allow, Workflow: `Workflow(milestone-driver:triage-issues)`, `Workflow(milestone-driver:build)`, `Workflow(milestone-driver:review)`, `Workflow(milestone-driver:fix)`, `Workflow(milestone-feeder:breakdown)`, `Workflow(milestone-feeder:author)`, `Workflow(milestone-designer:wireframes)`

Deny, Bash: `Bash(git push *--no-veri*)`, `Bash(git -C * push *--no-veri*)`, `Bash(gh pr merge *--admin*)`

Deny, PowerShell: `PowerShell(git push *--no-veri*)`, `PowerShell(git -C * push *--no-veri*)`

## Known limits

The guards read argv and resolved refs, except the device-test guard, which reads the text of a Bash command, so some forms are out of their reach.

A guard cannot see these forms:

- `gh` called by absolute path, or with a cleared environment, because the shim is found through `PATH`.
- A `gh` alias, which the shell expands before it looks for the shim.
- `gh repo sync`, which the shim does not gate.
- `git send-pack`, which runs no pre-push hook.
- `-c hook.milestone-guard.enabled=false` on a git command, which turns the push guard off for that call.
- Raw `curl`, which uses neither the shim nor a hook.
- `gh` from the PowerShell tool, which the environment lines of the Bash tool do not reach.
- A clone made during the session, which gets its guards at the next session start.
- A main-session Bash write to source, which the source-edit guard does not see because it reads `Write`, `Edit` and `NotebookEdit` calls only. The clean-tree checks of the run find it.

These forms get past the deny rules or the shim:

- `git push --no-verify` where the shell text does not match the deny rules: an option such as `-c` or `--no-pager` before `push`, or a word split by quotes.
- `-c core.hooksPath=` on git older than 2.54.
- `-c hook.milestone-guard.command=` and `.event=`.
- `--config-env` and `GIT_CONFIG_COUNT`.
- A `--admin` word split by quotes.
- `gh pr revert` and the GraphQL mutation `revertPullRequest`, each of which opens a pull request on the base of the reverted one.
- A gated `gh` call run from a folder without a profile that names the guarded repo by `-R`, a URL, `GH_REPO` or the endpoint.
- A merge that names another repo by `-R`, a URL or `GH_REPO`, which the shim runs because that repo has no profile on hand.
- An issue close on any repo, which the allow rule `Bash(gh issue close *)` permits and no guard reads.

Four more limits come from how the hooks run:

- The git pre-push entry runs the guard only when `CLAUDE_CODE_CHILD_SESSION` is set, so a push from a terminal outside a Claude Code session is not checked.
- The source-edit guard lets an edit through when it cannot run or fails, so a machine without Node loses no edit.
- The PermissionRequest guard denies a request only in auto mode, so in any other mode a prompt still reaches you.
- Most `gh` lines of the close-out and the epic path, such as `gh issue comment`, `gh issue edit` and `gh label create`, match no allow rule, and the PermissionRequest guard does not cover the main session that runs them.
