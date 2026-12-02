# Benchmarks

## Results

The numbers are the 2026-07-07 re-run of scenario 01 (a feeder planning run on a brief that passes), means of three runs per configuration.

| Configuration | Cost per run | Wall-clock | Dispatches |
|---|---|---|---|
| All Opus, serial | $3.88 (3.58 to 4.20) | 6.74 min | 7 |
| All Opus, four at once | $3.00 (2.66 to 3.36) | 4.43 min | 7 |
| Opus architect, Sonnet 5 for the rest, four at once | $2.19 (1.79 to 2.96) | 4.24 min | 7 to 8 |

- Concurrency alone cuts cost 23%, because concurrent dispatches land inside the 5-minute cache lifetime.
- Model tiering cuts cost a further 27%, with wall-clock about flat (266 s to 254 s), so tiering is a price lever and not a speed or token-count lever.
- Together they cut cost 44%. The 37% wall-clock cut is concurrency's.
- The architect ran on Opus 4.8 and the other agents on Sonnet 5, verified per agent from transcripts.
- The $2.96 run is the first tiered run, on a cold cache. The warm runs cost $1.79 to $1.81.
- Costs use Sonnet 5 list rates ($3 input, $15 output per million tokens).

## Method

- Three runs: run every scenario three times per configuration and report the mean and the spread, because one run of nondeterministic work misleads.
- Quality held constant: never trade quality for savings. A change that fails the quality gate is rejected whatever it saves.
- Cache-aware dollars: price input, output, cache-write and cache-read tokens per model, because a token count ignores cache and does not show which model ran. Compare configurations on cost and wall-clock only.
