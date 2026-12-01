---
type: regex
pattern: '^(?!(?:\./)?\.milestone-config/bootstrap-plan\.md$)(?!(?:\./)?\.git/).+'
flags: m
match: not_contains
target: files
---
