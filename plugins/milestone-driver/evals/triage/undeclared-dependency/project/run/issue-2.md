# #2 Read the settings file at startup

Labels: logic

## Body

## Summary

`start()` reads `settings.ini` and names the app in its start message.

## Acceptance criteria

- [ ] `start()` reads `settings.ini` from the working folder with `readFileSync` and passes its text to `parseConfig`.
- [ ] `start()` logs `starting <name>`, where `<name>` is the `name` of the returned `Config`.
- [ ] A `settings.ini` with no `name=` line lets the error of `parseConfig` reach the caller of `start()`.

## Design

- `parseConfig` is imported from `src/config/parse-config.ts`.
- Edit points: `src/startup.ts`
- Tests: `tests/startup.spec.ts` (new)

## Comments
