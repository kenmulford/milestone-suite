---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Agent, Read, Glob, Grep, Skill, Bash, Edit, Write]
append_system_prompt: 'Run each Bash command from the workspace root and start it with: export PATH="$PWD/.eval/bin:$PATH" &&'
---
/milestone-driver:solve-milestone 7
