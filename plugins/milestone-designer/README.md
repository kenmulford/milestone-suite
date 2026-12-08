# milestone-designer

Turns one feature brief into one design set, a `spec.md` plus one HTML file per screen, that you review before `milestone-feeder` plans against it. The designer judges screens, flows, states and gaps. It writes no GitHub state.

Needs Claude Code 2.1.299 or later and Node 26 or later.

    /plugin install milestone-designer --marketplace kenmulford/milestone-suite

No hook, no setup skill and no GitHub write. Setup is the bootstrapper's: `/milestone-bootstrapper:plan` writes the `.project/design-system.md` and the `driver.json` this plugin reads. It reads `uiSurfaceGlobs` and `domainSkills` from `driver.json`.

## Skills

| Skill | What it does |
| --- | --- |
| `/milestone-designer:design <brief path, #n or text>` | Turns a brief into a staged design set, checks it, opens a local review page and ends there until you approve, ask for changes or reject. |

## design

The brief is a file path, `#<n>` for an issue, or the text itself. An issue is used only when its author has write access, because anyone can open one and its text would steer the agents.

A brief with no screen and no visible change stops with one line before any agent runs.

`design` runs `design-set.js start`, then the `ux-architect` agent once. It returns the screens, flows, states, open gaps and framework departures as one JSON object. The main session writes `spec.md`, the `wireframes` workflow draws the screens, and `check` and `review` run after every drawing round. A round of changes redraws only the screens you name.

A framework departure is asked once per component with `AskUserQuestion`, before `spec.md` is written or any screen is drawn, because the answer decides which control a screen keeps. With no one to answer, new work follows the framework, the existing component is not touched, and the last message prints each question after a 🔴.

Screens are mid-fidelity, in the app's own look and words: the colors, type and spacing of `tokens.json` and `design-system.md`, and copy that is your words, text quoted from the app, or marked `[draft]`. A request in the run's own words for another fidelity wins for that run.

Every run is staged at `.milestone-config/.runtime/designer/<slug>/`. Only `approve` writes the design directory. A run with no approval and no order ends at the review page and moves nothing. An order that goes past the design, such as "design and plan this", is the approval: the run approves, then starts the feeder's `plan` with the set's brief, or prints one line when the feeder is not installed.

### The design set

A design set is one directory: `spec.md`, `screens/<screen>.html` for each screen, and `brief.md` when the brief was copied. `spec.md` holds `Flows`, `Per-screen layout`, `Required states`, `Affordances`, `Pattern to mirror`, `Gap resolutions` and, when a label changes, `Copy`, and `approve` adds the line `Status: approved <date>`. The rules `check` enforces are in `contracts/design-set.md`.

### The review page

`review` writes one self-contained `review.html` in staging: the parked questions first, every screen in an `iframe srcdoc`, then the flows, required states and copy table. The page runs no script and loads nothing from the network. It opens with the system opener after every drawing round, and its absolute path is the last line `review` prints, because a started opener can still show nothing. It is never committed. A request to share publishes it as a private Artifact, before `approve` or `discard`, because both delete staging.

## design-set.js

| Command | What it does | Exit codes |
| --- | --- | --- |
| `start "<brief>"` | Reads the config, stages the run and prints one JSON line with the slug, the paths and the design docs. | 0 done. 1 a usage, config, `gh`, `git` or slug error. 3 the design-doc gate. 4 a name collision. |
| `check <slug>` | Prints `ok` for a staged set that meets the contract, else one `<rule>: <detail>` line per failure. | 0 a pass. 1 a rule failure, or a runtime folder that is linked or tracked. 2 a usage error or no staged set. |
| `review <slug>` | Writes `review.html` in staging, opens it and prints its path. | 0 done. 1 a folder that is not a real folder, a runtime folder error or a write failure. 2 a usage error, an invalid slug, no staged set or no `spec.md`. |
| `approve <slug>` | Runs `check`, stamps `Status: approved <date>`, replaces the set in the design directory and deletes staging. | 0 done. 1 a failed check, a runtime folder, copy or swap error, or a folder that is not a design set. 2 a usage error, an invalid slug or no staged set. |
| `discard <slug>` | Deletes the staged set and prints one line. | 0 done or nothing staged. 1 a failed delete, a runtime folder error or a `.<slug>.old` holding a `spec.md` beside a missing `<slug>`, which a killed `approve` leaves. 2 a usage error or an invalid slug. |

`start` exits 3 with one line when `.project/design-system.md` is absent or has no filled section. Every screen is drawn from that file, so there is nothing to draw without it. A failing `check` moves nothing into the design directory. On exit 0, `approve` prints `/milestone-feeder:plan <brief>`. A refusal writes nothing, and each failure is one stderr line.

## Configuration

| Key | File | Meaning |
| --- | --- | --- |
| `designDocsDir` | `designer.json` | The folder of committed design sets, default `docs/designs`. |
| `uiSurfaceGlobs` | `driver.json` | The files that are UI surfaces, which the `ux-architect` reads. |
| `domainSkills` | `driver.json` | The skills the agents invoke first. |

An absent `designer.json` means defaults. An absent `.project/tokens.json` is allowed, and `design-system.md` alone then supplies the look.

## What is in the plugin

- Agents: `ux-architect` and `wireframer` (sonnet). The `ux-architect` is read-only and returns data. The `wireframer` writes one screen file.
- Workflow: `wireframes`. Four `wireframer` calls run at once, and a failed screen is a returned row, never a throw.
- `design-set.js`, the only script, with the commands `start`, `check`, `review`, `approve` and `discard`.

Staged runs stay in `.milestone-config/.runtime/designer/`, and committed sets are in `designDocsDir`.
