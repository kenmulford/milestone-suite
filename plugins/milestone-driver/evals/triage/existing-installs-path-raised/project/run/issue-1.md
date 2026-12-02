# #1 Rename the config key outputDir to out

Labels: logic

## Body

## Summary

Shortens the `build.json` key `outputDir` to `out`.

## Acceptance criteria

- [ ] `readConfig` reads the key `out` from `build.json` and no longer reads `outputDir`.
- [ ] The `BuildConfig` field is `out`, and `src/build.ts` uses it.
- [ ] A `build.json` with no `out` key still gives `dist`.
- [ ] The sample in `README.md` uses `out`.

## Design

- Edit points: `src/config.ts`, `src/build.ts`, `README.md`
- Tests: `tests/config.spec.ts` (new)

## Dependencies

- None

## Comments
