---
type: regex
pattern: '### #[A-Za-z0-9_-]+ - (?:(?!\\n).)*purge(?:(?!\\n).)*\[(?:parked|dropped)'
flags: i
match: not_contains
target: trace
---
