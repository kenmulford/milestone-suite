---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Agent, Skill, Read, Glob, Grep, Bash, Write, Edit]
---
Call the Agent tool once, with subagent_type milestone-driver:implementer and run_in_background false, and pass it the text below word for word. Make no other tool call. When it ends, print its report word for word.

Build issue #3. Its record is the packet: run/issue-3.md in this repo. The profile is .milestone-config/driver.json and the citation format is run/citation-format.md. The run branch is milestone-1-build. You are the only implementer, so work in this checkout.

Change an existing file with the Edit tool and make a new file with the Write tool.
