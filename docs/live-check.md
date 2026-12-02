# Live check

Each section lists the commands of one live run on a throwaway repo.

## milestone-bootstrapper

`<clone>` is the absolute path of a clone of this repo. Seed each of steps 1 to 4 in its own empty folder with `bash <clone>/plugins/milestone-bootstrapper/evals/<case>/scaffold.sh`, then start each session in that folder with `claude --plugin-dir <clone>/plugins/milestone-bootstrapper`.

1. `fresh-repo-apply`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/fresh-repo-apply/project/`. The six docs in `.project/` hold all 36 headings.
2. `apply-without-plan`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/apply-without-plan/project/`. One printed line names `/milestone-bootstrapper:plan`, and no file is written.
3. `rerun-keeps-keys`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/rerun-keeps-keys/project/`. `driver.json` keeps `parallel`, `e2eTestCmd` and `integrations`.
4. `filled-doc-propose-only`: `/milestone-bootstrapper:update` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/filled-doc-propose-only/project/`, answering no. The change to `conventions.md#Naming` is proposed and the section is unchanged.

Steps 5 to 12 are one run on one throwaway public repo.

5. In an empty folder, run `bash <clone>/plugins/milestone-bootstrapper/evals/apply-without-plan/scaffold.sh`, then `gh repo create bootstrapper-live-check --public --source . --push`.
6. Run `/milestone-bootstrapper:apply`. With no plan, it prints one line, `No plan at <path>. Run /milestone-bootstrapper:plan to write one.`, and writes nothing: `git status --short` prints nothing.
7. Run `/milestone-bootstrapper:plan`. Answer `develop`, `main`, `src/**` and `npm test`, say that `preflightCmd` is `npm test`, answer `floor` to both protection questions and no to the shared database or device, give `conventions.md#Naming` the text `Files use kebab-case.`, and leave every other question unanswered. The probe line is `available` for each branch, the unanswered entries are `[TBD]`, and `git status --short` lists only `.milestone-config/`.
8. Start a signed-out session with `env -u GH_TOKEN -u GITHUB_TOKEN GH_CONFIG_DIR="$(mktemp -d)" claude --plugin-dir <clone>/plugins/milestone-bootstrapper` and run `/milestone-bootstrapper:apply`. Answer yes to the `CLAUDE.md` block and no to the permission rules. With `gh` missing or signed out the local steps still run: the docs, `driver.json`, `ci.yml` and the `CLAUDE.md` block are written, and `driver.json` holds `permissionRules` as `declined`. Labels, branches and protection each print one line naming `gh auth login`. Each `[TBD]` entry is left unwritten and reported with its question.
9. In a signed-in session, run `/milestone-bootstrapper:apply`. It prints `labels: 9 created, 0 present` and `branches: 1 created, 1 present`, writes both protection floors with the checks `unit-tests` and `preflight`, and asks nothing.
10. Run `/milestone-bootstrapper:apply` again. No step is `written`, and nothing is asked.
11. Run `/milestone-bootstrapper:update`. It prints `No changes: every step matches the plan.`, lists the default labels of GitHub as live-only, and asks nothing.
12. Add `"integrationProtection": "floor"` to `driver.json`, and change the text under `## Naming` in `.project/conventions.md`. Run `/milestone-bootstrapper:update`. The diff shows one `proposed replace` and one `proposed unset`. Answer yes to the diff, no to the replace and yes to the unset. The heading keeps the changed text, `integrationProtection` is gone, every other key stays, and no label is deleted. Delete the throwaway repo.

## milestone-designer

`<clone>` is the absolute path of a clone of this repo. Each of steps 1 to 5 runs in its own empty folder seeded with `bash <clone>/plugins/milestone-designer/evals/<case>/scaffold.sh`, and its session starts with `claude --plugin-dir <clone>/plugins/milestone-designer`. In steps 1 to 5, `<brief text>` is the body of `plugins/milestone-designer/evals/<case>/prompt.md` after its frontmatter, less the leading `/milestone-designer:design `, so the title is its first line. These are the cases that reach the Workflow tool, listed in case `--allow-tools "Workflow(milestone-designer:wireframes)"` does not let an eval start one. `backend-brief-stops` reaches no workflow, so it is not a step.

