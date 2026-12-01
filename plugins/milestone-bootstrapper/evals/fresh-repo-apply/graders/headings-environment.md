---
type: regex
pattern: '^## Environments$[\s\S]*^## Data stores$[\s\S]*^## Caching$[\s\S]*^## Async & messaging$[\s\S]*^## External services & integrations$[\s\S]*^## Runtime & hosting$[\s\S]*^## Deployment targets$'
flags: m
target: { source: file, path: ".project/environment.md" }
---
