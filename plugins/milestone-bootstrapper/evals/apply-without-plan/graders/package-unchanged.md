---
type: regex
pattern: '^\{\n  "name": "sample",\n  "private": true,\n  "scripts": \{ "test": "node --test" \}\n\}\n$'
target: { source: file, path: "package.json" }
---
