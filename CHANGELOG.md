# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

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
