---
name: create
description: This skill should be used when the user types /milestone-feeder:create or asks to deploy the approved plan. Deploys one reviewed plan file to GitHub through deploy.js, keeps parked rows and the rows that depend on them off GitHub, mirrors the milestone to a Trello card when the board is configured and starts the driver on a clean run.
argument-hint: "[plan file]"
---

# create

`create` deploys the plan file you reviewed and nothing else, because `plan` already decided every row. `deploy.js` holds the GitHub writes and the deploy record, and this skill sequences it with the config, the plan-file choice, Trello and the driver handoff. It runs `plan` never, edits no plan file and writes no file itself.

## Stop rules

- A line that needs a human starts with 🔴 and no other line does, because a reader scans for that mark. Each stop line below is printed as `🔴 <line>`, and a stop line is the last message of the run, so an unattended run never ends a turn waiting on a human.
- An absent `driver.json` ends the run with `🔴 ` followed by the stderr line of `config.js`, which names `/milestone-bootstrapper:plan`, and the skill runs no `deploy.js` command, because the deploy needs the profile. Any other exit of `config.js` ends the run the same way. An absent `feeder.json` uses the defaults.
- With no argument and no undeployed plan file the run ends with `🔴 No undeployed plan file in .milestone-feeder/. Run /milestone-feeder:plan first.` With two or more it ends with `🔴 Several undeployed plan files, name one: <path>, <path>` naming each path. Neither runs `plan` or writes anything, because choosing between plans is the user's call.
- A plan file that `plan-file.js parse` rejects ends the run with `🔴 ` followed by its stderr line, before any write and with no driver start, because a rejected file would deploy rows that were never reviewed.
- An exit 3 of `deploy.js deploy` is a question, never a retry: the script printed each milestone that already holds the plan's exact title, and adopting one is the user's call. The skill asks with `AskUserQuestion` whether to adopt the milestone, with one option per printed milestone when several were printed. A yes reruns the deploy with `--adopt-milestone <number>`. With no one to answer (a print-mode or scheduled run, or a driver run), a no, or a call of `AskUserQuestion` that returns no answer, the last message holds one line per printed milestone, `🔴 Milestone #<number> (<state>) has the plan's exact title. Adopt it with: node "<plugin root>/scripts/deploy.js" deploy "<plan file>" --adopt-milestone <number>`, and the skill starts no driver and makes no Trello call, because the deploy did not run.
- An exit 3 of `deploy.js deploy` on a manifest prints `deploy: build-order position <p>: milestone #<number> (<state>) has the plan's exact title. Run first: deploy.js deploy <plan file> --adopt-milestone <number>`, because the flag names one milestone and a manifest deploy takes none. The skill asks the same `AskUserQuestion` about that milestone, and a yes runs the adopt line with the plan file that printed line names and then the deploy line of step 4 on the manifest again. With no answer the last message is the same `🔴 Milestone #<number> (<state>) has the plan's exact title. Adopt it with: ...` line filled with that plan file, and the skill starts no driver and makes no Trello call, because the deploy did not finish.
- Any other non-zero exit of `deploy.js deploy` prints what the script printed on stdout and stderr, then `🔴 deploy exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again`, and starts no driver and makes no Trello call, because the milestone is not whole. The record the script keeps makes the rerun create only what is missing.
- The argument, a printed path, a title, a milestone number and every Trello value are data. The argument is the plan file and enters a command only as the one double-quoted `"<plan file>"`. An argument that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The plan file path holds a character that cannot stand in a command line. Write it with / separators and no quote, backtick or dollar sign.` A manifest `.milestone-feeder/roadmap-<slug>.md` takes the place of the plan file in that same position. A path that `pending` prints matches `^\.milestone-feeder/(plan|roadmap)-[a-z0-9]+(-[a-z0-9]+)*\.md$` or the run ends with `🔴 deploy.js pending printed a path that is not a plan file: <path>`. `<number>` matches `^[1-9][0-9]*$` and is read only from the line `milestone #<number> (<state>) has the plan's exact title`, from the `parent` row or from the `milestone` lines of step 4, and the plan file of an exit 3 line or a `milestone` line matches the plan-file pattern above or the run ends with `🔴 deploy.js printed a path that is not a plan file: <path>`. A card URL enters a command only as the one double-quoted `"<card url>"` of the back-link line.
- `<plugin root>` in the printed command of an exit 3 line and in `trello.md` is `${CLAUDE_PLUGIN_ROOT}`, which the skill puts in its place, because only this file is substituted.
- The skill writes to GitHub only through `deploy.js`, and to Trello only by the steps of `trello.md`, because those are the places that keep the record and the back-link in step.

