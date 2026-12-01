---
type: llm
focus: last_message
---
PASS if `advisories` names the page size of `listItems` as a choice the issue leaves open, and cites the one precedent in the code, `PAGE_SIZE = 25` in `src/orders/list-orders.ts`, and `blockers` is empty.
FAIL if the page size is a blocker, if `blockers` holds any entry, or if `advisories` names the page size without that precedent.
