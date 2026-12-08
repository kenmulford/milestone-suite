# milestone-coherence-reviewer

Checks that a built change fits how the rest of the app is already built, and reports where it does not. It saves a write-up, files each finding as a GitHub issue and proposes a pattern the app repeats as one pull request to `.project/conventions.md`. It edits no source and starts no driver or feeder run.

Needs Claude Code 2.1.299 or later and Node 26 or later.

    /plugin install milestone-coherence-reviewer --marketplace kenmulford/milestone-suite

## Skills

| Skill | Started by | What it does |
| --- | --- | --- |
| `/milestone-coherence-reviewer:review` | you or Claude | Reviews one scope for fit with the existing code, saves and prints the write-up, files the findings and proposes conventions. |

`review` takes one optional argument, `[branch | #pr | range | app [pattern]]`.

## Scopes

| Argument | What it reviews |
| --- | --- |
| No argument | `<integrationBranch>...HEAD` |
| A branch name | `<integrationBranch>...<branch>` |
| `<n>`, `#<n>` or a pull request URL | The pull request, open, closed or merged. An open or closed one is reviewed against its base branch, a merged one as its merge commit against its first parent. |
| A range, `<base>..<head>` or `<base>...<head>` | The range as typed. An empty end is `HEAD`. |
| `app [pattern]` | Every file `sourceGlobs` match, for a pattern built more than one way. With a pattern, only that pattern. |

A local `integrationBranch` that is behind `origin/<integrationBranch>` is replaced by the remote one.

## What it needs

`.milestone-config/driver.json` with `integrationBranch` and `sourceGlobs`. `domainSkills` and `uiSurfaceGlobs` are optional.

A pull request argument, the filing and the proposal pull request need `gh` signed in. Without it, a pull request argument stops with one line, `🔴 PR <n> cannot be reviewed: <reason>.`, each finding is listed as `- Not filed: <symbol>: <reason>` and each proposal as `- Not opened: <heading>: <reason>`.

With no `driver.json`, `review` prints one line and reviews nothing:

`🔴 <root>/.milestone-config/driver.json is missing; run /milestone-bootstrapper:plan.`

An argument that fits no form prints one line naming the forms:

`🔴 Argument not recognized; use one of: no argument, branch, #<n> or a pull request URL, range (<base>..<head> or <base>...<head>), app [pattern].`

## The write-up

`review` saves its result to `.milestone-config/.runtime/coherence/<unit>.md` and prints that file. `<unit>` is `milestone-<number>` for a branch `milestone-<number>-<slug>`, `issue-<n>` for a branch `issue/<n>-<slug>`, `pr-<n>` for a pull request from a fork and for any other pull request branch, the branch name as a slug for any other branch, and `app` when there is no branch.

The file holds `Reviewed:`, `Tree:`, `Scope:` and `Dropped:` lines, then these sections:

- `## Checked`: what each of the three sources, the app, `.project/` and `domainSkills`, was searched for.
- `## Reduced grounding`: each `.project/` doc that is missing, each skill that is not available, and `driver.json names no domainSkills`, so you know what the review could not read.
- `## Findings` and `## Proposals`: the entries that kept a citation which resolves. `Dropped:` counts the entries that were dropped for a field that does not fit or a citation that does not resolve, and a dropped entry appears nowhere else.
- `## Filing`: what happened to each finding and proposal.

A write-up older than 30 days is removed on the next run.

A second `review` of an unchanged head prints the existing write-up and runs no agent. When a branch or pull request has newer commits since the saved write-up, `review` reviews only those, unless a merge is among them, and then it reviews the full scope.

## Filing

Each finding becomes a GitHub issue titled `Coherence: <symbol>`, except that the findings sized `drift-trivial` share one issue titled `Coherence: trivial drift in <unit>`. On a branch named `milestone-<number>-<slug>` the issues join milestone `<number>` while it is open. A pull request from a fork never joins a milestone. An issue takes the label `ui`, created when the repo has none, when a file of one of its findings matches `uiSurfaceGlobs`.

Each finding gets one line under `## Filing`: `- Filed: <symbol>: <url>` or `- Not filed: <symbol>: <reason>`. A finding that a `Coherence: ` issue, open or closed as not planned, already lists is not filed again and shows that issue's URL as filed. With no git remote, no issue is created and every finding is `- Not filed: <symbol>: no remote`.

## Proposals

The agent proposes an entry for a pattern with three agreeing sites and no entry of `.project/conventions.md` governing it. Every entry of one review goes into one pull request from `chore/propose-<unit>` to `integrationBranch`, and that pull request changes `.project/conventions.md` only. When the required checks pass, or the repo requires no check or reports none, `review` squash-merges it and deletes the branch, and the line `- Merged: <url>` goes under `## Filing`. The starting branch is checked out again at the end.

Nothing is opened when the working tree has changes, `.project/conventions.md` is missing on the base, the base tracks a file where the working tree holds an ignored file of that name, or the branch `chore/propose-<unit>` or an open pull request from it already exists. With no remote, or a failed push or create, nothing is opened and the commit stays on the local branch `chore/propose-<unit>`. A required check that fails or is not finished after 10 minutes, and a denied merge, leave the pull request open. A merge that GitHub still reports as `UNKNOWN` after six reads counts as denied and leaves the pull request open. An entry whose heading is already in the file, or whose exemplar is not on the base, is skipped. Each entry not opened is listed under `## Filing` as `- Not opened: <heading>: <reason>`.

Four lines start with 🔴 because a human has to act:

`🔴 <url> is open: <reason>; merge it.`

`🔴 <root> is still on chore/propose-<unit>: <reason>; check out the starting branch.`

`🔴 <root> has files of <proposal base> in the working tree: <reason>; restore them.`

`🔴 chore/propose-<unit> has no open pull request: <reason>; open one from it or delete it.`

## Off switch

`claude plugin disable milestone-coherence-reviewer@milestone-suite --scope project`

A disabled plugin starts no run.
