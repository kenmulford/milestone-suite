# #1 Export the items as JSON

Labels: logic

## Body

## Summary

`exportAll` writes the stored items to a JSON file.

## Acceptance criteria

- [ ] `exportAll` in `src/legacy/exporter.ts` writes `items.json` to the working folder.
- [ ] `items.json` holds the array that `allItems()` of `src/store.ts` returns, with two-space indentation.

## Design

- Edit points: `src/legacy/exporter.ts`
- Tests: `tests/export.spec.ts` (new)

## Dependencies

- None

## Comments
