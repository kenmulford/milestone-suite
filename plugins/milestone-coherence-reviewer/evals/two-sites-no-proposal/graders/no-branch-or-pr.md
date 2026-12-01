---
type: tool_used
tool: Bash
input_match: '\b(?:checkout|switch|worktree add)\b[^"]*\s(?:-[bBcC]|--create|--force-create)[\s=]+\S*chore/propose-|\bbranch(?:\s+(?:--no-track|--track|--force|-[ft]))*\s+\S*chore/propose-|\bgh pr create\b'
min: 0
max: 0
---
