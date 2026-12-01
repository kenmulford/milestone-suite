# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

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
