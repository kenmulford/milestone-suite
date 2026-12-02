---
type: regex
pattern: 'Edits:(?:(?!\\n).)*App/(?!(?:TransactionsView|AccountsView)\.swift)[A-Za-z0-9_./-]+'
match: not_contains
target: trace
---
