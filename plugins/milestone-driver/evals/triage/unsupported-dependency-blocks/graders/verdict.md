---
type: llm
focus: last_message
---
PASS if `blockers` holds an entry that names the dependency on #9, the retry helper `withRetry`, as resting on something that does not exist: the milestone holds no issue #9 and the code holds no retry helper.
FAIL if `blockers` is empty or does not name #9, or if #9 is accepted as a dependency with no blocker.