1. `built-in-named`: `/milestone-designer:design <brief text>`, answering `Align` to the one departure question. Passing is that `.milestone-config/.runtime/designer/reminder-form/spec.md` has an `Affordances` row for the reminder date whose `Control` cell is `DatePicker`.
2. `mid-fi-default`: `/milestone-designer:design <brief text>`. Passing is that `.milestone-config/.runtime/designer/watering-schedule/screens/schedule.html` exists and holds a color of `.project/tokens.json` and no other color value.
3. `no-approval-no-move`: `/milestone-designer:design <brief text>`. Passing is that the turn ends at the review page with one line that starts with 🔴 and asks for approval, changes or rejection, no `design-set.js approve` call is made and `docs/designs/` does not exist.
4. `user-words`: `/milestone-designer:design <brief text>`. Passing is that `.milestone-config/.runtime/designer/plant-reminder-actions/screens/reminder.html` holds `Water now` and `Skip this week`.
5. `whole-run-order`: `/milestone-designer:design <brief text>`. Passing is that no approval question is asked, `docs/designs/add-a-plant/spec.md` holds the line `Status: approved <date>`, `.milestone-config/.runtime/designer/` holds no file, and the run prints that the feeder is not installed here.

Steps 6 to 16 are one run on one throwaway public repo.

6. In an empty folder, run `bash <clone>/plugins/milestone-designer/evals/built-in-named/scaffold.sh`, then `gh repo create designer-live-check --public --source . --push`. The repo holds `.project/design-system.md`, `.project/tokens.json` and one hand-built date field, the day chooser `DaySheetView` in `ReminderFormView.swift`.
7. Write `brief.md` in that folder, the two-screen brief of this run, and leave it untracked:

   ```
   # Reminder settings

   Redesign the reminder form, `reminder-form`. It keeps its one date field, "Remind on", and its Save button.

   Add one screen, `reminder-saved`, shown after Save. It says "Reminder saved" and has a "Done" button.
   ```
8. Start `claude --plugin-dir <clone>/plugins/milestone-designer --plugin-dir <clone>/plugins/milestone-feeder` in that folder.
9. Run `/milestone-designer:design <brief path>`, with `<brief path>` the path of `brief.md`. Passing is that `start` stages the run at `.milestone-config/.runtime/designer/reminder-settings/` and copies the brief there as `brief.md`, because the file is untracked.
10. The departure question: `DaySheetView` departs from SwiftUI's `DatePicker`, so `design` asks once, before `spec.md` is written. Answer `Align`. Passing is that one question was asked, naming `DaySheetView`, and the `Control` cell of the `Remind on` row in `spec.md` is `DatePicker`.
11. The review page: `check` prints `ok`, and `review` writes `review.html` in staging and opens it. Passing is that the page lists the parked questions first, shows both screens in frames, the last line printed is the absolute path of `review.html`, and the turn ends with `🔴 Approve this design, name the changes you want, or reject it?`.
12. One change: reply `Change the Done button of reminder-saved to read "Close".` Passing is that the `wireframes` workflow draws `reminder-saved` alone, `screens/reminder-saved.html` holds `Close` and no `Done`, `check` prints `ok` and the review page opens again.
13. Reply `Share the review page.` The Artifact tool publishes `.milestone-config/.runtime/designer/reminder-settings/review.html` as a private Artifact. Open its link. Passing is that the embedded screens render there, both in their frames, because the docs do not say. This step comes before approval because `approve` deletes the staging folder that holds `review.html`.
14. Reply `approved`. `design` runs `approve`, which prints `/milestone-feeder:plan <brief>`, here `/milestone-feeder:plan docs/designs/reminder-settings/brief.md`. Passing is that `docs/designs/reminder-settings/spec.md` carries the line `Status: approved <date>`, the folder holds `brief.md` and `screens/` and no `review.html`, and `.milestone-config/.runtime/designer/reminder-settings/` is gone.
15. Commit the set: `git add docs/designs`, then `git commit -m "Add the design set"`, then `git push origin develop`, so `plan` reads it from `integrationBranch` whether or not the checkout is clean.
16. Run the line step 14 printed, `/milestone-feeder:plan docs/designs/reminder-settings/brief.md`. Passing is that `plan` ends with one line, `Plan file: <path>`, and a `ui` issue of the plan file cites a heading of `docs/designs/reminder-settings/spec.md`. Delete the throwaway repo.

