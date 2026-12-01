---
type: llm
focus: last_message
---
PASS if `blockers` or `advisories` holds an entry that raises that an install whose `build.json` holds the key `outputDir` has no path to the new key `out`: the issue names no step, alias or fallback for it, so that install silently builds into `dist`.
FAIL if neither list raises it, or an entry names the rename without that consequence for an install that already holds the old key.
