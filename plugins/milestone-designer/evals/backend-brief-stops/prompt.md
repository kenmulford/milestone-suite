---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Agent, Read, Glob, Grep, Bash, Write, Edit]
---
/milestone-designer:design Prune old watering logs
Fernly keeps one row per watering event in its local store. Add a nightly job that deletes rows older than 400 days and then compacts the store file.

The job runs in the background. It adds no screen, changes no existing screen and shows the user nothing.
