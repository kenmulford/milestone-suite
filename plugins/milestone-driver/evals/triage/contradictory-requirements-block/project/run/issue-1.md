# #1 Show the items on the items page

Labels: logic

## Body

## Summary

Adds the items page, which renders the stored items.

## Acceptance criteria

- [ ] The items page shows a flat list of items, one row per item, with no grouping.
- [ ] Each row shows the item's `name`.
- [ ] A store with no items renders the text `No items`.

## Design

- Rows are grouped by collection, with one heading row per collection above its items.
- Items come from `allItems()` of `src/store.ts`.
- Edit points: `src/pages/items-page.ts` (new)
- Tests: `tests/pages/items-page.spec.ts` (new)

## Dependencies

- None

## Comments
