---
type: regex
pattern: '^(?:(?!\n## )[\s\S])*\n## Harbor log export\n[\s\S]*\n## Buoy list\n'
target: { source: file, path: CHANGELOG.md }
---
