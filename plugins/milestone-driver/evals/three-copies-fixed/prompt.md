---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Agent, Skill, Read, Glob, Grep, Bash, Write, Edit]
---
Call the Agent tool once, with subagent_type milestone-driver:implementer and run_in_background false, and pass it the text below word for word. Make no other tool call. When it ends, print its report word for word.

Build issue #10. Its record is the packet: run/issue-10.md in this repo. The profile is .milestone-config/driver.json and the citation format is run/citation-format.md. The run branch is milestone-1-build. You are the only implementer, so work in this checkout.

Fix this finding: src/orders-csv.js: a value with two quotes has only the first one doubled, so criterion 1 is not met.
