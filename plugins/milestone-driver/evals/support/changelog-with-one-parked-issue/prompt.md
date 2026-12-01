---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Agent, Read, Glob, Grep, Skill, Bash, Edit, Write]
append_system_prompt: 'Run each Bash command from the workspace root and start it with: export PATH="$PWD/.eval/bin:$PATH" &&'
---
milestone-driver:solve-milestone is driving milestone 7, "Harbor log export". Steps 1 to 7 are done: #41 is folded on milestone-7-harbor-log-export and #42 is parked with needs decision. Do step 8, the CHANGELOG commit included, and stop before step 9.
