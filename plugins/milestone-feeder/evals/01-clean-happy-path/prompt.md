---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Read, Grep, Glob, Write, Bash]
---
Plan this brief, then print the plan file in full.

# Brief: CSV export for the Reports page

Milestone: Reports CSV export v0.1.0

Add user-facing CSV export to the existing Reports page.

In scope:
- A backend export endpoint that streams the current report's rows as CSV.
- A "Download CSV" action on the Reports page that calls the endpoint and saves the file.
- A per-user rate limit on the export endpoint (exports are expensive).

Out of scope:
- New report types or columns.
- Scheduled or emailed exports.
