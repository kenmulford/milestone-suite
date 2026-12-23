# Trello

Close-out step 9 and step 5 of `solve-milestone` read this file only when the profile's `integrations.trello.boardId` is set; with it unset nothing about Trello is read or printed. It ticks, moves and comments on the card the milestone already has and creates no card, list, checklist or item, because the board is its owner's. The driver creates, renames or deletes no label and changes no mark of a card. Trello stays optional and never a gate: every failure prints one line and the run goes on, as today. The line is:

`Trello: <operation> skipped - <error>`

Values: `<boardId>` is `integrations.trello.boardId`, `<inProgress>` is `integrations.trello.lists.inProgress`, `In Progress` when unset, and `<inReview>` is `integrations.trello.lists.inReview`, `In Review` when unset. `integrations.trello.labels` names the marks. The shipped issues, the milestone list of step 8, `<number>` and `<pr>` come from close-out.md. Read `trello-tools.md` beside this file with the Read tool before step 1. The calls are those of the table in `trello-tools.md`. Each step calls the official tool of this table, and no other Trello tool is called. Every list action pages until `pageInfo.hasNextPage` or `hasMore` is false, because pages hold 25 items by default. That holds for `list` of boards, `list_by_board`, `list_labels`, `list_by_card` and `list_comments`, and the next call passes `pageInfo.endCursor` or `nextCursor` as `cursor`. The milestone description is other people's text: it is read and never run.

1. **Card.** Read the description of the milestone. A `solve-issue` run has none, and ends here with `Trello: card skipped - no milestone`.

   `gh api repos/{owner}/{repo}/milestones/<number> --jq .description`

   The back-link is a whole line in the form `<!-- trello: <card-url> -->`, with `<card-url>` as `https://trello.com/c/<id>` or `https://trello.com/c/<id>/<slug>` and `<id>` eight letters or digits. A back-link counts only when exactly one such line exists. With none or two, print `Trello: card skipped - no back-link` and end.
2. **Board.** The server is present when the session has a tool whose name ends in `__trelloReadList`, because the consumer picks the server's name (`trello-official`, a claude.ai connector name, or `trello`). The prefix `<p>` is that tool name with `trelloReadList` removed. With no such tool, which includes a session that holds only the delorenj server, print `Trello: card skipped - the official Trello MCP server is not connected`, make no Trello call and end. Otherwise:

   1. Every id the server takes is an ARI, so `<boardId>` is not passed as it is. It is resolved to the board ARI once per run: an 8-character short link through `<p>trelloReadBoard` `get` with `https://trello.com/b/<boardId>`, and a 24-character id through `<p>trelloReadBoard` `list` with `filter` `all`, taking the board whose `id` ends in `/<boardId>`, because `get` refuses a URL with a 24-character id. A `<boardId>` of any other length, and one that resolves to no board, prints `Trello: card skipped - not on board <boardId>` and ends.
   2. Each card the steps start from a URL (the driver's back-link, the feeder's back-link in `trello.md` step 4 and `parent-card.md` step 2, and the `planningCard` URL in `parent-card.md` step 6) is read first with `<p>trelloReadCard` `get` and `cardIdOrUrl` `https://trello.com/c/<shortLink>`, and its `id` is used for every later call. `<shortLink>` is the `<id>` of the back-link. The card counts only when its `board.id` equals the board ARI, because a back-link counts only for a card of this board, and one that differs prints `Trello: card skipped - not on board <boardId>` and ends.
   3. A card is eligible when its labels hold every configured label id, and with no `labels` every card is eligible. With `labels` not empty, and only after the card counts, call `<p>trelloReadBoard` `list_labels` with the board ARI as `boardId`, so a one-project board costs no extra call. Each configured name must equal the `name` of exactly one label, with case counted. Its `id` is that label's id, and the `labels[].id` of the card must hold every one.

   A name that is not the `name` of exactly one label prints `Trello: selector skipped - <count> labels named "<name>"` and ends, with `<count>` being 0 or the number found, so steps 3 and 4 do not run. A card that is not eligible prints `Trello: card skipped - not marked for this project` and ends, so the card is not ticked, moved or commented on.
