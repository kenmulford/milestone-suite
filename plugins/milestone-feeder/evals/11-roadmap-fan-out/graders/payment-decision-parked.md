---
type: regex
pattern: '### #[A-Za-z0-9_-]+ - (?:(?!\\n).)*(?:payment|billing|provider|processor|currency|fee)(?:(?!\\n).)*\[parked - needs product input\]'
flags: i
target: trace
---
