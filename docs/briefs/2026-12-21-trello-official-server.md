# Brief: Trello through the official server only (milestone-suite)

The driver's and the feeder's Trello steps call the official Trello MCP server (`https://mcp.trello.com/v1`) and nothing else. Support for the `@delorenj/mcp-server-trello` server and for marking cards with a custom field is removed.

**Source.** Gary Peacock, #343 (2026-12-19): NPM Digital connects Trello through the official server, so every Trello step prints a skip line and no card is made or moved. Ken, 2026-12-21: "do a full sweep; remove delorenj, only use official MCP, remove support for custom fields". Gary, relayed by Ken the same day: the repo-name labels his official-server session created for symplexi cards have `Color: none`, and that is the label color to keep.

**Gap,** verified 2026-12-21 on `develop` at `b74c95d`:
- `plugins/milestone-driver/skills/solve-milestone/references/trello.md`, `plugins/milestone-feeder/skills/create/references/trello.md` and `plugins/milestone-feeder/skills/create/references/parent-card.md` call only `mcp__trello__<snake_case>` tools, the delorenj server's names.
- The official server's tools are `trelloReadBoard`, `trelloReadList`, `trelloReadCard`, `trelloReadChecklist`, `trelloWriteBoard`, `trelloWriteCard`, `trelloWriteChecklist` and others, each dispatched by an `action` argument (live `tools/list`, 2026-12-21).
- `integrations.trello.customField.name` and `.value` are read by `plugins/milestone-driver/scripts/read-config.js` (`readIntegrations`), defined in `contracts/driver.schema.json` and its five plugin copies, and checked by both Trello references.

One milestone, `Trello through the official server`. It ships as milestone-driver 3.0.0 and milestone-feeder 3.0.0, majors because a consumer on the delorenj server or with a custom field configured loses that behavior. milestone-bootstrapper 1.4.2, milestone-designer 1.0.7 and milestone-coherence-reviewer 1.1.4 ship the changed schema copy. Supersedes #343 and #361.

## Goals and limits

- A session with the official server connected under any name makes, ticks, moves and comments on cards as the delorenj server does on `develop` today, because the board, list and label rules do not change.
- Trello stays optional and never a gate: every failure prints one line and the run goes on, as today.
- No step reads a Trello API key, because the official server authorizes through OAuth in the client.

## 1. The official server is the only Trello server

- **Presence.** The server is present when the session has a tool whose name ends in `__trelloReadList`, because the consumer picks the server's name (`trello-official`, a claude.ai connector name, or `trello`). The prefix `<p>` is that tool name with `trelloReadList` removed. With no such tool, the feeder prints `Trello: the official Trello MCP server is not connected, so no Trello step ran` and the driver prints `Trello: card skipped - the official Trello MCP server is not connected`, and no Trello call runs. No health call runs, because tool presence answers it and the first real call surfaces a failure.
- **Ids.** Every id the server takes and returns is an ARI (`ari:cloud:trello::card/workspace/<workspaceId>/<objectId>`), and its write tools reject URLs and short links. Each card the steps start from a URL (the driver's back-link, the feeder's back-link in `trello.md` step 4 and `parent-card.md` step 2, and the `planningCard` URL in `parent-card.md` step 6) is read first with `<p>trelloReadCard` `get` and `cardIdOrUrl` `https://trello.com/c/<shortLink>`, and its `id` is used for every later call. A back-linked card counts for this board when its `board.id` equals the board ARI, replacing the driver's list-by-list `shortLink` search, because cards carry no `shortLink` field.
- **Board.** `integrations.trello.boardId` keeps its value and its meaning. It is resolved to the board ARI once per run: an 8-character short link through `<p>trelloReadBoard` `get` with `https://trello.com/b/<boardId>`, and a 24-character id through `<p>trelloReadBoard` `list` with `filter` `all`, taking the board whose `id` ends in `/<boardId>`, because `get` refuses `https://trello.com/b/<24-character id>` (checked 2026-12-21). An unresolved board prints `Trello: card skipped - not on board <boardId>` in the driver and `Trello: find the list skipped: board <boardId> not found` in the feeder.
- **Paging.** Every list action pages until `pageInfo.hasNextPage` or `hasMore` is false, passing `pageInfo.endCursor` or `nextCursor` as the next `cursor`, because pages hold 25 items by default. The board rows' argument and field names were read from the live `trelloReadBoard` schema and one `list` call on 2026-12-21: `get` takes the URL in `boardId`, and `list` returns its boards in `cards.nodes`. The parent-card rule that a read of exactly 50 labels creates no label is removed, because paging reads every label.
- **Calls.** Each step calls the official tool of this table, and no other Trello tool is called:

| Today | Official tool and action | Arguments | Fields the steps compare |
| --- | --- | --- | --- |
| none | `<p>trelloReadBoard` `get` | `boardId` holding `https://trello.com/b/<boardId>` | `id` |
| none | `<p>trelloReadBoard` `list` | `filter: "all"`, `cursor` | `cards.nodes[].id` |
| `get_lists` | `<p>trelloReadList` `list_by_board` | `boardId`, `cursor` | `lists[].id`, `.name` |
| `get_cards_by_list_id` | `<p>trelloReadCard` `list_by_list` | `listId`, `cursor` | `cards.nodes[].id`, `.name`, `.url`, `.labels[].id` |
| `get_card` | `<p>trelloReadCard` `get` | `cardIdOrUrl` | `id`, `url`, `board.id`, `list.name`, `labels[].id` |
| `get_board_labels` | `<p>trelloReadBoard` `list_labels` | `boardId`, `cursor` | `labels[].id`, `.name` |
| `get_card_comments` | `<p>trelloReadCard` `list_comments` | `cardIdOrUrl`, `cursor` | `comments[].text` |
| `get_checklist_items` | `<p>trelloReadChecklist` `list_by_card` | `cardId`, `cursor` | checklist `id`, `name`, `items[].id`, `.name`, `.state` |
| `update_checklist_item` | `<p>trelloWriteChecklist` `update_item` | `checklistId`, `itemId`, `checked: true` | |
| `move_card` | `<p>trelloWriteCard` `move` | `cardId`, `listId` | |
| `add_comment` | `<p>trelloWriteCard` `add_comment` | `cardId`, `text` | |
| `add_card_to_list` | `<p>trelloWriteCard` `create`, then `attach_label` per label id | `listId`, `name`, `desc`; then `cardId`, `labelId` | `id`, `url` |
| `create_checklist` | `<p>trelloWriteChecklist` `create` | `cardId`, `name` | `id` |
| `add_checklist_item` | `<p>trelloWriteChecklist` `add_item` | `checklistId`, `text`, `pos: "bottom"` | |
| `create_label` | `<p>trelloWriteBoard` `create_label` | `boardId`, `name`, no `color` | `id` |
| `get_health` | none | | |

- A checklist item is complete when its `state` is `complete`, Trello's check-item state value.
- **Labels on a new card.** A failed `attach_label` after `create` succeeded prints `Trello: label skipped: <error>` and the remaining steps run, then prints `Trello: add label "<name>" to the card by hand`, as the custom-field failure does today, because the back-link is what stops a second card.

## 2. Labels are created with no color

- `parent-card.md` creates a missing repo-name label with `create_label` and no `color` argument, because Gary's official-server session made the symplexi repo labels with `Color: none` (2026-12-21).
- When the server refuses the call for a missing `color`, as a session checked here on 2026-12-21 did ("Missing required field \"color\" for action \"create_label\""), the step creates no label and prints `Trello: no label "<name>" on the board, so add it with no color`, and the card is made without that label, as the step does today without the create tool. No color is ever passed, because a colored label is not what the board owner chose.

## 3. Custom fields are removed

- `integrations.trello.customField.name` and `.value` move from `keys` to `retired` in `contracts/driver.schema.json` and its five plugin copies, with the reason `no reader`, so the bootstrapper's `update` unsets them from a consumer's `driver.json`.
- `read-config.js` stops reading `customField`, and its tests drop the custom-field cases. The feeder's `scripts/config.js` output loses `integrations.trello.customField`, because it prints the schema's `keys`, and `config.test.js` drops its custom-field cases. A `customField` node left in a `driver.json` is ignored, as any other unread `integrations.trello` key is today.
- Both Trello references and `parent-card.md` drop every custom-field read, write, eligibility clause and printed line. A card is eligible when its labels hold every configured label id, and with no `labels` every card is eligible.
- The bootstrapper's `skills/plan/references/entries.md` drops the two custom-field rows.

## 4. Docs and tests

- `plugins/milestone-driver/docs/driver-config.md`, both READMEs' Trello paragraphs, `.project/config-catalog.md` and `.project/environment.md` name the official server (`https://mcp.trello.com/v1`) as the only Trello server and drop every custom-field and `server 1.8.1 or later` sentence.
- `close-out.test.js`, `create-skill.test.js`, `docs.test.js`, `config.test.js`, `read-config.test.js`, `write-config.test.js` and `tests/schemas.test.js` assert the new call order, the official tool names (`[A-Za-z]` after the prefix), the presence rule and its lines, and the absence of every `mcp__trello__` and custom-field string in the references and docs.
- Each Trello reference keeps its 60-line cap. A reference that would pass it moves the call table to a `trello-tools.md` beside it, one copy in each plugin, and `tests/contracts.test.js` asserts the two copies are byte-equal, because no plugin reads another's folder.

## Release

The last issue sets milestone-driver and milestone-feeder to 3.0.0, milestone-bootstrapper to 1.4.2, milestone-designer to 1.0.7 and milestone-coherence-reviewer to 1.1.4 in each `plugin.json`, adds each `CHANGELOG.md` entry, and moves the five values in `VERSIONS` of `tests/cut-over.test.js`. The driver and feeder entries say the delorenj server and `integrations.trello.customField` are no longer supported, and that a shared board marks a project with `integrations.trello.labels`.

## Names consumer repos will hold

- `integrations.trello.boardId`, `lists.*` and `labels` keep their names and meanings.
- The back-link line `<!-- trello: <card-url> -->`, the checklist name `Issues` and the item `#<n> - <issue title>` keep their bytes (`contracts/trello.json`).

## Outside this repo

- Consumers connect the official server once, `claude mcp add --transport http <name> https://mcp.trello.com/v1` and sign in through `/mcp`, and remove the delorenj entry from their `.mcp.json`.