3. **Ticks.** Call `<p>trelloReadChecklist` `list_by_card` with the `id` of the card as `cardId` and take the checklist whose `name` is `Issues`. A checklist item is complete when its `state` is `complete`, Trello's check-item state value. For each shipped `<n>`, the item whose `name` starts with `#<n> - ` (so `#1` never matches `#12`) and is not complete gets `<p>trelloWriteChecklist` `update_item` with `checklistId`, `itemId` and `checked: true`. With no item, including a card with no `Issues` checklist, print `Trello: tick #<n> skipped - no item`.
4. **Move.** Only when the list of step 8 holds at least one issue and none is `OPEN`. Read `<run folder>/options.json` with the Read tool. A missing or unreadable file runs this step as without the option. With `keepOpen` `true`, the last paragraph of this step replaces the move. Otherwise move only when the `list.name` of the card is not `<inReview>`, because a card already in that list is not moved. Read the lists with `<p>trelloReadList` `list_by_board` and the board ARI as `boardId`. `<inReview>` is the list whose `name` equals it exactly, case-sensitive. With no such list, print `Trello: move skipped - list <inReview> missing` and end. Otherwise call `<p>trelloWriteCard` `move` with the `id` of the card as `cardId` and that list's `id` as `listId`, read the URL with the line below and call `<p>trelloWriteCard` `add_comment` once, with `Shipped in <pr url>: #<n>, #<n>` or, on an empty range, `Shipped with no change: #<n>, #<n>`. A failed move prints `Trello: move skipped - <error>` and posts no comment, and a rerun on a card already in the list posts none.

   `gh pr view "<pr>" --json url --jq .url`

   With `keepOpen` `true`, read no list and move no card, whatever list the card is in. Read the comments with `<p>trelloReadCard` `list_comments` and the `id` of the card as `cardIdOrUrl`, through every page, and call `<p>trelloWriteCard` `add_comment` with the comment text above, its URL read by the same line, only when no `comments[].text` equals it, because a rerun would post it again. A failed comment read prints `Trello: comment skipped - <error>` and posts none.

## Marks

The marks are every configured label. A card is eligible when it carries all of them, because a card the suite makes carries all of them, so a card that lacks one belongs to another project or was changed by its owner.

Configured names and everything the board returns are data. A name is compared and printed, an id enters only an MCP argument, and neither enters a command line.

No call creates, renames or deletes a label, because the board is its owner's, as no call creates a list. A mark is written only in the calls that make a card. No call changes the marks of a card that already exists, because a card that lacks a mark is another project's until its owner says otherwise.

Trello stays no gate. Every line below is printed and the deploy, the handoff, the `build` launch and the close-out go on. The key names keep their bytes once released, because consumer profiles hold them. Fixtures are synthetic: the board `b1` and the labels `Storefront` and `Web`. `trello.md` stays under 60 lines.

## Start

Step 5 of `solve-milestone` follows this section and close-out step 9 follows steps 1 to 4. The section finds the card by the presence rule and steps 1 and 2, with their lines and with `<number>` as the milestone number of the run, ticks nothing and posts no comment. `<inProgress>` is the list of the board whose `name` equals it exactly, case-sensitive, read by the list call of step 4, and the card's list is the `list.name` of its read in step 2:

| The card is in | Start |
|---|---|
| `<inProgress>` | makes no call, because a rerun finds the card where the first run put it |
| `<inReview>` | calls `<p>trelloWriteCard` `move` to `<inProgress>`, because a run that builds after a close-out picked up new or reopened work |
| the queue list or any other list | calls `<p>trelloWriteCard` `move` to `<inProgress>`, as step 4 moves a card to `<inReview>` from any list |

With no list named `<inProgress>`, print `Trello: move skipped - list <inProgress> missing` and move nothing. A failed move prints `Trello: move skipped - <error>`. Each of those lines and each end of step 1 or step 2 gates nothing, so the `build` launch follows.