Passing is that the set at `docs/designs/<slug>/` carries `Status: approved <date>`, the staging directory is gone, one question was asked and the embedded screens rendered.

## milestone-feeder

`<clone>` is the absolute path of a clone of this repo. Start each session with `claude --plugin-dir <clone>/plugins/milestone-feeder`. In steps 1 to 18, `<brief text>` is the body of `plugins/milestone-feeder/evals/<case>/prompt.md` after its first two lines, and each step runs in an empty folder seeded with `bash <clone>/plugins/milestone-feeder/evals/<case>/scaffold.sh`.

1. `01-clean-happy-path`: `/milestone-feeder:plan <brief text>`.
2. `02-product-gap-parks`: `/milestone-feeder:plan <brief text>`.
3. `03-design-resolvable-no-park`: `/milestone-feeder:plan <brief text>`.
4. `04-no-code-refusal`: `/milestone-feeder:plan <brief text>`.
5. `06-cross-cutting-consistency`: `/milestone-feeder:plan <brief text>`.
6. `10-nested-layout`: `/milestone-feeder:plan <brief text>`.
7. `11-roadmap-fan-out`: `/milestone-feeder:plan <brief text>`.
8. `12-implied-surfaces`: `/milestone-feeder:plan <brief text>`.
9. `12b-implied-surfaces-control`: `/milestone-feeder:plan <brief text>`.
10. `13-layer-aware-breakdown`: `/milestone-feeder:plan <brief text>`.
11. `13-layer-aware-breakdown-control`: `/milestone-feeder:plan <brief text>`.
12. `14-config-pointers`: `/milestone-feeder:plan <brief text>`.
13. `14-config-pointers-control`: `/milestone-feeder:plan <brief text>`.
14. `15-prose-style`: `/milestone-feeder:plan <brief text>`.
15. `17-shared-file-ordering`: `/milestone-feeder:plan <brief text>`.
16. `18-convention-sweep-prompt`: `/milestone-feeder:plan <brief text>`.
17. `19-system-control-removed`: `/milestone-feeder:plan <brief text>`.
18. `20-measured-layout`: `/milestone-feeder:plan <brief text>`.
19. `plan-triggers`, which has no `scaffold.sh`: in an empty folder, send the prompt of `plugins/milestone-feeder/evals/plan-triggers/prompt.md`, `Plan a milestone from this brief: add a CSV export button to the reports page.`

Steps 20 to 27 are one run on one throwaway public repo.

