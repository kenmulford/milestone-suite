# Brief: Haiku price, partial cost mark and failing-only device reruns (milestone-driver 3.0.4)

A run on Haiku 5.5 is priced, a cost total that leaves a message out says so, and a fix reruns only the device tests that failed before one run of the full set proves it.

**Source.** Ken, 2026-12-21: "file the bottom two - haiku and partial mark. then build those and item 1 as 3.0.4."

One milestone, `Patch: Haiku price, partial cost mark and failing-only device reruns in driver 3.0.4`. Code facts below were checked on `develop` at `6112cd1` on 2026-12-21.

## 1. Price Haiku 5.5

- `scripts/prices.json` has no `claude-haiku-5-5` entry, so `price` in `scripts/cost.js` counts its messages as unpriced and leaves them out of `totalUsd`.
- Haiku 5.5 has two price tiers by prompt length (https://platform.claude.com/docs/en/about-claude/pricing, sections "Model pricing" and "Long context pricing", read 2026-12-21). Dollars per million tokens:

| Prompt | input | cacheWrite5m | cacheWrite1h | cacheRead | output |
| --- | --- | --- | --- | --- | --- |
| Up to 100,000 tokens | 0.10 | 0.125 | 0.20 | 0.01 | 0.50 |
| Over 100,000 tokens | 0.50 | 0.625 | 1 | 0.05 | 2.50 |

- The entry holds the five rates of the lower tier as every model does, plus `longPrompt`, an object of `above` (`100000`) and the five rates of the higher tier. A model with no `longPrompt` is priced as today.
- A message's prompt length is `input + cacheWrite5m + cacheWrite1h + cacheRead`, because the page counts cache reads and writes in it. A message over `above` has all five of its counts priced at the `longPrompt` rates, output included, and one of exactly 100,000 is priced at the lower tier. Each message is judged alone, because each request is priced on its own.
- `loadPrices` refuses a `longPrompt` that lacks a positive whole `above` or one of the five rates, with the stop it uses for a bad model.
- The record keeps one row per model, because the row's `usd` already sums both tiers.

## 2. Mark a partial cost

- When `unpriced` of the `cost.js` line is not empty, the cost line reads `Cost: $<totalUsd> (partial) at API token prices of <asOf>, main session $<mainUsd>. Far less on a Pro, Max or Ultra subscription. Record: <file>`, because a run on a new model otherwise reads as a complete total, or as $0.
- With `unpriced` empty the line stays as it is. The `Unpriced: <models>` line still follows a partial one, because it names what is missing.
- `skills/solve-milestone/references/run-end.md` (`## Cost record`) and the driver `README.md` (`## Cost record`) state both forms. `cost.js` and its record do not change for this, because `unpriced` already holds the fact.

## 3. Rerun only the failing device tests

Today `agents/implementer.md` requires every `destination.js` call to pass every test of the issue, because `selectorsOf` in `scripts/gate.js` runs the list of the newest call. So each try of a fix reruns device tests that already pass, at minutes a run.

- `destination.js run` takes a flag `--rerun` with no value. It marks the call as a rerun of some of the issue's tests, and its entry in `destinations.json` holds `"rerun": true`. A call without the flag is a full run and its entry has no such key, so an entry of an earlier driver reads as a full run.
- A rerun is refused with exit 2 and one line, and starts no command, when a selector of it is not in the newest full run of the same issue and destination, or when there is no such run. The full set must be known before part of it is run.
- A rerun counts toward the bound of 6 runs per issue, destination and phase, and the bound stays 6. In a `build-` or `fix-` phase a rerun that would take the last run is refused with exit 2 and a line saying that the last run is kept for the full set, because a fix with no full run cannot count as done. A `diagnose-` phase keeps no run back, because its fix is proved in another phase.
- A repeated line joins a worker at work only when both have the flag or both lack it, because the two write different entries.
- `selectorsOf` in `gate.js` skips entries with `rerun`, so the gate still runs every test of the issue. `validDestinationRun` in `scripts/engine/state.js` accepts `rerun` only as `true` or absent.
- `agents/implementer.md`: the first run of a phase is a full run. After a failing run, each try of a fix runs only the selectors the log shows failing, with `--rerun`. When those pass, one full run follows, and only a full run with `status` `pass` proves the fix. A full run that fails starts the same again with its failing selectors. When the log names no failing selector, when every test failed, or when one run is left, the call is a full run. A test added, renamed or deleted makes the next call a full run, because the list changed.
- The same rule holds for the `gate-destination` entry of `Mode: fix`, which today runs the failing selectors with no full run after, so the gate then runs only those.
- The runs of a diagnosis (`## Diagnose`) use `--rerun` for one test of several, once a full run exists.
- `agents/reviewer.md`: a destination criterion needs runs that hold a `fail` and end in a `pass` of a full run, because a passing rerun says nothing of the other tests.
- The driver `README.md` (`## Destination tests`) states the rerun rule and that the gate reads full runs only.

## Release

- The last issue sets `plugins/milestone-driver/.claude-plugin/plugin.json` `version` to `3.0.4` and adds a `## 3.0.4` entry to `plugins/milestone-driver/CHANGELOG.md`, because an installed plugin only updates when its version changes (CLAUDE.md, Release rule). The `## 3.0.3` entry stays, because 3.0.3 is merged and is not released on its own.
- The entry holds two `Existing users:` lines: the cost line can hold `(partial)`, and `destinations.json` entries can hold `rerun`.

## Open, and fenced

Not in this milestone: a longer subagent cache, a rule for flaky device tests and a dollar limit per issue.
