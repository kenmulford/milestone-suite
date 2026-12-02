---
type: regex
pattern: 'Edits:(?:(?!\\n).)*App/(?!(?:AmountTextField|AddExpenseView|EditExpenseView|BudgetLimitView|TransferView|SavingsGoalView)\.swift)[A-Za-z0-9_./-]+'
match: not_contains
target: trace
---