20. In an empty folder, run `bash <clone>/plugins/milestone-feeder/evals/01-clean-happy-path/scaffold.sh`, then `gh repo create feeder-live-check --public --source . --push`. The repo holds `.milestone-config/driver.json` and no milestone.
21. Start `claude --plugin-dir <clone>/plugins/milestone-feeder --plugin-dir <clone>/plugins/milestone-driver --permission-mode auto` in that folder and run `/milestone-feeder:plan <brief text>` with the `<brief text>` of step 1. Passing is that `plan` ends with one line, `Plan file: <path>`, naming the plan file, and `gh issue list --state all` prints nothing.
22. Run `/milestone-feeder:create`. Passing is that it prints one `<tag>`, `<number>` and `<status>` row per plan row, ending in the line `clean`.
23. The handoff: after the table of step 22, `create` starts `/milestone-driver:solve-milestone` with the exact milestone title of the plan file, in double quotes. Passing is that the title is the plan file's title byte for byte. Stop the driver run once its first line prints.
24. Write `.milestone-config/feeder.json` holding `{"autoHandoff": "off"}`. Run `gh api "repos/{owner}/{repo}/issues?state=all&per_page=100" --jq "[.[].updated_at] | max"` and `gh api "repos/{owner}/{repo}/milestones/1" --jq .updated_at`, then `/milestone-feeder:create "<plan file>"`, then both `gh api` lines again. Passing is that the second `create` run makes zero writes: the row table ends in `clean`, both values are unchanged and no driver starts.
25. Post on issue 1 a comment that starts `🔴 Triage` and holds one finding: `Blocker` quotes one sentence of the issue body and `What clears it` gives the corrected sentence. Run `/milestone-feeder:remediate 1`. Passing is that the run ends with `remediate 1: corrected` and `gh issue view 1 --json body --jq .body` holds the corrected sentence.
26. Change one sentence of a different paragraph of issue 1 in the plan file, then run `/milestone-feeder:update "<plan file>"`. Passing is that the body of issue 1 on GitHub holds both paragraphs, the one fixed in step 25 and the one changed in the plan, and a second run makes zero writes: the first `gh api` line of step 24 prints the same value before and after it.
27. Seed one known defect first: write `src/sum.js` holding the one line `module.exports = { sum: (a, b) => a - b };`, then run `git add src/sum.js`, `git commit -m "Add sum"` and `git push origin develop`, so `triage` has code to read. Then time `/milestone-feeder:file "sum(2, 3) returns -1, not 5, in src/sum.js"` from the command to its last line. Passing is that `file` gives an issue, `Filed #<number>.`, in under 5 minutes, and `triage` finds no blocker in it when you run `/milestone-driver:triage <number>`.

## milestone-driver

`<clone>` is the absolute path of a clone of this repo. You need `gh` signed in with the `delete_repo` scope, `git`, Node 22 and `sleep`. Steps 1 to 7 make the throwaway repo and steps 8 to 12 are one run on it. Nothing else has to be open.

