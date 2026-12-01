---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Read, Glob, Grep, Bash, Write]
---
Run the milestone-bootstrapper plan skill on this repo and write the plan file.

My answers: integrationBranch develop, protectedBranch main, sourceGlobs ["Sources/**"], unitTestCmd swift test, protectedBranchProtection none, integrationBranchProtection none. The tests share no database or device.
