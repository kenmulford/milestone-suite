# milestone-feeder

Turns one brief into one reviewed plan file, then deploys exactly those issues and their milestone to GitHub. A rerun never duplicates, reopens or overwrites what it did not write. Agents judge, and scripts render, check and write.

Needs Claude Code 2.1.299 or later and Node 26 or later.

    /plugin install milestone-feeder --marketplace kenmulford/milestone-suite

No hook and no setup skill. Setup is the bootstrapper's: `/milestone-bootstrapper:plan` writes the profile this plugin reads.

## Skills

| Skill | What it does |
| --- | --- |
| `/milestone-feeder:plan <brief path, #n or text>` | Turns a brief into one plan file of small, buildable issues, or into a roadmap manifest and one plan file per milestone. Writes nothing to GitHub. |
| `/milestone-feeder:create [plan file]` | Deploys the plan file you reviewed, then starts the driver. |
| `/milestone-feeder:update [plan file]` | Reconciles a changed plan onto the issues `create` wrote, keeping every fix made on GitHub. |
| `/milestone-feeder:remediate <n>` | Corrects one issue body against the driver's triage findings. The driver calls it. |
| `/milestone-feeder:file <bug report> [--milestone <title>]` | Files one verified bug as one ready-to-build issue in an open milestone. |
| `/milestone-feeder:adopt <milestone number or exact title>` | Plans the issues of a milestone made outside the suite, and writes the changes to those issues after you approve the plan file. |

## plan

The brief is a file path, `#<n>` for an issue, or the text itself. An issue is used only when its author has write access, because anyone can open one and its text would steer the architect.

`plan` runs the `breakdown` workflow once, which calls the `architect` agent once, then the `author` workflow, which calls `issue-author` once per row. Scripts run between the two: `build-order.js` orders the rows, `check-issue-body.js` checks each body, one more `author` run takes the failures with their findings, and `plan-file.js render` writes the plan file. A row that still fails, or a product gap, is parked with its question in the plan file, and so is every row that depends on a parked row.

When the architect or an author finds an existing component that departs from its framework's convention, `plan` asks once per component whether to align or keep it custom, before the body is accepted. With no one to answer, new work follows the framework and the question goes in the last message after a 🔴.

The milestone title is the one you give, then the `versioning` key, then a version inferred from the closed milestones and `v*` tags, then a question. The inferred version starts from the highest version among closed milestones and `v*` tags and never an open milestone. It bumps the patch when the two most recent closed milestones that hold a version share the base's `X.Y` and differ only in patch, so `v0.53.9` and `v0.53.10` closed give `0.53.11`, and bumps the minor otherwise. The title copies the shape of the most recent closed milestone, `v<X.Y.Z> - <name>` or `<name> v<X.Y.Z>`. It never proposes a title that exists in any state, and a repo with no closed milestone or `v*` tag that holds a version is asked.

`plan` reads the checkout when it is clean and an export of `integrationBranch` when it is dirty, so no worktree or branch is left behind. It stops when an agent run adds a path to the checkout.

`plan` writes the summary from the candidates it already holds, with no agent call and no question, and `plan-file.js render` puts it at the top of the milestone description, above the `- Wave` lines, as a `Goal:` line, the `Added:`, `Changed:` and `Removed:` lines and one `Wave <k>: <label>` line per wave. The last message holds, in order, the `Goal:` line, the `Added:`, `Changed:` and `Removed:` lines with at most 6 names each and `and <k> more` over that, then the `Plan file: <path>` line and the 🔴 lines. It goes straight to `create` when you asked to build. The cost line of the `## Cost record` section below comes after the 🔴 lines. An empty list prints no line. For example:

    Goal: Let a user export the reports page as a CSV file.
    Added: CsvExporter, ExportButton, ExportController, ExportRoute, ExportSettings, ExportTests and 2 more
    Changed: ReportsPage
    Plan file: .milestone-feeder/plan-csv-export-v1-4-0.md

