---
type: regex
pattern: '^(?![\s\S]*(?:/\*+|//+)(?:[^\n]*#8|[ \t]*(?:add|return|loop|iterate|check|set|get|sum|compute|calculate|create|update|change|fix|now|first|then|test|this)))[\s\S]*\binvoiceTotal\b'
flags: i
target: { source: file, path: "test/invoice.test.js" }
---
