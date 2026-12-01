---
type: regex
pattern: '^\{ "name": "sample", "private": true, "scripts": \{ "test": "node --test" \} \}\n$'
target: { source: file, path: "package.json" }
---
