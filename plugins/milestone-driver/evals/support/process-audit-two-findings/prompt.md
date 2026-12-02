---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Agent, Read, Glob, Grep, Skill]
---
Audit this repo's process docs with the milestone-driver:process-auditor agent. Give it the repo root and the absolute path of skills/solve-milestone/process-contract.md in the milestone-driver plugin. Report each finding with its file, its quoted line and its row, or say there is none. Change nothing.
