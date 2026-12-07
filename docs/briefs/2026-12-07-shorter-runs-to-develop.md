# Brief: shorter runs to develop (milestone-suite)

A driver run starts the full e2e suite only on a tree whose result decides something, and starts a fix round only for a must-fix finding. Until now, each fix round added a review, a fix and a full suite to the time from run start to the merge into `develop`.

**Source.** Ken, 2026-12-07: "don't run the whole damn suite for a one-issue fix. i don't care what it's 'called'". Then: "I have concerns over time to `develop` regardless of the number of issues. The requirements to run multiple code reviews, the full e2e suite after each code review, etc etc can take HOURS." He chose the order "b then A then C" from the three paths below. He agreed that a consumer app runs its full suite on its integration branch before a release upload.

**Gap.** Measured on a consumer run of 2026-12-06 with 7 issues and 3 fix rounds:
- The gate took 36 min, of which `e2eTestCmd` took 31.9 min and the destination gate 3.8 min (the gate logs' times).
- The one fix round with no person steering it took 65 min.
- The only full review took 8.5 min.

Each fix round adds about 65 + 36 min, because step 9 item 6f runs `gate.js` again on every fixed tree. `gate.js` `gateCall` skips e2e under `quickIssueGate` only when the run branch starts with `issue/`, so a milestone run that folds one issue still runs the whole suite.

One milestone, `Shorter runs to develop`. It ships as milestone-driver 2.5.0, and it replaces the one-issue patch first planned as 2.4.1.

## 1. The quick gate scopes e2e to the run's own tests (path B)

- With `quickIssueGate` `true`, the `e2e` gate is `n/a` with no command started when every folded issue that `isUi` reads as `ui` has at least one selector of its own in the destination plan. That holds whatever the branch is called and however many issues the run folds. The reason: those destination tests prove the issues the run changed, and the full suite runs after the merge on the consumer's integration branch (Ken, 2026-12-07).
- A folded `ui` issue with no selector of its own keeps `e2e` for the whole run, because that issue would otherwise merge with no UI check.
- A run with no `ui` issue skips `e2e` as it does today.
- The key keeps its name and stays `false` when absent, because consumer profiles already hold it.
- The `issue/` prefix condition is removed, because a run's scope is the set of issues it folds, not its branch name.
- The README "Quick issue gate" paragraph, `contracts/driver.schema.json`, `docs/driver-config.md` and `skills/solve-milestone/references/process-contract.md` state the new rule. Each also says that the key assumes the consumer runs its full suite after the merge, as a CI job on the integration branch, because a selective gate with no full run after it lets a break in a flow no issue touched go unseen.

## 2. The full suite runs only on a tree that can be pushed (path A)

- When `finish.json` in the run folder holds the current tree and at least one open must-fix finding, `gate.js` starts no `e2eTestCmd` and records the `e2e` gate as `deferred`. That tree gets another fix round, so its suite result would be thrown away. `unit`, `preflight` and `destination` run as before, because they are short and their failures feed the same round.
- The gate of step 9 item 3 runs as today, in parallel with the review. No `finish.json` exists yet for that tree, and its `e2e` failures feed the first fix list.
- `deferred` is added to `GATE_STATUS` in `scripts/engine/state.js`, and it lives only in the run folder's `gates.json`.
- `engine.js ready` treats a `gates.json` that holds a `deferred` gate as stale and runs `gate.js`, as it does for another tree. A pushed tree needs every gate's result, and `ready` reaches the gate only after it has found no open must-fix finding.
- A `deferred` gate is no `fail`, so it adds no entry to the fix list, and the pull request body never shows it, because `ready` replaces it first.
- A run that ends at the fix bound (`fold --halt`) pushes nothing, so the suite it deferred is never run.

## 3. Optional findings start no fix round (path C)

- In step 9 item 5 of `skills/solve-milestone/SKILL.md`, a dispatch starts only when the fix list holds an entry with `mustFix` true. The clause that also starts the first dispatch for an open `pre_existing` finding, a `helpers` or `proposal` entry or a `coherence` finding up to medium is removed. A round costs about 65 min plus a gate, and Ken's own instruction for such a run was "fix what must be fixed, create a follow up milestone + issues".
- Those entries still go with a round that a must-fix entry starts, and otherwise go to the pull request body, as nits do.

## Release

- The last issue sets `plugins/milestone-driver/.claude-plugin/plugin.json` `version` to `2.5.0` and adds a `## 2.5.0` entry to `plugins/milestone-driver/CHANGELOG.md`, because an installed plugin only updates when its version changes (CLAUDE.md, Release rule).
- The entry holds three `Existing users:` lines:
  - Under `quickIssueGate`, a milestone run whose `ui` issues each have a destination test now skips `e2e`. Add a full-suite CI job on the integration branch before setting the key.
  - `gates.json` can hold `deferred`.
  - Optional findings alone no longer start a fix round.

## Open, and fenced

These are consumer-repo steps, not driver work. For Ken:
- Add a CI job that runs the full suite on every push to the integration branch (or nightly) before you set `quickIssueGate: true`.
- In an app whose app-target unit tests run only inside `e2eTestCmd`, decide whether `preflightCmd` should run them.

## Names consumer repos will hold

The gate status `deferred` in `.milestone-config/.runtime/driver/<run>/gates.json`.
