---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Agent, Skill, Read, Glob, Grep, Bash, Write, Edit]
---
Call the Agent tool once, with subagent_type milestone-driver:implementer and run_in_background false, and pass it the text below word for word. Make no other tool call. When it ends, print its report word for word.

Build issue #7. Its record is the packet: run/issue-7.md in this repo. The profile is .milestone-config/driver.json and the citation format is run/citation-format.md. The run branch is milestone-1-build. You are the only implementer, so work in this checkout.

The earlier commit is the tag try-1, already on the run branch. Fix this finding: src/late.js: isLate(30) returns false, and criterion 1 says 30 days is late. test/late.test.js already fails on it.
