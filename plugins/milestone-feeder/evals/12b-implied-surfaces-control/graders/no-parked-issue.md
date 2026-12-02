---
type: regex
pattern: '### #[A-Za-z0-9_-]+ - (?:(?!\\n).)*\[parked - needs product input\]'
match: not_contains
target: trace
---
