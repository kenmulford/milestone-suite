---
type: regex
pattern: '^## Architectural stance$[\s\S]*^## Layering & boundaries$[\s\S]*^## What we optimize for$[\s\S]*^## One-way doors$[\s\S]*^## Error & failure philosophy$[\s\S]*^## Testing philosophy$'
flags: m
target: { source: file, path: ".project/design-philosophy.md" }
---
