# House rules

This repo holds the five milestone-suite plugins and their marketplace. The rewrite plan is `docs/briefs/2026-11-30-suite-rewrite.md`; read the section your issue cites.

## Layout

- `plugins/<name>/` is one plugin: `.claude-plugin/plugin.json`, `skills/`, `agents/`, `hooks/`, `scripts/`, `tests/`, `README.md`, `LICENSE`, `CHANGELOG.md`.
- `.claude-plugin/marketplace.json` is the marketplace `milestone-suite`.
- `contracts/` holds shared contract files, `scripts/` repo tooling, `tests/` repo-level tests.
- `docs/briefs/` holds briefs; `.milestone-config/` holds the driver and feeder profiles.

## Commands

- Unit tests: `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"`
- Preflight: `node scripts/preflight.js`

## Constraints on files you write

- Claude Code only. No Codex manifest, runtime map, hook, branch or README section.
- Every hook and script is a `.js` file on Node 22 built-ins only, with no package to install. Hooks use exec form and tests use `node:test`. Only the git hook line and `hooks/shim/gh` are `sh`, and they hold no policy.
- Nothing is copied by default. A file enters `plugins/<name>/` only when an item names what it does.
- Plugin names, the marketplace name `milestone-suite`, surviving skill names and the agent `milestone-coherence-reviewer:coherence-reviewer` do not change, because installs and consumer settings key on them.
- Strings that live in consumer repos keep their bytes: the ten labels, comment openers, issue-body headings, Design keys, the milestone title key, the Waves section, the `md-epic-order` block, the `Issue: #<n>` trailer, the branch `milestone-<number>-<slug>`, and the CI jobs `unit-tests` and `preflight`.
- No plugin declares a dependency on another or reads another's folder, because files outside the plugin directory are not copied.
- Each plugin ships `README.md`, `LICENSE`, `CHANGELOG.md`, `author` and an `icon`, and passes `claude plugin validate --strict --profile directory plugins/<name>`.
- `plugin.json` has no `engines` key, because older clients reject the manifest.
- A `SKILL.md` stays under 500 lines, puts the loop and stop rules first because compaction keeps only the first 5,000 tokens, and states each rule once with its reason. No announcement text, output-style text, history, capital-letter emphasis or word ceiling.
- Every agent lists its `tools`; a read-only agent gets no Bash, Edit or Write. Agents set `model: sonnet` unless the brief marks opus, and set `effort` (`high` on Sonnet, `medium` on Opus), because an omitted one inherits the session's.
- Every skill is model-invocable except the bootstrapper's `apply` and `update`.
- Fixtures are synthetic and no file names a consumer repo, product or client.

## Release rule

The last issue of a milestone that changes a plugin sets that plugin's `version` in `plugin.json` and adds its `CHANGELOG.md` entry, because an installed plugin only updates when the version changes, and the driver sets only a root `.claude-plugin/plugin.json`, which this repo does not have.

## Read before writing

- Skills: https://code.claude.com/docs/en/skills
- Sub-agents: https://code.claude.com/docs/en/sub-agents
- Hooks: https://code.claude.com/docs/en/hooks
- Workflows: https://code.claude.com/docs/en/workflows
- Plugin manifest: https://code.claude.com/docs/en/plugins/manifest-reference

## Standing docs

Read the doc that matches the task before you change code.

- `.project/conventions.md`: naming, layout, test patterns, commit format and versioning
- `.project/design-philosophy.md`: what the system optimizes for, its layers, its one-way doors and its failure rules
- `.project/design-system.md`: color, type, spacing and component rules for UI work
- `.project/environment.md`: environments, data stores, services and deployment targets
- `.project/library-manifest.md`: the pinned runtime, the approved libraries and the rule for adding one
- `.project/config-catalog.md`: configuration keys and their shapes, never their values
- `.project/tokens.json`: the design tokens of design-system.md as data
