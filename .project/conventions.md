# Conventions

<!-- Fill every [TBD]. A section left [TBD] reads as not specified. Keep the ## headings: other files cite them. -->

## Naming
State the naming rule for files, types, functions, tests and branches.
Files and folders are kebab-case (`read-config.js`, `check-issue-body.js`, `skills/solve-milestone/`), and functions and variables are camelCase (`checkCitations`, `envLines`). Plugin, skill and agent names are kebab-case and never change, because installs and consumer settings key on them.

## File & folder layout
State where each kind of file goes and what one feature's folder holds.
- `plugins/<name>/` is one plugin: `.claude-plugin/plugin.json`, `skills/`, `agents/`, `hooks/`, `scripts/`, `workflows/`, `contracts/`, `tests/`, `README.md`, `LICENSE`, `CHANGELOG.md`.
- `.claude-plugin/marketplace.json` is the marketplace `milestone-suite`.
- `contracts/` holds the shared contract files that each plugin carries a copy of, `scripts/` the repo tooling, `tests/` the repo-level tests.
- `docs/briefs/` holds briefs, and `.milestone-config/` the driver and feeder profiles.
- A script reads a JSON record of a run folder through `readRunFile` of `engine/state.js` with a validator (`gate.js` reads `gates.json` so), because it refuses a link and a folder that case-folds, and a hand-rolled read does not.

## Test patterns
State where tests live, how they are named, and what a good test looks like here.
Tests use `node:test` and live in `plugins/<name>/tests/**/*.test.js` and `tests/**/*.test.js`. Run them with `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"`. Fixtures are synthetic, and no fixture names a consumer repo, product or client.

## Canonical exemplars (mirror these)
Pin the existing code to copy for each recurring kind of change.

- `plugins/milestone-driver/scripts/engine.js` for a script.
- `plugins/milestone-feeder/skills/file/SKILL.md` for a skill.
- `plugins/milestone-feeder/agents/remediator.md` for a read-only agent.
- `plugins/milestone-driver/agents/implementer.md` and `plugins/milestone-driver/agents/reviewer.md` keep their own description and body shape, which differs from the agent-development guide's `Use this agent when` description and `## When to invoke` section, because the workflows dispatch both by `agentType`.

## Commits & PRs
State the commit message format and what a pull request must contain.
Commit subjects are one imperative sentence ("Guards read the profile of the start repo alone"), with a conventional prefix for CI, docs and fixes (`ci:`, `docs(<area>):`, `fix(<area>):`). A driver-built commit carries the `Issue: #<n>` trailer. Each change lands on `develop` through a pull request.

## Versioning
Decide whether the project uses semantic versioning, where the version lives, and when it is bumped.
Each plugin is semver, with `version` in its `plugin.json` and an entry in its own `CHANGELOG.md`, tagged `<plugin>--vX.Y.Z`. The last issue of a milestone that changes a plugin bumps that plugin's version, because an installed plugin only updates when its version changes. The marketplace repo itself carries no version.

## Agent frontmatter

> Every agent sets maxTurns in its frontmatter, so each agent run has a turn limit.

plugins/milestone-feeder/agents/remediator.md (maxTurns: 40)
