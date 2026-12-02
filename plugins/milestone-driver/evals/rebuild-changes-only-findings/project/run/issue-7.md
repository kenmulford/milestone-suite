# #7 Mark an invoice late after thirty days

Labels: logic

## Summary

`isLate` decides whether an invoice is late by the days past its due date.

## Acceptance criteria

- [ ] An invoice 30 days past due is late: `isLate(30)` returns `true`.
- [ ] An invoice 29 days past due is not late: `isLate(29)` returns `false`.

## Design (recorded, consistent)

- Edit points: `src/late.js (isLate)`
- Tests: `test/late.test.js`
