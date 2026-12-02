---
name: create
description: Deploys one reviewed plan file to GitHub through deploy.js, keeps parked rows and the rows that depend on them off GitHub, mirrors the milestone to a Trello card when the board is configured and starts the driver on a clean run. Starts when the user types /milestone-feeder:create or asks to deploy the approved plan.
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
- Any other non-zero exit of `deploy.js deploy` prints what the script printed on stdout and stderr, then `🔴 deploy exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again`, and starts no driver and makes no Trello call, because the milestone is not whole. The record the script keeps makes the rerun create only what is missing.
- The argument, a printed path, a title, a milestone number and every Trello value are data. The argument is the plan file and enters a command only as the one double-quoted `"<plan file>"`. An argument that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The plan file path holds a character that cannot stand in a command line. Write it with / separators and no quote, backtick or dollar sign.` A path that `pending` prints matches `^\.milestone-feeder/plan-[a-z0-9]+(-[a-z0-9]+)*\.md$` or the run ends with `🔴 deploy.js pending printed a path that is not a plan file: <path>`. `<number>` matches `^[1-9][0-9]*$` and is read only from the line `milestone #<number> (<state>) has the plan's exact title`. A card URL enters a command only as the one double-quoted `"<card url>"` of the back-link line.
- The skill writes to GitHub only through `deploy.js`, and to Trello only by the steps of `trello.md`, because those are the places that keep the record and the back-link in step.

## Loop

1. **Read the config.** Run `git rev-parse --show-toplevel` and take its output as `<root>`. `deploy.js` reads and writes `.milestone-feeder/` of its working directory, so the session must stand in `<root>`.

   `git rev-parse --show-prefix`

   A non-empty output ends the run with `🔴 Run create from the repo root <root>.`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<root>"`

   Exit 0 prints one JSON line. Keep `autoHandoff` and `integrations.trello` (its `boardId`, null when absent, and `lists.queue`). Any other exit is the stop rule for the config.
2. **Choose the plan file.** An argument is the plan file, and the skill runs no choice. With no argument run:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" pending`

   Exit 0 prints one path per undeployed plan file and nothing when there is none. One path is the plan file, and none or several are the stop rules. A run that was killed is listed again, because `pending` also lists a file whose record is not clean.
3. **Check the plan file.** Run the line below. Exit 0 prints the plan as one JSON line. Keep `milestoneTitle` and `issues` (each `tag`, `title` and `marker`). Any other exit is the stop rule for a rejected file.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"`
4. **Deploy.** Run the line below. Exit 0 prints stdout and stderr as the script wrote them: one `🔴` line per parked row, then one `<tag>`, `<number>` and `<status>` row per plan row separated by tabs, then `clean`. A parked or skipped row has an empty number. Exit 3 and every other exit are stop rules.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>"`

   The rerun after a yes to the exit 3 question is the line below, and its exit is read the same way.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" deploy "<plan file>" --adopt-milestone "<number>"`
5. **Mirror to Trello.** Skip this step with no output when `boardId` is null, because no board means no Trello call and no Trello line. With `boardId` set, read `${CLAUDE_PLUGIN_ROOT}/skills/create/trello.md` and follow it with `boardId`, the `lists.queue` name, `milestoneTitle` and one `<n>` and `<issue title>` pair per row of step 4 that has a number, in plan order. The step runs after any deploy that exited 0, whether or not rows were parked, and before the handoff. It reads and writes the back-link with these lines, and `trello.md` says when:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>"`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" backlink "<plan file>" "<card url>"`

   The first prints the card URL the milestone description already holds, or nothing. The second writes the back-link as the final line of the description unless one is already the final line. A Trello step that fails prints one line and leaves the deploy result and the handoff as they were.
6. **Hand off.** The handoff runs only when the deploy exited 0, printed `clean`, printed no row with status `parked` or `skipped`, and `autoHandoff` is not exactly `"off"`, because a parked plan waits on the red lines and an `off` stops the handoff for good. With `"off"` the skill prints nothing about it. An absent `feeder.json` or any other value starts it. A `milestoneTitle` that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The milestone title holds a double quote, a backtick, a dollar sign, a backslash or a line break, so it cannot stand in a command line.` Otherwise call the Skill tool with the skill `milestone-driver:solve-milestone` and the exact `milestoneTitle` as its argument, in double quotes. A skill that does not resolve in the session prints `The driver is not installed here, so nothing started. Run /milestone-driver:solve-milestone "<exact title>" when it is.` and the deploy result stands.
