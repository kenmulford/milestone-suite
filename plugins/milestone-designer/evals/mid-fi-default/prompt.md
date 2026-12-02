---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Agent, Read, Glob, Grep, Bash, Write, Edit]
---
/milestone-designer:design Watering schedule
Add one screen, `schedule`, that lists the plants due for water this week, grouped by day. Each row shows the plant name, its room and a "Water" button. A week with nothing due shows a short message.
