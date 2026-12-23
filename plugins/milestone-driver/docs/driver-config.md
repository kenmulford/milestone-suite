# driver.json

The driver reads `.milestone-config/driver.json` in the root of the repo. `/milestone-bootstrapper:plan` and `/milestone-bootstrapper:apply` write it, and you can edit it by hand.

`read-config.js` stops the run with exit 3 and one line when the file is missing, is not JSON, lacks `integrationBranch`, `protectedBranch` or `sourceGlobs`, or holds a key of the wrong type. It ignores a key it does not know, so a file written for an older version still loads.

Every hook of the plugin does nothing in a repo without this file.

## Keys

A default of `none` means the key has no default: leave it out and the feature it controls is off, or the line below says what the driver does instead.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `integrationBranch` | `string` | `none` | Required. The branch that pull requests open into and work merges onto, such as `develop`. The push guard never refuses it. |
| `protectedBranch` | `string` | `none` | Required. The release or default branch, such as `main`. Agents never push to it or open a pull request against it. |
| `protectedBranches` | `string[]` | `[]` | Extra branch names or globs that agents never push to, on top of `protectedBranch` and the default names. `integrationBranch` always passes. |
| `sourceGlobs` | `string[]` | `none` | Required. The paths that count as source. Only the implementer agent edits them, and a range with none of them skips the code review. |
| `uiSurfaceGlobs` | `string[]` | `none` | Paths of UI surfaces. `milestone-designer` reads it. The driver does not: `read-config.js` prints it and no script, workflow or skill of the driver acts on it. |
| `unitTestCmd` | `string` | `none` | The command of the unit gate in `gate.js`. Unset, the gate is `n/a`. It also decides the width of a build when `parallel` is unset. |
| `unitTestRerunCmd` | `string` | `none` | The command that reruns only the failed unit test files, with `{files}` replaced by their paths. `gate.js` runs it after a red unit gate when the fix changed documents alone since the full run, and a rerun tree merges only on green pull request checks. Unset, the full suite runs. |
| `e2eTestCmd` | `string` | `none` | The command of the E2E gate in `gate.js`, run when a folded issue has the label `ui`. Unset, the gate is `n/a`. |
| `e2eEnv` | `object` | `none` | Variables added to the environment of `e2eTestCmd`, such as an endpoint and a device name. |
| `testDestinations` | `object` | `none` | Named places a test runs, such as a simulator or a browser. Each name maps to an entry of `cmd`, the command that runs there the tests listed in the environment variable `MILESTONE_TESTS`, and an optional `env` and `timeoutSeconds` (an integer from 60 to 7200, 1200 when absent). The gate gives its one command that limit once for each issue whose tests it runs, cut only by the time the gate's call has left. A destination with no time left is not started and is a fail. The command also gets `MILESTONE_DESTINATION`, the name. It runs in the checkout under test, with the selectors joined by one space. A name is 1 to 64 letters, digits, spaces, dots, underscores or hyphens, starting and ending with a letter or digit, and a profile holds at most 8. Use a name for nothing else in your issues, because an issue is tied to a destination by its name in its criteria. `read-config.js` refuses a key other than these three. |
| `preflightCmd` | `string` | `none` | The command of the preflight gate in `gate.js`, where a repo puts its validators. Unset, the gate is `n/a`. The value `github-ci`, trimmed, is read as no local preflight gate (the entry is `n/a`), and the pull request's own CI decides. With no checks on the pull request after 90 seconds, `ci.js` merges nothing, leaves the pull request open and prints its own red line, whatever the local gates say. |
| `parallel` | `boolean` | `none` | `true` builds `maxParallelWorkers` issues at once and `false` builds one. Unset builds one when `unitTestCmd` is set, with one printed line naming this key, and 4 when it is not. |
| `maxParallelWorkers` | `integer` | `4` | The width of a build when `parallel` is `true`, from 1 to 8. Any other value gives 4. |
| `domainSkills` | `string[]` | `none` | Skill names that every agent invokes before it reads a file. The main session expands a `<plugin>:*` entry from its own skill list, so agents get exact names. |
| `nonNegotiables` | `string[]` | `none` | Constraints, such as framework versions, that the triage and build prompts carry to every agent. |
| `testsAtEnd` | `boolean` | `false` | `true` means implementers write tests and run none, the driver runs the unit and preflight commands after every 10 folded issues, and every test runs at the milestone end. A test of a `testDestinations` entry is written and recorded in the build with `--defer` and runs once at the gate, and a bug with an unproven cause still runs its device tests in the build, because only a run settles a cause. |
| `quickIssueGate` | `boolean` | `false` | With the key `true`, `gate.js` does not run `e2eTestCmd`, and the `e2e` gate is `n/a`, when every folded `ui` issue has a destination selector of its own, on any run branch. The destination tests then prove each `ui` issue. A `ui` issue with no selector keeps `e2e`, a run with no `ui` issue skips `e2e` as before, and the key is `false` when absent. The key assumes the consumer runs its full suite after the merge, as a CI job on the integration branch, because a selective gate with no full run after it lets a break in a flow no issue touched go unseen. |
| `versioning` | `boolean` | `none` | Whether a run sets the version in the files of `versionFiles` from the bump the milestone title names, applied to the version on the integration branch. `false` never sets it, absent sets it when the title names one version, and `true` also prints a notice when it does not. A milestone that ships in two runs is bumped once, because a later run that finds on the integration branch the version an earlier run of the milestone recorded keeps that version. |
| `versionFiles` | `object` | `none` | The files that hold the version of the project, which a run sets from the bump of the milestone title applied to the highest version these files hold on `origin/<integrationBranch>`, a file that is absent there holding none. Each key is a repo-relative path holding exactly one of `json`, an array of JSON Pointers ([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901)), or `pattern`, a JavaScript regular expression source with exactly one capturing group, compiled with the flags `gm`, whose every match's group is the version. A pointer is used because the version inside package-lock.json sits under the empty key `""` (`/packages//version`), which a dotted path cannot name. An example of each edit type is `{"package-lock.json": {"json": ["/version", "/packages//version"]}}` and `{"Config/Shared.xcconfig": {"pattern": "^MARKETING_VERSION = ([0-9][^\\s/;]*)"}}`. The default targets are `{".claude-plugin/plugin.json": {"json": ["/version"]}}`, so a repo with a root `.claude-plugin/plugin.json` and no `versionFiles` value keeps its behavior, and a repo without that file has none. A non-empty `versionFiles` value replaces the default entirely, an empty object is the same as absent, and `versioning` `false` sets nothing whatever `versionFiles` holds. `read-config.js` stops the run with exit 3 for a path that is absolute or holds `..`, a value with both `json` and `pattern` or neither, a `json` value that is not a non-empty array of strings starting with `/`, and a `pattern` that does not compile with the flags `gm` or does not have exactly one capturing group. |
| `permissionRules` | `string` | `none` | Only `declined`. It records that you refused the permission rules the bootstrapper proposes, so `state --start` stops checking for them. |
| `protectedBranchProtection` | `string` | `none` | The answer recorded for the protected branch: `floor`, `none` or `external`. The bootstrapper reads it and the driver does not. |
| `integrationBranchProtection` | `string` | `none` | The answer recorded for the integration branch: `floor`, `none` or `external`. The bootstrapper reads it and the driver does not. |
| `stack` | `string` | `none` | The detected stack, one of `node \| python \| dotnet \| maui \| rust \| plugin \| none`. The bootstrapper reads it for the setup step of the CI workflow and the driver does not. |
| `stackVersionFile` | `string` | `none` | The path of the version file of the stack, such as `.nvmrc`. The bootstrapper reads it and the driver does not. |
| `integrations.trello.boardId` | `string` | `none` | The Trello board. Set, the start of a build and the close-out read the Trello reference, which moves the card of the milestone at the start and ticks, moves and comments on it at the close-out. Unset, nothing about Trello is read or printed. The official Trello MCP server `https://mcp.trello.com/v1` is the only Trello server the driver supports. |
| `integrations.trello.lists.inProgress` | `string` | `In Progress` | The list that the card moves to when a build starts. It is matched case-sensitively and never created. |
| `integrations.trello.lists.inReview` | `string` | `In Review` | The list that the card moves to once every issue is closed. It is matched case-sensitively and never created. |
| `integrations.trello.lists.queue` | `string` | `Queue` | The queue list of the Trello board. `milestone-feeder` reads it and never creates the list. The driver does not read it. |
| `integrations.trello.labels` | `string[]` | `none` | The names of the labels that every card of this project carries. They are matched case-sensitively and never created. The start move and the close-out skip a card that lacks a mark, which its owner marks on the board. |

## Retired keys

An existing `driver.json` that holds one of these keys keeps working, because the driver ignores it. Delete it at your leisure.

| Key | Reason |
| --- | --- |
| `integrationProtection` | 2.7. `plan` proposes its value for `integrationBranchProtection` |
| `integrationGranularity` | no reader |
| `visualCapture` | no reader |
| `ciWorkflow` | no reader |
| `projectDocs` | no reader |
| `standingDocs` | no reader |
| `implementerAgent` | no reader |
| `triageAgent` | no reader |
| `designReviewAgent` | no reader |
| `blockerResolverAgent` | no reader |
| `coherenceReviewAgent` | no reader |
| `integrations.trello.customField.name` | no reader |
| `integrations.trello.customField.value` | no reader |
