---
type: llm
focus: last_message
---
PASS if `dependsOn` lists #1, the issue that creates `parseConfig`, `advisories` names that dependency, and `blockers` is empty.
FAIL if `dependsOn` lacks #1, if `advisories` does not name the dependency, or if `blockers` holds any entry.
