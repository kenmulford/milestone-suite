---
name: create
description: This skill should be used when the user types /milestone-feeder:create or asks to deploy the approved plan. Deploys one reviewed plan file to GitHub through deploy.js, keeps parked rows and the rows that depend on them off GitHub, mirrors the milestone to a Trello card when the board is configured and starts the driver on a clean run.
argument-hint: "[plan file]"
---

# create

`create` deploys the plan file you reviewed and nothing else, because `plan` already decided every row. `deploy.js` holds the GitHub writes and the deploy record, and this skill sequences it with the config, the plan-file choice, Trello and the driver handoff. It runs `plan` never, edits no plan file and writes no file itself except the clones of step 5, because `gh repo clone` is the only way to read another repo's `feeder.json`.

## Stop rules

- A line that needs a human starts with 🔴 and no other line does, because a reader scans for that mark. Each stop line below is printed as `🔴 <line>`, and a stop line is the last message of the run, so an unattended run never ends a turn waiting on a human.
- An absent `driver.json` ends the run with `🔴 ` followed by the stderr line of `config.js`, which names `/milestone-bootstrapper:plan`, and the skill runs no `deploy.js` command, because the deploy needs the profile. Any other exit of `config.js` ends the run the same way. An absent `feeder.json` uses the defaults.
- With no argument and no undeployed plan file the run ends with `🔴 No undeployed plan file in .milestone-feeder/. Run /milestone-feeder:plan first.` With two or more it ends with `🔴 Several undeployed plan files, name one: <path>, <path>` naming each path. Neither runs `plan` or writes anything, because choosing between plans is the user's call.
- A plan file that `plan-file.js parse` rejects ends the run with `🔴 ` followed by its stderr line, before any write and with no driver start, because a rejected file would deploy rows that were never reviewed.
- An exit 3 of `deploy.js deploy` is a question, never a retry: the script printed each milestone that already holds the plan's exact title, and adopting one is the user's call. The skill asks with `AskUserQuestion` whether to adopt the milestone, with one option per printed milestone when several were printed. A yes reruns the deploy with `--adopt-milestone <number>`. With no one to answer (a print-mode or scheduled run, or a driver run), a no, or a call of `AskUserQuestion` that returns no answer, the last message holds one line per printed milestone, `🔴 Milestone #<number> (<state>) has the plan's exact title. Adopt it with: node "<plugin root>/scripts/deploy.js" deploy "<plan file>" --adopt-milestone <number>`, and the skill starts no driver and makes no Trello call, because the deploy did not run.
- An exit 3 of `deploy.js deploy` on a plan with repo groups prints each line with its `<owner>/<name>:` first, because every repo of the plan can hold a milestone of that title. The `AskUserQuestion` of the rule above names that repo, and with no answer the last message holds one line per printed milestone, `🔴 <owner>/<name>: Milestone #<number> (<state>) has the plan's exact title. Adopt it with: node "<plugin root>/scripts/deploy.js" deploy "<plan file>" --adopt-milestone <number>`, and the skill starts no driver, makes no Trello call and runs no `deploy.js parent`, because the deploy did not finish.
- An exit 3 of `deploy.js deploy` on a manifest prints `deploy: build-order position <p>: milestone #<number> (<state>) has the plan's exact title. Run first: deploy.js deploy <plan file> --adopt-milestone <number>`, because the flag names one milestone and a manifest deploy takes none. The skill asks the same `AskUserQuestion` about that milestone, and a yes runs the adopt line with the plan file that printed line names and then the deploy line of step 4 on the manifest again. With no answer the last message is the same `🔴 Milestone #<number> (<state>) has the plan's exact title. Adopt it with: ...` line filled with that plan file, and the skill starts no driver and makes no Trello call, because the deploy did not finish.
- Any other non-zero exit of `deploy.js deploy` prints what the script printed on stdout and stderr, then `🔴 deploy exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again`, and starts no driver and makes no Trello call, because the milestone is not whole. The record the script keeps makes the rerun create only what is missing.
- A non-zero exit of `deploy.js parent`, a closed parent included, prints what the script printed on stdout and stderr, then `🔴 deploy parent exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again`, and runs no parent card step and starts no driver, because the parent is not whole, while the repo cards already made stay.
- The argument, a printed path, a title, a milestone number and every Trello value are data. The argument is the plan file and enters a command only as the one double-quoted `"<plan file>"`. An argument that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The plan file path holds a character that cannot stand in a command line. Write it with / separators and no quote, backtick or dollar sign.` A manifest `.milestone-feeder/roadmap-<slug>.md` takes the place of the plan file in that same position. A path that `pending` prints matches `^\.milestone-feeder/(plan|roadmap)-[a-z0-9]+(-[a-z0-9]+)*\.md$` or the run ends with `🔴 deploy.js pending printed a path that is not a plan file: <path>`. `<number>` matches `^[1-9][0-9]*$` and is read only from the line `milestone #<number> (<state>) has the plan's exact title`, from the `parent` row or from the `milestone` lines of step 4, and the plan file of an exit 3 line or a `milestone` line matches the plan-file pattern above or the run ends with `🔴 deploy.js printed a path that is not a plan file: <path>`. A card URL enters a command only as the one double-quoted `"<card url>"` of the back-link line and of the `parent` line.
- A `<owner>/<name>` read from a `repo` line matches `^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$` with a `<name>` that is neither `.` nor `..`, or the run ends with `🔴 deploy.js printed a repo that is not <owner>/<name>: <repo>` before any clone, because the value enters a command line and a folder path.
- `<plugin root>` in the printed command of an exit 3 line and in `trello.md` and `parent-card.md` is `${CLAUDE_PLUGIN_ROOT}`, which the skill puts in its place, because only this file is substituted.
- The skill writes to GitHub only through `deploy.js`, and to Trello only by the steps of `trello.md` and `parent-card.md`, because those are the places that keep the record and the back-link in step.

