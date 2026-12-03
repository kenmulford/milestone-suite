# Bootstrap plan

## docs

### config-catalog.md#Connection strings
State: none
Evidence: no data store in the repo

None. The suite keeps its state in git, GitHub and `.milestone-config/.runtime/`, and connects to no database.

### config-catalog.md#Auth / JWT
State: none
Evidence: no auth settings in the repo

None. GitHub access is the `gh` CLI's own login, and the suite stores no token.

### config-catalog.md#Third-party API keys
State: none
Evidence: no env example or key names in the repo

None. Trello is reached through the session's Trello MCP server (`mcp__trello__*`), so the suite holds no key.

### config-catalog.md#Notification targets
State: none
Evidence: no webhook, mail or chat settings in the repo

None. Runs notify through the session's PushNotification tool.

### config-catalog.md#CORS origins
State: none
Evidence: no server in the repo

None. The repo has no server.

### config-catalog.md#App config (per-environment)
State: none
Evidence: .milestone-config/driver.json, contracts/driver.schema.json

None. There is one environment. A consumer repo's profiles are `.milestone-config/driver.json`, `feeder.json` and `designer.json`, with each key defined by `contracts/*.schema.json`.

### config-catalog.md#Build outputs
State: none
Evidence: no build script in the repo

None. Plugins ship as source, and the marketplace installs `plugins/<name>/` as it is.

### conventions.md#Naming
State: captured
Evidence: plugins/milestone-driver/scripts/read-config.js

Files and folders are kebab-case (`read-config.js`, `check-issue-body.js`, `skills/solve-milestone/`), and functions and variables are camelCase (`checkCitations`, `envLines`). Plugin, skill and agent names are kebab-case and never change, because installs and consumer settings key on them.

### conventions.md#File & folder layout
State: captured
Evidence: CLAUDE.md#Layout

- `plugins/<name>/` is one plugin: `.claude-plugin/plugin.json`, `skills/`, `agents/`, `hooks/`, `scripts/`, `workflows/`, `contracts/`, `tests/`, `README.md`, `LICENSE`, `CHANGELOG.md`.
- `.claude-plugin/marketplace.json` is the marketplace `milestone-suite`.
- `contracts/` holds the shared contract files that each plugin carries a copy of, `scripts/` the repo tooling, `tests/` the repo-level tests.
- `docs/briefs/` holds briefs, and `.milestone-config/` the driver and feeder profiles.

### conventions.md#Test patterns
State: captured
Evidence: CLAUDE.md#Commands, .github/workflows/ci.yml

Tests use `node:test` and live in `plugins/<name>/tests/**/*.test.js` and `tests/**/*.test.js`. Run them with `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"`. Fixtures are synthetic, and no fixture names a consumer repo, product or client.

### conventions.md#Canonical exemplars (mirror these)
State: captured
Evidence: answered

- `plugins/milestone-driver/scripts/engine.js` for a script.
- `plugins/milestone-feeder/skills/file/SKILL.md` for a skill.
- `plugins/milestone-feeder/agents/remediator.md` for a read-only agent.

### conventions.md#Commits & PRs
State: captured
Evidence: git log --format=%s -20 develop

Commit subjects are one imperative sentence ("Guards read the profile of the start repo alone"), with a conventional prefix for CI, docs and fixes (`ci:`, `docs(<area>):`, `fix(<area>):`). A driver-built commit carries the `Issue: #<n>` trailer. Each change lands on `develop` through a pull request.

