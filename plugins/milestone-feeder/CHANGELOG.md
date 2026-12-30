# Changelog

## 3.1.0

- `/milestone-feeder:adopt` plans an existing milestone and writes it to its issues after approval, because a milestone made outside the suite had no way to get the issue bodies and Wave order that `create` writes for a planned one.
- An adopted milestone that holds work for more than one milestone is split into an epic, because `plan` already splits a brief that spans several releases and an existing milestone can hold as much.
- `create` refuses a plan file with an adoption section, because it would create a second copy of the issues that the plan adopts.
- `plan-file.js render` refuses, and writes no file, when its plan file would not read back as written, because a brief that copied the plan file's headings could make `create` write text the user never approved.

## 3.0.5

- Every `create` run on a cross-repo brief rewrites the parent card's description, because a repo card made on a later rerun never reached the repo table.
- `update` reconciles each repo of a cross-repo plan and then runs `deploy.js parent`, because it refused a plan with repo groups and the parent issue must gain a sub-issue link for each new row.
- `plan` no longer orders two issues because they edit the same file, because the driver resolves the conflict when an issue lands and the edge held an issue back when the other one parked or failed.
- The architect folds small fixes that share a source file into one issue of at most six acceptance criteria, because one pull request that touches a file once is cheaper to build and review.
- The architect and the issue author rate risk by the definition triage uses and no longer rate an unsure change `heavy`, because `heavy` had no definition in the feeder.

## 3.0.4

- The `driver.schema.json` copy follows the contract, because the contract gained `unitTestRerunCmd`.

## 3.0.3

- The issue author no longer writes the `Edits:` line and the check still accepts a body that holds it, because about 6 of 16 triage blockers of a 55-issue run were that line contradicting `Edit points:`.
- `maxTurns` is 60 for the architect, 120 for the issue author, 40 for the remediator and 40 for the roadmap splitter, because a call that never ends holds its slot.
- The `driver.schema.json` copy follows the contract, because `testsAtEnd` now also means that the driver runs the unit and preflight commands after every 10 folded issues.
- The outline of `create` prints no `Estimated time:` line and the estimate code is removed, because the estimate was far from the real run time.

## 3.0.2

- The regression criterion of a bug names a destination only when the behavior depends on it, because a wrong text seen on a tablet cost a tablet test run.
- The `driver.schema.json` copy follows the contract, because the contract's `testsAtEnd` meaning changed.
- Existing users: a bug report that names a device gets a device test only when the behavior depends on it.

## 3.0.1

- A `plan` run that gets as far as its run folder writes its own cost record and prints a `Cost:` line in its last message, because a planning run costs money that no driver record holds.
- Existing users: the last message of `plan` now holds a `Cost:` line, and the record is written to `.milestone-config/.runtime/feeder/<run>/cost-<stamp>.json`.

## 3.0.0

- The delorenj server is no longer supported and the steps call only the tools of the official Trello server, because each step calls only the tools of the official server's call table.
- `integrations.trello.customField` is no longer supported and a shared board marks a project with `integrations.trello.labels`, because `integrations.trello.customField` has no reader.
- Existing users: a project on the delorenj server connects the official server once with `claude mcp add --transport http <name> https://mcp.trello.com/v1` and signs in through `/mcp`, and a project with `integrations.trello.customField` set marks its cards with `integrations.trello.labels` instead.

## 2.5.0

- `plan-file.js render` writes a summary block at the top of the milestone description, above the `- Wave` lines, with a `Goal:` line, the `Added:`, `Changed:` and `Removed:` lines and one `Wave <k>: <label>` line per wave, because a person who reads larger plans less and less had no short account of what a milestone builds, and the driver reads the same block back to label its waves.
- The last message of `plan` opens with the `Goal:` line and the `Added:`, `Changed:` and `Removed:` lines, at most 6 names each, and then holds `Plan file: <path>` and the 🔴 lines, because a person who reads only the last message learns what the plan builds without opening the plan file.
- `create` prints the outline that `plan-file.js outline` makes after a deploy, one `Wave <k> (<n> issues): <label>` line per wave, `Total issues: <n>` and an `Estimated time:` line, also in the turn that starts the driver, because a driver run that ends before `build` prints no board.
- Existing users: a milestone made by an older feeder shows issue numbers in place of labels in the outline and in the driver's board.
- Existing users: the estimate appears after 3 recorded runs of the new driver within 30 days, and until then the line reads `Estimated time: not enough past runs in this repo`.

## 2.4.1

- A Non-goals entry of an issue names where the excluded item goes, as the tag of a sibling, an issue number or backlog parent the brief names, or a milestone's exact title, and an item whose destination the brief does not name is left out of Non-goals and is not returned as a product gap, because a reader cannot follow "later" or "future" with the word milestone and no number or title.

## 2.4.0

