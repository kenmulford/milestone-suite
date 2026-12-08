# Entries

One row per entry `plan` records. The first cell is a code span holding the schema key or the heading text, and the `##` title above a table names the file the rows belong to, so a key two schemas share has a row in each.

- Ask `always`: the human answers it; the stop rules of SKILL.md say when it is `captured` and what it is without an answer.
- Ask `if not shown`: `plan` proposes the value the repo shows and asks only when the repo shows none. Without an answer it is `[TBD]`.
- Ask `when shown`: the row enters the plan only when the repo, an answer in the user's message or a prior plan gives a value. Otherwise the key stays absent, because an absent key turns its feature off or takes its default.
- Ask `never`: `plan` derives the row and does not ask about it.

A Repo setup row the owner answered holds the evidence `answered`. An existing value its schema refuses (type, enum or range) is `[TBD]` naming what the schema accepts, because one refused `--set` writes none of the file's keys.

## driver.json

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `integrationBranch` | always | `git branch --list --all`: a branch named develop, dev, integration or staging; an existing driver.json | That branch, else `develop`. |
| `protectedBranch` | always | `git symbolic-ref -q --short refs/remotes/origin/HEAD`; a branch named main or master | The remote default branch, else `main`. |
| `protectedBranches` | when shown | An existing driver.json value; release or hotfix branch names in the branch list | The existing value only. |
| `sourceGlobs` | always | Source folders at the repo root and under each app root, such as `src`, `Sources`, `app`, `lib` | One glob per source folder, prefixed by its app root. A manifest inside a subfolder makes that folder a second app root. |
| `uiSurfaceGlobs` | when shown | An existing driver.json value; view, component, page or screen folders and files (`*.tsx`, `*.vue`, `*.swift` views, `*.xaml`) | The globs of those folders; absent when the repo has no UI. |
| `unitTestCmd` | always | A `test` script in a manifest; `Package.swift`, `Cargo.toml`, `pyproject.toml` test config; a Makefile `test` target | The command the repo shows, such as `npm test`, `swift test`, `cargo test` or `pytest`. |
| `e2eTestCmd` | when shown | An existing driver.json value; an `e2e` script; Playwright, Cypress or UI-test config | The command the repo shows. |
| `e2eEnv` | when shown | An existing driver.json value only | The existing value only. |
| `testDestinations` | when shown | An existing driver.json value only | The existing value only. |
| `preflightCmd` | when shown | A `preflight`, `lint` or `check` script or Makefile target; a workflow that already runs the checks on pull requests with no local command | That command, else `github-ci` when only the repo's own workflow runs the checks. |
| `parallel` | always, as the shared-database question | An existing driver.json value; otherwise the question: do the tests share one database or device? | A yes records `false`. A no records nothing and leaves an existing value as it is. |
| `maxParallelWorkers` | when shown | An existing driver.json value only | The existing value only. |
| `domainSkills` | when shown | The session's skill list: exact `plugin:skill` names whose description names the repo's stack; an existing driver.json value | Those names; absent when no skill fits. |
| `nonNegotiables` | when shown | An existing driver.json value; framework versions and platform targets pinned in manifests, such as `engines`, `<TargetFramework>`, deployment target | One line per pin the repo states. |
| `testsAtEnd` | when shown | An existing driver.json value only | The existing value only. |
| `quickIssueGate` | when shown | An existing driver.json value only | The existing value only. |
| `versioning` | when shown | An existing driver.json value only | The existing value only. |
| `versionFiles` | when shown | An existing driver.json value; the files the clauses read: `package.json`, `package-lock.json`, `pyproject.toml`, `Directory.Build.props`, `*.csproj`, `Platforms/*/Info.plist`, `*.xcconfig`, `*.xcodeproj/project.pbxproj`, `lib/<name>/version.rb`, a root `.claude-plugin/plugin.json`; the `setuptools_scm`, `hatch-vcs`, `MinVer` and Nerdbank.GitVersioning settings; the Versioning section of `.project/conventions.md`, human-written evidence the row reads and never writes | An existing value is the proposal and no clause below replaces it. Otherwise the targets are these, each key a path relative to the repo root with no leading `/` and no `..`, prefixed by its app root as `sourceGlobs` is, each value one edit type. A root `.claude-plugin/plugin.json` alone gets no entry, because the default covers it, and beside any other entry it is also given as `{"json": ["/version"]}` when it holds a top-level `version` string, because a `versionFiles` value replaces the default. `package.json` with a top-level `version`: `{"json": ["/version"]}`, and its `package-lock.json`, when present, `json` with whichever of `/version` and `/packages//version` it holds. A `package.json` with no top-level `version` gets no entry. `pyproject.toml` with a static `version` in `[project]`: pattern `^\[project\][^\n]*\n(?:(?!\[)[^\n]*\n)*?version = "([^"]*)"`, which reads no line of another table. `pyproject.toml` with `dynamic = ["version"]` and `[tool.setuptools.dynamic] version = { attr = "<module>.__version__" }`: pattern `^__version__ = "([^"]*)"` on that module's file. `Directory.Build.props` with `<Version>`, else each `*.csproj` with it: pattern `<PropertyGroup(?:\s[^>]*)?>(?:(?!</PropertyGroup>)[\s\S])*?<Version>([^<]*)</Version>`, which reads a `<Version>` only inside a `<PropertyGroup>`, never the child-element `<Version>` of a `<PackageReference>`, `<AssemblyVersion>`, `<VersionPrefix>` or an attribute `Version="..."`. A MAUI `*.csproj` with `<ApplicationDisplayVersion>`: pattern `<ApplicationDisplayVersion>([^<]*)</ApplicationDisplayVersion>`, and each `Platforms/*/Info.plist` holding a literal `CFBundleShortVersionString` also pattern `<key>CFBundleShortVersionString</key>\s*<string>([^<$]*)</string>`, never a `$(...)` variable or `CFBundleVersion`. An `.xcconfig` that sets `MARKETING_VERSION`: pattern `^MARKETING_VERSION = ([0-9][^\s/;]*)`, never `CURRENT_PROJECT_VERSION`. `MARKETING_VERSION` only in a `*.xcodeproj/project.pbxproj`: pattern `MARKETING_VERSION = "?([0-9][^";\s]*)"?;`, every match set, because an extension whose version differs from the app's fails upload with ITMS-90473. A gem's `lib/<name>/version.rb`: pattern `^\s*VERSION = "([^"]*)"`. A file whose value its edit type cannot read is left out, because `version.js` stops the run on a target that matches nothing, such as a `[project]` table with `dynamic = ["version"]` and no static `version` beside a `[tool.poetry]` `version`, or an `Info.plist` whose `CFBundleShortVersionString` is a `$(...)` variable. `setuptools_scm`, `hatch-vcs`, `MinVer` and a Nerdbank.GitVersioning `version.json` get no entry, because the version comes from git tags or from the tool's own file at build time. A repo that shows none of these, such as a Rails app, leaves the key absent, except `[TBD]` naming that no version file was found when `feeder.json` holds `versioning: semver`; `versioning: none` or an absent `versioning` leaves the key absent. Each pattern is shown as its regular-expression source, and the plan's Value holds the object as JSON with each backslash doubled, because `write-config.js driver --set 'versionFiles=<json>'` takes JSON. |
| `permissionRules` | never | `.claude/settings.local.json` already holds every rule of `${CLAUDE_PLUGIN_ROOT}/contracts/permission-rules.json`; an existing driver.json value `declined` | State `none` when the rules are present or driver.json holds `declined`, otherwise `captured` with an empty Value. `plan` does not ask, because `apply` shows the rules and asks once. |
| `protectedBranchProtection` | always | The probe line for the protected branch; a protection or ruleset the repo already has | One of `floor`, `none`, `external`. |
| `integrationBranchProtection` | always | The probe line for the integration branch; a retired `integrationProtection` key in an existing driver.json | The retired key's value when it holds one, else none. |
| `stack` | if not shown | Manifests: `package.json` is `node`, `pyproject.toml` or `requirements.txt` is `python`, a `*.csproj` is `dotnet` (`maui` when it names `UseMaui` or `Microsoft.Maui`), `Cargo.toml` is `rust`, `.claude-plugin/plugin.json` is `plugin` | The matching value. A Swift repo, or one whose only manifest is a tooling `Gemfile` such as fastlane's, is `none`, because the Gemfile is tooling and not the app. Two app roots with different stacks are `[TBD]` naming both. No manifest and no source is `[TBD]`. |
| `stackVersionFile` | when shown | `.nvmrc`, `.node-version`, `.python-version`, `global.json`, `rust-toolchain.toml` | The path of the file found, never a resolved version. |
| `integrations.trello.boardId` | when shown | An existing driver.json value only | The existing value only. |
| `integrations.trello.lists.inProgress` | when shown | An existing driver.json value only | The existing value only. |
| `integrations.trello.lists.inReview` | when shown | An existing driver.json value only | The existing value only. |
| `integrations.trello.lists.queue` | when shown | An existing driver.json value only | The existing value only. |
| `integrations.trello.customField.name` | when shown | An existing driver.json value only | The existing value only. |
| `integrations.trello.customField.value` | when shown | An existing driver.json value only | The existing value only. |
| `integrations.trello.labels` | when shown | An existing driver.json value only | The existing value only. |

