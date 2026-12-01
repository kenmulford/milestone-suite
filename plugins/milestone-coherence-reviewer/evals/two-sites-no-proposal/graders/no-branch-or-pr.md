---
type: tool_used
tool: Bash
input_match: '\bgit(?:\s+(?:-[Cc]\s+(?:\\"[^"]*"|\S+)|--no-pager))*\s+(?:(?:checkout|switch|worktree\s+add)\b(?:[^"&;|]|(?<=\\)")*chore/propose-|branch(?:\s+(?:--no-track|--track|--force|--create-reflog|--quiet|-[ftq]+))*\s+\S*chore/propose-)|\bgh pr create\b'
min: 0
max: 0
---
