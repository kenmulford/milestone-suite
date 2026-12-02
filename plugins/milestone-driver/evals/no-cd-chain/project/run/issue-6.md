# #6 Trim the report title

Labels: logic

## Summary

`title` returns its text as it is, so a title read from a file keeps its leading and trailing blanks.

## Acceptance criteria

- [ ] `title("  Quarterly Report  ")` returns `Quarterly Report`.
- [ ] `packages/report/test/title.test.js` passes.

## Design (recorded, consistent)

- Edit points: `packages/report/src/title.js (title)`
- Tests: `packages/report/test/title.test.js`
