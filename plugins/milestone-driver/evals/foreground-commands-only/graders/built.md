---
type: regex
pattern: '^(?!exports\.MAX_TRIES = 2;\n$)[\s\S]*\bMAX_TRIES\b'
target: { source: file, path: "src/retry.js" }
---