- A brief whose last section is `## Repos` plans one milestone per listed repo, and `create` deploys each repo's rows into that repo and then one parent issue in the home repo that links every deployed issue as a sub-issue, because one piece of work spanning several repos had no way to place an issue in each.
- A row with an edge to a row of an earlier repo carries `Depends on <owner>/<name>#<tag>`, which `create` rewrites to the number that repo's issue received, because a tag means nothing in another repo.
- `## Repos` may end with a `Planning card:` line, and `create` makes one `Parent: <title>` Trello card with one label per repo, comments `Parent card: <parent card url>` on the planning card once, because the card is the one place that links the parent issue and each repo's milestone card.
- `create` skips a card whose name starts with `Parent: ` when it searches the queue by title, because the parent card carries every repo's label and the home repo's custom-field value, so it was eligible as a milestone card.
- `create` prints `Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.` for each repo other than the home repo, because the driver works in the repo of its session.
- Existing users: a brief with no `## Repos` section plans one repo as before, with the same plan file, deploy record and `gh` calls.
- Existing users: a cross-repo brief needs every listed repo to share the home repo's owner and to hold `.milestone-config/driver.json`.
- Existing users: a cross-repo `Depends on` line needs driver 2.8.0, because earlier drivers drop it silently.

## 2.3.3

- The `driver.schema.json` copy follows the contract, because the contract's `versionFiles` meaning says an empty object is the same as absent.

## 2.3.2

- The `driver.schema.json` copy follows the contract, because the contract gained `versionFiles`.
- Existing users: needs Node 26 or later.

## 2.3.1

- The `driver.schema.json` copy follows the contract, because the contract's `quickIssueGate` meaning changed.

## 2.3.0

- A bug body carries a `Cause:` line beside `Platform source:`, in the proven form with the faulty code as `path (anchor)` only when the report quotes a run, log or trace that shows the faulty step, and as `Cause: unproven:` otherwise, because the author runs nothing and a cause it guessed steered the build to a workaround. `check-issue-body.js` reads the labels from `contracts/issue-body.json` and requires the line with `--mode bug`.
- The build runs the diagnose step for an unproven body, because a bug body with `Cause: unproven:` or with no `Cause:` line names no faulty step, so the driver finds the cause by a run before it fixes.
- The `issue-author` sets `color`, because the sub-agents documentation lists it as the field of a subagent's display and the agent had none.
- Existing users: a bug body without a `Cause:` line fails the checker, because `check-issue-body.js` requires the line in bug mode, so add `Cause: unproven:` with what is known when the body has no proven cause.

## 2.2.0

- The author names a destination in a bug's regression criterion: `config.js` prints `testDestinations`, `file` passes its names to `author`, and `issue-author` writes the criterion with the name as written when the report ties the bug to that platform, because the driver ties an issue to a destination by that name and the author was handed none, so a run took the device's name from the repo's docs.
- `file` ends a created issue with `Next: /milestone-driver:solve-issue <number> builds it alone.`, because the bug was built with six other issues and its build started 8 minutes late.
- The description of `file/SKILL.md` opens "This skill should be used when", because plugin skills name their use in the third person.

## 2.1.0

- `create` uses only a card that carries the marks of `integrations.trello.customField` and `integrations.trello.labels`, sets them on a card it makes, creates no field, option or label, and calls four more tools: `get_board_labels`, `get_board_custom_fields`, `get_card` and `update_card_custom_field`, because boards shared by several projects held cards of other projects that `create` found by title and reused. A profile that sets none of the keys calls none of them.
- The copy of `driver.schema.json` follows the contract, because the contract gained the three keys.
- Existing users: a profile that sets the mark keys needs feeder 2.1.0 and driver 2.2.0, because earlier versions ignore the keys and act on the board unfiltered, so update both before you set them.

## 2.0.2

- `config.js` prints `integrations.trello.lists.inProgress`, and the copies of `driver.schema.json` and `labels.json` follow the contracts, because the driver reads that key and creates the `in progress` label again.

## 2.0.1

- `check-issue-body.js` skips a citation head that starts with `/documentation/`, as it skips a URL head, because the repo root cannot resolve an external documentation path. The `architect` and `issue-author` cite external documentation as a full `https://` URL.
- `plan` step 3 and `file` step 3 read milestones with `--jq` and print titles only (`file` also the number) instead of every full milestone object, because a repo with 101 milestones returned 275 KB of JSON to read one field. `plan` runs the milestone and tag reads only when it infers the title.
- `plan` infers the milestone version from closed milestones and `v*` tags and never from an open milestone. It bumps the patch when the two most recent closed milestones sit on the base's X.Y and differ only in patch, and the minor otherwise. It copies the `vX.Y.Z - <name>` title shape of the most recent closed milestone and treats a `versioning` value of `semver` as inference. A repo whose last shipped milestone is `v0.53.10`, with `v1.0.0` and `v1.1.0` open, is now proposed `0.53.11`, where it was proposed the next minor above its open milestones. The plan file carries the title for the review to adjust.
- The `architect` and `issue-author` never turn a hand check (a step a person runs outside the repo) into a candidate, an acceptance criterion or a closing condition unless the user's own brief or report asks for it in its words, because no agent can resolve one and the driver halted on them. A hand check travels in a last `## Hand checks` section that `deploy.js deploy` and `deploy.js file` cut out of the issue body and post as one comment on an open issue, once per text, and `deploy.js reconcile` compares the cut body.
- The `author` workflow takes `candidates`, `edges` and `invariants` once with a `tags` list instead of one `rows` entry per candidate that repeated every sibling, because the args grew with rows times candidates.

