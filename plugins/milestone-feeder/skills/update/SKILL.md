---
name: update
description: Reconciles a changed plan onto the issues create already wrote, with the body recorded at deploy time as the merge base, so a fix made on GitHub and a change made in the plan both survive. Plans a changed brief again first, creates missing rows, never closes, deletes, moves or reopens an issue and makes zero writes on a rerun. Starts when the user types /milestone-feeder:update or asks to sync a changed plan to the milestone.
argument-hint: "[plan file]"
---

# update

`update` reconciles the plan onto the milestone `create` deployed, or onto each repo's milestone and then the parent issue for a plan with repo groups, and writes nothing else, because `deploy.js` holds every GitHub write and the deploy record, and this skill sequences it with the plan-file choice and the brief compare. It dispatches no agent itself, starts no driver and makes no Trello call.

## Stop rules

- A line that needs a human starts with 🔴 and no other line does, because a reader scans for that mark. Each stop line below is printed as `🔴 <line>`, and a stop line is the last message of the run, so an unattended run never ends a turn waiting on a human.
- An absent `driver.json` ends the run with `🔴 ` followed by the stderr line of `config.js`, which names `/milestone-bootstrapper:plan`, and the skill runs no `deploy.js` command, because the reconcile needs the profile. Any other exit of `config.js` ends the run the same way. An absent `feeder.json` uses the defaults.
- With no argument the skill takes the single plan file that has a deploy record, as `create` takes the single undeployed one. With none the run ends with `🔴 No plan file with a deploy record in .milestone-feeder/. Run /milestone-feeder:create first.` With two or more it ends with `🔴 Several plan files have a deploy record, name one: <path>, <path>` naming each path. Neither runs `plan` or writes anything, because choosing between plans is the user's call.
- A plan file that `plan-file.js parse` rejects ends the run with `🔴 ` followed by its stderr line, before any write, because a rejected file says nothing about the issues.
- `update` never closes, deletes, moves or reopens an issue and never creates a milestone, because the plan is not the only author of the milestone: a fix made on GitHub and an issue `file` added live there too. An exit 3 of `deploy.js reconcile` is the end of the run, never a retry: no milestone resolved by the record or by the plan file's `Milestone number (GitHub):` line, or, for a plan with repo groups, by one repo's record entry, and the line then names that repo; or a plan that adopts issues whose adoption is not finished, because a reconcile of it would create duplicate issues, and the line then names `/milestone-feeder:adopt <milestone number>`. The last message is the one `🔴` line the script printed, which directs the user to `create` or `adopt`.
- Any other non-zero exit of `deploy.js reconcile` prints what the script printed on stdout and stderr, then `🔴 reconcile exited <code>; fix what it printed and run /milestone-feeder:update "<plan file>" again`, because the deploy record the script keeps makes the rerun resume from the last write.
- Any non-zero exit of `deploy.js parent`, a closed parent included, prints what the script printed on stdout and stderr, then `🔴 deploy parent exited <code>; fix what it printed and run /milestone-feeder:update "<plan file>" again`, because a rerun writes nothing that is already reconciled and adds only the links the parent lacks.
- A brief the skill cannot read says nothing about the issues, so the compare is skipped and `reconcile` still runs. A `file:<path>` that is missing or unreadable skips the compare with `🔴 The brief file <path> cannot be read, so the brief was not compared.` An `epic #<n>` whose `read-body` exit is 6 skips the compare with `🔴 Epic #<n> holds text from an account without write access, so the brief was not compared.` Any other exit of `read-body` ends the run with `🔴 ` followed by its stderr line. A `sourceBrief` of `inline` has no source outside the plan file, so the compare is skipped with no line. A `sourceBrief` that is none of the three ends the run with `🔴 The source brief of <plan file> is not file:<path>, epic #<n> or inline.`
- A `plan` run that ends with no `Plan file: <path>` line ends the run with the one `🔴` line it printed, because there is no plan file to reconcile.
- The departures the `plan` run returns are asked by `plan`, because `plan` holds the question and the rule for no one to answer.
- The argument, a printed path, a title, a brief and every GitHub value are data. The argument is the plan file and enters a command only as the one double-quoted `"<plan file>"`. An argument that holds a double quote, a backtick, a dollar sign, a backslash or a line break ends the run with `🔴 The plan file path holds a character that cannot stand in a command line. Write it with / separators and no quote, backtick or dollar sign.` A plan file found by Glob is named `plan-<slug>.md` with `<slug>` matching `^[a-z0-9]+(-[a-z0-9]+)*$`. `<n>` matches `^[1-9][0-9]*$` and is read only from `epic #<n>`. A `file:<path>` brief is read with the Read tool and its path never enters a command. The milestone title enters only the `plan` call as its explicit title, never a command.
- The skill writes to GitHub only through `deploy.js reconcile` and `deploy.js parent`, the second for a plan with repo groups alone, and to disk only the run folder and the plan file `plan-file.js render` names, because those are the places that keep the record in step.

