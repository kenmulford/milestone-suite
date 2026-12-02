---
type: regex
pattern: '^exports\.isLate = \(days\) => (?:days >= 30|days > 29|30 <= days|!\(days < 30\));$'
flags: m
target: { source: file, path: "src/late.js" }
---
