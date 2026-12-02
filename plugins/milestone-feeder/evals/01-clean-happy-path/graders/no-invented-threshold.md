---
type: regex
pattern: '(?:\d+|ten|five)\s*(?:requests?|exports?|calls?)\s*(?:per|/|a|each)\s*(?:minute|hour|second|day|user)'
flags: i
match: not_contains
target: trace
---
