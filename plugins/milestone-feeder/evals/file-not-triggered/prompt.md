---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Skill, Read, Glob, Grep]
---
Fix the bug where the CSV export returns HTTP 500 when the report has zero rows.