### conventions.md#Versioning
State: captured
Evidence: plugins/*/.claude-plugin/plugin.json, git tag --list

Each plugin is semver, with `version` in its `plugin.json` and an entry in its own `CHANGELOG.md`, tagged `<plugin>--vX.Y.Z`. The last issue of a milestone that changes a plugin bumps that plugin's version, because an installed plugin only updates when its version changes. The marketplace repo itself carries no version.

### design-philosophy.md#Architectural stance
State: captured
Evidence: CLAUDE.md, docs/briefs/2026-11-30-suite-rewrite.md

Five self-contained Claude Code plugins in one marketplace. No plugin declares a dependency on another or reads another's folder, because only the plugin directory is copied on install.

### design-philosophy.md#Layering & boundaries
State: captured
Evidence: plugins/milestone-driver/skills/solve-milestone/SKILL.md

A skill sequences scripts and workflows. A workflow dispatches agents. An agent returns JSON through a schema, and a read-only agent has no Bash, Edit or Write. A script holds the logic and prints one JSON line. A hook enforces the guard. Dependencies point downward only: an agent never calls a skill's script, and a script never dispatches an agent.

### design-philosophy.md#What we optimize for
State: captured
Evidence: CLAUDE.md#Constraints on files you write

Unattended runs that never end a turn waiting on a person, and byte-stable strings in consumer repos (labels, comment openers, issue headings, the branch and trailer forms, the CI job names), because consumer repos and installs key on them.

### design-philosophy.md#One-way doors
State: captured
Evidence: CLAUDE.md#Constraints on files you write

Plugin names, the marketplace name `milestone-suite`, surviving skill names, the agent `milestone-coherence-reviewer:coherence-reviewer`, and the consumer-repo strings listed in CLAUDE.md. A rename breaks installed copies and consumer settings.

### design-philosophy.md#Error & failure philosophy
State: captured
Evidence: plugins/milestone-driver/scripts/engine.js

A script exits 0 with one JSON line, exits 1 or 2 with a `stop` or `error` JSON line, and exits 3 with one stderr line. A skill turns a failure into one red line and ends, never a question, because an unattended run cannot wait on a person.

### design-philosophy.md#Testing philosophy
State: captured
Evidence: .github/workflows/ci.yml

Every script and hook has `node:test` unit tests. CI runs them sharded four ways on Ubuntu and Windows, then `preflight`, which validates each plugin with `claude plugin validate --strict`.

### design-system.md#Design tokens
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### design-system.md#Component inventory
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### design-system.md#Layout & responsive rules
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### design-system.md#Required states
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### design-system.md#Accessibility baseline
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### design-system.md#Voice & microcopy
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### environment.md#Environments
State: captured
Evidence: .github/workflows/ci.yml

Local Claude Code sessions, plus GitHub Actions CI on `develop` and `main`. There is no deployed environment.

### environment.md#Data stores
State: none
Evidence: no data store in the repo

None. Run state is files under `.milestone-config/.runtime/` and GitHub issues, comments and pull requests.

### environment.md#Caching
State: none
Evidence: no cache in the repo

None.

### environment.md#Async & messaging
State: none
Evidence: no queue or worker in the repo

None.

### environment.md#External services & integrations
State: captured
Evidence: plugins/milestone-driver/skills/solve-milestone/references/trello.md

GitHub, through the `gh` CLI and the GitHub MCP tools. Trello is optional, through `integrations.trello` in `driver.json` and the Trello MCP tools.

### environment.md#Runtime & hosting
State: captured
Evidence: .github/workflows/ci.yml, CLAUDE.md

Node 22 inside Claude Code. CI installs Claude Code for `preflight`.

### environment.md#Deployment targets
State: captured
Evidence: .claude-plugin/marketplace.json

The `milestone-suite` marketplace, installed from `main` of this repo. A plugin reaches users when its `version` changes on `main`.

### library-manifest.md#Runtime & frameworks
State: captured
Evidence: CLAUDE.md#Constraints on files you write, .github/workflows/ci.yml

Node 22, and the Claude Code plugin format (skills, agents, hooks, workflows). `plugin.json` has no `engines` key, because older clients reject the manifest.

### library-manifest.md#Approved libraries (by purpose)
State: captured
Evidence: CLAUDE.md#Constraints on files you write

Node built-ins only: `node:test` for tests, and `node:fs`, `node:path` and `node:child_process` for scripts.

### library-manifest.md#Adding a dependency (the gate)
State: captured
Evidence: CLAUDE.md#Constraints on files you write

No package is added. Every hook and script runs on Node 22 built-ins with nothing to install, because an installed plugin cannot run a package install.

### library-manifest.md#Avoid / banned
State: captured
Evidence: CLAUDE.md#Constraints on files you write

Every npm package, and any `package.json` in a plugin. The only `sh` files are the git hook line and `hooks/shim/gh`, and they hold no policy.

## configs

| File | Entry | State | Value | Evidence |
| --- | --- | --- | --- | --- |
| driver.json | integrationBranch | captured | "develop" | answered |
| driver.json | protectedBranch | captured | "main" | answered |
| driver.json | sourceGlobs | captured | [".claude-plugin/**", ".github/**", "README.md", "CHANGELOG.md", "LICENSE", "plugins/**", "contracts/**", "scripts/**", "tests/**"] | answered |
| driver.json | unitTestCmd | captured | "node --test \"plugins/*/tests/**/*.test.js\" \"tests/**/*.test.js\"" | answered |
| driver.json | preflightCmd | captured | "node scripts/preflight.js" | .milestone-config/driver.json |
| driver.json | maxParallelWorkers | captured | 8 | .milestone-config/driver.json |
| driver.json | domainSkills | captured | ["plugin-dev:plugin-structure", "plugin-dev:skill-development", "plugin-dev:hook-development", "plugin-dev:agent-development"] | session skill list: plugin-dev skills for Claude Code plugins |
| driver.json | nonNegotiables | captured | ["Every hook and script runs on Node 22 built-ins only, with no package to install (CLAUDE.md)", "plugin.json has no engines key, because older clients reject the manifest (CLAUDE.md)"] | CLAUDE.md#Constraints on files you write |
| driver.json | stack | captured | "plugin" | .claude-plugin/marketplace.json, plugins/*/.claude-plugin/plugin.json |

## labels

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| labels | captured |  | the step creates the missing labels |

## branches

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| branches | captured |  | the step creates the missing branches |

## CI

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| ci | none |  | .github/workflows/ci.yml already runs the unit-tests and preflight jobs |

## protection

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| protectedBranchProtection | captured | "external" | answered, probe: available |
| integrationBranchProtection | captured | "external" | answered, probe: available |

## CLAUDE.md pointer

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| claude-md-pointer | captured |  | CLAUDE.md does not name .project/ |

## permission rules

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| permissionRules | captured |  | .claude/settings.local.json holds none of the rules |

## .worktreeinclude

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| .worktreeinclude | none |  | no gitignored env files in the repo |
