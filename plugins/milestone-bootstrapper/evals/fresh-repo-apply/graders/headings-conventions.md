---
type: regex
pattern: '^## Naming$[\s\S]*^## File & folder layout$[\s\S]*^## Test patterns$[\s\S]*^## Canonical exemplars \(mirror these\)$[\s\S]*^## Commits & PRs$[\s\S]*^## Versioning$'
flags: m
target: { source: file, path: ".project/conventions.md" }
---