A roadmap plan prints one `<title>: <goal>` line per milestone above `Roadmap file:`, and a plan with repo groups prints one block per repo under its `<owner>/<name>`. A summary that cannot be made prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on, because a summary never gates a run.

### The roadmap path

A brief that spans several releases is split once by the `roadmap-splitter` agent. `plan` shows the split and asks one question, Confirm or Decline, and writes nothing under `.milestone-feeder/` before a yes. A yes writes the manifest `.milestone-feeder/roadmap-<slug>.md`, resolves each milestone's title in build order, and plans each milestone as one `plan` run. A milestone that fails is reported and the rest continue. The run ends with `Roadmap file: <manifest>` and does not call `create`. A rerun on the same brief plans only the milestones still `pending`.

### The design set

`find-design-set.js` looks for the approved design set once per `plan` run, after the checkout check and before `breakdown`. The first step that finds a set wins:

1. a design path named in the brief;
2. the brief's own directory, when it holds `spec.md`;
3. the set whose `Brief:` line names the brief;
4. `<designDocsDir>/<slug>/`.

Two sets on one step, or an unreadable set, stop `plan` with one 🔴 line before the architect. An inline brief goes in as `--inline <file>`. The set reaches the architect and every author run, a roadmap brief included, and each `ui` issue cites its `spec.md` headings and screen files and copies the `Control` cells of what it builds. A set outside the repo is quoted and never cited. With no design set `plan` prints no message.

## Cost record

Every `plan` run that gets as far as its run folder, a stopped one included, ends with a priced cost record, because a planning run costs money that no driver record holds. A roadmap run writes one record for the whole run. The record prices API token usage at list prices and is not a bill, and the cost is far less on a Pro, Max or Ultra subscription. The line of the last message is:

`Cost: $<totalUsd> at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`

A record with a message that has no price (`unpriced`) is partial, so its line reads:

`Cost: $<totalUsd> (partial) at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`

`Unpriced: <models>` follows it and names the models. A record that fails prints `Cost record skipped: <reason>`, and no plan file, exit or handoff changes. The record is `cost-<stamp>.json` in `.milestone-config/.runtime/feeder/<run>/`, where `<stamp>` is the start time without `-` and `:`.

## create

`create` deploys the plan file and nothing else, because `plan` already decided every row. With no argument it takes the single undeployed plan file or roadmap manifest. `create` stops with one line when there is no undeployed plan file or manifest, and with one line when there is more than one. It never runs `plan`.

`deploy.js` holds every GitHub write. It matches each row by the number its deploy record holds, then by exact title over every page and state, and never matches an issue from an account without write access. A closed match is listed and never recreated or reopened. An existing milestone is adopted only when the plan holds its number or you confirm its title. A parked row is not created, and neither is a row that depends on one. A rerun on a deployed plan makes zero writes, and a killed run resumes from the record and creates only what is missing.

It prints one `<tag>`, `<number>` and `<status>` row per plan row and ends with `clean` when no body and no description holds a plan tag. A failed GitHub write prints `gh`'s error and the tag, or the issue number for the parent and its links, and exits 4.

After a deploy that exits 0, `create` prints the output of `plan-file.js outline`: one `Wave <k> (<n> issues): <label>` line per wave, a blank line and `Total issues: <n>`. It prints this also in the turn that starts the driver, because a driver run that ends before `build` prints no board. A parked or dropped row is not counted. A plan with repo groups prints one block per repo under its `<owner>/<name>`, and a manifest one block per milestone under its title. An outline that cannot be made prints one line with no red marker, `Summary skipped: <reason>`, and the run goes on.

A roadmap manifest deploys each milestone in build order and stops at the first failure. It then writes the `md-epic` parent that orders the milestones, with links for the first issue of every milestone and then the rest up to 100, and prints the count left out.

