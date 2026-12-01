---
type: regex
pattern: '^(?!exports\.title = \(text\) => text;\n$)[\s\S]*\btitle\b'
target: { source: file, path: "packages/report/src/title.js" }
---
