---
type: regex
pattern: 'Depends on #[A-Za-z0-9_-]+ - (?:(?!\\n).)*\blayer:'
flags: i
match: not_contains
target: trace
---