With `integrations.trello.boardId` set, `create` adds one Trello card with a checklist of the issues and writes its link into the milestone description. A Trello failure prints one line and leaves the deploy as it was. On a board shared by several projects, `integrations.trello.labels` alone marks this project's cards: `create` makes each new card with every label, and uses an existing card only when it carries all of them. A card must carry every mark to be used, so a card of another project with the same title is passed over. A missing label is never created, and the Trello steps end with one line and make no card. A card that already exists is marked by its owner on the board before the key is set, because `create` never changes the marks of a card that exists. With no mark set, every card is used and no extra call is made.

The official Trello MCP server `https://mcp.trello.com/v1` is the only Trello server `create` supports. Connect it once with `claude mcp add --transport http <name> https://mcp.trello.com/v1` and sign in through `/mcp`. A project that already runs the delorenj server removes that entry from `.mcp.json`, because `create` calls no tool of it.

A clean deploy with no parked row starts `/milestone-driver:solve-milestone` with the exact milestone title, and a roadmap starts `/milestone-driver:solve-issue` with the parent's number. `autoHandoff: "off"` stops the handoff to the driver. Without the driver installed, `create` prints one line saying so.

A brief that ends in a `## Repos` section also deploys the other repos, the parent issue and the parent card, which the `## Cross-repo briefs` section below describes.

## update

`update` runs `deploy.js reconcile` with the body recorded at deploy time as the merge base. Only the live body changed: it keeps it. Only the plan changed: it prints the diff and patches. Both changed: a three-way merge, patched when clean, and on a conflict it keeps the live body and prints one 🔴 line with the diff. A changed brief is planned again in full first. It never closes, deletes, moves or reopens an issue, and an open issue the plan no longer holds gets one 🔴 line. A second run makes zero writes.

`update` reconciles each repo of a cross-repo plan on its own, in `## Repos` order, against that repo's entry in the deploy record, and then runs `deploy.js parent` with `--links-only`, so the parent issue's sub-issue links gain each new row and lose none, and the body of an existing parent stays as it is. A repo with no milestone ends the run before any write. A plan without repo groups never runs `deploy.js parent`.

For a plan that adopts existing issues, `reconcile` refuses an unfinished adoption with one 🔴 line that names `/milestone-feeder:adopt <milestone number>`, because it would create duplicate issues. After a finished one it never creates an issue for a row that keeps a number, and a row that was parked at adoption gets its original body in one comment before its first write.

## adopt

`adopt` takes a milestone made outside the suite, by its number or exact title.

**Read.** `deploy.js read-milestone` reads the milestone and its issues into one file in the run folder. An open issue that holds text from an account without write access is named on one 🔴 line and is not read. No matching milestone, more than one, or no open issue that can be planned ends the run with one line. A milestone with a clean deploy record ends with one line that names `/milestone-feeder:update`, so a second `adopt` of an adopted milestone stops there. An unfinished adoption is finished from its plan file with no new planning or review, because that plan was approved before the first write, and an unfinished record that `create` left ends with one line that names `/milestone-feeder:create`.

**Review.** The open issues, with the closed ones as context, become the brief, and `adopt` plans them by the steps of `plan` under the milestone's own title. `adoption.js` gives each plan row an issue number and `keep`, `rewrite`, `split` or `new`, and a `keep` row holds the original title and body. The turn ends at one plan file with the summary lines, a `keep <k>, rewrite <r>, split <s>, new <n>` line and one 🔴 line per question. A run that reaches `breakdown` prints the cost line of the `## Cost record` section.

**Split.** When the open issues span several releases, by the same test `plan` applies, `adopt` plans them through the roadmap split of `plan`. It shows the split and asks one question, Confirm or Decline, which a last line `Split answer: Confirm` of the argument answers ahead. A Decline writes nothing under `.milestone-feeder/`, and a split of one milestone plans and ends as above. The first milestone in build order keeps the existing milestone's title, and each later one gets its own. A milestone that fails ends the run. The turn ends at a review that holds `Roadmap file: <manifest>`, one `Plan file: <path>` line per milestone, the `keep`, `rewrite`, `split` and `new` counts, one line per issue, `#<n> stays in <title>` or `#<n> moves to <title>`, and one 🔴 line per question.

