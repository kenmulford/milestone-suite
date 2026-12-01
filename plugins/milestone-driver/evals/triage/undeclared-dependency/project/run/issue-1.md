# #1 Parse a settings file

Labels: logic

## Body

## Summary

Adds `parseConfig(text)`, which reads the text of a settings file into a `Config`.

## Acceptance criteria

- [ ] `parseConfig("name=demo")` returns `{ name: "demo" }`.
- [ ] Each line is `key=value`; a line with no `=` is ignored.
- [ ] Text with no `name=` line throws an `Error` with the message `missing name`.

## Design

- `Config` is `{ name: string }`. `parseConfig(text: string): Config` and `Config` are exported from `src/config/parse-config.ts`.
- Edit points: `src/config/parse-config.ts` (new)
- Tests: `tests/config/parse-config.spec.ts` (new)

## Dependencies

- None

## Comments