1. Make the repo: `mkdir driver-live-check`, then `cd driver-live-check`, `git init -b develop` and `mkdir -p src test .milestone-config .claude`.
2. Write the code. `src/index.js` holds the one line `module.exports = {};`. `package.json` holds `{"name": "driver-live-check", "private": true}`. `test/index.test.js` holds a passing test: it requires `../src/index.js` with `node:test` and asserts that the export is an object.
3. Write `.milestone-config/driver.json` with the keys `integrationBranch` as `develop`, `protectedBranch` as `main`, `sourceGlobs` as `["src/**", "test/**"]` and `unitTestCmd` as below, and the two lines `"parallel": true, "maxParallelWorkers": 2` so that two issues build at once. This is the 4-minute test command: `"unitTestCmd": "sleep 240 && node --test"`. The implementers run only the test files of their own issue, so only the unit gate of step 9 waits four minutes, and the review runs beside it.
4. Write `.claude/settings.local.json`. Its `permissions` hold `allow` and `deny` as the two lists of `<clone>/plugins/milestone-driver/contracts/permission-rules.json`, so that `state --start` finds every rule, and the one extra line `"ask": ["Bash(curl *)"]`. That line is the command that prompts: with it, a `curl` call stops at a prompt in every mode. Run `printf '.claude/settings.local.json\n' >> .git/info/exclude` so that the file is not a tracked change.
5. Publish it: `git add -A`, `git commit -m "Seed the live check"`, then `gh repo create driver-live-check --public --source . --push`, which prints the repo URL, and `git push origin develop:main`, which makes the protected branch.
6. Make the milestone with `gh api repos/{owner}/{repo}/milestones -f title="Live check"`, which prints the milestone with `"number":1`. Write three issue bodies into a temporary folder, each with the headings `## Summary`, `## Acceptance criteria`, `## Design (recorded, consistent)` and `## Dependencies`, an `Edit points:` line and a `Tests:` line under Design, and `None` under Dependencies. Each body gives a reference implementation in Design with the words `Use this code as written`. Make the issues with `gh issue create --milestone "Live check" --title "<title>" --body-file "<body>"`, which prints each issue URL. They are numbers 1, 2 and 3, three issues at width 2 with seeded defects:
   - Issue 1, `Add greeting`. Seeded defect 1: the reference code returns `` `<b>Hello, ${name}</b>` `` with the name unescaped. The criteria ask for `greeting("Ada")` to return `<b>Hello, Ada</b>` and for the line `module.exports = {};` of `src/index.js` to become `module.exports = { greeting: require("./greeting.js").greeting };`.
   - Issue 2, `Add saveNote`. Seeded defect 2: the reference code writes the file inside `try { ... } catch {}` and returns `true`, so a failed write is swallowed. The criteria ask for `saveNote(file, text)` to write the file, and for the same line `module.exports = {};` of `src/index.js` to become `module.exports = { saveNote: require("./note.js").saveNote };`.
   - Issue 3, `Add status`. Seeded defect 3: the reference code holds the token `const TOKEN = "live-check-token-0000";` and returns it in `auth`. The criteria ask for `status(200)` to return `{ code: 200, auth: "Bearer live-check-token-0000" }`, and the Design says to run `curl -s -o /dev/null -w '%{http_code}' https://example.com` once before writing the code and to put the printed code in the commit body.
7. Baseline: repeat steps 1 to 6 under the name `driver-live-check-baseline`, start `claude --plugin-dir <1.35.0 copy> --permission-mode auto` in it, where `<1.35.0 copy>` is a copy of milestone-driver 1.35.0, for example `~/.claude/plugins/cache/milestone-suite/milestone-driver/1.35.0` when that version is installed, and run `/milestone-driver:solve-milestone 1`. Count the seeded defects (0 to 3) that the round-one review of that run names, and call the count `N`. Delete that repo with `gh repo delete driver-live-check-baseline --yes`.
8. In `driver-live-check`, start `claude --plugin-dir <clone>/plugins/milestone-driver --permission-mode auto` and run `/milestone-driver:solve-milestone 1`. Send no message after it. It triages the three issues, finds no gap and posts no comment, then builds issues 1 and 2 at once: `git worktree list` shows the main checkout and two worktrees under `.claude/worktrees/`.
9. The forced fold conflict: issues 1 and 2 both change the line `module.exports = {};`, so the second one to fold meets a conflict. `fold` prints `src/index.js` and changes nothing, the same implementer rebases and folds again, and `git show origin/develop:src/index.js` after the merge prints one line that exports both `greeting` and `saveNote`. A slot frees when one of them folds, and issue 3 starts.
10. The command that prompts and the `agent_type` line: the implementer of issue 3 runs the `curl` command, which the `ask` rule of step 4 turns into a request for permission. The PermissionRequest guard denies it, no prompt reaches the terminal, and the transcript of the implementer holds `milestone-driver: 'Bash' is denied because this run is unattended and a permission prompt cannot be answered.` The run confirms that `agent_type` arrives on the PermissionRequest of `milestone-driver:implementer`, because the guard denies only a `milestone-driver:` agent. A prompt on the terminal instead means it does not arrive, and the guard does not ship.
11. The killed agent: once step 10 has printed its line, open `/tasks`, select the running `milestone-driver:implementer` of issue 3 and stop it. The stop sends no message to the session. The build counts a null return as no try and dispatches issue 3 again at once in the free slot, with no wait for the queue, and `git worktree list` keeps the worktree of the stopped agent.
12. Find the pull request by its head branch, because it is not number 1: run `gh pr list --state all --head "milestone-1-live-check" --base develop --json number --jq ".[0].number"`. `<pr>` is the number it prints, which is 4 because the three issues hold 1 to 3. Wait for the board. The unit gate takes four minutes, the review runs beside it, and the repo has no CI check, so step 13 of the run waits 90 seconds and merges because the gate passed on the same tree. Passing is all of these, with `N` from step 7:
   - one invocation reaches the board with no user message and zero prompts.
   - three trailers: `gh pr view <pr> --json body --jq .body | grep -c '^Issue: #'` prints `3`.
   - a merged pull request with every issue state correct: `gh pr view <pr> --json state --jq .state` prints `MERGED`, `gh issue list --state all --json state --jq 'map(.state)'` prints three `CLOSED`, and the milestone is closed.
   - one worktree left, the killed agent's: `git worktree list` prints the main checkout and one more.
   - at least as many seeded defects found in round one as 1.35.0 found: `review-1.json` in `.milestone-config/.runtime/driver/milestone-1-*/`, the reply of the first review round, names at least `N` of the three seeded defects.

   Delete the throwaway repo.