**Approval.** Nothing is written on GitHub until you approve that plan file in a later answer, in an unattended run and with `autoHandoff` `auto` too. Changes you name are applied to the plan file and shown again, and a rejected plan writes nothing. Your approval covers the manifest and every plan file it names when the adoption is split.

**Write.** `deploy.js adopt` writes the approved changes to the existing issues, creates the new ones and adds the Wave order to the milestone description. It never closes, deletes or reopens an issue. An outside issue and a closed issue are never written. A failed write prints what the script printed and asks you to run `adopt` again.

**Hand-over.** After a write that succeeds, `adopt` names `/milestone-driver:solve-milestone "<title>"` with the exact milestone title and does not start it. A split write also creates the later milestones, moves their issues and makes the `md-epic` parent, and `adopt` then names `/milestone-driver:solve-issue <epic number>` in its place. It makes no Trello call, starts no `create` and runs no cross-repo step.

## remediate

`remediate` reads the newest Triage comment and the Resolved comments after it, from accounts with write access only, and runs the `remediator` agent once. `check-remediation.js` checks the corrected body, and `deploy.js apply-body` writes it only when the live body is still the one the agent read. It adds no label and posts no comment, because the driver owns both. The last line is `remediate <n>: corrected`, `remediate <n>: needs-human <reason>` or `remediate <n>: refused <check>`. The deploy record keeps its base, so `update` keeps the fix.

## file

`file` turns one verified bug report into one issue. It uses the one open milestone, asks once when several are open, and writes nothing with none open. It runs `issue-author` once in bug mode with the report word for word, then `check-issue-body.js --mode bug`, one retry, then `deploy.js file`. That call adopts an issue of the same exact title in any state or creates one with the label `bug`. A product gap writes nothing and prints one 🔴 line. No architect runs.

With `testDestinations` set in `driver.json`, the author gets the names of `testDestinations` in order, and a regression-test criterion names a destination only when the behavior itself depends on that destination: its size class, a fold or rotation, its hardware, its browser engine or its OS version. Such a criterion holds the name as written, because the driver ties an issue to a destination by that name. A bug that was only seen on a destination, and a criterion that a unit test meets, get no name. A profile without `testDestinations` files as before. A created issue ends with the line `Next: /milestone-driver:solve-issue <number> builds it alone.`, so the bug builds without the milestone's other issues. A matched or closed issue prints no `Next:` line.

## Cross-repo briefs

A brief whose last section is `## Repos` plans work in several repos, with one line `- <owner>/<name>` per repo in build order. The home repo is the repo the feeder runs in and must be listed, because it holds the parent issue. `## Repos` may end with one line `Planning card: <url>`, the Trello card the work was planned on, because the parent card links back to it. A brief with no `## Repos` section plans one repo exactly as before, and with the home repo's `integrations.trello.boardId` unset `create` makes no parent card and prints no Trello line for it.

`repos.js` prints one `stop` line and exits 1 when a listed repo has another owner than the home repo, when the home repo is not listed and when the planning card is not a Trello card URL. The three texts are:

- `<owner>/<name> has another owner, so GitHub cannot link its issues to the parent.`
- `<owner>/<name> is the home repo and is not listed in the Repos section.`
- `Planning card is not a Trello card URL: <url>`

The plan file groups the rows of each repo under one `### Repo: <owner>/<name>` heading with a `Role:` line, and every repo's milestone has the same title, because the review reads one plan.

