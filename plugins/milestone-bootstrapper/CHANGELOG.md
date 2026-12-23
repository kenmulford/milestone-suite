# Changelog

## 1.4.5

- The `driver.schema.json` copy follows the contract, because the contract gained `unitTestRerunCmd`.
- The bootstrap plan keeps an existing `unitTestRerunCmd` and never proposes one, because the command depends on the repo's test runner.

## 1.4.4

- The `driver.schema.json` copy follows the contract, because `testsAtEnd` now also means that the driver runs the unit and preflight commands after every 10 folded issues.

## 1.4.3

- The `driver.schema.json` copy follows the contract, because the contract's `testsAtEnd` meaning changed.

## 1.4.2

- The `driver.schema.json` copy follows the contract, because the contract retired `integrations.trello.customField.name` and `integrations.trello.customField.value`, and `update` asks one yes for each key before it removes it from `driver.json`.

## 1.4.1

- The gem pattern of the `versionFiles` row of `entries.md` is `^\s*VERSION = "([^"]*)"`, because the unanchored pattern also matched `RUBY_VERSION`.
- The xcconfig pattern of the `versionFiles` row is `^MARKETING_VERSION = ([0-9][^\s/;]*)`, because `(.*)$` captured a trailing comment and spaces with the version.
- The pbxproj pattern of the `versionFiles` row is `MARKETING_VERSION = "?([0-9][^";\s]*)"?;`, because the old capture kept the quotes of a quoted value as part of the version.
- The `driver.schema.json` copy follows the contract, because the contract's `versionFiles` meaning says an empty object is the same as absent.

## 1.4.0

- `plan` proposes `versionFiles` from the repo's stack through the new row of `entries.md` after `versioning` and writes it with `write-config.js`, and a repo whose version comes from git tags or a build tool gets no entry, because the driver sets only the files `driver.json` names.
- Existing users: needs Node 26 or later.

## 1.3.1

- The `driver.schema.json` copy follows the contract, because the contract's `quickIssueGate` meaning changed.

## 1.3.0

- `plan` carries existing values of `testDestinations` and `quickIssueGate`, and `write-config.js` accepts them, because the driver and feeder read the two keys and `update` would otherwise propose them unset.

## 1.2.0

- `plan` carries existing values of `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels`, and `write-config.js` accepts them, because the driver and feeder read the three keys and `update` would otherwise propose them unset.

## 1.1.0

- The `check` skill is new and read-only: it reports drift in `Runtime & frameworks` and `domainSkills` between the repo and the stored values, and writes nothing.
- `apply` creates the `in progress` label, because the driver puts it on an open issue with unmerged work. `plan` carries an existing `versioning` and an existing `integrations.trello.lists.inProgress` value, and `update` no longer proposes them unset, because the driver reads both keys again.
- `entries.md` and `plan-template.md` of `plan` moved to a `references/` folder, `steps.md` of `apply` moved to a `references/` folder and its `templates/` files to an `assets/` folder, and the descriptions of `plan`, `apply` and `update` are in the third person, because the plugin skill layout keeps detail files and assets in those folders and names a skill's use in the third person.

## 1.0.0

- `plan` reads the repo, proposes a value for each setup entry, asks what the repo does not show, the six answers that decide where the driver pushes and what it edits, the shared-database question and the `.worktreeinclude` offer, and writes the one-confirmation plan file `.milestone-config/bootstrap-plan.md`, which starting `apply` confirms.
- `apply` writes that plan in nine steps: docs, configs, labels, branches, CI, protection, CLAUDE.md pointer, permission rules and `.worktreeinclude`. Only the user starts it. It keeps every config key the plan does not name and changes no filled doc block.
- `update` runs the same nine steps, prints the diff first and writes only after a yes. Only the user starts it. It lists live items the plan does not name and deletes none of them.
- Removed: the `check` skill, `detect-stack`, the update state file, the PowerShell twins and the Codex layer.
- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.
- The key `integrationProtection` is replaced by `integrationBranchProtection`, which takes `floor`, `none` or `external`. `update` removes the old key only after a yes.
- The labels `in progress` and `logic` are no longer created. A label that exists is left in place.
- Existing users: run `/milestone-bootstrapper:plan` again. It moves an old `.milestone-bootstrapper/plan-*.md` to `.milestone-config/bootstrap-plan.md` when there is exactly one and no new plan file exists, and it proposes `integrationBranchProtection` from `integrationProtection`.