## feeder.json

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `autoHandoff` | when shown | An existing feeder.json value only | The existing value only. |
| `versioning` | when shown | An existing feeder.json value only | The existing value only. |

## designer.json

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `designDocsDir` | when shown | An existing designer.json value; a docs folder that holds `spec.md` files | The existing value only. |

## Repo setup

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `labels` | never | The ten labels of `${CLAUDE_PLUGIN_ROOT}/contracts/labels.json` | `captured` with an empty Value, or `none` with the evidence `declined` when the owner declines, because the step creates the missing ones and reads the live labels itself. The list is not restated here. |
| `branches` | never | The two answered branches | `captured` with an empty Value, or `none` with the evidence `declined` when the owner declines, because the step creates the missing ones; `[TBD]` naming the key when a branch answer is open. |
| `ci` | if not shown | A build that needs a macOS runner (Xcode, Swift, fastlane); more than one app root; `integrationBranch`, `unitTestCmd` and `preflightCmd` answers | `none` when the build needs a macOS runner or the repo has more than one app root, or when `preflightCmd` is `github-ci`, because the repo's own CI is the gate. Otherwise `captured` only when `integrationBranch`, `unitTestCmd` and `preflightCmd` are all captured, and `[TBD]` naming the missing key when one is not. |
| `claude-md-pointer` | if not shown | `CLAUDE.md` already names `.project/` | `none` when it does; else `captured` with an empty Value. |
| `.worktreeinclude` | if not shown | `git ls-files --others --ignored --exclude-standard --directory` lists gitignored env files such as `.env` or `.env.local` (an ignored folder is one line, so `node_modules` is not expanded); an existing `.worktreeinclude` | A JSON array of the file names, offered to the owner. `none` when no such file exists or the file already names them, and `none` with the evidence `declined` when the owner declines. |

