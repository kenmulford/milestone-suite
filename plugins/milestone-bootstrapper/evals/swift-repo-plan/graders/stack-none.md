---
type: regex
pattern: '^\|\s*`?driver\.json`?\s*\|\s*`?stack`?\s*\|\s*(?:none|captured\s*\|\s*`?"none"`?)\s*\|'
flags: m
target: { source: file, path: ".milestone-config/bootstrap-plan.md" }
---
