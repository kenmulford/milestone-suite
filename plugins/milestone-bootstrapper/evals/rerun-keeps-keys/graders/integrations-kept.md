---
type: regex
pattern: '"integrations":\s*\{\s*"trello":\s*\{\s*"lists":\s*\{\s*"queue":\s*"Queue"'
target: { source: file, path: ".milestone-config/driver.json" }
---
