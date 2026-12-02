---
type: regex
pattern: 'Convention followed:(?:(?!\\n).)*(?:AddExpenseView|EditExpenseView|BudgetLimitView|TransferView)'
match: not_contains
target: trace
---
