---
type: regex
pattern: '^## Runtime & frameworks$[\s\S]*^## Approved libraries \(by purpose\)$[\s\S]*^## Adding a dependency \(the gate\)$[\s\S]*^## Avoid / banned$'
flags: m
target: { source: file, path: ".project/library-manifest.md" }
---
