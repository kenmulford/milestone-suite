# Brief: version files (milestone-suite)

A milestone run sets the version in every file a project keeps it in, in the run's own version commit, and opens no pull request while any of those files disagrees with the milestone title. The project names its files in `driver.json`. The bootstrapper proposes them from the stack. The driver knows two edit types and no ecosystem.

**Source.** Ken, 2026-12-08:
- "if versioning = true in the driver config, version 1.x *absolutely* ensured a version bump went through the same milestone commit as the work it was building."
- "each framework/language has its own versioning approach, and some require setting multiple files."
- "I use the tool on rails, python, aws cdk, iOS, Angular, and .NET projects already."
- On a consumer iOS run the same day: "the driver shouldn't have to be aware of SwiftUI conventions".

**Gap.** Verified against `develop` at `b20c317` on 2026-12-08:
- `scripts/version.js` `dispatch` edits only the top-level `version` of a root `.claude-plugin/plugin.json`. With no such file and `versioning` absent it returns `skipped` with no note, so nothing reaches the board.
- Step 8 of `skills/solve-milestone/SKILL.md` says "the version is no gate": an exit other than 0 prints `Version skipped: <line>` and the run goes on.
- `scripts/engine/ready.js` `check` reads no version before it writes `pr-body.md`.
- A consumer iOS app keeps `MARKETING_VERSION` in a shared xcconfig. Under driver 1.x, each of its 7 milestones from v0.53.4 to v0.53.10 merged with the version bump in the milestone PR. Under 2.x, 3 of the 5 from v0.53.11 to v0.53.15 merged with the previous version, because the bump became a manual step the run skipped.