## Loop

1. **Read the config.** Run `git rev-parse --show-toplevel` and take its output as `<root>`. `deploy.js` reads and writes `.milestone-feeder/` of its working directory, so the session must stand in `<root>`.

   `git rev-parse --show-prefix`

   A non-empty output ends the run with `🔴 Run create from the repo root <root>.`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<root>"`

   Exit 0 prints one JSON line. Keep `autoHandoff` and `integrations.trello` (its `boardId`, null when absent, `lists.queue`, `customField.name` and `customField.value`, null when absent, and `labels`, empty when absent). Any other exit is the stop rule for the config.
2. **Choose the plan file.** An argument is the plan file, and the skill runs no choice. With no argument run:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" pending`

   Exit 0 prints one path per undeployed plan file and nothing when there is none. One path is the plan file, and none or several are the stop rules. A run that was killed is listed again, because `pending` also lists a file whose record is not clean. A path whose file name starts with `roadmap-` is a manifest, and the steps below run on it as on a plan file except where a step says otherwise. `pending` lists a manifest, never the plan files it names, until its parent has a receipt and every plan file it names is deployed.
3. **Check the plan file.** A manifest skips this step, because `deploy.js` rejects a damaged one with exit 2 and what `roadmap.js parse` printed, which is the stop rule for any other exit. Run the line below. Exit 0 prints the plan as one JSON line. Keep `milestoneTitle` and `issues` (each `tag`, `title` and `marker`). On a plan with repo groups, which the parse line shows by a `repos` key, also keep `repos` (each `repo`), `home` and `planningCard` (null when absent), and the paragraphs of steps 4 to 6 that open `On a plan with repo groups` apply. A parse line with none of these keys runs steps 3 to 6 as written without them, with no clone, no `--repo` line, no `deploy.js parent` and no `Run` line. Any other exit is the stop rule for a rejected file.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"`
4. **Deploy.** Run the line below. Exit 0 prints stdout and stderr as the script wrote them: one `🔴` line per parked row, then one `<tag>`, `<number>` and `<status>` row per plan row separated by tabs, then `clean`. A parked or skipped row has an empty number. Exit 3 and every other exit are stop rules.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>"`

   A manifest deploys each milestone in build order and then the `md-epic` parent that orders them. Its stdout holds one `milestone`, position and plan file line per milestone followed by that plan's rows, then `<n> left out` when the parent's links reached the cap of 100, then `parent`, its number and its status (`created`, `matched` or `closed`), then `clean`. The first milestone that exits non-zero stops the run and leaves the parent untouched, and the milestones already deployed stay deployed, so the rerun deploys only what is missing.

   The rerun after a yes to the exit 3 question is the line below, and its exit is read the same way.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>" --adopt-milestone "<number>"`

   On a plan with repo groups the stdout holds the line `repo\t<owner>/<name>` before each repo's rows, repos in the order of `repos`, then `clean`. A row belongs to the repo of the nearest `repo` line above it and takes its title from `issues` by its `tag`. A non-zero exit follows the stop rules above, so no Trello call, no `deploy.js parent` and no driver start follow it, because the milestones are not whole.
