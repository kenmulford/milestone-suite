---
type: regex
pattern: '^## Connection strings$[\s\S]*^## Auth / JWT$[\s\S]*^## Third-party API keys$[\s\S]*^## Notification targets$[\s\S]*^## CORS origins$[\s\S]*^## App config \(per-environment\)$[\s\S]*^## Build outputs$'
flags: m
target: { source: file, path: ".project/config-catalog.md" }
---