**How established tools handle it.** [release-please](https://github.com/OrKoN/release-please/blob/main/docs/customizing.md) `extra-files` and [bump-my-version](https://callowayproject.github.io/bump-my-version/reference/configuration/file) both take a list of files, each with a JSON path or a search pattern, and stay ecosystem-agnostic. The ecosystem knowledge lives in the configuration.

One milestone. It ships as milestone-driver 2.7.0 and milestone-bootstrapper 1.4.0.

## 1. The profile key `versionFiles`

- `contracts/driver.schema.json` gains `versionFiles`, type `object`, default null, after `versioning`. Each key is a repo-relative path. Each value holds exactly one of these two keys:
  - `json`: an array of JSON Pointers ([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901)). A pointer is used because the version inside `package-lock.json` sits under the empty key `""` (`/packages//version`), which a dotted path cannot name.
  - `pattern`: a JavaScript regular expression source with exactly one capturing group, compiled with the flags `gm`. Every match's group is the version. XML, plist, TOML, Ruby and xcconfig files use `pattern`, because a pattern works on any text format and the suite adds no parser package (CLAUDE.md: built-ins only).
- Without `versionFiles`, the targets are `{".claude-plugin/plugin.json": {"json": ["/version"]}}` when that file exists, and none otherwise. Plugin repos therefore keep today's behavior. A `versionFiles` value replaces the default entirely.
- `versioning` keeps its key and its type:
  - `false` sets nothing.
  - Absent sets the targets when the title names one version.
  - `true` also prints `Notice: no version set: <note>.` when nothing is set.
- The schema `meaning` of `versioning` names `versionFiles` in place of the plugin manifest. `node scripts/contracts.js` writes the five copies.
- `scripts/read-config.js` reads `versionFiles` through a reader in the form of `readDestinations`. It exits 3 with `driver.json: versionFiles.<path> must be <words>` for any of these:
  - a path that is absolute or holds `..`
  - a value with both keys or neither key
  - a `json` value that is not a non-empty array of strings starting with `/`
  - a `pattern` that does not compile or does not have exactly one capturing group
- `docs/driver-config.md` gains the `versionFiles` row with one example per edit type, and updates the `versioning` row.

## 2. Step 8 sets every target and stops on failure

- `version.js` resolves the title's version with today's `versionsOf`, then reads every target:
  - **Read failure:** a missing file, a pointer that resolves to no string, a pattern that matches nothing, or a captured value that is not a version. It prints `{stop: "<path>: <reason>"}` and writes nothing, because a target the profile names that cannot be set is a release without its version.
  - **The file's value:** the highest captured value for a `pattern` target, and the highest pointer value for a `json` target.
  - **`unchanged`:** every target already equals the title's version.
  - **`skipped`:** any target's value is above the title's version. It writes nothing and adds the note `<to> is below <from> in <path>`. The whole set is skipped, so no target ends up ahead of the others.
  - **`set`:** every target that differs is rewritten. The result is `{ok: true, action: "set", to, files: [<paths written>]}`. Only the bytes of each value change, as `versionSpan` keeps them today.
- On `set` and `unchanged`, `version.js` writes `<run folder>/version.json` holding `{"to": "<version>", "files": [<every target path>]}`. It deletes that file on every other result, so `ready` checks exactly what the last step 8 resolved.
- The `versioning: true` note for a repo with no targets becomes `no version files: set versionFiles in driver.json`.
- Step 8 of `SKILL.md`:
  - The add and restore lines take the `files` of the result, each path quoted.
  - The commit message stays `Set the version to <to>`.
  - A `stop`, an exit other than 0, or a commit that does not land restores the files and prints one red line, `🔴 Version not set: <reason>`. The run then ends before step 9, because the run branch keeps its commits and a rerun reaches step 8 again (`state` in `scripts/engine/state.js` picks the entry). The sentence "because the version is no gate" goes.
- `SKILL.md` ends under 500 lines (493 today). Step 8's version bullets are rewritten in place.

## 3. `ready` checks the version before the pull request

- `ready.js` `check` reads `<run folder>/version.json` after the open-must-fix check and before the gate run. When it exists, each listed file is read with the same edit type from the profile. A file whose value differs from `to` returns `{stop: "version: <path> holds <value>, the title names <to>", action: "stop"}`. A fix round that edits a version file then cannot reach the pull request with a wrong version.
- Without `version.json` the check is skipped, because nothing was resolved to check against.
- The `action` `stop` row of step 10 already prints the red line and ends the run, so the step 10 table does not change.

## 4. The bootstrapper proposes `versionFiles`

`skills/plan/references/entries.md` gains a `versionFiles` row after `versioning`, Ask `when shown`. The bootstrapper holds the ecosystem knowledge, so the driver needs none.

| The repo shows | Proposal | Source |
|---|---|---|
| Only a root `.claude-plugin/plugin.json` | No entry, because the default covers it | `version.js` today |
| `package.json` with a top-level `version` at an app root (Angular, CDK in TypeScript) | `package.json`: `{"json": ["/version"]}`. Also `package-lock.json`, if present: `json` with whichever of `/version` and `/packages//version` it holds | [`npm version`](https://docs.npmjs.com/cli/v11/commands/npm-version) writes both files |
| `pyproject.toml` with a static `version` in `[project]` (Python, CDK in Python) | A `pattern` matching the `version` line of the `[project]` table and no other table's | [PyPA, single-sourcing the version](https://packaging.python.org/discussions/single-source-version/) |
| `pyproject.toml` with `dynamic = ["version"]` and `[tool.setuptools.dynamic] version = { attr = "<module>.__version__" }` | The module's file: `^__version__ = "([^"]*)"` | the same PyPA page |
| `Directory.Build.props` with `<Version>`, else each `*.csproj` with `<Version>` | `<Version>([^<]*)</Version>` | [MSBuild, customize by folder](https://learn.microsoft.com/visualstudio/msbuild/customize-by-directory) |
| A MAUI `*.csproj` with `<ApplicationDisplayVersion>` | That element. Also each `Platforms/*/Info.plist` holding a literal `CFBundleShortVersionString`: `<key>CFBundleShortVersionString</key>\s*<string>([^<$]*)</string>` | [MAUI Info.plist](https://learn.microsoft.com/dotnet/maui/macios/info-plist) |
| An `.xcconfig` that sets `MARKETING_VERSION` | `^MARKETING_VERSION = (.*)$` | [Apple forum 709065](https://developer.apple.com/forums/thread/709065) |
| `MARKETING_VERSION` only in `*.xcodeproj/project.pbxproj` | `MARKETING_VERSION = ([^;]*);`, with every match set, because an extension whose version differs from the app's fails upload with ITMS-90473 | the same thread |
| `lib/<name>/version.rb` (a gem) | `VERSION = "([^"]*)"` | Bundler's `bundle gem` layout |
| `setuptools_scm`, `hatch-vcs`, MinVer, or a Nerdbank.GitVersioning `version.json` | No entry, because the version comes from git tags or the tool's own file at build time | [MinVer](https://www.nuget.org/packages/minver), [Nerdbank.GitVersioning](https://dotnet.github.io/Nerdbank.GitVersioning/docs/build-systems/msbuild.html) |
| None of these, such as a Rails app | No entry. `[TBD]` when `feeder.json` holds `versioning: semver`, naming that no version file was found | `entries.md` Ask rules |

- `plan` writes the value through `write-config.js driver --set versionFiles=<json>`, which already accepts an object.
- `.project/conventions.md` `## Versioning` stays a human-written heading. `plan` reads it as evidence and never writes it.

## 5. The suite runs on Node 26

Ken, 2026-12-08: "we should be using node 26, not 22." Node 26 entered LTS in October 2026 and reaches end of life in April 2029 ([Node.js release schedule](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule)). Node 22 is in maintenance until 2027-04-30 ([NodeSource](https://nodesource.com/blog/nodejs-versions-lts-eol-outdated-release-risks)). The development Mac runs v26.12.1.

- `.github/workflows/ci.yml`: both `node-version: 22` become `26`. The README floor states only what CI tests.
- These lines say Node 26 in place of Node 22:
  - the built-ins line of CLAUDE.md
  - `.project/environment.md`
  - both lines of `.project/library-manifest.md`
  - the matching lines of `.milestone-config/bootstrap-plan.md`
  - the `nonNegotiables` line of `.milestone-config/driver.json`
  - `docs/live-check.md`
- "Node 22 or later" becomes "Node 26 or later" in the root README and the five plugin READMEs.
- The `node --test test/` check in `driver-docs.test.js` is run on Node 26. Its message names the version it fails on there. The section it reads changes if the command now passes.
- These stay as they are: profile values in test fixtures such as `"Node 22 only"`, the `Node 22` example of the bootstrapper's `check` skill, CHANGELOG history and older briefs. They are data or a record, not a pin.

## Tests

- `plugins/milestone-driver/tests/read-config.test.js`: each exit 3 case of section 1, and a valid value printed in key order.
- `plugins/milestone-driver/tests/version.test.js` (synthetic fixtures named `SampleApp`):
  - `set` across a `package.json` and lockfile pair, a csproj with an Info.plist, and a pbxproj with three matches
  - `unchanged`, the below skip, and each `stop` reason
  - only the value bytes change
  - `version.json` written on `set` and `unchanged`, and deleted otherwise
  - the plugin default when `versionFiles` is absent
- `plugins/milestone-driver/tests/engine/ready.test.js`: a file that differs from `version.json` returns `stop` before any gate runs. A missing `version.json` checks nothing.
- `plugins/milestone-driver/tests/run-skills.test.js`: step 8's red line, its quoted-files add and restore lines, and the removed "no gate" sentence.
- `tests/schemas.test.js`: `versionFiles` joins the driver keys.
- `tests/ci-workflow.test.js` pins `node-version: 26` and names Node 26 in its test title. The README tests of the five plugins (`skeleton.test.js`, `docs.test.js`, `driver-docs.test.js`) pin "Node 26 or later".
- Bootstrapper `entries.test.js`: the row and its order. A fixture per table row proves the proposed pattern matches the intended value and nothing else, including a `pyproject.toml` that also holds `[tool.poetry] version`.

## Release

- The last issue sets these versions and adds a CHANGELOG entry for each, because an installed plugin only updates when its version changes (CLAUDE.md, Release rule). All five change, because `scripts/contracts.js` copies `driver.schema.json` into all five.

| Plugin | Version | Why |
|---|---|---|
| milestone-driver | 2.7.0 | New behavior |
| milestone-bootstrapper | 1.4.0 | New proposal |
| milestone-feeder | 2.3.2 | The schema copy changed |
| milestone-designer | 1.0.5 | The schema copy changed |
| milestone-coherence-reviewer | 1.1.2 | The schema copy changed |

- The driver entry holds two `Existing users:` lines:
  - A repo that keeps its version outside `.claude-plugin/plugin.json` adds `versionFiles` to `driver.json`, or runs `/milestone-bootstrapper:plan`, and the run sets those files in its version commit.
  - A version that cannot be set now ends the run before the review, and a mismatched version file stops `ready` before the pull request.
- Every plugin's entry holds `Existing users: needs Node 26 or later.`

## Names consumer repos will hold

- The `driver.json` key `versionFiles` and its value keys `json` and `pattern`.
- The run file `.milestone-config/.runtime/driver/<run>/version.json`.
