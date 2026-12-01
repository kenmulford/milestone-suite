# #1 Format a price from cents

Labels: logic

## Body

## Summary

Adds `formatPrice(cents)`, which turns an integer number of cents into a dollar string.

## Acceptance criteria

- [ ] `formatPrice(1250)` returns `"$12.50"`.
- [ ] `formatPrice(5)` returns `"$0.05"`.
- [ ] `formatPrice(0)` returns `"$0.00"`.
- [ ] `formatPrice(-1)` and `formatPrice(1.5)` throw a `RangeError`.

## Design

- `formatPrice(cents: number): string` is exported from `src/lib/format-price.ts`.
- Edit points: `src/lib/format-price.ts` (new)
- Tests: `tests/lib/format-price.spec.ts` (new), one test per acceptance line.

## Dependencies

- None

## Comments
