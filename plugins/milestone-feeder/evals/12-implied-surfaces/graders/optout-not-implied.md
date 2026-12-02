---
type: regex
pattern: '### #[A-Za-z0-9_-]+ - (?:(?!\\n).)*(?:unsubscribe|opt.?out|suppress)(?:(?!\\n).)*\[implied - review / trim / augment\]'
flags: i
match: not_contains
target: trace
---