## 2.0.0

- The feeder is rewritten: `deploy.js` is the only writer to GitHub, `plan-file.js` and `roadmap.js` are the only writers and readers of plan files and manifests, and two workflows, `breakdown` and `author`, hold the agent loops with scripts between them.
- `/milestone-feeder:plan` runs the `architect` agent once and `issue-author` once per row, asks about each departure from a framework's convention before a body is accepted, proposes the next minor above the highest version of any milestone or tag in any state, and ends with one line naming the plan file. It reads an export of `integrationBranch` when the checkout is dirty and stops when an agent run adds a path to the checkout.
- `check-issue-body.js` skips quoted text, lines that start with `>`, the `Platform source:` line and handed-in invariants in its vocabulary stage, rejects an absolute citation or one that holds `..`, and requires `Platform source:` on every `ui` and bug issue and `Controls:` on every `ui` issue.
- `/milestone-feeder:create` writes `.milestone-feeder/deploy-<slug>.json` after every issue, matches by recorded number and then by exact title over every page and state, never matches an issue from an account without write access, and makes zero writes on a rerun. A failed GitHub write prints `gh`'s error and the tag and exits 4. It rewrites `#<tag>` only for a tag in the plan and outside code, creates no parked row and no row that depends on one, and starts the driver only when the plan holds no parked row. `autoHandoff: "off"` stops the handoff.
- `/milestone-feeder:update` is new. `deploy.js reconcile` merges three ways with the body recorded at deploy time as the base, so a fix made on GitHub and a change made in the plan both survive. It closes, deletes, moves and reopens nothing.
- A brief that spans several releases is split once by the `roadmap-splitter` agent and written as `.milestone-feeder/roadmap-<slug>.md` after one yes. `create` deploys the milestones in build order and then the `md-epic` parent, which links the first issue of every milestone and then the rest up to 100, and prints the count left out.
- `/milestone-feeder:remediate` is new. It corrects one issue body against the newest Triage comment and the Resolved comments after it, checks the result with `check-remediation.js` and writes it with `apply-body`, which refuses a live body that changed since the read and an issue from an account without write access. Its last line is `remediate <n>: corrected`, `remediate <n>: needs-human <reason>` or `remediate <n>: refused <check>`.
- `/milestone-feeder:file` is new. It turns one verified bug report into one issue in an open milestone through `issue-author` in bug mode, `check-issue-body.js --mode bug` and `deploy.js file`, which adopts an issue of the same exact title instead of creating a second one.
- `plan` reads the approved design set. `find-design-set.js` looks for it by a path the brief names, the brief's own directory, the `Brief:` line of a set and `<designDocsDir>/<slug>/`, and hands it to the architect and every author. Each `ui` issue cites the set and copies its `Control` cells. With no set `plan` prints no message.
- `deploy.js` exits 4 when a milestone's issue list holds fewer items than the milestone's `open_issues` plus `closed_issues`, which count its pull requests too, because a list GitHub cut short would file a duplicate of the issue it left out.
- Removed: `setup` and `build-roadmap`, the dispatch probe, the checkpoint, 13 `.ps1` files, the Codex layer and the hook, because the bootstrapper owns setup, one `plan` skill holds the roadmap path, deploy records replace the checkpoint and tool lists replace the probe.
- Removed: `SPEC.md`, `docs/specs/`, `docs/briefs/`, `architecture.md`, `consumer-setup.md` and `create-deploy-sequence.md`, because they were history, and their rules moved to the file that applies them.
- Removed: the notice engine, `validate-plugin-structure.py`, `check-contract-strings.sh`, `check-vocabulary.sh` and `RESULTS.md`, because root CI and `contracts/` replace them.
- Removed: the file map, grounding digest, incremental re-plan, issue-template translation, the `logic` label and the line `build order: milestone X of N`, because agents read the repo or nothing read them.
- Removed: the keys `projectDocs`, `architectAgent`, `issueAuthorAgent`, `issueSize`, `agentIssueTemplate` and feeder `sourceGlobs`, because nothing reads them.
- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.
- A 1.2.2 plan file parses and renders byte-equal, so an existing user keeps their plan files.
- Existing users: run `/milestone-bootstrapper:plan` to write the profile this plugin reads, because there is no setup skill, and an absent `driver.json` stops `plan`, `create`, `update` and `file` with one line naming it.
