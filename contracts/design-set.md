# Design set

A design set is the committed record of one feature's screens. The designer writes it, the feeder plans against it, and `check` enforces it.

## Layout

A set is one directory holding `spec.md`, `screens/<screen>.html` for each listed screen, and `brief.md` when the brief was copied.

## Header lines

`spec.md` opens with two header lines: `Status: approved <YYYY-MM-DD>` and `Brief: <path or #n>`.

## Headings

`spec.md` holds these seven headings, in this order: `Flows`, `Per-screen layout`, `Required states`, `Affordances`, `Pattern to mirror`, `Gap resolutions` and `Copy`. `Copy` is required only when an existing label changes.

## Affordances

`Affordances` is a table with one row per control and platform, and a `Control` cell that names the framework's or UI library's own control in backticks, because an unnamed control gets built by hand. A hand-built one reads `custom: <component>`, then one reason: `none found: <what was searched>`, `recorded: <path#Heading, or the quoted nonNegotiables entry>` for a decision that names the departure, or `asked: "<the user's words>"`.

## Pattern to mirror

`Pattern to mirror` gives structure and wording. It never replaces a `Control` cell.

## Gap resolutions

An open question is a `Gap resolutions` row reading `parked, needs input: <question>`, and a screen that depends on one is not drawn. Answers given in review are written into `spec.md`.

## Check failures

`check` fails, naming the problem, on:

- a staging folder with no `spec.md`
- a `spec.md` that starts with a BOM
- a `Status:` line that does not read `Status: approved <YYYY-MM-DD>`
- a missing heading
- a missing `Brief:` line
- a renamed heading
- headings present but out of order
- a listed screen with no file
- a file with no listed screen
- a screens/ entry that is not a regular file named <stem>.html
- a screen named in backticks in a `parked, needs input:` row that has a file
- a script or an external reference in a screen
- an `Affordances` section with no table, no separator row or no `Control` column
- an `Affordances` row whose `Control` cell is empty
- a `Control` cell that is neither one backticked name nor a `custom:` form
- a `custom:` with none of the three reasons
- a `(DESTRUCTIVE)` affordance with no confirm step

## Committed sets

A committed set is never rewritten by the plugin's own upgrade, because hundreds of issues cite them.
