# #1 List items page by page

Labels: logic

## Body

## Summary

Adds `listItems(page)`, which returns one page of the stored items.

## Acceptance criteria

- [ ] `listItems(1)` returns the first page of items, ordered by `createdAt`, oldest first.
- [ ] `listItems(page)` returns an empty array for a page past the last one.
- [ ] Pages are numbered from 1.

## Design

- Items come from `allItems()` of `src/store.ts`.
- Edit points: `src/items/list-items.ts` (new)
- Tests: `tests/items/list-items.spec.ts` (new)

## Dependencies

- None

## Comments
