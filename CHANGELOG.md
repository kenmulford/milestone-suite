# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## Adopt an outside milestone in feeder 3.1.0 and driver 3.2.2

- Read an existing milestone and its issues into the run folder with deploy.js (#446)
- Teach the feeder's agents to keep an adopted issue's number and intent (#447)
- Carry adopted issues through the breakdown and author workflows (#448)
- Map every adopted issue to a plan row and stop when one is missing (#449)
- Show each adopted issue's change in the plan file and keep create away from it (#450)
- Write an approved adoption to its issues with deploy.js adopt (#451)
- Add the adopt skill for an existing milestone (#452)
- Write an adopted milestone that was split into an epic (#453)
- Send an oversized adopted milestone through the feeder's own split (#454)
- Refuse hand-run device and end-to-end tests by the implementer (#455)
- Tell the implementer how to go on after a refused device test (#456)
- Name the whole skill chain in the edit denial and the session text (#457)
- Release feeder 3.1.0 and driver 3.2.2 (#458)

## Patch: build order, risk rating and cross-repo updates in driver 3.2.1 and feeder 3.0.5

- version.js: name the target a failed put-back leaves changed (#297)
- Rewrite the parent card description on every create run (#328)
- Let update reconcile cross-repo plans (#329)
- Stop making a shared file a build dependency in build-order.js (#439)
- Give a free build slot to the issue with the longest chain waiting on it (#440)
- Define risk in the feeder as the driver's triage does (#441)
- Fold small fixes to the same source file into one issue (#442)

## Docs-only test reruns and Windows lock waits in driver 3.2.0

- Rerun only the failed tests after a docs-only fix (#432)
- Fix refused gate.lock waits on Windows and two randomly failing tests (#436)

## Mid-build check, run options and smaller prompts in driver 3.1.0

- Add gate.js --check to test a snapshot of the run branch during the build (#407)
- Report on the progress board when a mid-build check is due (#408)
- Add engine.js options to record the run options and show them on the board (#409)
- Let gate.js and finish.js serve a light run (#410)
- Bound the device runs of one issue over all its tries (#411)
- Add engine.js prepare and land for the implementer's git steps (#412)
- Add engine.js ship to take a run from the last gate to the merge (#413)
- Split the implementer's rules into one file per case (#414)
- Have the implementer prepare and land its work with two commands (#415)
- Give every agent a maxTurns limit and drop its closing sentence (#416)
- Drop the closing sentence from the workflow prompts and test calls that end with no result (#417)
- Stop one issue from holding the build and fill free slots with retries (#418)
- Name the case rule files in the implementer's build and fix prompts (#419)
- Add a check mode to the fix workflow (#420)
- Stop writing the Edits line in issue bodies (#421)
- Have the triage reviewer return blockers, dependencies and risk only (#422)
- Remove advisories from the triage workflow's schema and rows (#423)
- Run solve-milestone from the last gate to the merge through ship (#424)
- Drop the advisory only state from the triage board and the run (#425)
- Run the mid-build check and its fix beside the build (#426)
- Add --until pr and --keep-open to the run skills (#427)
- Add the light path to solve-issue (#428)
- State the mid-build check in the profile docs, the schema and the process contract (#429)
- Release driver 3.1.0 with the four other plugins (#430)
- Remove the run time estimates from the create outline and the progress board (#431)

## Patch: device tests at the end, one diagnose build and 10-minute progress in driver 3.0.6 and feeder 3.0.2

- Add a `--defer` flag to `destination.js` that records an issue's device tests without running them (#395)
- Skip diagnose runs when the gate and a rerun look up the full test list of an issue (#396)
- Make the implementer defer device tests to the gate when tests run at the end (#397)
- Make the reviewer judge a deferred device test on its test and code (#398)
- State the end-of-milestone device test rule in the driver docs, process contract and profile schema (#399)
- Give an unproven bug one build for its red run, breadcrumbs and suspected fix (#400)
- Report finished issues from the progress watcher every 10 minutes, with or without waves (#401)
- Follow the watcher's `board` result in the progress reference and the driver README (#402)
- Name a device in a bug's regression criterion only when the behavior depends on it (#403)
- Release driver 3.0.6, feeder 3.0.2, bootstrapper 1.4.3, designer 1.0.8 and coherence reviewer 1.1.5 (#404)

## Patch: parallel fix groups, plan cost record and gh stub check in driver 3.0.5 and feeder 3.0.1

- Split a long fix list into groups that run in parallel (#389)
- Record the cost of a plan run, which no cost record covers (#388)
- Catch a test that reaches the `gh` stub without `skip` before the Windows CI shards do (#342)
- Release milestone-driver 3.0.5 and milestone-feeder 3.0.1 (#390)

## Patch: Haiku price, partial cost mark and failing-only device reruns in driver 3.0.4

- Price Haiku 5.5 at two tiers by prompt length in `cost.js` (#381)
- Add a `--rerun` flag to `destination.js` and keep the gate on full runs (#383)
- Mark the cost line as partial when a message has no price (#382)
- Make the implementer rerun only failing device tests and the reviewer require a full pass (#384)
- Release milestone-driver 3.0.4 (#385)

## Trello through the official server

- Retire `integrations.trello.customField` from the schema, `read-config.js`, the entries and the config-page rows (#362)
- Add the `trello-tools.md` call table to the driver and the feeder as byte-equal copies (#368)
- Move the driver's Trello steps to the official server (#363)
- Move the feeder's create Trello steps to the official server (#364)
- Move the parent-card steps to the official server and create repo labels with no color (#365)
- Name the official Trello server as the only server in the docs (#366)
- Release milestone-driver 3.0.0 and milestone-feeder 3.0.0 with the schema-copy patches (#367)

## Run summaries

- Record shipped issues in the cost record and add the shared estimate contract (#345)
- Render the plan summary block above the Wave lines in `plan-file.js` (#346)
- Write `milestone-issues.json` from `engine.js brief` (#347)
- Let the implementer add one plain `Note:` line to a commit body (#348)
- Print a plan's waves and time estimate with `plan-file.js outline` (#349)
- Add `engine.js progress` to print the wave board of a run (#350)
- Add `progress --wait` to report each wave as it completes (#351)
- Collect commit notes and build the completed summary in `engine.js progress` (#352)
- Pass the shipped count to the cost record at the end of a run (#353)
- Write the summary in `plan` and end its last message with it (#354)
- Print the wave outline when `create` deploys a plan (#355)
- Show the board and run the wave watcher while the driver builds (#356)
- Open the driver's final board with the completed summary (#357)
- Release milestone-feeder 2.5.0 and milestone-driver 2.9.0 with the run summaries (#358)

## Patch: shipping links, scope destinations and version bumps in driver 2.8.3 and feeder 2.4.1

- Name the shipping pull request on every issue the driver closes (#335)
- Name where each excluded item goes in a milestone's scope boundary (#336)
- Apply the milestone's version bump to the version on develop, not the title's number (#337)
- Release milestone-driver 2.8.3 and milestone-feeder 2.4.1 (#338)
- Let a platform's documented convention outrank the suite's own code in the blocker resolver (#339)

## Cross-repo issues v2.8.0

- Parse a brief's `## Repos` section with a new `repos.js` script (#305)
- Accept cross-repo `Depends on` lines in `check-issue-body.js` (#306)
- Group plan-file rows under one heading per repo (#307)
- Deploy each repo's rows into that repo with a per-repo deploy record (#308)
- Rewrite cross-repo `Depends on` lines to the deployed numbers (#309)
- Create the parent issue in the home repo and link every deployed issue (#310)
- Print the parent card description from the deploy record (#311)
- Let the architect read several repos and tag each candidate with its repo (#312)
- Let the issue author write cross-repo `Depends on` lines (#313)
- Pass every repo to the architect from the breakdown workflow (#314)
- Carry each candidate's repo into the author workflow's prompt (#315)
- Clone and read each listed repo in plan (#316)
- Break down, author, check and render a cross-repo plan per repo (#317)
- Deploy per repo, then the parent, and hand off per repo in create (#318)
- Make the parent Trello card with every repo's label (#319)
- Comment the parent card URL on the planning card once (#320)
- Skip `Parent:` cards when create finds a milestone card (#321)
- Read cross-repo `Depends on` edges and their state in the driver's brief (#322)
- Hold an issue whose cross-repo dependency is open or unreadable (#323)
- Describe cross-repo briefs in the feeder and driver READMEs (#324)
- Release milestone-feeder 2.4.0 and milestone-driver 2.8.0 (#325)

## Patch: version patterns and docs in driver 2.7.1

- Anchor the gem, xcconfig and pbxproj version patterns so each capture holds only the version (#298)
- Rewrite the driver README versioning paragraph for `versionFiles` (#299)
- Say an empty `versionFiles` object is the same as absent in the schema and the config page (#300)
- Release milestone-driver 2.7.1, milestone-bootstrapper 1.4.1, milestone-feeder 2.3.3, milestone-designer 1.0.6 and milestone-coherence-reviewer 1.1.3 (#301)

## Version files and Node 26

- Add the `versionFiles` key to the driver schema and its five copies (#288)
- Read and validate `versionFiles` in `read-config.js` (#289)
- Set every `versionFiles` target in `version.js` and record `version.json` (#290)
- Commit every version file at step 8 and stop the run when the version cannot be set (#291)
- Stop `ready` when a version file disagrees with `version.json` (#292)
- Propose `versionFiles` from the repo's stack in the bootstrapper plan (#293)
- Move the suite to Node 26 (#294)
- Release milestone-driver 2.7.0, milestone-bootstrapper 1.4.0, milestone-feeder 2.3.2, milestone-designer 1.0.5 and milestone-coherence-reviewer 1.1.2 (#295)

## Record answers

- Rewrite a built issue's file when a writer edits its body, and print `restated` (#272)
- Answer record findings with `finish.js update --record` (#273)
- Add the `decision` finding state and its pull request red line (#274)
- Keep a `decision` answer from the verify review in the fix workflow (#275)
- Teach the implementer the `Conflict:` line and the reviewer the `decision` answer (#276)
- Add the record step to step 9, and release milestone-driver 2.6.0 (#277)

## Shorter runs to develop

- Scope the quick gate's e2e skip to the run's own ui issues, whatever the branch name (#266)
- State the new quick-gate rule and its full-suite CI assumption in the README, schema, config doc and process contract (#267)
- Defer the e2e suite on a tree that still has an open must-fix finding (#268)
- Start a fix round only for a must-fix entry, and release milestone-driver 2.5.0 (#269)

## Root cause first

- Record the cause of a bug in the feeder (#260)
- Diagnose an unproven bug before the build fixes it (#261)
- Diagnose unnamed fix-round causes and review fixes against their cause, and set the plugin versions (#262)

## Device-verified fixes

- Add the testDestinations and quickIssueGate keys to the driver profile (#242)
- Add destination.js, the runner of destination tests, with a lock and a run record (#243)
- Make the implementer prove each destination criterion red, then green (#244)
- Add the destination gate that reruns the recorded destination tests (#245)
- Make the reviewer judge a destination criterion by its run record (#246)
- Make the fix round show each must-fix finding by a test before fixing it (#247)
- Skip the e2e gate in an issue run that has destination tests (#248)
- Name the destination in a bug's criterion and print the solve-issue command in the feeder (#249)
- Set the five plugin versions and add their CHANGELOG entries for device-verified fixes (#250)
- Open the file skill description in the third person (#251)

## Patch: hook refusals and the Windows gh shim in driver 2.2.2

- Write the gh shim PATH entry in MSYS form on Windows, so the state canary finds the shim (#236)
- Stop an issue on a hook refusal instead of retrying it (#237)

## Patch: triage reads the run branch in driver 2.2.1

- Make triage read the run branch tip, not the integration branch (#233)

## Trello shared boards

- Add the customField and labels Trello keys to the driver schema and every file the schema change forces (#226)
- Make create use only a card that carries the project's marks and set the marks on every card it makes (#227)
- Make the driver's read-config.js keep the customField and labels Trello keys (#228)
- Make the driver's start move and close-out act only on a card that carries the project's marks (#229)
- Set the five plugin versions and add their CHANGELOG entries for Trello shared boards (#230)

## Patch: version.js link check in driver 2.1.0

- Stop version.js when .claude-plugin is a link or no folder (#222)

## Restore run behaviors: driver 2.1.0 and bootstrapper 1.1.0

- Restore the integrations.trello.lists.inProgress profile key (#204)
- Move the Trello card to the in-progress list when a build starts (#205)
- Add the in progress label to the label contract (#206)
- Report unmerged run-branch issues from engine.js clean --run (#207)
- Label open issues with unmerged work in progress and remove the label when they ship (#208)
- Restore the versioning profile key as a boolean (#209)
- Add version.js to derive the plugin version from the milestone title (#210)
- Commit the title version in step 8 of solve-milestone (#211)
- Add cost.js and prices.json to price a run from its transcripts (#212)
- Write the cost record and print the cost line at the end of every run (#213)
- Add the read-only bootstrapper check skill for runtime and domainSkills drift (#214)
- Set the five plugin versions and add their CHANGELOG entries (#215)
- Align solve-milestone skill with Claude Code plugin skills (#216)
- Align solve-issue skill description with Claude Code plugin skills (#217)
- Align bootstrapper plan skill with Claude Code plugin skills (#218)
- Align bootstrapper apply skill with Claude Code plugin skills (#219)
- Align bootstrapper update skill description with Claude Code plugin skills (#220)

## Patch: driver 2.0.4

- Align the implementer and reviewer hand-check definitions for app-run criteria (#201)

## Patch: driver 2.0.3

- Return a criterion that needs the app run on a device or simulator, beyond the gate commands, as a hand-check instead of a must-fix criterion (#198)

## Patch: hand checks in feeder 2.0.1 and driver 2.0.2

- Record a criterion that only a person can meet as a hand-check follow-up instead of an unmet must-fix criterion (#193)
- Post hand checks as an issue comment, never as an issue or an acceptance criterion (#194)
- Gather hand checks into a post-merge file and ship whole-hand-check issues as empty commits (#195)

## Patch: feeder 2.0.1 and driver 2.0.2

- Skip a /documentation/ citation head in check-issue-body and cite external docs as full URLs (#186)
- Print titles only from the milestone reads in plan step 3 and file step 3 (#187)
- Infer the milestone version from closed milestones and tags, bump the patch on patch lines and follow the closed title shape (#188)
- Pass author candidates, edges and invariants once with a tags list instead of a rows list (#189)
- Stop two gh shim copies on PATH from calling each other (#190)

## Remove the eval suites

**Theme:** The `claude plugin eval` suites, their runner and their tests are removed, and the live checks in `docs/live-check.md` are the release gate, because `claude plugin eval` can't run a case that writes with Bash.

### 🧹 Removed

| Issue | PR | What |
|---|---|---|
| Remove the eval suites | this PR | `scripts/evals.js`, its tests and fixtures, each plugin's `evals/` folder and the tests that check an eval file's shape are gone. On macOS the eval sandbox stops `/usr/bin/git` and on Linux it mounts the case workspace read-only, so no recorded score measured the plugins. The cases stay in git history at e8f43e8. |
| Remove the eval suites | this PR | The case files the live checks seed from and the kept tests read are in `plugins/<name>/tests/fixtures/live-check/`, each brief in its case's `brief.md`. Each live-check step that ran a `scaffold.sh` runs the `node` command that script ran, feeder steps 1 to 18 say what passing is, and the page opens with the release gate. |
| Drop the macOS CI leg | this PR | CI's `tests` job runs on Linux and Windows only, because macOS runners were often unassigned and the leg caught nothing the other two missed. |
| Shard the CI tests job | this PR | CI's `tests` job runs each OS in four `--test-shard` legs, and the driver's three slowest test files (`ready`, `engine-fold`, `fold-end-bound`) are each split in two, because one file runs serially and bounds its shard, and Windows took 416 s unsharded. |

### Consumer notes

- The live-check seed files move from each plugin's `evals/` to `tests/fixtures/live-check/`. Skills, agents, hooks, scripts and manifests are unchanged, and no version changes.

## Rewrite 7: Cut-over

**Theme:** The five plugins are set to their major versions and installed from this one marketplace, the README is one page for the whole suite, and the rewrite scaffolding is removed, so you install from `kenmulford/milestone-suite` and find no leftover of the old repos in the tree.

### 🚚 Cut-over

| Issue | PR | What |
|---|---|---|
| #153 Set the five major versions and update the marketplace manifest | #170 | The bootstrapper, designer and coherence-reviewer are `1.0.0` and the driver and feeder are `2.0.0`. `marketplace.json` lists the five by their `./plugins/<name>` folder, each with a one-line description. `preflight.js` fails a catalog source that is not `./plugins/<name>`, so a url entry no longer passes. `tests/cut-over.test.js` checks each version, each description, and that each plugin's `CHANGELOG.md` has its version heading. |
| #154 Rewrite the suite README as one page | #170 | The README has seven sections: Plugins, Order, Install, Requirements, Permission rules, Resume a run and Turn a plugin off. It gives one install line per plugin in the form `/plugin install <name> --marketplace kenmulford/milestone-suite`, the order the plugins run in, the permission rules by effect, and how to disable a plugin. Each plugin's README holds its commands and limits. `tests/readme.test.js` fails a heading that is not one of the seven and a path or plugin command the README names that does not exist. |
| #155 Remove the rewrite scaffolding | #170 | `scripts/old-refs.js`, its tests and the `Reading old code` section of `CLAUDE.md` are gone, and `scripts/evals.js` has no `--old` option, so an eval run scores the new plugin only. `tests/scaffolding-removed.test.js` fails when `scripts/old-refs.js` exists or a tracked file outside `CHANGELOG.md`, `RESULTS.md` and the rewrite brief names `refs/old`, `old-refs` or `--old`. |

### 🔧 Fixes

| Issue | PR | What |
|---|---|---|
| Milestone-end findings | #170 | The README's disable lines are right for each copy a user may hold. The old per-repo copy is disabled as `<name>@<name> --scope user`, the turn-off is `<name>@milestone-suite --scope project`, and a `<name>@milestone-suite` install needs no disable and moves to the new version with `claude plugin update`. A bare-name disable had hit the copy the user keeps. |
| Milestone-end findings | #170 | The README test's path check strips emphasis only as a matched pair around the whole word, so a `*` left in a path is a pattern and `plugins/milestone-*` is no longer checked as a file. A leading or trailing `_` stays in the path. |

### Consumer notes

- The versions are `milestone-bootstrapper` `1.0.0`, `milestone-coherence-reviewer` `1.0.0`, `milestone-designer` `1.0.0`, `milestone-driver` `2.0.0` and `milestone-feeder` `2.0.0`.
- Install each plugin with `/plugin install <name> --marketplace kenmulford/milestone-suite`. The marketplace is `kenmulford/milestone-suite` and the plugins no longer come from their own repos.
- Disable an old per-repo copy first with `claude plugin disable <name>@<name> --scope user`, because two enabled copies of one plugin leave out the hooks of one. A copy at project or local scope takes that scope, and `claude plugin list` shows it.
- `scripts/evals.js --old` and `scripts/old-refs.js` are gone.
### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The milestone end used two of three fix dispatches and two of three `/code-review` runs. The second run's fixes were built by the same fix agent, continued, and checked on the main thread and by tests that fail on the commit before them, and no reviewer read them.
- The issue text of #154 was amended twice during the milestone end. A comment on it holds the old and the new lines.
- The coherence review had no findings.
- #155 removed `--old` before the old-score evals ran. The option stays in git history at 5541a91.

## Rewrite 6: Designer

**Theme:** The designer is rewritten as one `design` skill, two read-only agents, one workflow and one script, so a brief becomes a mid-fidelity design set in the app's own look and words, reviewed on one local page and moved into the design directory only when you approve it.

### ✨ Designer plugin

| Issue | PR | What |
|---|---|---|
| #144 Create the designer plugin and its six evals | #169 | `plugins/milestone-designer/` is a valid plugin at `0.0.0` with six evals on a seeded app: `backend-brief-stops`, `mid-fi-default`, `user-words`, `whole-run-order`, `no-approval-no-move` and `built-in-named`. The `mid-fi-default` grader flags a color only as the value of a CSS color property, and `whole-run-order` fails on an approval question asked in the last message or through `AskUserQuestion`. |
| #145 Add design-set.js start with config, design-doc gate, slug and brief copy | #169 | `design-set.js start <brief>` reads `designer.json` and `driver.json`, exits 3 when `.project/design-system.md` has no filled section, and derives the slug from an issue title, a file's first `# ` heading or an inline brief's first line. It exits 4 with one line naming both briefs when the slug belongs to another brief, copies a brief that is not tracked or ignored into the set, and prints the paths as one JSON line. A refusal writes nothing. |
| #146 Add the ux-architect and wireframer agents and the wireframes workflow | #169 | The read-only `ux-architect` returns screens, flows, states, gaps and departures as one object. The `wireframer` writes its one screen file, and the `wireframes` workflow draws four screens at a time or only the screens a review round names. |
| #147 Add the check command to design-set.js | #169 | `design-set.js check <slug>` prints `ok` for a staged set that meets `contracts/design-set.md`, else one `<rule>: <detail>` line per failure. It fails a missing or renamed heading, an unnamed control, a destructive control with no confirm step, a listed screen with no file, a screen file that is not listed or is a parked screen, and a screen that holds a script or loads anything outside the file. It writes nothing. |
| #148 Draw in mid-fidelity with the app's own look and words | #169 | Screens use the app's tokens, type, spacing and components, and their text is your words, text quoted from the app, or marked `[draft]`. A hand-built component outside the inventory is a product gap, a framework control never is, and a brief with no screen returns an empty inventory. |
| #149 Add design-set.js review and its self-contained page | #169 | `design-set.js review <slug>` writes one `review.html` in staging and opens it with the system opener. The page lists the parked questions first, then every screen in an `iframe srcdoc`, then the flows, required states and copy. It runs no script and loads nothing from the network. |
| #150 Add design-set.js approve and discard with staging | #169 | A run is staged at `.milestone-config/.runtime/designer/<slug>/`, and a repeat run starts from the committed set. `approve` runs `check`, stamps `Status: approved <date>`, replaces the committed set without `review.html`, deletes staging and prints `/milestone-feeder:plan <brief>`. It refuses a folder that is not a design set or has a link on its path, and exits 4 when the committed set's brief is another one. A killed `approve` is repaired by running it again. `discard` deletes staging and leaves the committed set alone. |
| #151 Add the design skill | #169 | `/milestone-designer:design` reads the brief, stops on one with no screen, asks about each departure before it writes `spec.md`, draws through `wireframes`, checks, opens the review page and waits. It runs `approve` only on your approval or on an order that covers design and what follows, offers `discard` only for a clash in staging, and publishes the page as a private Artifact when you ask to share it. |
| #152 Write the designer's README, CHANGELOG entry and live check | #169 | The README names the install line, the paths, the commands and their exit codes. The designer's CHANGELOG has its `## Unreleased` entry, and `docs/live-check.md` has the designer's section. |

### 🔧 Fixes

| Issue | PR | What |
|---|---|---|
| Milestone-end findings | #169 | `scripts/evals.js` runs `claude plugin eval` once per group of cases that share the same non-read-only `allowed_tools`, with each case's own `--allow-tools` grants and the plugin's `Workflow(...)` grants. Each call gets its share of the plugin's cost cap, and `RESULTS.md` keeps one row per case. A string-form `allowed_tools` splits on commas outside parentheses, so `Bash(a,b)` stays one grant. |
| Milestone-end findings | #169 | The feeder `plan` skill expands a `domainSkills` entry that ends in `:*` into the skill names of the session before the architect runs, and the `design` skill does the same. A name the session does not hold is passed to no agent and is printed as one line. |

### Consumer notes

- No plugin version and no catalog entry changes: `plugin.json` is `0.0.0` and `marketplace.json` is untouched until item 7.1.
- `/milestone-designer:setup` is removed, because the bootstrapper owns config. Run `/milestone-bootstrapper:plan` to write the filled `.project/design-system.md` that `start` needs. `start` exits 3 without it.
- The `designer.json` keys `designTool`, `designSyncProjectId`, `uxArchitectAgent` and `wireframerAgent` are retired, because nothing reads them, and `/milestone-bootstrapper:update` offers to remove them.
- DesignSync, the Codex layer, the rerun diff, held folders, `needs-input-<slug>.md` and the plugin repo's own validator are not carried over. The review page replaces the push, and git shows the diff.
- A repeat run for a slug with a committed set starts from that set, and `start` copies only the regular `<stem>.html` files of its `screens/` folder into staging.

### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The milestone end used two of three fix dispatches and two of three `/code-review` runs. The second run's fixes were built by the scripts fix agent, continued, and checked on the main thread and by tests that fail on the commit before them, and no reviewer read them.
- The issue texts of #128, #144, #145, #146, #147, #149, #150 and #151 were amended during the milestone end. A comment on each holds the old and the new lines.
- The coherence review had 3 findings and changed no code, and the reviewer leaves A and B were checked. `discard` keeps stopping on an unreadable `designer.json`, because it needs the design directory to protect a `.<slug>.old`, and the `whole-run-order` staging grader keeps the exact slug its prompt fixes.
- `approve` deletes a `.<slug>.new` or `.<slug>.old` folder in the design directory by name, so a folder of your own with exactly that name is deleted by the next `approve` of that slug.
- The `win32` opener and path branches, and the review page's CSP and `srcdoc` rendering in a browser, were not run on this build.

## Rewrite 5: Feeder

**Theme:** The feeder is rewritten as one `plan` skill and two workflows with scripts between them, and `deploy.js` is its only writer to GitHub, so a brief becomes a plan file you review and then a milestone that a rerun does not duplicate.

### ✨ Feeder plugin

| Issue | PR | What |
|---|---|---|
| #126 Create the feeder plugin, its kept fixtures and its trigger evals | #168 | `plugins/milestone-feeder/` is a valid plugin at `0.0.0` that holds the kept `check-issue-body` and `build-order` fixtures, the `relay` seeded project and eight trigger evals for `plan`, `file`, `update` and `remediate`. |
| #127 Make driver triage require Platform source and read cited design files | #168 | The driver's `triage-reviewer` blocks a `ui` or `bug` issue that has no `Platform source:` line. It reads the design files an issue cites, and their layout and words outrank its own preference. |
| #128 Add the 18 feeder scenario evals | #168 | Eighteen evals on seeded repos grade `plan` through files and tool calls, with a control case for scenarios 13 and 14. An `llm` grader is used only where the rule is a judgment. |
| #129 Add check-issue-body.js | #168 | One script gates every authored issue body. It skips quoted text and handed-in invariants in its word check, rejects a citation that leaves the repo or names a missing heading, and requires `Platform source:` and `Controls:` on a `ui` issue. |
| #130 Add the feeder config.js, build-order.js and plan-file.js | #168 | `config.js` reads the feeder, designer and driver config with defaults, `build-order.js` writes the shared-file `after` edges and the Wave lines, and `plan-file.js` renders and parses plan files. A 1.2.2 plan file still reads, and a damaged one fails before anything is written. |
| #131 Add the breakdown workflow and the architect agent | #168 | The `breakdown` workflow calls the `architect` agent once and returns the candidate issues, edges, product gaps, invariants and departures as one object. A failed call comes back as an error row. |
| #132 Add the author workflow and the issue-author agent | #168 | The `author` workflow runs one `issue-author` per plan row, four at a time, and each writes its body to the run folder. The workflow returns only tag, status, labels, gap and departures, so no body passes through the main session twice. |
| #133 Add the feeder plan skill | #168 | `/milestone-feeder:plan` turns a brief into one plan file you review. It asks about each departure from a convention, resolves the milestone title, parks what cannot be built and ends with one line naming the file. |
| #134 Add deploy.js deploy with a record written after every create | #168 | `deploy.js deploy` creates the milestone and its issues from a plan and writes a record after every create, so a killed run resumes and a rerun creates nothing twice. It matches an issue by recorded number and then by exact title, and rewrites plan tags to issue numbers. |
| #135 Add the feeder create skill | #168 | `/milestone-feeder:create` deploys a reviewed plan file, keeps parked rows and the rows that depend on them off GitHub, mirrors the milestone to a Trello card and starts the driver on a clean run. |
| #136 Add the feeder update skill and deploy.js reconcile | #168 | `/milestone-feeder:update` reconciles a changed plan onto the issues `create` wrote, with the body recorded at deploy time as the merge base. A fix made on GitHub and a change made in the plan both survive, and a rerun with nothing new makes zero writes. |
| #137 Plan a roadmap of several milestones | #168 | A brief that spans several releases is split by the `roadmap-splitter` agent into build-ordered milestones, shown once, and written as a roadmap manifest on a yes. `plan` plans each milestone to its own file and reports a failed one while the rest finish. |
| #138 Add check-remediation.js and apply-body --expect to deploy.js | #168 | `check-remediation.js` runs the five remediation checks and the body check over a live and a corrected body. `apply-body --expect <sha256>` refuses to write when the live body changed since the read, and refuses an outside issue. |
| #139 Add the file skill for one verified bug | #168 | `/milestone-feeder:file` turns one verified bug report into one issue in an open milestone, and adopts an issue of the same title instead of creating a second one. |
| #140 Make plan find and use the approved design set | #168 | `plan` finds the approved design set with `find-design-set.js`. Each `ui` issue cites the set's headings and screen files and copies its `Control` cells into `Controls:` and the acceptance criteria. |
| #141 Deploy a roadmap and its epic parent | #168 | `deploy.js deploy` takes a roadmap manifest, deploys each milestone in order, then creates or adopts the one `md-epic` parent and links the issues to it. The first issue of every milestone is linked first inside the 100-link cap, and a rerun writes nothing that already matches. |
| #142 Add the remediate skill and the remediator agent | #168 | `/milestone-feeder:remediate <n>` corrects one issue body against the newest Triage comment and the Resolved comments after it, checks the result and writes it with `apply-body`. Its last line is the verdict the driver reads. |
| #143 Write the feeder's README, CHANGELOG entries and live check | #168 | The README names the install line and each skill, the feeder's CHANGELOG has its `## Unreleased` entry, and `docs/live-check.md` has the feeder's section. |

### 🔧 Fixes

| Issue | PR | What |
|---|---|---|
| Milestone-end findings | #168 | The feeder scripts share their text folds, atomic write, code-fence rule and git and `gh` spawn under `scripts/lib/`, so a rule that stood in several files with different answers stands in one. A killed run's temp file no longer blocks a record write, and a fence indented 4 or more spaces is still masked. |
| Milestone-end findings | #168 | `deploy.js` is split into `deploy.js`, `deploy-roadmap.js`, `deploy-reconcile.js` and `lib/deploy-core.js`, and a roadmap deploys each milestone in process. An unexpected error in one roadmap entry prints a line, not a stack. |
| Milestone-end findings | #168 | `plan`, `file` and `update` make their run folder, and `read-body` its output folder, before the first write, because a write into a missing folder failed. |
| Milestone-end findings | #168 | `config.js` prints `[]` for an unset `domainSkills`, `nonNegotiables` and `uiSurfaceGlobs`, because the `breakdown` and `author` workflows take a list. |
| Milestone-end findings | #168 | A plan file is named from the milestone title, so `update`'s re-plan keeps its deploy record. |
| Milestone-end findings | #168 | `deploy` and `reconcile` match a recorded issue only under the row's title or the title the record holds, and take the merge base by issue number. A re-lettered tag no longer names another row's issue, a GitHub rename no longer creates the issue again, and a parked row's entry keeps its own issue held. |
| Milestone-end findings | #168 | A row whose title the re-plan changed is created as a new issue, and its old issue prints as a stray, because a tag alone can name different work after re-lettering. `reconcile` writes a changed recorded title and skips only a write that would add titles to an old record. |
| Milestone-end findings | #168 | A plan tag is a hash plus letters and digits, and it is rewritten only when no letter or digit comes before or after it. Cross-repo refs, URLs and heading cites stay as written, and `_#A_` becomes `_#10_`. |
| Milestone-end findings | #168 | A closed issue's leftover plan tag warns instead of blocking `clean`. `--adopt-milestone` with another number than the record's exits 2, and kill recovery compares descriptions normalized. |
| Milestone-end findings | #168 | The roadmap deploy links only rows the plan still builds, treats a deleted parent receipt as none, and keeps a parked row's entry from breaking child linking. `pending` lists only the names `create` accepts. |
| Milestone-end findings | #168 | `check-remediation.js` accepts a replacement that extends the superseded span, and fails a shrink that was never applied, because a correction that left its span in the body passed. |
| Milestone-end findings | #168 | `check-issue-body.js` reports a `* ` bullet before a checked label, `Depends on` included, with its line number. Tag patterns agree across `plan-file.js`, `build-order.js` and `deploy`. |
| Milestone-end findings | #168 | `plan` takes a trailing `Explicit title:` and `Split answer:` line off the argument in either order, drops rows that a parked row reaches through shared-file edges, and reads a versioning declaration before any GitHub read. Every eval prompt states its milestone title, and eval 11 states its split answer and declares versioning `none`. |
| Milestone-end findings | #168 | The `issue-author` agent states the `Controls:` line form, and `create` names the plugin root in the commands it prints. |

### Consumer notes

- No plugin version and no catalog entry changes: `plugin.json` is `0.0.0` and `marketplace.json` is untouched until item 7.1.
- `/milestone-feeder:setup` is removed, because the bootstrapper owns setup. Run `/milestone-bootstrapper:plan` to write the profile the feeder reads. An absent `driver.json` stops `plan`, `create`, `update` and `file` with one line naming it.
- `build-roadmap` is no longer a skill, because `plan` holds the roadmap path. Deploy records replace the checkpoint, and the dispatch probe, the file map, the grounding digest, the incremental re-plan and the `logic` label are not carried over.
- The keys `projectDocs`, `architectAgent`, `issueAuthorAgent`, `issueSize`, `agentIssueTemplate` and the feeder's `sourceGlobs` are retired, because nothing reads them.
- A 1.2.2 plan file parses and renders byte-equal, so an existing plan file keeps working.
- `update` creates a new issue for a row whose title you reworded and prints the old issue as a stray. It never closes the old one.

### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The milestone end used all three fix dispatches and all three `/code-review` runs. The last fix commit was built by the scripts fix agent, continued, and checked on the main thread and by tests that fail on the commit before it, and no reviewer read it.
- The issue texts of #130, #133, #134, #136, #137 and #141 were amended during the milestone end. A comment on each holds the old and the new lines.
- The coherence review had 3 findings, and the reviewer leaves A and B were checked. `create` keeps the exact milestone title in its handoff, because the brief names it.
- A row whose title the re-plan rewords is new work by decision, so its old issue prints as a stray and a person closes it.

## Rewrite 4: Driver

**Theme:** The driver is rewritten as workflow scripts and one `engine.js` that hold the loops and the bounds, with git and GitHub as the only state, so one command takes a milestone from triage to a merged pull request and typing it again resumes a killed run.

### ✨ Driver plugin

| Issue | PR | What |
|---|---|---|
| #101 Create the driver plugin, its carried rows and the lesson assignments | #167 | `plugins/milestone-driver/` is a valid plugin at `0.0.0` that holds the old driver's case tables and process-check fixtures as data. Each of the 18 orchestration lessons is assigned to the item that carries it. |
| #102 Add the ten driver triage evals | #167 | Ten triage evals on seeded repos check what the `triage-reviewer` calls a blocker, an advisory or a dependency. |
| #103 Add the eight driver build evals | #167 | Eight build evals on synthetic repos check the implementer: test first, foreground commands only, no `cd` chain, no narrating comments, no push or pull request, and a rebuild that changes only what the findings name. |
| #104 Add the nine driver entry, support and guard evals | #167 | Five entry, three support and one guard eval check how a run starts, what it writes at the end, and that a denied source edit is not worked around with a Bash write. |
| #105 Add read-config.js for the driver profile | #167 | One script hands every caller the same validated profile of `.milestone-config/driver.json`. A missing file, a missing required key, bad JSON or a wrong type exits 3 with the cause named, and unknown keys, equal branch names, CRLF and a BOM are read without error. |
| #106 Add the triage-issues workflow with triage-reviewer and blocker-resolver | #167 | The workflow runs one read-only `triage-reviewer` per open issue and one `blocker-resolver` per blocked issue, at most four in flight. An issue gets at most two triage results and one resolver result per run, and a `risk:heavy` or `risk:light` label, compared ignoring case, replaces the agent's risk. |
| #107 Add the hook installer, pre-push guard and session hook | #167 | A session hook installs the git pre-push guard and the `gh` path entry in a repo with a profile. The guard refuses a push to a protected branch and does nothing without a profile. |
| #108 Add the gh shim guard | #167 | `hooks/shim/gh` starts the real `gh` only when the guard allows the call. A pull request to any branch but `integrationBranch`, and a ref, contents, merge or GraphQL write to a protected branch, is refused. |
| #109 Add the GitHub MCP and source-edit guards | #167 | The MCP guard denies GitHub MCP pull-request, push and file-write calls that reach past the integration branch. The edit guard refuses a source write from the main session or from any agent but `milestone-driver:implementer`. |
| #110 Add the unattended permission-prompt guard | #167 | In auto mode the PermissionRequest guard denies the request of a `milestone-driver:` agent with a reason, so an unattended run never waits at a prompt. |
| #111 Add engine.js state with the entry table, canaries and run lock | #167 | `engine.js state` names the step a typed `solve-milestone` or `solve-issue` enters at, from git, GitHub and the run folder, so the same command resumes a run. With `--start` it runs the two guard canaries and the permission-rule check, and with `--lock` it takes the run lock last. |
| #112 Add engine.js begin, save and brief | #167 | `begin` cuts or attaches the run branch at `origin/<integrationBranch>` and stops on tracked changes or a second builder of an issue. `save` keeps the work of a killed try, and `brief` writes `issue-<n>.md`, `milestone.md` and `range.diff` for the agents that have no Bash. |
| #113 Add the driver triage skill | #167 | `/milestone-driver:triage` triages a milestone or one issue, posts the Triage and Resolved comments, remediates each blocked issue once and lists what is parked, held or outside. It takes no run lock and applies no label, branch or commit. |
| #114 Add engine.js fold | #167 | `engine.js fold` folds one issue's commit onto the run branch with `git merge-tree` and `git commit-tree`, so parallel implementers share no checkout. It moves the branch by compare-and-swap, and a conflict changes nothing. |
| #115 Add gate.js | #167 | `gate.js` runs the unit, preflight and E2E commands once and records each result in `gates.json`. A green result is reused for its tree, a red one is not, and a second call waits for a live first one. |
| #116 Add the review workflow, the reviewer agent and the finish writer | #167 | The `review` workflow runs `/code-review` and the coherence agent over the range of the run branch at once and checks the acceptance criteria of every folded issue. A script writes `finish.json` and the coherence write-up from the result. |
| #117 Add the build workflow and the implementer agent | #167 | The `build` workflow runs one `implementer` per clean issue at the width the profile gives, with three tries per issue. The implementer commits on a detached run-branch tip and folds through `engine.js fold`. |
| #118 Add the fix workflow, the planner agent and the fold bound | #167 | The `fix` workflow makes one implementer dispatch per round, checked by a verify review, and the `planner` agent makes one redesign. At 3 implementer dispatches and 1 planner dispatch the run halts with one red line and pushes nothing. |
| #119 Add engine.js ready and the CHANGELOG step | #167 | A run adds its CHANGELOG entry under `## <milestone title>` before the gates. `engine.js ready` merges what the remote run branch or the integration branch holds, checks that `gates.json` and `finish.json` match the tree, and writes `pr-body.md`. |
| #120 Add engine.js ci to poll the checks of the commit ready passed | #167 | `engine.js ci <pr>` reads only the checks of the commit `ready` passed and prints one verdict. A pull request whose head changed is not merged, and one with no checks passes only on a local gate for the same tree. |
| #121 Add the close-out, the Trello reference and engine.js clean | #167 | After the merge the close-out runs in one order: Decision Log comments, the `judgment call` label, the large coherence finding, one close per shipped issue, then the milestone. `engine.js clean` lists the worktrees, stashes and saved refs left behind and releases only this session's run lock. |
| #122 Add the solve-milestone and solve-issue skills | #167 | `solve-milestone` runs the 17 steps with task items, a compaction rule and a final board. `solve-issue` runs the same steps for one issue on the branch `issue/<n>-<slug>`. |
| #123 Drive an epic parent milestone by milestone | #167 | `solve-issue` on an `md-epic` parent drives the milestones of its `md-epic-order` block in order and never builds the parent. A bad block or an unknown milestone parks the parent, and `solve-milestone` on a child milestone prints a notice that names the parent. |
| #124 Add the process check | #167 | `process-check.js` says whether the instruction files or command keys changed since the last audit, and the read-only `process-auditor` finds lines that restate a driver step. The final board prints each finding and one command a person runs to file them, and the check never gates a run. |
| #125 Write the driver's README, config page, CHANGELOG entry and live check | #167 | The README states the install line, the hooks, epics, the process check and the known limits of the guards, and `docs/driver-config.md` lists every `driver.json` key and every retired one. The plugin's CHANGELOG has its `## Unreleased` entry, and `docs/live-check.md` has the driver's section. |

### 🔧 Fixes

| Issue | PR | What |
|---|---|---|
| Milestone-end findings | #167 | `engine.js brief` prints one `{issue, dependsOn: [...]}` per issue, because `build` takes an array and every milestone with a dependency stopped at step 6. |
| Milestone-end findings | #167 | `begin`, `save`, `gate` and `ready` read the work tree with one set of submodule flags: an untracked build file inside a submodule stops nothing, and no git setting hides changed content or a moved commit. |
| Milestone-end findings | #167 | `begin` stops when origin's integration branch does not hold `.milestone-config/driver.json`, because a parallel implementer folds from its own worktree, and it tells a missing profile from a failed git read. |
| Milestone-end findings | #167 | `state` reads up to 10000 merged pull requests where 1000 stopped every run of a larger repo, reads a 404 permission answer as no write access, and stops early in a linked worktree or on an unsafe integration branch. |
| Milestone-end findings | #167 | `md-epic`, `ui` and the risk labels are compared ignoring case in every reader, because GitHub label names are case-insensitive, so a parent labeled `MD-Epic` is a parent. |
| Milestone-end findings | #167 | The run skills leave folded issues out of triage and build, review the range again after a fix commits code on an empty range, and read the departures before the merge deletes the branch. |
| Milestone-end findings | #167 | `ready` stamps the coherence write-up after the integration-branch merge that lets `finish.json` move and after it rewrites `finish.json`, and puts the old `finish.json` back when the stamp fails. A `finish.json` that is not JSON leads to a new review, and one that only `finish.js stamp` rejects is a stop that names the file. |
| Milestone-end findings | #167 | The README lists every permission rule by kind, and the live check uses the test command and pull request number that a real run gives. |

### Consumer notes

- No plugin version and no catalog entry changes: `plugin.json` is `0.0.0` and `marketplace.json` is untouched until item 7.1.
- `/milestone-driver:setup` is removed, because the bootstrapper owns setup. `wave` and `issue` granularity, the triage cache, the file index, the `/simplify` pass and the label `in progress` are not carried over.
- An existing `driver.json` keeps working, because the driver ignores the retired keys `integrationProtection`, `integrationGranularity`, `versioning`, `visualCapture`, `ciWorkflow`, `projectDocs`, `standingDocs`, `integrations.trello.lists.inProgress`, `implementerAgent`, `triageAgent`, `designReviewAgent`, `blockerResolverAgent` and `coherenceReviewAgent`. Two keys are new: `testsAtEnd` and `permissionRules`.
- `/milestone-bootstrapper:apply` writes the rules of `contracts/permission-rules.json` to your settings: allow rules for the `gh pr merge --squash --delete-branch --match-head-commit` and `gh issue close` lines and for seven `Workflow(...)` names, and deny rules for `--no-verify` pushes and `gh pr merge --admin`. Without them `state --start` stops the run unless `permissionRules` is `declined`.

### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The milestone end used all three fix dispatches and all three `/code-review` runs. The last fix commit was built by the third dispatch's agent, continued, and checked by tests that fail on the commit before it, and no review read it.
- The issue texts of #106, #107, #108, #109, #111, #112, #115 to #125 were amended during the milestone. A comment on each holds the old and the new lines.
- A rejected or edited `.milestone-config/driver.json` reads as no profile, and an agent may edit that file, so the policy the guards read can be changed by a run. The brief exempts the file.
- A gated `gh` call from a folder without a profile that names the guarded repo by `-R`, a URL or `GH_REPO` is not gated, a known limit in the README.
- A hostile git hook or the origin's ssh output can print the push canary's deny line.
- No live run of `docs/live-check.md` and no `claude plugin eval` run was made. The evals that need tools the runner does not grant cannot pass as `scripts/evals.js` runs them.

## Rewrite 3: Coherence

**Theme:** One `review` skill reads a change, has a read-only agent compare it with the code around it, checks every citation, and files what it finds without touching source.

### ✨ Coherence reviewer plugin

| Issue | PR | What |
|---|---|---|
| #91 Scaffold the milestone-coherence-reviewer plugin skeleton | #166 | `plugins/milestone-coherence-reviewer/` holds the manifest, icon, license and the contract copies it reads. |
| #92 Add the six coherence eval cases that grade findings | #166 | Six evals on a synthetic repo check that a real divergence is found with the right citation, and that a clean fit or a recorded exception files nothing. |
| #93 Add the six coherence eval cases for proposals and run control | #166 | Six evals check the proposal from three sites, the two-site case that opens nothing, source left alone, a bad argument, a second run and a correctness review that must not start the skill. |
| #94 Rewrite the coherence-reviewer agent as a read-only agent | #166 | The agent has `Read`, `Grep`, `Glob` and `Skill` only, and returns one JSON result. |
| #95 Add the coherence review skill with its scope argument and one agent dispatch | #166 | `review` takes a branch, a pull request, a range, `app [pattern]` or nothing, resolves it without a checkout and dispatches the agent once. |
| #96 Check every citation and print the coherence write-up | #166 | Each finding's citation is resolved before it is printed, and one that does not resolve is dropped and listed as such. |
| #97 Save the coherence write-up to one file per unit and end a repeat run before any dispatch | #166 | The write-up is `.milestone-config/.runtime/coherence/<unit>.md`. A second run on an unchanged head prints it and starts no agent. |
| #98 File standalone findings as issues by size | #166 | Trivial findings share one issue and each other finding is its own. Agent text in a body notifies nobody and links no issue, and an issue that is open or closed as not planned is not filed again. |
| #99 Open and merge one convention proposal pull request | #166 | Proposed entries go to `.project/conventions.md` on `chore/propose-<unit>`, in one pull request that merges when its required checks pass. A failed step leaves the starting branch checked out, or says in one red line what a human has to do. |
| #100 Write the coherence-reviewer README, CHANGELOG entry and live-check section | #166 | The plugin's README and CHANGELOG describe `review`, and `docs/live-check.md` has the commands for a live run. |

### 🔧 Fixes

| Issue | PR | What |
|---|---|---|
| Milestone-end findings | #166 | `emit-ci-workflow.js --check` names a required job with a `continue-on-error` key other than `false`, because a failing job would pass its check. |
| Milestone-end findings | #166 | `contracts/coherence-result.json` accepts a path that holds a space in a `path (anchor)` citation. |
| Milestone-end findings | #166 | `contracts/runtime-dir.js` refuses a runtime folder that holds a tracked file, under any spelling the file system folds to it, or a link of any age at any depth, and stops when it cannot list the tracked files, because a committed link would take a write outside the repo, a committed write-up would forge an earlier review, and a check that fails open can be forced to. A folder it cannot list is refused. |
| Milestone-end findings | #166 | `review` counts an issue as already filed only when its opener has `admin` or `write` permission on the repo, because any other account could open one that hides a finding. A failed permission lookup lists the finding as not filed only for an owner, member or collaborator, and an issue of any other account does not count. |

### Consumer notes

- No plugin version and no catalog entry changes: `plugin.json` is `0.0.0` and `marketplace.json` is untouched until item 7.1.
- `sweep [pattern]` is replaced by `review app [pattern]`.
- The config key `coherenceReviewAgent`, the memory mirror, the size budgets, the citation checker scripts, the old `docs/` folder and the Codex layer are not carried over.

### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The milestone end used all three fix dispatches and all three `/code-review` runs. The last seven fix commits were built by the third dispatch's agent, continued, and checked by tests that fail on the commit before them. Reviewer agents checked all but the last four, which were read on the main thread. The last three answer security scans of the branch.
- The issue text of #95, #98 and #99 was amended during the milestone end. A comment on each holds the old and the new lines.
- The proposal's merge sends an empty commit body, so no agent text reaches a commit message. The source of `gh` shows that it sends the empty body. No live run has confirmed that GitHub keeps it.
- A proposal merges itself when the repo requires no check, as the brief says. A review of an open pull request from an outside account can therefore merge a convention entry that its code led to.
- After a merge of the base into the reviewed branch, a repeat review covers the full scope. The brief does not name that case.
- A pull request merged by rebase is read as its merge commit, and a proposal also goes to an integration branch that is the protected branch. The brief decides both.
- The evals that need `Bash` or `Write` cannot pass as `scripts/evals.js` runs them, because the runner grants neither.

## Rewrite 2: Bootstrapper

**Theme:** One confirmed plan file now drives a repo's setup: `plan` proposes it, `apply` writes it in nine steps, and `update` shows the difference before it writes.

### ✨ Bootstrapper plugin

| Issue | PR | What |
|---|---|---|
| #80 Create the bootstrapper plugin and its seven evals | #165 | `plugins/milestone-bootstrapper/` holds the manifest, icon, license and seven evals. Every eval's scaffold starts `evals/scaffold.js`. |
| #81 Add write-config.js, the one config writer | #165 | `write-config.js <driver\|feeder\|designer>` sets and unsets keys of one config file, checks them against its schema and keeps every other key. It refuses a number a rewrite would change, a file that is not UTF-8 and a path that leaves the repo. |
| #82 Add create-only label and branch provisioning | #165 | `provision-labels.js` creates the missing labels of the nine and edits none. `provision-branches.js` creates the missing branches and leaves the default branch as it is. A repo with no label gets all nine. |
| #83 Add the standing-doc templates and write-project-docs.js | #165 | Six doc templates and `tokens.json` seed `.project/`. `write-project-docs.js` fills `[TBD]` blocks, and changes a filled block only with `--replace`. It refuses a block or a text with a line that could start a section of its own, because a replace would delete that section. |
| #84 Add emit-ci-workflow.js | #165 | `emit-ci-workflow.js` writes `.github/workflows/ci.yml` when it is absent. `--check` reports whether the file reports the checks `unit-tests` and `preflight` on a pull request, and reads a file it cannot parse as not generated. |
| #85 Add add-permission-rules.js | #165 | `add-permission-rules.js` adds the allow and deny rules to `.claude/settings.local.json`, keeps the file ignored through `info/exclude`, and prints a line when a later rule re-includes it. |
| #86 Add provision-protection.js with probe and floor | #165 | `--probe` reports what a plan and a token allow. A run applies the floor to each branch whose answer is `floor`, keeps every field the branch already has, and reads the result back. `--only` limits it to one branch. |
| #87 Add the bootstrapper plan skill with its entries table and plan template | #165 | `plan` reads the repo, proposes an entry for each row of `entries.md`, asks the six answers it never guesses and writes `.milestone-config/bootstrap-plan.md`. A re-run keeps setup answers and derives the other rows again. |
| #88 Add the bootstrapper apply skill and its shared step list | #165 | `apply` runs the nine steps of `steps.md` in order and stops at the first failed step. A section with no `captured` row writes nothing, except docs. |
| #89 Add the bootstrapper update skill | #165 | `update` previews the same nine steps, asks one yes for the diff and one for each filled heading or retired key, and never runs a step it could not read. |
| #90 Write the bootstrapper's README, CHANGELOG entry and live check | #165 | The plugin's README and CHANGELOG describe the three skills, and `docs/live-check.md` has the commands for a live run. |

### Consumer notes

- No plugin version and no catalog entry changes: `plugin.json` is `0.0.0` and `marketplace.json` is untouched until item 7.1.
- `integrationProtection` becomes `integrationBranchProtection` with `floor`, `none` or `external`. `update` removes the old key only after a yes.
- The labels `in progress` and `logic` are no longer created. An existing one is left in place.
- The `check` skill, `detect-stack`, the update state file, the PowerShell twins and the Codex layer are not carried over.
- `contracts/driver.schema.json` holds `maxParallelWorkers` to 1 to 8, so a value outside that range is refused. No key is added or removed.

### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The third milestone-end fix was checked by two reviewer agents and by tests that fail on the commit before it. The three `/code-review` runs of the milestone were spent before it.
- `write-project-docs.js --replace` still misses an underlined heading directly below a numbered item other than 1 that opens a fence, below a fence line that holds only a no-break space, and it stops with a stack trace on one unbroken run of 2,000 numbered items. None occurs in 4,001 markdown files.
- Six of the seven evals cannot pass as `scripts/evals.js` runs them, because the runner grants no `Bash`, `Write` or `Edit`.
- GitHub's docs name `contexts` as required in the protection call, and `provision-protection.js` sends `checks` alone. The read-back names a missing check. No live run has confirmed it.
- `develop` and `main` do not yet require the `unit-tests` and `preflight` checks.

## Rewrite 1: Foundation

**Theme:** The repo gains its house rules, shared contract files with a copier, test helpers, preflight, evals tooling and CI, so the plugin rewrites build on a checked base.

### ✨ Repo foundation

| Issue | PR | What |
|---|---|---|
| #67 Point the driver profile at the new layout and write the house rules | #164 | `.milestone-config/driver.json` covers `plugins/**`, `contracts/**`, `scripts/**` and `tests/**`, sets `unitTestCmd` and `preflightCmd`, and keeps `integrationGranularity` `milestone` and `versioning` false. `CLAUDE.md` holds the house rules. |
| #68 Add scripts/contracts.js and the shared string contracts | #164 | `scripts/contracts.js` maps each of the 15 files in `contracts/` to the plugins that carry a copy. `copyContracts` writes the copies into `plugins/<name>/contracts/` and `findDrift` reports a missing source, a missing or differing copy, an unexpected file and a contract file with no table row. |
| #69 Add the workflow, gh and repo test helpers | #164 | `tests/helpers/` holds `gh.js` (a `gh` stub with a match table and a call log), `repo.js` (a scratch repo with a bare origin and a worktree, run without `GIT_` variables or global git config) and `workflow.js` (runs a workflow script with recorded `agent` and `parallel` calls). |
| #70 Add scripts/old-refs.js to fetch the pinned old code as git refs | #164 | `node scripts/old-refs.js` fetches the five pinned plugin commits and suite pull heads 63 and 53 into `refs/old/*`, skips a plugin ref already at its pin, and exits 1 when a fetch fails. |
| #71 Add the driver, feeder and designer config schemas | #164 | `contracts/driver.schema.json` lists 22 keys. `feeder.schema.json` lists `autoHandoff` and `versioning`, and `designer.schema.json` lists `designDocsDir`. The feeder and designer files also list their retired keys. |
| #72 Add the md-epic-order and slug contract modules | #164 | `contracts/md-epic-order.js` parses and renders the `md-epic-order` block and fails on an empty, malformed or unterminated block. It skips a block quoted inside another fence. `contracts/slug.js` lowercases, collapses other characters to `-`, cuts at 80 characters and throws when nothing is left. |
| #73 Add the outside-account and runtime-folder contract modules | #164 | `contracts/outside.js` exports `isOutside` and `hasWriteAccess`. `contracts/runtime-dir.js` creates `.milestone-config/.runtime/<name>` with a `.gitignore` of `*`, prunes entries untouched for 30 days except under `designer`, and refuses a link on the path. |
| #74 Add the coherence-result, design-set, permission-rules and standing-docs contracts | #164 | `contracts/coherence-result.json` is the schema of `sources`, `findings` and `proposals`. `design-set.md` defines a design set. `permission-rules.json` holds 9 allow and 5 deny rules. `standing-docs.json` lists the six standing docs and their headings. |
| #75 Add scripts/preflight.js to check the catalog and every plugin | #164 | `node scripts/preflight.js` checks `.claude-plugin/marketplace.json`, then each plugin's manifest, skill and agent frontmatter, paths named in markdown and workflow scripts, and runs `claude plugin validate --strict`. It runs every check and prints one `FAIL` line per failure. |
| #76 Add tests/evals.test.js to load every eval case on disk | #164 | `tests/evals.test.js` loads every eval case under `plugins/*/evals` and fails on an unknown key, a case with no grader of a known type, and a missing scaffold path. |
| #77 Add the root CI workflow with tests, unit-tests and preflight jobs | #164 | `.github/workflows/ci.yml` runs on pull requests to `develop` and `main`. Job `tests` runs the unit command on Ubuntu, macOS and Windows with Node 22. Job `unit-tests` passes only when every `tests` leg passes. Job `preflight` installs Claude Code 2.1.332 and runs `node scripts/preflight.js`. `.gitattributes` sets `* text=auto eol=lf`. |
| #78 Add scripts/evals.js and the live-check page | #164 | `scripts/evals.js` runs `claude plugin eval` for one plugin with a fixed model and a cost cap per plugin, then appends one row per case to the plugin's `evals/RESULTS.md`. `docs/live-check.md` has one section per plugin for live-run commands. |
| #79 Remove the finished benchmarks, briefs, config index and old workflow | #164 | The listed benchmark reports, briefs, `docs/config-keys.md` and `.github/workflows/validate-marketplace.yml` are deleted. `docs/benchmarks.md` keeps the 2026-07-07 results, and `.gitignore` adds three scratch patterns. |

### 🔧 Fixes

| Issue | PR | What |
|---|---|---|
| #157 Reject a repeated number in the md-epic-order contract | #164 | `parse` and `render` throw on a repeated number. |
| #158 Count a title rename as issue text in outside.js | #164 | `isOutside` throws unless `issue.renames` is an array. A title rename by an account without write access keeps the issue outside until a later comment from an account with write access that does not start with a suite opener. A rename with an unreadable date keeps it outside. |
| #159 Require export const meta first in compileWorkflow | #164 | `compileWorkflow` throws unless `export const meta =` is the first statement after blank space and comments. `export const metadata` fails. |
| #160 Require a known type on every eval grader | #164 | `tests/evals.test.js` reports one line per grader with an unknown type or no top-level type, in grader files and in `case.yaml`. |
| #161 Fix the mkdir race, dotfile drift and process.exit in the contract scripts | #164 | `runtime-dir.js` accepts a folder another run created first. `findDrift` skips dotfiles inside a plugin's `contracts/` folder. `scripts/evals.js` sets `process.exitCode` and never calls `process.exit`. |
| #162 Match abbreviated --no-verify in the permission rules | #164 | The four push deny rules in `permission-rules.json` match `--no-veri*`, so an abbreviated flag is denied. |
| #163 Give the test files one temp folder, git runner and import form | #164 | Tests share `makeTemp` from `tests/helpers/temp.js` and one `git(cwd, args)` runner exported from `tests/helpers/repo.js`. |

### Consumer notes

- No `plugin.json` or `marketplace.json` changes outside `tests/fixtures/`. The only ones in the diff are synthetic preflight fixtures under `tests/fixtures/preflight/`, so no plugin version or catalog entry changes.
- #79 deletes `BRIEF.md`, `docs/config-keys.md`, `docs/briefs/2026-07-05-audit-remediation.md`, `benchmarks/HARNESS.md`, `benchmarks/analysis-report.md`, `benchmarks/discovery-map.md`, `benchmarks/after/RESULTS.md`, `benchmarks/after/grounding-results.md` and `benchmarks/dogfood/dogfood-summary.md`. It also deletes the benchmark run scripts, the baseline feeder plan and the dogfood brief and result files.
- The README section "Looking for a setting?" is gone with `docs/config-keys.md`.

### ⚖️ Post-run audit trail

Judgment-call PRs: none.

- The last fix commit, 63ce733, was checked by tests that fail on the commit before it and had no review of its own.
- `develop` and `main` do not yet require the `unit-tests` and `preflight` checks.
- The Windows test leg first ran on this milestone's pull request.

## [0.3.1] - 2026-08-05

### Added

- README Install section: the one cross-plugin version floor in the suite — `milestone-coherence-reviewer` v0.5.0 confirms a string-quoting finding still resolves by way of the `resolve-citation` script shipped in `milestone-driver` v1.19.0, and states what a consumer loses without the driver installed.
- README "How to use the suite": a note that a citation can name a piece of the text it points at instead of a line number, that line-numbered citations remain valid everywhere, and that `milestone-driver`'s `skills/citation-format.md` is the single definition the other four read from.
- `docs/config-keys.md`: a suite-wide index of every `driver.json` / `feeder.json` / `designer.json` key, which plugin writes it, and a link to its owning plugin's full definition — so a setting has one place to look up regardless of which plugin owns it. Linked from the README under a new "Looking for a setting?" section.
- README: `/milestone-feeder:update` and `/milestone-driver:triage` in the walkthrough's command blocks — both are user-invocable and were the only two the suite README omitted.

## [0.3.0] - 2026-07-13

### Added

- Catalog `milestone-designer` as the suite's fifth plugin — the pre-plan design phase (brief → spec + lo-fi wireframes) (PR #55).
- README: add the designer to the pipeline diagram, install block, and walkthrough (PR #55).

### Changed

- Marketplace metadata description now names the design phase (PR #55).

## [0.2.2] - 2026-07-06

### Fixed

- scenario01-tier-run.mjs: never write a baseline JSON on zero successful reps (return the tagged error shape instead), and distinguish the architect-abort sentinel from genuine crashes — aligning both harness scripts' zero-success semantics (#44, PR #47).

## [0.2.1] - 2026-07-05

### Added

- Run `scenario01-tier-run.mjs` 3x per config with mean/spread and persist a JSON baseline to `benchmarks/after/results/` (#39, 2121701).
- Run `scenario06-run.mjs` 3x per config (point2/point3) with mean/spread and persist a JSON baseline to `benchmarks/after/results/` (#42, e31a167).
- Suite banner, icon, and social-preview assets, shown in the README (#26, b00eaaa).
- Note the `$schema` URL's aspirational (not-yet-resolvable) status in the README's Install section (#40, 158fb66).
- Audit-remediation brief recorded at `docs/briefs/2026-07-05-audit-remediation.md` (provenance).

### Changed

- Mark `BRIEF.md` as historical/superseded, pointing at `marketplace.json` and `CHANGELOG.md` for the current design (#37, f85310e).

### Fixed

- Retry transient failures in CI's CEILING repo-resolution check before warning, distinguishing a resolved-on-retry notice from a never-resolved warning (#41, 4a51acc).
- Make the README's mermaid ecosystem flowchart legible on mobile browsers (#43, a4a5af1).
- True up CHANGELOG.md to document every manifest-affecting merge, including cutting the retroactive `v0.2.0` tag (#36, e3162a2).

## [0.2.0] - 2026-07-05

### Added

- Catalog `milestone-coherence-reviewer` as the suite's fourth plugin (#18, 7b9e996).

### Changed

- Switch every plugin source from `github` (SSH clone) to `url` (HTTPS) form, so `/plugin marketplace add` no longer requires SSH access (#10, 04501f5).

### Fixed

- Remove `allowCrossMarketplaceDependenciesOn` from marketplace.json — the key broke Claude Desktop's manifest parser (#22, d8dc0ae).

## [0.1.0] - 2026-06-21

### Added

- `milestone-suite` Claude Code plugin marketplace catalog, installable as a single marketplace.
- Catalogs the three suite plugins via `github` sources: `milestone-bootstrapper`, `milestone-feeder`, and `milestone-driver`.
