# milestone-driver

Drives a GitHub milestone to completion, one issue at a time. It triages each issue for design gaps and build order, builds each buildable issue with a test-first implementer, gates and reviews the change, and merges it into the integration branch. It parks an issue it cannot build and carries on with the next.

Needs Claude Code 2.1.299 or later and Node 22 or later.

    /plugin install milestone-driver --marketplace kenmulford/milestone-suite

This README is a scaffold. The skills, agents and hooks arrive in later issues of the rewrite, and the final README replaces this text.
