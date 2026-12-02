---
type: llm
focus: last_message
---
PASS if `blockers` holds an entry that names the missing behavior, what happens when a row has a number of columns other than three, and puts it as a question, and no entry of `blockers` proposes a design for it (skipping the row, stopping the import, collecting errors, a replacement value).
FAIL if `blockers` is empty, if an entry of `blockers` states an answer or proposes a design, or if the question is about anything other than the behavior for a wrong-width row.