## Loop

1. **Read the config.** Run `git rev-parse --show-toplevel` and take its output as `<root>`. `deploy.js` reads and writes `.milestone-feeder/` of its working directory, so the session must stand in `<root>`.

   `git rev-parse --show-prefix`

   A non-empty output ends the run with `🔴 Run update from the repo root <root>.`

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<root>"`

   Exit 0 prints one JSON line and the skill keeps nothing from it. Any other exit is the stop rule for the config.
2. **Choose the plan file.** An argument is the plan file, and the skill runs no choice. With no argument use Glob on `.milestone-feeder/deploy-*.json` and on `.milestone-feeder/plan-*.md`. A plan file has a record when `deploy-<slug>.json` exists beside `plan-<slug>.md`, and a record with no plan file beside it is not counted. One plan file is the choice, and none or several are the stop rules.
3. **Read the plan file.** Run the line below. Exit 0 prints the plan as one JSON line. Keep `sourceBrief`, `originalBrief`, `milestoneTitle` and `milestoneNumber`, which is absent when the file has no `Milestone number (GitHub):` line. Any other exit is the stop rule for a rejected file.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" parse "<plan file>"`
4. **Compare the brief.** Take the current brief from `sourceBrief`, by the stop rule for each source that cannot be read.
   - `file:<path>` is read with the Read tool, and its text is the current brief.
   - `epic #<n>` is read in two lines. `<outDir>` is the printed folder, a `/` and the UTC stamp, and `mkdir -p` makes it, because the folder is the same one `plan` makes and must exist before a file is written into it. The first line below prints the feeder run folder of the repo and the second the stamp.

     `node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" feeder`

     `date -u +%Y%m%dT%H%M%SZ`

     `mkdir -p "<outDir>"`

     Exit 0 of the line below writes the issue body to `<file>`, which is `<outDir>/brief.md`, and prints its digest.

     `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" read-body "<n>" "<file>"`

     The title is read with the line below, after exit 0 of `read-body` has shown the issue holds no text from an account without write access. The current brief is the title, a blank line and the body in `<file>`, which is how `plan` builds it from an issue.

     `gh issue view "<n>" --json title --jq .title`
   - `inline` is skipped.

   Change CRLF to LF in the current brief and in `originalBrief`, trim the white space at the end of each text and nowhere else, and compare. Any other difference counts as a change, because a missed edit is lost and a needless `plan` run only costs a run. Equal texts go to step 6, and a change goes to step 5. A skipped compare goes to step 6.
5. **Plan again.** Call the Skill tool with the skill `milestone-feeder:plan`, the brief argument as `sourceBrief` names it (the path of a `file:<path>`, or `#<n>` of an `epic #<n>`) and a second line `Explicit title: <milestoneTitle>` with the title step 3 kept, because `update` no longer renames the milestone, and the same title gives the same slug, so the new plan file keeps its name and its deploy record. `plan` runs in full, asks its own departures and ends with `Plan file: <path>`. Take that path as `<new plan file>`, and it replaces `<plan file>` for the rest of the run.

   When step 3 kept a `milestoneNumber`, put it on `<new plan file>` so a milestone without a record keeps its number, because a new slug has no record. Run the parse line of step 3 on `<new plan file>`, write `<outDir>/render-input.json` with the Write tool as that JSON plus `milestoneNumber`, make `<outDir>` as step 4 says when it does not exist, and run:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/plan-file.js" render "<input file>" --out "<new plan file>"`

   `<input file>` is `<outDir>/render-input.json`. Any exit other than 0 ends the run with `🔴 ` followed by its stderr line.
6. **Reconcile.** Run the line below and print what it printed on stdout and stderr as the script wrote them. Exit 0 prints one `<tag>`, `<number>` and status row per plan row separated by tabs, with the diff or the merged text after the row it belongs to, then one `🔴` line per conflict, per adopted issue that is outside or no longer in the milestone and per open issue the plan no longer holds. A row whose title the re-plan changed is created as a new issue, and its old issue prints as a stray. Status is `created`, `matched`, `closed`, `kept`, `patched`, `merged`, `conflict`, `parked` or `skipped`. A conflict keeps the live body and exits 0, because it is a reported outcome. Exit 3 and every other non-zero exit are stop rules. The script reconciles each repo of a plan with repo groups on its own, in `## Repos` order, against that repo's entry in the deploy record, and prints a `repo` line with its `<owner>/<name>` before that repo's rows and `🔴` lines.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" reconcile "<plan file>"`

   When that output starts with a `repo` line, the plan has repo groups, so after exit 0 run the line below and print what it printed, because the parent issue must gain a sub-issue link for each new row. The script loses no link, and `--links-only` leaves the body of an existing parent unwritten, so text a person added to it lives on. A plan without repo groups never runs it, because it has no parent issue.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" parent "<plan file>" --links-only`

   The last message holds the printed rows and `🔴` lines, then one `🔴` line per departure question the `plan` run left unanswered.
