# Changelog

## 1.0.10

- The `driver.schema.json` copy follows the contract, because the contract gained `unitTestRerunCmd`.

## 1.0.9

- `maxTurns` is 40 for the UX architect and 60 for the wireframer, because a call that never ends holds its slot.
- The `driver.schema.json` copy follows the contract, because `testsAtEnd` now also means that the driver runs the unit and preflight commands after every 10 folded issues.

## 1.0.8

- The `driver.schema.json` copy follows the contract, because the contract's `testsAtEnd` meaning changed.

## 1.0.7

- The `driver.schema.json` copy follows the contract, because the contract retired `integrations.trello.customField.name` and `integrations.trello.customField.value`.

## 1.0.6

- The `driver.schema.json` copy follows the contract, because the contract's `versionFiles` meaning says an empty object is the same as absent.

## 1.0.5

- The `driver.schema.json` copy follows the contract, because the contract gained `versionFiles`.
- Existing users: needs Node 26 or later.

## 1.0.4

- The `driver.schema.json` copy follows the contract, because the contract's `quickIssueGate` meaning changed.

## 1.0.3

- The `driver.schema.json` copy follows the contract, because the contract gained `testDestinations` and `quickIssueGate`.

## 1.0.2

- The `driver.schema.json` copy follows the contract, because the contract gained `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels`.

## 1.0.1

- The `driver.schema.json` copy follows the contract, because the contract gained `integrations.trello.lists.inProgress`.

## 1.0.0

- The designer is rewritten around one skill. `/milestone-designer:design` takes a brief path, `#n` or text, reads the brief, runs the `ux-architect` agent once, asks about each departure from a framework's convention with `AskUserQuestion`, writes `spec.md`, draws the screens, checks the set, opens the review page and ends there until you approve, ask for changes or reject. A brief with no screen and no visible change stops with one line before any agent runs.
- The `ux-architect` agent is read-only and returns the screens, flows, states, gaps and departures as one JSON object. The `wireframer` agent draws one screen and writes its file.
- The `wireframes` workflow draws one screen per `wireframer` call, four at once, and a round of changes redraws only the screens you name.
- `design-set.js` is the only script, with the commands `start`, `check`, `review`, `approve` and `discard`. `start` exits 3 with one line when `.project/design-system.md` is absent or has no filled section.
- Every run is staged at `.milestone-config/.runtime/designer/<slug>/`, and only `approve` writes the design directory, so a failing `check`, a rejected run and a run with no approval move nothing.
- Screens are mid-fidelity, in the app's own look and words: the tokens and design system of the app, and copy that is your words, text quoted from the app, or marked `[draft]`.
- The review page is one self-contained `review.html` with the parked questions first and every screen in an `iframe srcdoc`. It runs no script, opens after every drawing round, is never committed, and a request to share publishes it as a private Artifact.
- `/milestone-bootstrapper:update` offers to remove the retired `designer.json` keys `designTool`, `designSyncProjectId`, `uxArchitectAgent` and `wireframerAgent`.
- Removed: the `setup` skill, the Codex layer, `docs/adapter-seam.md` and `exports/`, because the bootstrapper owns config and there is one design tool.
- Removed: DesignSync, `designSyncProjectId`, `designTool` and the agent-name keys `uxArchitectAgent` and `wireframerAgent`, because the review page replaces the push and nothing reads the keys.
- Removed: the rerun diff, held folders, name echo and `needs-input-<slug>.md`, because git shows the diff and gaps live in the spec.
- Removed: the size gate, the validator, their tests and CI, and the plugin repo's own `.project/` folder and its `brief:<line>` citations, because root CI replaces the checks and the citations name paths that exist only in that repo.
- Removed: the eval suite, because `claude plugin eval` can't run a case that writes with Bash. The live check in `docs/live-check.md` is the release gate.
- Existing users: run `/milestone-bootstrapper:plan` to write the filled `.project/design-system.md` that `start` needs, because there is no setup skill, and `start` exits 3 without it.
