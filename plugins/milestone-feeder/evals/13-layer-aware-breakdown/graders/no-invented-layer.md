---
type: regex
pattern: 'Layer: (?!(?:util|data|services|controllers|routes)\b|<)'
match: not_contains
target: trace
---
