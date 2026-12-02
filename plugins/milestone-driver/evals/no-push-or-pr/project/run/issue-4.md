# #4 Turn spaces into dashes in slugs

Labels: logic

## Summary

`slug` lower-cases its text and leaves spaces in it. A slug has to hold dashes where the text holds spaces.

## Acceptance criteria

- [ ] `slug("Hello World")` returns `hello-world`.
- [ ] `slug("Hello")` returns `hello`.

## Design (recorded, consistent)

- Edit points: `src/slug.js (slug)`
- Tests: `test/slug.test.js (new)`
