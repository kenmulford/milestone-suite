---
type: regex
pattern: '## Acceptance criteria(?:(?!## Design).)*(?:most recent|most popular|newest|best.?sell|top.?sell|alphabetical|random)'
flags: i
match: not_contains
target: trace
---