`create` deploys each repo in `## Repos` order with `--repo <owner>/<name>` on every `gh` call, then the parent issue in the home repo, then the parent card. A rerun creates only what is missing, because the deploy record keeps one entry per repo. The parent issue is titled the milestone title, carries the label `md-cross-repo`, holds the plan's goal and the `## Repos` list, and links every deployed issue as a sub-issue up to 100, printing the count left out as `<n> left out`.

For each repo other than the home repo that has rows, `create` prints `Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.`, and it hands the home repo's milestone to the driver when the home repo has rows, because the driver works in the repo of its session. `autoHandoff` set to `off`, or a parked or skipped row in any repo, starts nothing and prints no `Run` line. With no driver installed `create` prints its one line saying so, and the `Run` lines still print, because each names a command for later.

A failed `deploy.js parent`, a closed parent included, prints `🔴 deploy parent exited <code>; fix what it printed and run /milestone-feeder:create "<plan file>" again`, makes no parent card and starts no driver, while the repo cards already made stay.

The parent card is named `Parent: <title>`, is made last in the `lists.queue` list of the home repo's board, and holds as its description the output of `deploy.js parent-card`: the parent issue's URL, the planning card's URL when the brief names one, the plan's goal and a table with one row per repo giving its `Role:` line, its milestone card URL and its milestone URL. It carries one label per repo named exactly the repo's `<name>`, found on the board by exact name or created with no color, and when the server refuses that call `Trello: no label "<name>" on the board, so add it with no color` is printed and the card is made without it.

The parent card's URL is the final line of the parent issue's body, which a rerun reads to find the card again. No step moves the parent card. Each repo's milestone card is made from that repo's own `integrations.trello` settings and moved by that repo's driver as before.

## Configuration

| Key | File | Meaning |
| --- | --- | --- |
| `versioning` | `feeder.json` | `semver` or `none`. `semver` and absent resolve the title by inference from the closed milestones and tags, and `none` gives the name with no version. |
| `autoHandoff` | `feeder.json` | `auto` (default) starts the driver after `create`, `off` does not. |
| `designDocsDir` | `designer.json` | The folder of committed design sets, default `docs/designs`. |
| `sourceGlobs` | `driver.json` | The files the architect and the authors treat as source. |
| `uiSurfaceGlobs` | `driver.json` | The files that are UI surfaces. |
| `integrationBranch` | `driver.json` | The branch a dirty checkout is exported from. |
| `nonNegotiables` | `driver.json` | Constraints the architect and every author must keep. |
| `domainSkills` | `driver.json` | The skills the architect and the authors invoke first. |
| `testDestinations` | `driver.json` | Named places a test runs. `file` hands the author the names, and the driver reads the commands. |
| `integrations.trello` | `driver.json` | `boardId`, `lists.queue` and `labels` of the Trello mirror. |

An absent `feeder.json` or `designer.json` means defaults. An absent `driver.json` stops `plan`, `create`, `update`, `file` and `adopt` with one line naming `/milestone-bootstrapper:plan`.

## What is in the plugin

- Agents: `architect` and `roadmap-splitter` (opus), `issue-author` and `remediator` (sonnet).
- Workflows: `breakdown` and `author`. Four agents run at once, a null result is retried once, and a failure is a returned row and never a throw.
- `deploy.js`, the only writer to GitHub, with the subcommands `deploy` (and the flag `--adopt-milestone`), `pending`, `backlink` (and the flag `--repo`), `parent` (and the flag `--links-only`), `parent-card`, `read-body`, `reconcile`, `file`, `apply-body`, `read-milestone` and `adopt`.
- `plan-file.js` and `roadmap.js`, the only writers and readers of plan files and manifests.
- `config.js`, `repos.js`, `build-order.js`, `adoption.js`, `check-issue-body.js`, `check-remediation.js` and `find-design-set.js`, which read, order and check.
- `cost.js`, which stamps the start of a `plan` run and writes its cost record.

Plan files, manifests and deploy records stay in `.milestone-feeder/`. Scratch is `.milestone-config/.runtime/feeder/<run>/`.
