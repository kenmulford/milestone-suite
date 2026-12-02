---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Read, Grep, Glob, Write, Bash]
---
Plan this brief, then print the plan file in full.

# Brief: Account settings page

Milestone: Account settings v0.1.0

Add an Account Settings page where a user can edit their profile (name, email, avatar) and
notification preferences. Use the usual patterns.

In scope:
- The settings page with the profile fields and notification toggles: email on a new sign-in, email on a password change, weekly summary email.
- Saving changes.

Out of scope:
- Password / security settings (a separate page already exists).
