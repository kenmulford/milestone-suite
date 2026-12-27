# Trello tools

The call table of the official Trello MCP server (`https://mcp.trello.com/v1`). `<p>` is the name of the session tool that ends in `__trelloReadList`, with `trelloReadList` removed, because the consumer picks the server's name. Each tool takes an `action` argument. Every id the server takes and returns is an ARI, and its write tools reject URLs and short links, so a card that starts from a URL is read with `trelloReadCard` `get` first and its `id` is used after.

Each step calls the official tool of this table, and no other Trello tool is called (brief: Trello through the official server only, section 1 (Calls)).

| Today | Official tool and action | Arguments | Fields the steps compare |
| --- | --- | --- | --- |
| none | `<p>trelloReadBoard` `get` | `boardId` holding `https://trello.com/b/<boardId>` | `id` |
| none | `<p>trelloReadBoard` `list` | `filter: "all"`, `cursor` | `cards.nodes[]` holds the boards: `.id`; paging in `pageInfo` |
| `get_lists` | `<p>trelloReadList` `list_by_board` | `boardId`, `cursor` | `lists[].id`, `.name` |
| `get_cards_by_list_id` | `<p>trelloReadCard` `list_by_list` | `listId`, `cursor` | `cards.nodes[].id`, `.name`, `.url`, `.labels[].id` |
| `get_card` | `<p>trelloReadCard` `get` | `cardIdOrUrl` | `id`, `url`, `board.id`, `list.name`, `labels[].id` |
| `get_board_labels` | `<p>trelloReadBoard` `list_labels` | `boardId`, `cursor` | `labels[].id`, `.name` |
| `get_card_comments` | `<p>trelloReadCard` `list_comments` | `cardIdOrUrl`, `cursor` | `comments[].text` |
| `get_checklist_items` | `<p>trelloReadChecklist` `list_by_card` | `cardId`, `cursor` | checklist `id`, `name`, `items[].id`, `.name`, `.state` |
| `update_checklist_item` | `<p>trelloWriteChecklist` `update_item` | `checklistId`, `itemId`, `checked: true` | |
| `move_card` | `<p>trelloWriteCard` `move` | `cardId`, `listId` | |
| none | `<p>trelloWriteCard` `update` | `cardId`, `desc` | |
| `add_comment` | `<p>trelloWriteCard` `add_comment` | `cardId`, `text` | |
| `add_card_to_list` | `<p>trelloWriteCard` `create`, then `attach_label` per label id | `listId`, `name`, `desc`; then `cardId`, `labelId` | `id`, `url` |
| `create_checklist` | `<p>trelloWriteChecklist` `create` | `cardId`, `name` | `id` |
| `add_checklist_item` | `<p>trelloWriteChecklist` `add_item` | `checklistId`, `text`, `pos: "bottom"` | |
| `create_label` | `<p>trelloWriteBoard` `create_label` | `boardId`, `name` | `id` |
| `get_health` | none | | |

`get_health` maps to none, because the official server has no health call and tool presence answers it.

Every list action pages until `pageInfo.hasNextPage` or `hasMore` is false, because pages hold 25 items by default. (brief: Trello through the official server only, section 1 (Paging)). The next call passes `pageInfo.endCursor` or `nextCursor` as `cursor`.

No color is ever passed, because a colored label is not what the board owner chose. (brief: Trello through the official server only, section 2). The `create_label` call passes `boardId` and `name` and never a `color`.

A checklist item is complete when its `state` is `complete`, Trello's check-item state value.