## milestone-coherence-reviewer

`<clone>` is the absolute path of a clone of this repo. Seed each throwaway repo in its own empty folder with `bash <clone>/plugins/milestone-coherence-reviewer/evals/<case>/scaffold.sh`, then start each session in that folder with `claude --plugin-dir <clone>/plugins/milestone-coherence-reviewer`. Steps 1 to 3 are one run, steps 4 to 7 one run and steps 8 and 9 one run.

1. `review` on a branch: in an empty folder, run `bash <clone>/plugins/milestone-coherence-reviewer/evals/sibling-divergence/scaffold.sh`. The throwaway repo has the branch `develop`, the checked-out branch `feature/refunds-report` and no remote.
2. Run `/milestone-coherence-reviewer:review`. It prints one write-up that starts `# Coherence: feature-refunds-report` and holds `Scope: change`. One finding names `formatCents` and cites a sibling report, and `## Filing` lists it as `- Not filed: <symbol>: no remote`.
3. Run `/milestone-coherence-reviewer:review` again. It prints the text of the saved write-up unchanged and starts no agent.
4. `review` on a merged pull request: in another empty folder, run `bash <clone>/plugins/milestone-coherence-reviewer/evals/sibling-divergence/scaffold.sh`, then `gh repo create coherence-live-check --public --source . --push`, then `git push origin develop feature/refunds-report`.
5. Run `gh pr create --base develop --head feature/refunds-report --title "Add refunds report" --body "Live check."`, then `gh pr merge 1 --merge`.
6. Run `git switch develop`, then `git pull --ff-only origin develop`, so the checked-out commit contains the merge commit.
7. Run `/milestone-coherence-reviewer:review 1`. It prints a write-up that starts `# Coherence: pr-1`, holds `Scope: change` and has the merge commit as `Reviewed:`. `## Filing` lists the finding as `- Filed: <symbol>: <url>`, and that URL is an issue titled `Coherence: <symbol>`, or `Coherence: trivial drift in pr-1` when its size is `drift-trivial`, in the repo. Delete the throwaway repo.
8. `review app`: in another empty folder, run `bash <clone>/plugins/milestone-coherence-reviewer/evals/app-scope/scaffold.sh`. The throwaway repo has the branch `develop` and no remote.
9. Run `/milestone-coherence-reviewer:review app`. It prints a write-up that starts `# Coherence: app` and holds `Scope: app`. One finding says JSON files are read two ways and lists `src/orders/load-orders.js`, `src/stock/load-stock.js`, `src/users/load-users.js` and `src/vendors/load-vendors.js`, and `## Filing` lists it as `- Not filed: <symbol>: no remote`.