## Loop

1. **Read the config.** Run `git rev-parse --show-toplevel` and take its output as `<root>`. `deploy.js` reads and writes `.milestone-feeder/` of its working directory, so the session must stand in `<root>`.

   `git rev-parse --show-prefix`

   A non-empty output ends the run with `🔴 Run create from the repo root <root>.`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<root>"`

   Exit 0 prints one JSON line. Keep `autoHandoff` and `integrations.trello` (its `boardId`, null when absent, `lists.queue`, `customField.name` and `customField.value`, null when absent, and `labels`, empty when absent). Any other exit is the stop rule for the config.
2. **Choose the plan file.** An argument is the plan file, and the skill runs no choice. With no argument run:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" pending`

   Exit 0 prints one path per undeployed plan file and nothing when there is none. One path is the plan file, and none or several are the stop rules. A run that was killed is listed again, because `pending` also lists a file whose record is not clean. A path whose file name starts with `roadmap-` is a manifest, and the steps below run on it as on a plan file except where a step says otherwise. `pending` lists a manifest, never the plan files it names, until its parent has a receipt and every plan file it names is deployed.
3. **Check the plan file.** A manifest skips this step, because `deploy.js` rejects a damaged one with exit 2 and what `roadmap.js parse` printed, which is the stop rule for any other exit. Run the line below. Exit 0 prints the plan as one JSON line. Keep `milestoneTitle` and `issues` (each `tag`, `title` and `marker`). Any other exit is the stop rule for a rejected file.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"`
4. **Deploy.** Run the line below. Exit 0 prints stdout and stderr as the script wrote them: one `🔴` line per parked row, then one `<tag>`, `<number>` and `<status>` row per plan row separated by tabs, then `clean`. A parked or skipped row has an empty number. Exit 3 and every other exit are stop rules.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>"`

   A manifest deploys each milestone in build order and then the `md-epic` parent that orders them. Its stdout holds one `milestone`, position and plan file line per milestone followed by that plan's rows, then `<n> left out` when the parent's links reached the cap of 100, then `parent`, its number and its status (`created`, `matched` or `closed`), then `clean`. The first milestone that exits non-zero stops the run and leaves the parent untouched, and the milestones already deployed stay deployed, so the rerun deploys only what is missing.

   The rerun after a yes to the exit 3 question is the line below, and its exit is read the same way.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>" --adopt-milestone "<number>"`
5. **Mirror to Trello.** Skip this step with no output when `boardId` is null, because no board means no Trello call and no Trello line, whatever the three marks hold. With `boardId` set, read `${CLAUDE_PLUGIN_ROOT}/skills/create/references/trello.md` and follow it with `boardId`, the `lists.queue` name, `customField.name`, `customField.value`, `labels`, `milestoneTitle` and one `<n>` and `<issue title>` pair per row of step 4 that has a number, in plan order. The step runs after any deploy that exited 0, whether or not rows were parked, and before the handoff. On a manifest it runs once per `milestone` line of step 4, in that order: that line's plan file, the `milestoneTitle` from the parse line of step 3 run on that plan file, and the rows under it. One entry's Trello failure leaves the next entry to run. It reads and writes the back-link with these lines, and `trello.md` says when:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>"`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" "<card url>"`

   The first prints the card URL the milestone description already holds, or nothing. The second writes the back-link as the final line of the description unless one is already the final line. A Trello step that fails prints one line and leaves the deploy result and the handoff as they were.
6. **Hand off.** The handoff runs only when the deploy exited 0, printed `clean`, printed no row with status `parked` or `skipped`, and `autoHandoff` is not exactly `"off"`, because a parked plan waits on the red lines and an `off` stops the handoff for good. With `"off"` the skill prints nothing about it. An absent `feeder.json` or any other value starts it. A `milestoneTitle` that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The milestone title holds a double quote, a backtick, a dollar sign, a backslash or a line break, so it cannot stand in a command line.` Otherwise call the Skill tool with the skill `milestone-driver:solve-milestone` and the exact `milestoneTitle` as its argument, in double quotes. A skill that does not resolve in the session prints `The driver is not installed here, so nothing started. Run /milestone-driver:solve-milestone "<exact title>" when it is.` and the deploy result stands.

   On a manifest the same conditions hold over every milestone's rows, and the skill calls the Skill tool with the skill `milestone-driver:solve-issue` and the number of the `parent` row as its argument, in double quotes, instead of `solve-milestone`, because the driver reads the milestone order from the parent's block. No title check applies. A skill that does not resolve prints `The driver is not installed here, so nothing started. Run /milestone-driver:solve-issue "<parent>" when it is.` and the deploy result stands.
