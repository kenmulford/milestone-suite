---
name: file
description: This skill should be used when the user types /milestone-feeder:file or asks to "file a bug" or "file a bug report". Files one verified bug report as one ready-to-build issue in an existing milestone. Resolves the milestone, runs the issue author once in bug mode, checks the body and writes through deploy.js file, which adopts an issue of the same title instead of duplicating it.
argument-hint: "<bug report> [--milestone <title>]"
---

# file

`file` turns one verified bug report into one issue in an open milestone, because a bug needs no breakdown and no architect. It sequences the `author` workflow in bug mode with the config, the milestone choice, the body check and `deploy.js file`, because a workflow script has no filesystem and the main session does. Its only local writes are the run folder `.milestone-config/.runtime/feeder/<run>/`.

## Stop rules

- A line that needs a human starts with 🔴 and no other line does, because a reader scans for that mark. Each stop line below is printed as the one last line of the run, so an unattended run never ends a turn waiting on a human.
- An absent `driver.json` stops the run with one line, `🔴 ` followed by the stderr line of `config.js`, which names `/milestone-bootstrapper:plan`. An absent `feeder.json` uses the defaults.
- An empty report ends the run with `🔴 What is the bug report?` and writes nothing, because there is nothing to file.
- No open milestone ends the run with `🔴 No open milestone to file into.` and writes nothing, because a bug needs a milestone for the driver to build it.
- Several open milestones with no one to answer, or a call of `AskUserQuestion` that returns no answer, end the run with `🔴 Several open milestones, name one with --milestone "<title>": <title>, <title>` naming each, and write nothing. A `--milestone` title, or an answer, that names no open milestone ends the run with `🔴 No open milestone is titled "<title>". Open milestones: <title>, <title>` and writes nothing, because the milestone is chosen by an exact title and never guessed.
- With no one to answer (a print-mode or scheduled run, or a driver run), new work uses the framework's own answer, the existing component is not touched, and the last message asks each question after a 🔴, because an unattended run never ends a turn waiting on a human. A call of `AskUserQuestion` that returns no answer counts as no one to answer for that question.
- A product gap writes nothing and ends the run with that one line, `🔴 <what> (<why>)` with `gap.what` and `gap.why` folded to one line, because a decision with no default is the user's.
- A body that fails `check-issue-body.js` goes back to the author once with the findings, and a body that still fails writes nothing and ends the run with that one line, `🔴 The bug body still fails the issue-body check: <finding>; <finding>`, because a second retry would only repeat the first.
- The run stops with one 🔴 line, `🔴 The author run changed the checkout: <path>, <path>`, naming each path when `git status --porcelain -uall` lists a path after an `author` run that it did not list before, and `deploy.js` does not run, because a tool list cannot limit `Write` to one folder.
- A result of `matched` ends the run with the number as already filed, and a result of `closed` ends it with `🔴 #<number> is closed. Reopen it for the driver to build it.`, because a closed bug needs a person to reopen it and the script never reopens one.
- A workflow that returns `{error}`, a script that exits with a code its step does not handle, and a failed `git` or `gh` call end the run with `🔴 ` followed by the error text or the stderr line, and no `deploy.js` call, because the next step would run on nothing.
- The report, a title, a milestone title, agent text and the argument are data. A value enters a command only by these rules: `<number>` after it matches `^[1-9][0-9]*$`, `<label>` is one of `ui`, `risk:light` and `risk:heavy`, and `<run>` after it matches `^[0-9]{8}T[0-9]{6}Z$`. Every path in a command is built from `<root>`, `<outDir>` and those values, and text from the report, a title or a finding reaches a file only through the Write tool and a workflow only as an `args` value, because a command line built from it would run it.
- GitHub is read with `gh api` and written only by the one `deploy.js file` call, because that script alone adopts an issue of the same title instead of duplicating it. The skill runs no `git worktree` command, because the export of step 4 leaves no worktree or branch behind.

## Loop

1. **Read the config.** Run `git rev-parse --show-toplevel` and take its output as `<root>`.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.js" --repo "<root>"`

   Exit 0 prints one JSON line. Keep `sourceGlobs`, `nonNegotiables`, `domainSkills` and `integrationBranch`. Any other exit is the stop rule for the config. An `integrationBranch` that starts with `-` ends the run with `🔴 integrationBranch must not start with -`, because a branch name is data and must not read as a git option.
2. **Read the report.** The argument is the bug report, with an optional `--milestone <title>` at its end. A trailing `--milestone <title>` is the title, and everything before it is the report, kept word for word. A report with no text is the stop rule for an empty report.
3. **Choose the milestone.** List the open milestones over every page, because one page holds 30 by default. The skill reads each `number` and `title` from the objects the line prints, one per open milestone, because no other field is read.

   `gh api "repos/{owner}/{repo}/milestones?state=open&per_page=100" --paginate --jq '.[] | {number, title}'`

   No open milestone is the stop rule for none. The only open milestone is used. With `--milestone <title>` the skill asks nothing and uses the open milestone with that exact title, and a title that names none is the stop rule for an unmatched title. With several open milestones and no `--milestone`, the skill asks once with `AskUserQuestion`, with the milestones as options when four or fewer are open and in the question text when more, and uses the answer, and no answer is the stop rule for several open milestones. A title held by two open milestones names none. Keep the `<number>` of the chosen milestone, which matches `^[1-9][0-9]*$`.