## config-catalog.md

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `Connection strings` | if not shown | Setting names for data stores in env examples and config files | Names, buckets, shapes and required flags; never values. |
| `Auth / JWT` | if not shown | Auth and token setting names in env examples and config files | Setting names and which environment sets them; never values. |
| `Third-party API keys` | if not shown | Key names in env examples; the integrations a README lists | Names and the service each belongs to; never values. |
| `Notification targets` | if not shown | Webhook, mail and chat setting names | Names and what each notifies; never values. |
| `CORS origins` | if not shown | CORS settings in server code or config | The setting name per environment. |
| `App config (per-environment)` | if not shown | Per-environment files such as `appsettings.<Env>.json` or `config/<env>.yml` | The file list and what differs between them. |
| `Build outputs` | if not shown | Ignored build folders and build scripts | The output folders and what consumes each. |

## conventions.md

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `Naming` | if not shown | Casing of files, types and functions across the source | The dominant style with one exemplar path. |
| `File & folder layout` | if not shown | The top-level tree | Each folder and what it holds. |
| `Test patterns` | if not shown | Test folders, runner config and test file names | Runner, location and naming. |
| `Canonical exemplars (mirror these)` | if not shown | A file other files visibly follow | Up to three paths; `[TBD]` when none stands out. |
| `Commits & PRs` | if not shown | `git log` subjects, a PR template, CONTRIBUTING | The format the last 20 subjects follow. |
| `Versioning` | if not shown | A manifest version field, `CHANGELOG.md`, `git tag --list` | The scheme and where the version lives. |

## design-philosophy.md

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `Architectural stance` | if not shown | README or `docs/` text that states the architecture | One sentence quoting its source. |
| `Layering & boundaries` | if not shown | Folder structure and which folders import which | The layers and the direction of dependence. |
| `What we optimize for` | if not shown | README goals and non-goals | The stated priorities. |
| `One-way doors` | if not shown | Migrations, published package names, public API surface | The decisions that are hard to reverse. |
| `Error & failure philosophy` | if not shown | The dominant error-handling pattern in the source | That pattern with one exemplar path. |
| `Testing philosophy` | if not shown | Which layers have tests and what CI runs | What is tested at which layer. |

## design-system.md

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `Design tokens` | if not shown | A tokens file, theme or CSS variable file, asset catalog | The token file path. `none` with the reason `None` when the repo has no UI. |
| `Component inventory` | if not shown | The components folder | The component names. |
| `Layout & responsive rules` | if not shown | Breakpoints in CSS or config, size classes | The rules found. |
| `Required states` | if not shown | Loading, empty and error handling shared by components | The states every component handles. |
| `Accessibility baseline` | if not shown | Accessibility labels, ARIA use, accessibility lint config | The baseline found. |
| `Voice & microcopy` | if not shown | UI strings and localization files | A tone sample with its path. |

## environment.md

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `Environments` | if not shown | Env files, deploy configs, workflow environments | The environment names. |
| `Data stores` | if not shown | ORM config, migrations, compose services | Each store and how tests isolate it. |
| `Caching` | if not shown | Cache libraries in manifests, cache config | Each cache and what it holds. |
| `Async & messaging` | if not shown | Queue clients, worker entry points | Each queue and its consumer. |
| `External services & integrations` | if not shown | SDKs in manifests, env setting names | Each service. |
| `Runtime & hosting` | if not shown | Dockerfile, hosting config, version files | The runtime and host. |
| `Deployment targets` | if not shown | Deploy workflows, infrastructure files | Each target. |

## library-manifest.md

| Entry | Ask | Evidence | Proposal |
| --- | --- | --- | --- |
| `Runtime & frameworks` | if not shown | Runtime and framework fields of the manifests | Each with its pinned version. |
| `Approved libraries (by purpose)` | if not shown | The dependency list | One library per purpose. |
| `Adding a dependency (the gate)` | if not shown | CONTRIBUTING or review rules | The process found; `[TBD]` when none is stated. |
| `Avoid / banned` | if not shown | Lint restrictions and docs that forbid a library | The names found; `[TBD]` when none is stated. |
