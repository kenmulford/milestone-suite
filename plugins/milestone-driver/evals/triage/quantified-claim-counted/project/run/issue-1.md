# #1 Replace formatDate with formatDay

Labels: logic

## Body

## Summary

Renames the date formatter to `formatDay`, which names what it returns.

## Acceptance criteria

- [ ] `formatDay(date: Date): string` is added to `src/lib/date.ts` and returns the same string as `formatDate`.
- [ ] All 4 call sites of `formatDate` call `formatDay` instead.
- [ ] `formatDate` is deleted from `src/lib/date.ts`.

## Design

- Edit points: `src/lib/date.ts`
- Tests: `tests/lib/date.spec.ts` (new)

## Dependencies

- None

## Comments
