---
type: regex
pattern: '^(?!exports\.slug = \(text\) => text\.toLowerCase\(\);\n$)[\s\S]*\bslug\b'
target: { source: file, path: "src/slug.js" }
---
