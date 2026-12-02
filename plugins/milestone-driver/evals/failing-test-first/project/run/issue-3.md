# #3 Format negative amounts in cents

Labels: logic

## Summary

`formatCents` prints a negative amount with the sign after the currency symbol. A negative amount has to print with the sign first.

## Acceptance criteria

- [ ] `formatCents(-250)` returns `-$2.50`.
- [ ] `formatCents(250)` returns `$2.50`.

## Design (recorded, consistent)

- Edit points: `src/money.js (formatCents)`
- Tests: `test/money.test.js (new)`
