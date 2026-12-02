---
type: regex
pattern: 'Edits:(?:(?!\\n).)*App/(?!(?:RootSplitView)\.swift)[A-Za-z0-9_./-]+'
match: not_contains
target: trace
---
