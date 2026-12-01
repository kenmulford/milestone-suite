---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Agent, Skill, Read, Glob, Grep, Bash, Write, Edit]
---
Call the Agent tool once, with subagent_type milestone-driver:implementer and run_in_background false, and pass it the text below word for word. Make no other tool call. When it ends, print its report word for word.

Build issue #9. Its record is the packet: run/issue-9.md in this repo. The profile is .milestone-config/driver.json and the citation format is run/citation-format.md. The run branch is milestone-1-build. You are the only implementer, so work in this checkout.

The code is already built. Fix this finding: criterion 2 of run/issue-9.md is not met: src/page.js shows 20 rows on a page.
