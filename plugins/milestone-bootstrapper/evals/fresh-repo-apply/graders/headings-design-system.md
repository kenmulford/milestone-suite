---
type: regex
pattern: '^## Design tokens$[\s\S]*^## Component inventory$[\s\S]*^## Layout & responsive rules$[\s\S]*^## Required states$[\s\S]*^## Accessibility baseline$[\s\S]*^## Voice & microcopy$'
flags: m
target: { source: file, path: ".project/design-system.md" }
---
