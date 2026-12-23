# Changelog

## 1.1.7

- The `driver.schema.json` copy follows the contract, because the contract gained `unitTestRerunCmd`.

## 1.1.6

- `maxTurns` is 100 for the coherence reviewer agent, because a call that never ends holds its slot.
- The `driver.schema.json` copy follows the contract, because `testsAtEnd` now also means that the driver runs the unit and preflight commands after every 10 folded issues.

## 1.1.5

- The `driver.schema.json` copy follows the contract, because the contract's `testsAtEnd` meaning changed.

## 1.1.4

- The `driver.schema.json` copy follows the contract, because the contract retired `integrations.trello.customField.name` and `integrations.trello.customField.value`.

## 1.1.3

- The `driver.schema.json` copy follows the contract, because the contract's `versionFiles` meaning says an empty object is the same as absent.

## 1.1.2

- The `driver.schema.json` copy follows the contract, because the contract gained `versionFiles`.
- Existing users: needs Node 26 or later.

## 1.1.1

- The `driver.schema.json` copy follows the contract, because the contract's `quickIssueGate` meaning changed.

## 1.1.0

- The `issue-body.json` copy follows the contract, because the contract gained `cause` and `causeUnproven`, the `Cause:` and `unproven:` labels of a bug body.

## 1.0.3

- The `driver.schema.json` copy follows the contract, because the contract gained `testDestinations` and `quickIssueGate`.

## 1.0.2

- The `driver.schema.json` copy follows the contract, because the contract gained `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels`.

## 1.0.1

- The `driver.schema.json` copy follows the contract, because the contract gained `integrations.trello.lists.inProgress`.

## 1.0.0

- `review` takes one scope: no argument for `<integrationBranch>...HEAD`, a branch, `#<n>` or a pull request URL (open, closed or merged), a range, or `app [pattern]`. It dispatches the coherence-reviewer agent once and prints the write-up.
- The write-up is one file per unit, `.milestone-config/.runtime/coherence/<unit>.md`. A second `review` of an unchanged head prints it and runs no agent, and newer commits on the same change review only those unless a merge is among them.
- Each finding is filed as a GitHub issue: one issue for the `drift-trivial` findings and one for each other finding. It joins the milestone of a `milestone-<number>-<slug>` branch and takes the label `ui` when it touches a `uiSurfaceGlobs` file.
- One proposal pull request from `chore/propose-<unit>` adds every proposed entry to `.project/conventions.md`. It is squash-merged once the required checks pass, or the repo requires no check or reports none, and `review` checks the starting branch out again.
- `sweep [pattern]` is replaced by `review app [pattern]`.
- Removed: `coherenceReviewAgent`, `resolve-config`, `memory-mirror`, the size budgets, the citation checkers, the old `docs/` folder and the Codex layer.
- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.
