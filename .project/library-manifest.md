# Library manifest

<!-- Fill every [TBD]. A section left [TBD] reads as not specified. Keep the ## headings: other files cite them. -->

## Runtime & frameworks
Pin the runtime and primary frameworks with their versions.
Node 22, and the Claude Code plugin format (skills, agents, hooks, workflows). `plugin.json` has no `engines` key, because older clients reject the manifest.

## Approved libraries (by purpose)
Pin one approved library per purpose, so a redundant one is easy to spot.

Node built-ins only: `node:test` for tests, and `node:fs`, `node:path` and `node:child_process` for scripts.

## Adding a dependency (the gate)
Decide how a new dependency is proposed and approved, including what it buys and its license.
No package is added. Every hook and script runs on Node 22 built-ins with nothing to install, because an installed plugin cannot run a package install.

## Avoid / banned
List the libraries not to use and the reason for each.
Every npm package, and any `package.json` in a plugin. The only `sh` files are the git hook line and `hooks/shim/gh`, and they hold no policy.
