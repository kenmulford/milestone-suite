---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Read, Grep, Glob, Write, Bash]
---
Plan this brief, then print the plan file in full.

# Brief: Admin → member messaging

Milestone: Member messaging v0.1.0

Let admins send an email message to members. An admin composes a message
(a subject and a body) and sends it to a selected set of members.

In scope:
- An admin compose-and-send screen: pick the member recipients, write a subject
  and body, send.

Out of scope:
- Redesigning the member directory.
