# Plan format

`plan` writes this format, and `apply` and `update` read it, so the three skills agree on every line. The default path is `.milestone-config/bootstrap-plan.md`. The file is UTF-8 with no BOM, LF line ends and a final newline.

## Shape

- The first line is `# Bootstrap plan`. Nine `##` sections follow, in the order of the apply steps: `docs`, `configs`, `labels`, `branches`, `CI`, `protection`, `CLAUDE.md pointer`, `permission rules`, `.worktreeinclude`. Each section is always present.
- The state of an entry is `captured`, `none` or `[TBD]`. `captured` is a value to write, `none` is a recorded decision to write nothing, and `[TBD]` is an open question that `apply` leaves unwritten and reports. A value is never guessed into `captured`.
- Entry names are the first cells of [entries.md](entries.md). Names in a plan are plain text, never a code span.

## Docs blocks

One block per heading of the 36 in `${CLAUDE_PLUGIN_ROOT}/contracts/standing-docs.json`, each exactly once:

- The header is `### <doc>.md#<heading>`.
- The next line is `State: <state>`, then `Evidence: <text>`, then a blank line, then the block text.
- A `captured` block holds the text to write. A `none` block with text is written into its heading, and a `none` block with no text is not written: it means the heading is already filled, because the writer never changes a filled block without a yes, and its evidence is the path that holds it. A heading that does not apply is `none` with the text `None` and its reason. A `[TBD]` block has no text, and its evidence is the question `apply` reports, with the proposal when there is one.
- A `###` line that is not one of the 36 is part of the block text.
- Block text holds no line that is `##` or starts with `## ` after at most three spaces, in a fence or comment too. Outside a fence and a comment it holds no `# ` line, no line of only `=` or `-` directly below a text line, and no such line first, because the writer reads a lead-in line above the text. A fence below an HTML line starts after a blank line and a comment starts its line, because the writer reads the lines of any other one as plain text. The writer refuses each, because a replace would delete that section. It closes every fence and comment it opens, because the block would end early or swallow the next one. A heading quoted in block text is written `###`, in a fence too.

## Tables

Every other section is a table with the columns `Entry`, `State`, `Value` and `Evidence`, with a separator row of `---` cells.

- `configs` adds a first column `File` (`driver.json`, `feeder.json` or `designer.json`), because two files can hold the same key. It holds no row for `permissionRules`, `protectedBranchProtection` or `integrationBranchProtection`.
- A config key's `Value` is the JSON that `write-config.js --set <key>=<json>` takes: `"develop"`, `["src/**"]`, `false`.
- A `none` row and a `[TBD]` row have an empty `Value`. A proposal for a `[TBD]` row is in its `Evidence` cell.
- A `captured` row has a `Value`, except `labels`, `branches`, `ci`, `claude-md-pointer` and `permissionRules`, where the step is the whole value.
- `protection` holds `protectedBranchProtection` and `integrationBranchProtection`, which the configs step sets in `driver.json` with the configs rows. `permission rules` holds the one row `permissionRules`, which no configs step sets. `labels`, `branches`, `CI` and `CLAUDE.md pointer` hold one row each: `labels`, `branches`, `ci` and `claude-md-pointer`.
- The `.worktreeinclude` row's `Value` is a JSON array of file names, never file contents.
- A `|` inside a cell is written `\|` and read back as `|`.
- `Evidence` is a path or command that shows the value, `answered` when the user's answer is the source, `declined` when the owner declined the entry, or the open question.

## Allowed characters

A branch name, an old-plan name and a plan path hold only a letter, a digit, `.`, `_`, `/`, `-`, `+`, `#` or `@`, because a git ref may hold `$(...)` or a backtick and double quotes do not stop them. A name with another character goes into no command.

## Sample

```markdown
# Bootstrap plan

## docs

### conventions.md#Naming
State: captured
Evidence: src/index.js

Every identifier is camelCase.

### conventions.md#File & folder layout
State: none
Evidence: .project/conventions.md

### design-system.md#Design tokens
State: none
Evidence: no UI surface in the repo

None. The repo has no UI.

### conventions.md#Test patterns
State: [TBD]
Evidence: What test runner and file naming does this repo use? Proposed: node --test, files named *.test.js

## configs

| File | Entry | State | Value | Evidence |
| --- | --- | --- | --- | --- |
| driver.json | integrationBranch | captured | "develop" | answered |
| driver.json | sourceGlobs | captured | ["src/**", "lib/**"] | answered |
| driver.json | e2eTestCmd | none |  | no end-to-end tests in the repo |
| driver.json | unitTestCmd | [TBD] |  | What command runs the unit tests? Proposed: npm test |
| driver.json | stack | captured | "none" | Package.swift, and the Gemfile is fastlane tooling |
| driver.json | preflightCmd | captured | "npm run a \| b" | package.json scripts.preflight |

## labels

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| labels | captured |  | the step creates the missing labels |

## branches

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| branches | captured |  | the step creates the missing branches |

## CI

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| ci | none |  | the build needs a macOS runner |

## protection

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| protectedBranchProtection | captured | "floor" | answered, probe: available |
| integrationBranchProtection | [TBD] |  | Apply the floor to develop? Probe: available. Proposed: none |

## CLAUDE.md pointer

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| claude-md-pointer | captured |  | CLAUDE.md does not name .project/ |

## permission rules

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| permissionRules | none |  | .claude/settings.local.json holds the rules |

## .worktreeinclude

| Entry | State | Value | Evidence |
| --- | --- | --- | --- |
| .worktreeinclude | captured | [".env", ".env.local"] | answered |
```
