# milestone-coherence-reviewer

Checks that a built change fits how the rest of the app is already built, and reports where it does not.

Needs Claude Code 2.1.299 or later and Node 22 or later.

    /plugin install milestone-coherence-reviewer --marketplace kenmulford/milestone-suite

## Skills

| Skill | Started by | What it does |
| --- | --- | --- |
| `/milestone-coherence-reviewer:review` | you or Claude | Reviews one built change for fit with the existing code. |

`review` takes one argument: a branch name, a pull request number or a pull request URL.
