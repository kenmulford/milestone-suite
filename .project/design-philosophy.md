# Design philosophy

<!-- Fill every [TBD]. A section left [TBD] reads as not specified. Keep the ## headings: other files cite them. -->

## Architectural stance
State what kind of system this is and what it optimizes for.
Five self-contained Claude Code plugins in one marketplace. No plugin declares a dependency on another or reads another's folder, because only the plugin directory is copied on install.
`plugins/milestone-driver/skills/solve-milestone/SKILL.md` is kept as it is against the skills documentation (https://code.claude.com/docs/en/skills), because the person answered `keep` for this departure.

## Layering & boundaries
State the layers and which may depend on which, including what must never depend on what.
A skill sequences scripts and workflows. A workflow dispatches agents. An agent returns JSON through a schema, and a read-only agent has no Bash, Edit or Write. A script holds the logic and prints one JSON line. A hook enforces the guard. Dependencies point downward only: an agent never calls a skill's script, and a script never dispatches an agent.

## What we optimize for
Rank the priorities and name the non-goals that follow from them.
Unattended runs that never end a turn waiting on a person, and byte-stable strings in consumer repos (labels, comment openers, issue headings, the branch and trailer forms, the CI job names), because consumer repos and installs key on them.

## One-way doors
List the decisions that need human sign-off before they are made because they are costly to reverse.
Plugin names, the marketplace name `milestone-suite`, surviving skill names, the agent `milestone-coherence-reviewer:coherence-reviewer`, and the consumer-repo strings listed in CLAUDE.md. A rename breaks installed copies and consumer settings.

## Error & failure philosophy
State whether a failure fails open or closed, what a user sees on error, and what is logged.
A script exits 0 with one JSON line, exits 1 or 2 with a `stop` or `error` JSON line, and exits 3 with one stderr line. A skill turns a failure into one red line and ends, never a question, because an unattended run cannot wait on a person.

## Testing philosophy
State what is tested at which level and what counts as verified before a change is done.
Every script and hook has `node:test` unit tests. CI runs them sharded four ways on Ubuntu and Windows, then `preflight`, which validates each plugin with `claude plugin validate --strict`.
