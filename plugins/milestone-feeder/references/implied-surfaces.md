# Implied surfaces

A brief names a capability ("add email", "user management", "sync") and that name commits the app to a standard set of companion surfaces (screens, endpoints, jobs, settings) that the brief never spells out. This reference lists those standard companions so the architect considers them while it breaks a brief down. A plan that says "here is a Users page" and omits activate and deactivate, reset-password and a delivery-failure log omits them by oversight.

Read this as a reasoning prompt, not a checklist to run. It is a floor and never a ceiling: when the architect consults it, the review that follows asks what is missing for this app, and adding the two or three surfaces a curated list cannot know about is part of the step.

What this reference is not:

- **Not a scope-emitting catalog.** Nothing here is created automatically. Every surface it suggests lands in a plan that is reviewed and approved before any issue exists, and dropping one is deleting a line before approval.
- **Not exhaustive.** The lists are short and conceptual, because a long list reads as complete and suppresses the reader's own sense of what is still missing. The driver fills in the code-level detail later, against the project's conventions.
- **Not where states become issues.** A screen's empty, loading, error and unauthorized states are considered here so none is overlooked, and they belong as acceptance criteria inside that screen's own issue, never as issues of their own.

## The vocabulary

The surfaces below are written in stack-agnostic terms so that one reference fits any project. Read each word as the stack's equivalent:

| Term | Means |
|---|---|
| **screen** | a page, view or component the user sees |
| **endpoint** | a route, handler or API the client calls |
| **job** | a background or scheduled task |
| **setting** | an admin-configurable value |

The architect maps each term to what the project actually uses.

## New-entity baseline

Triggered once per entity the brief introduces, so "create ten entity types" never ships ten bare pages. For each new entity, consider this cluster:

- **list**: browse the entity, the natural home for search, filter and sort (see [Cross-cutting](#cross-cutting))
- **detail**: view one record
- **create / edit / delete**: the write surfaces, or soft-delete and restore where the data warrants it
- **states**: empty, loading, error and unauthorized, carried as acceptance criteria on the screens above and not as issues of their own
- **permissions**: who may do each of the above, enforced server-side
- **audit**: who created or changed a record, and when
- **server-side validation**: the rules a write must satisfy, enforced on the server

## Named capabilities

A short, curated set of capabilities whose names each imply a predictable companion cluster. Match the brief against these by concept and not by keyword: "let admins message members" is the email and messaging capability even when the word "email" never appears. Each cluster lists conceptual companions, not an implementation checklist.

**Email / outbound messaging**

- composing and sending a message, with templates and a preview before send
- delivery: provider configuration, send, retry on failure
- a delivery-failure log, with resend
- an audit of what was sent, to whom and when

**User / account management**

- sign-in, sign-out and session
- the account lifecycle: provision, activate, deactivate, reactivate
- roles and scope, enforced server-side
- admin surfaces (a user list and detail, assign a role) and self-service (edit your profile, reset a credential the app owns)

**Sync / integration**

- a manual trigger and a scheduled job
- run history, with failure visibility
- a concurrency guard so two runs never overlap
- reconcile rules: how incoming records create, update or retire existing ones
- the connection's configuration (auth, limits)

## Cross-cutting

App-level concerns, considered once for the whole app and not for each entity:

**Search / filter / sort**

- consistent across the app, not reinvented per screen
- the chosen filter and sort state persists across navigation, refresh and export
- results scoped to what the viewer is allowed to see

**Background / scheduled jobs**

- a worker that runs in every environment, not just locally
- a schedule plus a manual trigger
- run history and failure alerting
- safe to re-run without doubling its effect, and one run at a time

## Project-local overlay

This reference is universal, so it cannot hold the capability clusters of one project's domain, such as a church app's "giving" (recurring schedules, statements, refunds, gateway config). A project supplies those in an optional overlay file that the architect reads alongside this one.

**Where it lives.** At a fixed path under the checkout the architect reads:

```
.milestone-config/implied-surfaces.md
```

No profile key points at it, because a fixed conventional location needs no setting and the other files of `.milestone-config/` follow the same rule.

**Its shape.** The same markdown `##` section shape as this reference: one capability per `##` heading, with its implied surfaces listed beneath. Anyone who can read this file can write an overlay.

**How it merges: additive only.** An overlay can add a capability this reference does not carry, and extend an existing capability with surfaces specific to the project. It can never remove a surface this reference defines, because dropping a surface for one milestone is the plan review's per-run call, and a standing deletion in config would silently suppress that surface on every later plan.

**Optional, and absent by default.** Most projects ship no overlay, and that is never an error. When a project adds one it is ordinary committed configuration, tracked in git like the rest of `.milestone-config/`, and needs no `.gitignore` entry.

**Malformed input is skipped, never grounded on.** A section that is empty, malformed or unrecognized is treated as not present and skipped, never half-read into a plan, so a broken overlay cannot break a plan run.