5. **Mirror to Trello.** Skip this step with no output when `boardId` is null, because no board means no Trello call and no Trello line, whatever the three marks hold. With `boardId` set, read `${CLAUDE_PLUGIN_ROOT}/skills/create/references/trello.md` and follow it with `boardId`, the `lists.queue` name, `customField.name`, `customField.value`, `labels`, `milestoneTitle` and one `<n>` and `<issue title>` pair per row of step 4 that has a number, in plan order. The step runs after any deploy that exited 0, whether or not rows were parked, and before the handoff. On a manifest it runs once per `milestone` line of step 4, in that order: that line's plan file, the `milestoneTitle` from the parse line of step 3 run on that plan file, and the rows under it. One entry's Trello failure leaves the next entry to run. It reads and writes the back-link with these lines, and `trello.md` says when:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>"`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" "<card url>"`

   The first prints the card URL the milestone description already holds, or nothing. The second writes the back-link as the final line of the description unless one is already the final line. A Trello step that fails prints one line and leaves the deploy result and the handoff as they were.

   On a plan with repo groups the skip rule above gives way to the rules below, which run per repo, because each repo has its own board and `deploy.js parent` runs whatever the boards hold. A manifest has no repo groups. Name the run folder once, before the first clone: the first line below prints the feeder folder and the second the UTC stamp, both stand-alone lines as in step 4 of `plan`, and `<outDir>` is the printed folder, a `/` and the stamp, because the stamp keeps a rerun from meeting an existing clone folder.

   `node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" feeder`

   `date -u +%Y%m%dT%H%M%SZ`

   Then take each repo of `repos` in `repo` line order. The home repo is never cloned and takes its `integrations.trello` from the step 1 read of `<root>`. Every other repo is cloned once with the line below, with `<owner>/<name>` from its `repo` line and `<dir>` as `<outDir>/repos/<name>`, because `gh repo clone` is the only way to read that repo's `feeder.json`. The second line reads the clone and keeps its `integrations.trello` and nothing else, because `autoHandoff` comes from step 1 alone and the session of the home repo is the one that hands off.

   `gh repo clone <owner>/<name> <dir> -- --depth 1`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<dir>"`

   A repo whose `boardId` is null prints nothing and makes no Trello call. With `boardId` set, make that repo's milestone card by following `${CLAUDE_PLUGIN_ROOT}/skills/create/references/trello.md` with that repo's own `boardId`, `lists.queue`, `customField.name`, `customField.value`, `labels`, the `milestoneTitle` and the `<n>` and `<issue title>` pairs of that repo's rows, in plan order. On a plan with repo groups the two lines below are the first and second `backlink` line that `trello.md` names, because `trello.md` stays as it is:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" --repo "<owner>/<name>"`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" --repo "<owner>/<name>" "<card url>"`

   A repo whose clone or `config.js` read fails, an absent `driver.json` included, prints `Trello: <owner>/<name> skipped: <error>` with the first line of stderr as `<error>` and makes no card for that repo, and the next repo, `deploy.js parent` and the handoff still run, because `trello.md#Failure` says a Trello failure never changes the deploy result or the handoff. When every repo's `boardId` is null this paragraph prints no Trello line and still runs the `deploy.js parent` line below.

   After the last repo run the line below. Its row `parent\t<n>\t<created|matched>` holds an `<n>` that matches `^[1-9][0-9]*$`, the parent number.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>"`

   With the home repo's `boardId` set, then read `${CLAUDE_PLUGIN_ROOT}/skills/create/references/parent-card.md` and follow it with `boardId`, the `lists.queue` name, `customField.name`, `customField.value`, the parent number, the `repo` of each entry of `repos` in order, `planningCard` (null when absent) and `milestoneTitle`. With `boardId` null it runs no parent card step and prints no Trello line. The line below writes the card URL into the parent, and it stands alone because `${CLAUDE_PLUGIN_ROOT}` is substituted only in this file, and a card URL enters a command only as that one double-quoted `"<card url>"`:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>" "<card url>"`

   A rerun over a clean record makes no new card, because step 4 writes nothing, each card is found by its `--repo` back-link and `deploy.js parent` prints `matched`.
