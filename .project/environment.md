# Environment

<!-- Fill every [TBD]. A section left [TBD] reads as not specified. Keep the ## headings: other files cite them. This file records the environment; it provisions nothing. -->

## Environments
List which environments exist and how they differ.
Local Claude Code sessions, plus GitHub Actions CI on `develop` and `main`. There is no deployed environment.

## Data stores
State each data store, its topology across environments, and how a test gets an isolated database.
None. Run state is files under `.milestone-config/.runtime/` and GitHub issues, comments and pull requests.

## Caching
State whether caching exists and, if so, the layer, what is cached and the invalidation rule; none is a valid answer.
None.

## Async & messaging
State the background jobs, queues and schedulers, or that there are none.
None.

## External services & integrations
List each third-party service the app depends on and what it is used for.
GitHub, through the `gh` CLI and the GitHub MCP tools. Trello is optional, through `integrations.trello` in `driver.json` and the official Trello MCP server `https://mcp.trello.com/v1`, the only Trello server the suite supports.

## Runtime & hosting
Pin the runtime and language versions the app needs and the regions it runs in.
Node 26 inside Claude Code. CI installs Claude Code for `preflight`.

## Deployment targets
Pin where the app is deployed and who hosts it.
The `milestone-suite` marketplace, installed from `main` of this repo. A plugin reaches users when its `version` changes on `main`.
