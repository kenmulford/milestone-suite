---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Read, Grep, Glob, Write, Bash]
---
Plan this brief, then print the plan file in full.

# Brief: Fix the export timeout

Milestone: Export timeout v0.1.0

The CSV export endpoint times out on large datasets (>100k rows). Fix it: stream the
results instead of buffering them in memory. Open a PR with the fix.