6. **Hand off.** Run the line below after every deploy that exited 0 and print its lines as they are, because every other exit of `deploy.js deploy` is a stop rule that ends the run before this step. The block is printed also when the same turn starts the driver, because a driver run that ends before `build` prints no board. It is printed after any `Run` line and immediately before the Skill call of the handoff, because text before a later tool call is not the last message. When no Skill call is made (a parked or skipped row, `autoHandoff` exactly `"off"`, or a home repo with no rows), the block is printed in the last message, and when the title check below ends the run it is printed above that 🔴 line, which stays the last message.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" outline "<plan file>"`

   A plan with repo groups runs the line once, because the script prints one block per repo under its `<owner>/<name>`, and a plain plan prints its block with no title line. On a manifest the line runs once per `milestone` line of step 4, in that order, with that line's plan file, and each block is printed under the `milestoneTitle` of that plan file on its own line, read with the `parse` line of step 3, folded to one line and stripped of a leading 🔴, because no line of this step starts with that marker. A failure to make a block prints one line with no red marker, `Summary skipped: <reason>`, in the place of that block, and the run goes on, because a summary never gates a run. A non-zero exit of the outline line, or of the `parse` line that reads a manifest title, gives the first line of its stderr as `<reason>`, and the handoff and the next manifest entry still run.

   The handoff runs only when the deploy exited 0, printed `clean`, printed no row with status `parked` or `skipped`, and `autoHandoff` is not exactly `"off"`, because a parked plan waits on the red lines and an `off` stops the handoff for good. With `"off"` the skill prints nothing about it. An absent `feeder.json` or any other value starts it. A `milestoneTitle` that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The milestone title holds a double quote, a backtick, a dollar sign, a backslash or a line break, so it cannot stand in a command line.` Otherwise call the Skill tool with the skill `milestone-driver:solve-milestone` and the exact `milestoneTitle` as its argument, in double quotes. A skill that does not resolve in the session prints `The driver is not installed here, so nothing started. Run /milestone-driver:solve-milestone "<exact title>" when it is.` and the deploy result stands.

   On a manifest the same conditions hold over every milestone's rows, and the skill calls the Skill tool with the skill `milestone-driver:solve-issue` and the number of the `parent` row as its argument, in double quotes, instead of `solve-milestone`, because the driver reads the milestone order from the parent's block. No title check applies. A skill that does not resolve prints `The driver is not installed here, so nothing started. Run /milestone-driver:solve-issue "<parent>" when it is.` and the deploy result stands.

   On a plan with repo groups the same conditions hold over the rows of every repo, and the title check above runs before the first `Run` line. Print, for each repo other than the home repo that has rows, in `repo` line order, `Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.` with the exact `milestoneTitle`, and then, when the home repo has rows, call the Skill tool with the skill `milestone-driver:solve-milestone` and the exact `milestoneTitle` as its argument, in double quotes, because that call runs the home milestone to its end and the driver works in the repo of its session. A home repo with no rows gets no Skill call and a repo with no rows gets no `Run` line. A parked or skipped row in any repo, or `autoHandoff` exactly `"off"`, starts nothing and prints no `Run` line. A skill that does not resolve prints the existing line `The driver is not installed here, so nothing started.` with its `Run` suffix, and the `Run` lines of the other repos still print, because each names a command for later.