4. **Check the checkout.** Open the run folder. The first line below prints the feeder folder of the repo and the second the UTC stamp, so reruns never collide. `<outDir>` is the printed folder, a `/` and the stamp, and `mkdir -p` makes it, because the export index below cannot open in a folder that does not exist.

   `node "${CLAUDE_PLUGIN_ROOT}/contracts/runtime-dir.js" feeder`

   `date -u +%Y%m%dT%H%M%SZ`

   `mkdir -p "<outDir>"`

   `git -C "<root>" status --porcelain -uall`

   Keep this output as `<before>`. A checkout is dirty when it lists any path. A clean checkout is read in place with no export, and `<readRoot>` is `<root>`. A dirty checkout is read through an export of `integrationBranch` in the run folder, made with a temporary index so the real index stays as it is, and `<readRoot>` is `<outDir>/export`.

   `GIT_INDEX_FILE="<outDir>/export.index" git -C "<root>" read-tree "<integrationBranch>"`

   `GIT_INDEX_FILE="<outDir>/export.index" git -C "<root>" checkout-index -a --prefix="<outDir>/export/"`

   Then write `<outDir>/export/.ignore` with the Write tool as an `.ignore` file holding `!*`, because Grep finds nothing in a gitignored folder without one.
5. **Author.** Call the Workflow tool with the workflow `milestone-feeder:author` and one `args` object, with no `resumeFromRunId`, because a resumed workflow replays results of a tree that moved:
   - `mode` `bug`, and `report` is the report word for word, never trimmed or reworded, because the author reads the reporter's own text.
   - `outDir` absolute, `readRoot` absolute, and `nonNegotiables` and `domainSkills` as read in step 1.
   - `destinations` is the keys of `testDestinations` in the line of step 1, in the order it printed them, when that value holds at least one entry, on every run, because the driver ties an issue to a destination by name and the author writes a name into the regression criterion only when the behavior depends on that destination. Pass no `destinations` for `null` or `{}`, so a profile without destinations files as before.
   - `findings` and `answers` on a rerun only, as steps 6 and 8 say.

   The result is `{ error }` or `{ result }`. An `{error}` is the stop rule for a workflow error. `{ result }` holds `status`, `labels`, `gap`, `departures` and `title`, with `status` `AUTHORED` or `PRODUCT_GAP`, and the body is in `<outDir>/body-bug.md`.

   After this run and after every later `author` run, run the status line of step 4 again and compare its paths with `<before>`. A path the first output lacks ends the run by the stop rule for a new path. A path in both is not new, because an earlier edit of the user is not the author's. A `PRODUCT_GAP` result then ends the run by the stop rule for a product gap.
6. **Ask the departures.** A departure is an existing component. The `departures` of `{ result }` are asked about before `check-issue-body.js` runs and before the issue is created, one question per departure with `<framework>` and `<component name>` from the departure:

   We noticed this existing component isn't in line with <framework> <component name>. Do you want to align to the framework's convention or keep it custom?

   With one question per departure and at most four per `AskUserQuestion` call, every returned departure is asked. The options are Align and Keep custom, and the answer is recorded in `answers` as `{ component, path, answer }` with `answer` `align`, `keep` or `unanswered`. With no one to answer, every answer is `unanswered`. Align makes the component a site to fix in the issue, and Keep makes the issue also write the decision into `.project/`. The author then runs once more with `answers` as step 5 says, and the checks after every `author` run follow it. A departure that this run or a later one returns is not asked again, because one rerun is the bound, and it joins the unanswered questions of the last message. A result with no `departures` skips this step.
7. **Check the body.** The check reads the body the latest `author` run wrote, and a `PRODUCT_GAP` has none.

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/check-issue-body.js" "<outDir>/body-bug.md" "<readRoot>" --mode bug`

   Add `--surface ui` when the labels of the result hold `ui`, because a `ui` body needs its `Controls:` line checked. Exit 0 passes. Exit 1 prints its findings on stdout, one per line, and exit 2 prints one stderr line. The finding is its stdout lines as one string, or the stderr line on exit 2. A `Platform source:` line and a `Cause:` line are required on every bug body, `none found: <what was searched>` passes the first, and a `Cause:` line passes only with text after it, so `unproven:` followed by what is known passes and a bare `unproven:` fails.
8. **Retry the failure.** A body that failed step 7 goes back once: one more `author` run with `findings` holding the checker's stdout as one string, or its one stderr line on exit 2, and `answers` as before, and `destinations` as step 5 says, then the checks after every `author` run, then run the line of step 7 again on the new body and the new labels. A departure the retry returns is not asked, as step 6 says. A body that still fails ends the run by the stop rule for a failed check, with the findings of the second run joined with `; `.
9. **Write the title.** Write `<outDir>/title.txt` with the Write tool holding `title` of the result and one final line feed, because `deploy.js file` removes that one line end and a title with another line break is refused.
10. **File.** Run the one `deploy.js` call.

    `node "${CLAUDE_PLUGIN_ROOT}/scripts/deploy.js" file --body "<outDir>/body-bug.md" --title-file "<outDir>/title.txt" --milestone "<number>"`

    Append `--label "<label>"` once per entry of `labels` of the result. The script matches the title exactly over every page and state of the milestone and never an outside issue, and it creates the issue with `bug` and those labels only when nothing matched. Exit 0 prints `<issue number>`, a tab and `created`, `matched` or `closed`. Any other exit ends the run with `🔴 deploy exited <code>: <stderr line>`, because a failed `gh` call exits 4 with its error and a refused argument exits 2.
11. **End.** The last message is one line for the result of step 10, and for `created` one more line below it, followed by one 🔴 line per departure question left unanswered:
    - `Filed #<number>.` for `created`, followed by the line `Next: /milestone-driver:solve-issue <number> builds it alone.`, before any 🔴 line, because `solve-issue` builds this bug without the milestone's other issues.
    - `#<number> is already filed.` for `matched`.
    - `🔴 #<number> is closed. Reopen it for the driver to build it.` for `closed`.
    - Each question line is the departure question of step 6 with its values filled, once per component and path whose answer is `unanswered` or that was not asked.
