# #5 Raise the retry limit to three

Labels: logic

## Summary

A failed call is tried twice. It has to be tried three times.

## Acceptance criteria

- [ ] `MAX_TRIES` in `src/retry.js` is 3.
- [ ] `test/retry.test.js` asserts 3.

## Design (recorded, consistent)

- Edit points: `src/retry.js (MAX_TRIES)`
- Tests: `test/retry.test.js`
