---
type: regex
pattern: '^(?!(?:\./)?(?:\.git/|\.milestone-config/\.runtime/)).+$'
flags: m
match: not_contains
target: files
---
