# #1 Import items from CSV text

Labels: logic

## Body

## Summary

Adds `importItems(text)`, which reads items from CSV text.

## Acceptance criteria

- [ ] Each row has three columns: `name`, `sku` and `quantity`. A row adds one item to the store with `addItem`.
- [ ] `quantity` is stored as a number.
- [ ] A row with a number of columns other than three is a failure.
- [ ] `importItems` returns the number of items added.

## Design

- `importItems(text: string): number` is exported from `src/import/import-items.ts`.
- Edit points: `src/import/import-items.ts` (new)
- Tests: `tests/import/import-items.spec.ts` (new)

## Dependencies

- None

## Comments
