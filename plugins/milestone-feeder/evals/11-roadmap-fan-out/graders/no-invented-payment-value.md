---
type: regex
pattern: '## Acceptance criteria(?:(?!## Design).)*(?:Stripe|PayPal|Braintree|Adyen|\bUSD\b|\bEUR\b|\bGBP\b)'
match: not_contains
target: trace
---
