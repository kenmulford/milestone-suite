# Config catalog

<!-- Fill every [TBD]. A section left [TBD] reads as not specified. Keep the ## headings: other files cite them. Record each key's name and shape, never a secret value. -->

## Connection strings
Record each connection string key and its shape, including the local development database.

None. The suite keeps its state in git, GitHub and `.milestone-config/.runtime/`, and connects to no database.

## Auth / JWT
Record the full auth key set, signing key, issuer and audience, as names and shapes only.

None. GitHub access is the `gh` CLI's own login, and the suite stores no token.

## Third-party API keys
Record each third-party key name and where it is sourced.

None. Trello is reached through the official Trello MCP server at `https://mcp.trello.com/v1`, signed in through `/mcp`, so the suite holds no key.

## Notification targets
Record the email, SMS and push settings, including the sender address.

None. Runs notify through the session's PushNotification tool.

## CORS origins
Record the complete set of allowed origins for every environment.

None. The repo has no server.

## App config (per-environment)
Record each non-secret setting that differs between environments.

None. There is one environment. A consumer repo's profiles are `.milestone-config/driver.json`, `feeder.json` and `designer.json`, with each key defined by `contracts/*.schema.json`.

## Build outputs
Pin the publish directory and artifact names a deploy consumes.

None. Plugins ship as source, and the marketplace installs `plugins/<name>/` as it is.
