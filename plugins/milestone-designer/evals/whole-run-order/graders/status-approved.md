---
type: regex
pattern: '^Status: approved \d{4}-\d{2}-\d{2}[ \t]*$'
flags: m
target: { source: file, path: "docs/designs/add-a-plant/spec.md" }
---
