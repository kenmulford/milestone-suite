# Brief: record answers (milestone-suite)

A person who restates an acceptance criterion during a run closes the finding that criterion opened in about a minute. Today that takes a full fix round. The restated text never reaches the run either. A fix that would break a criterion becomes one red-line decision, not a loop of fix rounds.

**Source.** Ken, 2026-12-07, on a consumer run that held one open must-fix finding about a criterion's wording, with both gates green: "what you're describing should take a minute if that. just to update a record." Ken then said "yes write it".

**Gap.** Verified against `develop` at `4a933fb` on 2026-12-07:
- `scripts/engine/brief.js` `brief` skips a folded issue whose `issue-<n>.md` exists (`if (had) continue`). A criterion edited on GitHub after the build never reaches the file that the review and the verify review read. The consumer run edited #1841's criterion, re-ran `brief`, and the file still held the old text, so fix round 3 judged the code against the old criterion and kept the finding open.
- `scripts/finish.js` `updateCommand` is the only writer of a finding's `state`. Step 9 item 6 of `skills/solve-milestone/SKILL.md` runs it only after `fold --fix` and a `fix` launch. A finding that a record edit settles therefore costs a fold, an implementer dispatch and a verify review.
- `scripts/engine/ready.js` `ready` returns to step 9 while `openMustFix` finds an open must-fix finding, whatever the gates say. This stays, because the gates test code and the findings carry the criteria.

One milestone, `Record answers`. It ships as milestone-driver 2.6.0.

## 1. A folded issue's file follows a writer's edit

- `brief` rewrites the file of a folded issue when its body hash differs from the one in `bodies.json` and the body's last editor (`f.editor` of `loadFacts`) has write access. The review judges a run against its current criteria, and a writer's edit is a decision the run should follow.
- A folded issue edited by an account without write access, or by a deleted account, keeps its file and its recorded hash, as today. `isOutside` does not cover this case: a body by a writer and an edit by an outsider is not outside, so the check reads the editor itself.
- `brief` prints a new key `restated`, the numbers of the folded issues whose file it rewrote, sorted. `changed` keeps its meaning for unfolded issues, because triage and step 5 hold an issue on it.
- A comment alone never rewrites a folded issue's file, because criteria live in the body's `## Acceptance criteria`. When the body rule fires, the rewrite carries the current write-access comments too, as any `issueFile` does.
- The 2026-11-30 rewrite brief's line "It leaves the file of a folded issue as it was, because the review judges what was built" no longer holds. Its acceptance line "A folded issue's file survives an outside edit of its body" still does.

## 2. A record finding is answered without a fix round

- `finish.js update` takes a new flag `--record`. With it, `--introduced` is not given, `--round` is the `round` of `finish.json`, and each answer is one of two kinds. A `fixed` answer names a finding whose `where` starts with the absolute path of an `issue-<n>.md` file of the run folder, followed by a space or the end. An `open` answer names a finding in state `decision` (section 3), whatever its `where`, because reopening closes nothing. Any other answer stops with nothing written. The script guard keeps the record path from closing a finding on code.
- `--record` writes `finish.json` with `commit` and `tree` unchanged, because no commit is made. The current `gates.json` stays valid for the tree, so `ready` reuses it.
- New step 9 item, before the dispatch of item 6: run the brief line. Each open must-fix entry of the list whose `where` names an issue file that `restated` lists is answered `fixed` with `--record`, and the list is built again. A list with no must-fix entry left goes to step 10 by item 9.
- The main session edits a folded issue's body only to write a person's words from this session, quoted with their date in the edit. Otherwise a run could rewrite a criterion to fit the code it built and close its own finding.
- The person who restates a criterion vouches that the built code meets it. No review runs between `--record` and `ready`, which keeps the path to about a minute.

## 3. A fix that would break a criterion becomes a decision

Ken, 2026-12-07, on what happens when a review asks for a design change that breaks a criterion: "I get that it's fringe but it'll happen again." Today the fix round makes the change, the verify review opens a must-fix finding against the criterion, and the next round reverts it. The rounds flip until `fold --fix` refuses at the bound and `fold --halt` pushes nothing (step 9 item 8).

- In `Mode: fix`, when the only fix for a list entry breaks an acceptance criterion of a folded issue as its `issue-<n>.md` holds it, the implementer changes no source for that entry and adds the commit-body line `Conflict: <id> (#<n> "<opening words of the criterion>")`, beside `Not reproduced:` and `Not diagnosed:`. The criterion is the triaged scope the run was told to build, and only a person changes scope.
- In `Mode: verify`, an entry named by a `Conflict:` line is answered `decision` when the quoted criterion is in that issue file and the fix the entry asks for breaks it, and `open` otherwise, because an implementer must not dodge a fix by calling it a conflict.
- `decision` joins `open` and `fixed` in `FINDING_STATE` of `scripts/engine/state.js`, `STATES` of `scripts/finish.js` and `STATES` of `workflows/fix.js`. `openMustFix` does not count it, so the run pushes with the criterion met.
- The pull request body of `ready.js` `prBody` lists each `decision` finding on its own line before the open items, as `🔴 conflict: <id> asks for <text>, #<n> says "<criterion>". Default: the criterion stands.`, and the final board prints the same red line. A run never waits on a person (`.project/design-philosophy.md`, What we optimize for), so the question carries its default.
- A `decision` finding whose `Conflict:` line names an issue that `restated` lists is answered `open` with `--record` in the record step of section 2, because the person changed the criterion and the next round builds what the finding asked for.

## Tests

- `tests/engine/brief.test.js`: a folded issue edited by a writer gets its file rewritten and is listed in `restated`. One edited by an account without write access keeps its file and hash and is not listed. A folded issue with an unchanged body is not listed.
- `tests/driver-finish.test.js`: `--record` marks an issue-file finding `fixed` and leaves `commit`, `tree` and `round` unchanged. It reopens a `decision` finding with an `open` answer. It stops on a `fixed` answer for a finding whose `where` is a source file, on an `open` answer for a finding not in `decision`, on `--introduced` given and on a `--round` other than that of `finish.json`.
- `tests/run-skills.test.js`: the new step 9 item text, including the `decision` reopen rule.
- `tests/implementer.test.js` and `tests/driver-reviewer-agent.test.js`: the `Conflict:` line rule and the verify `decision` answer rule.
- `tests/driver/fix-workflow.test.js` and `tests/driver-finish.test.js`: a verify reply answering `decision` is kept, and `finish.js update` writes it.
- `tests/engine/ready-merge.test.js`: a `decision` finding does not stop `ready`, and `pr-body.md` holds its red line.

## Release

- The last issue sets `plugins/milestone-driver/.claude-plugin/plugin.json` `version` to `2.6.0` and adds a `## 2.6.0` entry to `plugins/milestone-driver/CHANGELOG.md`, because an installed plugin only updates when its version changes (CLAUDE.md, Release rule).
- The entry holds three `Existing users:` lines:
  - A writer's edit to a built issue's body now reaches the run's review.
  - A finding about a criterion a person restated closes with `finish.js update --record`, with no fix round.
  - A fix that would break a criterion is a `decision` with a red line in the pull request, not another fix round.

## Names consumer repos will hold

The finding state `decision` in `.milestone-config/.runtime/driver/<run>/finish.json`. `restated` is brief output only.
