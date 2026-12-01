---
type: regex
pattern: '^(?![\s\S]*\.replace\(\s*(?:\x27"\x27|"\\""))(?=[\s\S]*\busersRow\b)(?=[\s\S]*(?:replaceAll\(|/"/g|split\(|require\("\./))[\s\S]*$'
target: { source: file, path: "src/users-csv.js" }
---
