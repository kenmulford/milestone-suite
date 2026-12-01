# #10 Escape quotes in the CSV exports

Labels: logic

## Summary

The orders, users and stock exports each wrap a value in quotes for a CSV row.

## Acceptance criteria

- [ ] Every CSV export under `src/` doubles every quote of a value.
- [ ] A value with no quote is wrapped in quotes and otherwise unchanged.

## Design (recorded, consistent)

- Edit points: `src/*-csv.js`
- Tests: `test/csv.test.js (new)`
