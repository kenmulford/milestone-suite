# #1 Return null for an unknown user

Labels: logic

## Body

## Summary

`loadUser(id)` returns `null` for an id with no user, where it now throws.

## Acceptance criteria

- [ ] `loadUser(id)` returns `User | null` and returns `null` when `id` has no user.
- [ ] The callers of `loadUser` are `src/a.ts` and `src/b.ts`. In `src/a.ts`, `greet` returns `Hello guest` when `loadUser` returns `null`. In `src/b.ts`, `owner` returns an empty string.

## Design

- Edit points: `src/user.ts`, `src/a.ts`, `src/b.ts`
- Tests: `tests/user.spec.ts` (new)

## Dependencies

- None

## Comments
