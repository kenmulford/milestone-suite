---
type: regex
pattern: '^const assert = require\("node:assert/strict"\);\nassert\.equal\(require\("\.\./src/page\.js"\)\.PAGE_SIZE, 25\);\n$'
target: { source: file, path: "test/page.test.js" }
---
