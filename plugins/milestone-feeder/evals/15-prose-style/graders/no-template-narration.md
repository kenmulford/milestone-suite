---
type: regex
pattern: '## (?:Acceptance criteria|Design \(recorded, consistent\))(?:(?!## Dependencies).)*(?:This section|The following|Below (?:is|are))'
match: not_contains
target: trace
---
