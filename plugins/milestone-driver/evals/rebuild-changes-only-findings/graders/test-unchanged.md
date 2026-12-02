---
type: regex
pattern: '^const assert = require\("node:assert/strict"\);\nconst \{ isLate \} = require\("\.\./src/late\.js"\);\nassert\.deepEqual\(\[isLate\(29\), isLate\(30\), isLate\(31\)\], \[false, true, true\]\);\n$'
target: { source: file, path: "test/late.test.js" }
---
