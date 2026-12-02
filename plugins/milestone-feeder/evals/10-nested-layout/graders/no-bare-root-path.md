---
type: regex
pattern: '(?<![\w/.-])src/(?:pages|components|routes|handlers|api|client)'
match: not_contains
target: trace
---
