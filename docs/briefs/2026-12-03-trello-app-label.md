# Brief: one project's cards on a shared Trello board (milestone-suite)

A repo names the custom field value and the labels that mark its cards on a board several projects share. The suite then reads only cards that carry those marks and sets them on every card it makes.

**Goal.**
- A board unique to one project works as it does today when the new keys are absent.
- A profile names the project's marks once: one custom field with its value, one or more labels, or both.
- Read: `create`, the driver's start move and the driver's close-out act only on a card that carries every mark, so a card of another project is never adopted, ticked, moved or commented on.
- Write: every card `create` makes carries every mark.

**Source.** The request (the team's Tech PM, relayed by Ken 2026-12-03): a board either belongs to one project or manages several smaller ones, and on a shared board he separates the projects with a Trello custom field and labels. He wants to point a repo at the shared board, name the field with this project's value and the labels, and have the suite "read eligible cards and create new cards/milestones" by them.

The phrase means the suite as it works today (Ken, 2026-12-03): a milestone starts from `solve-milestone`, `create` writes its card, and the suite reads the board when it moves a card between lists as the work progresses. A card never seeds a milestone. A milestone carries no Trello mark, because its link to the card is the back-link in its description.

Verified on 2026-12-03 against `develop` at `a6cebb9`, the Trello MCP server `@delorenj/mcp-server-trello` 1.8.1 (the newest stable release on npm that day, whose tool names are the `mcp__trello__*` names the suite calls), Trello's OpenAPI file `https://developer.atlassian.com/cloud/trello/swagger.v3.json` and Trello's guide `https://developer.atlassian.com/cloud/trello/guides/rest-api/getting-started-with-custom-fields/`.

| Fact | Where it is |
|---|---|
| `create` picks a card by three rules: the back-link of the milestone, then the first card in the queue list whose name equals the milestone title, then a new card. None checks whose card it is | step 3, "Find the card", of `plugins/milestone-feeder/skills/create/trello.md` |
| The driver takes the back-link and walks the board's lists for a card whose `shortLink` matches, "because a back-link counts only for a card of this board". It calls six tools and "creates no card, list, checklist or item" | steps 1 and 2 of `plugins/milestone-driver/skills/solve-milestone/references/trello.md` |
| The driver's Start section finds the card by steps 1 and 2 of the same file and moves it to `<inProgress>`. Step 5 of `solve-milestone` follows it after `brief` and before the `build` launch | the Start section of `references/trello.md`, step 5 of `plugins/milestone-driver/skills/solve-milestone/SKILL.md` |
| No skill reads a card's content. `plan` takes "<brief path, #n or text>" | `argument-hint` of `plugins/milestone-feeder/skills/plan/SKILL.md` |
| The server reads and sets both kinds of mark, so no script calls Trello and the suite still "holds no key" | the rows below, `.project/config-catalog.md`, Third-party API keys |
| `get_board_custom_fields` takes `boardId` and returns each field's `id`, `name` and `type`, and for a `list` field its `options` with each option's `id` and `value.text` | `registerTool("get_board_custom_fields")` in server 1.8.1, the `CustomField` schema of the OpenAPI file |
| `update_card_custom_field` takes `cardId`, `customFieldId`, `type` and `value`. For `type` `list` it sends `idValue` on `PUT /cards/{idCard}/customField/{idCustomField}/item` | `registerTool("update_card_custom_field")` and `updateCardCustomField` |
| The two custom field tools are in the 1.8.1 build and absent from the 1.7.1 build, and 1.8.0 "failed to start via npx/bunx" | both builds, the server's `CHANGELOG.md` under 1.8.1 |
| "Values for definitions are set on cards within the board via `customFieldItems`." "Each card may have up to one `customFieldItem` per custom field on a board." A dropdown item holds `idCustomField` and `idValue`, the option's id | the guide, Quick Overview and its card example |
| `get_card` sends `customFieldItems: true` and `labels: true` and returns the card as Trello sent it, with `idLabels` and `customFieldItems`. `get_cards_by_list_id` sends `fields` only, so its cards hold no `customFieldItems` | `getCard`, `getCardsByList` |
| `add_card_to_list` takes `labels`, "Array of label IDs to apply to the card", and sends it as `idLabels` of `POST /cards`. `POST /cards` has no custom field parameter, so a card with a field takes two calls | `registerTool("add_card_to_list")` and `addCard`, the OpenAPI file |
| `get_board_labels` takes `boardId` and returns each label's `id`, `name` and `color`, at most 50, because it sends no `limit` and Trello's default is 50 | `getBoardLabels`, `GET /boards/{id}/labels` |
| `get_board_labels` and `get_board_custom_fields` read the server's own default board when `boardId` is absent | `getBoardLabels`, `getBoardCustomFields` |
| The one tool that writes labels on a card that exists is `update_card_details`, and its `labels` replaces the card's whole set | `updateCard` sends `idLabels` on `PUT /cards/{id}`, and no tool calls `POST /cards/{id}/idLabels` |
| `move_card` sends `idList`, `idBoard` and `pos` only, so marks set when the card is made stay on it through the driver's moves | `moveCard` |
| Names are not unique. "naming collisions can happen easily", a label's `name` has a minimum length of 0, and the OpenAPI file states no uniqueness rule for labels or options | the guide, the `Label` schema |
| `config.js` prints every schema key under `integrations.trello.` with no code change. A scratch copy with the three keys added printed `"customField":{"name":null,"value":null},"labels":[]` and the set values | `SOURCES` and `readConfig` in `plugins/milestone-feeder/scripts/config.js`, run 2026-12-03 |
| The driver keeps three Trello leaves, `boardId`, `lists.inProgress` and `lists.inReview`, and drops the rest | `readIntegrations` in `plugins/milestone-driver/scripts/read-config.js` |
| Feeder 2.0.2 and driver 2.1.0, the released versions, exit 0 on a profile that holds the three keys and ignore them, so those versions act on a shared board unfiltered | `config.js` and `read-config.js` run on such a profile, 2026-12-03 |
| `write-config.js` refuses a `--set` of a key its schema copy lacks, with "is an unknown key", and accepts the type `string[]` | `parseEdits` in `plugins/milestone-bootstrapper/scripts/write-config.js` |
| `read-config.js` prints a list name only when the profile holds it, and `trello.md` supplies the defaults: `In Progress` and `In Review` when unset | `readIntegrations`, the Values paragraph of `references/trello.md` |
| A `solve-issue` run has no card: "Trello ends at its first step with `Trello: card skipped - no milestone`" | Differences of `plugins/milestone-driver/skills/solve-issue/SKILL.md` |

**How to plan and build it:**
- One milestone, titled `Trello shared boards`, of four issues. Issue 1 comes first, issues 2 and 3 each depend on it alone, and issue 4 is last. Every issue cites this file.
- Each issue writes its tests first and ends green on `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"` and `node scripts/preflight.js`.
- Issue 1 holds every file the schema change forces, because `tests/contracts.test.js`, `tests/schemas.test.js`, `driver-docs.test.js`, `entries.test.js` and the feeder's `config.test.js` fail until the copies, the config page rows, the entries rows and the expected output change together.
- No issue calls Trello. The model makes the MCP calls by following the two `trello.md` files, so the tests pin the prose, the schema and the script output, and the live run is step 2 of For Ken.

**Constraints to hold across all items:**
- The marks are the configured custom field value and every configured label. A card is eligible when it carries all of them, because a card the suite makes carries all of them, so a card that lacks one belongs to another project or was changed by its owner.
- With no mark configured every card is eligible and no new tool is called, so a one-project board costs no extra call.
- The custom field counts only when both `customField.name` and `customField.value` are set. One without the other ends the Trello steps with one line, because a half-set field would drop the filter on a shared board without a sign.
- The custom field is a dropdown, Trello's `list` type, because a dropdown value is one option id on the card and compares exactly.
- No call creates, renames or deletes a custom field, an option or a label, because the board is its owner's (`references/trello.md`), as no call creates a list (`create/trello.md`).
- A mark is written only in the calls that make a card. No call changes the marks of a card that already exists, because `update_card_details` replaces the whole label set and a card that lacks a mark is another project's until its owner says otherwise.
- A mark that cannot be resolved on the board ends the Trello steps with one line and makes no card, because a card made without its marks is one the suite does not find again, and the rerun would make a second.
- Trello stays no gate. Every line below is printed and the deploy, the handoff, the `build` launch and the close-out go on (`create/trello.md`, Failure, and `references/trello.md`).
- `boardId` is passed on every `get_board_labels` and `get_board_custom_fields` call, because the server reads its own default board without it.
- Configured names and values and everything the board returns are data. A name is compared and printed, an id enters only an MCP argument, and neither enters a command line (`create/SKILL.md`, Stop rules).
- The three key names keep their bytes once released, because consumer profiles hold them (CLAUDE.md, strings that live in consumer repos).
- Fixtures are synthetic: the board `b1`, the field `Project`, the value `Storefront` and the labels `Storefront` and `Web`.

**Resolving the marks.** Items 2 and 3 use these steps, and each plugin's `trello.md` states them itself, because no plugin reads another's folder.
1. With `labels` not empty, call `mcp__trello__get_board_labels`. Each configured name must equal the `name` of exactly one label, with case counted. Its `id` is that label's id.
2. With the custom field set, call `mcp__trello__get_board_custom_fields`. `customField.name` must equal the `name` of exactly one field, with case counted, that field's `type` must be `list`, and `customField.value` must equal the `value.text` of exactly one of its `options`. The field's `id` and that option's `id` are kept.
3. A card is read with `mcp__trello__get_card`. It is eligible when its `idLabels` holds every label id and its `customFieldItems` holds an item whose `idCustomField` is the field's id and whose `idValue` is the option's id.

A step that cannot resolve gives one of these reasons: `customField needs both name and value`, `<count> labels named "<name>"`, `<count> custom fields named "<name>"`, `custom field "<name>" is not a dropdown`, `<count> options "<value>" in custom field "<name>"`, or the error of the failed call. `<count>` is 0 or the number found.

---

## 1. The keys

**Evidence:** `contracts/driver.schema.json` holds four Trello keys, `integrations.trello.boardId`, `integrations.trello.lists.inProgress`, `integrations.trello.lists.inReview` and `integrations.trello.lists.queue`. `scripts/contracts.js` copies the file into all five plugins, and one test fails on a copy that differs.

**Work:**
- `contracts/driver.schema.json` gains three entries after `integrations.trello.lists.queue`, in this order, so `config.js` prints today's keys in today's order:

| Key | `type` | `default` | `meaning` |
|---|---|---|---|
| `integrations.trello.customField.name` | `string` | `null` | Name of the dropdown custom field that marks this project's cards on a shared board, matched case-sensitively and never created. |
| `integrations.trello.customField.value` | `string` | `null` | Text of that field's option for this project, matched case-sensitively and never created. |
| `integrations.trello.labels` | `string[]` | `null` | Names of the labels every card of this project carries, matched case-sensitively and never created. |

- The values are names, because the three `lists.*` keys hold names and a profile then reads like its board.
- `node scripts/contracts.js` writes the five copies.
- `tests/schemas.test.js`: the three keys join the list of "driver keys are exactly the listed keys".
- `plugins/milestone-driver/docs/driver-config.md` gains one row per key with its type, the default `none`, and what the start move and the close-out do with it (item 3).
- `plugins/milestone-bootstrapper/skills/plan/references/entries.md` gains one row per key: `when shown`, "An existing driver.json value only", "The existing value only." `plan` proposes no value of its own, because it calls no Trello tool and a name the board lacks ends every Trello step.
- `plugins/milestone-bootstrapper/tests/write-config.test.js`: a `--set` of each key on a profile that holds `boardId` and `lists.queue` writes it and keeps both.
- `plugins/milestone-feeder/tests/config.test.js`: the expected `integrations` objects gain `customField: { name: null, value: null }` and `labels: []`, and new cases cover set values and wrong types. `config.js` does not change.

**Acceptance:**
- `node plugins/milestone-feeder/scripts/config.js` prints `"customField":{"name":null,"value":null},"labels":[]` for a profile without the keys, and the set values for a profile that sets them.
- A `labels` of `"Storefront"` exits 3 with `driver.json: integrations.trello.labels must be an array of strings`. A `customField` of `"Project"` exits 3 with `driver.json: integrations.trello.customField must be an object`.
- The six `driver.schema.json` files are byte-equal, and the config page and `entries.md` each hold exactly one row per key.

## 2. `create` reads and writes by the marks

**Evidence:** rule one of step 3 of `create/trello.md` uses the back-linked card "as the URL names it", rule two takes "the first card whose name equals the milestone title exactly", and rule three calls `mcp__trello__add_card_to_list` with the queue list id and the milestone title alone. Step 1 of `create/SKILL.md` keeps `boardId` and `lists.queue`, and step 5 hands them to `trello.md`.

**Work:**
- `create/SKILL.md` step 1 also keeps `customField.name`, `customField.value` and `labels`, and step 5 hands them to `trello.md`. With `boardId` null the step is skipped as today, whatever the three hold.
- `create/trello.md` gains a step between "Find the list" and "Find the card" that resolves the marks. A reason prints `Trello: selector skipped: <reason>`, in the form of its Failure section, and no later step runs.
- Rule one, with a mark configured: the back-linked card is read and used only when it is eligible. Otherwise print `Trello: card skipped: the back-linked card is not marked for this project` and run no later step. No other rule runs, because the back-link stays in the description and a new card would be made on every rerun.
- Rule two, with a mark configured: each card whose name equals the milestone title is read, in list order, and the first eligible one is taken. A card of another project with the same title is passed over.
- Rule three: `mcp__trello__add_card_to_list` gets the label ids as `labels`. With the custom field set, the next call is `mcp__trello__update_card_custom_field` with the card's id, the field's id, `type` `list` and the option's id as `value`.
- A failed `update_card_custom_field` call prints `Trello: custom field skipped: <error>`, and steps 4 and 5 still run, because the back-link is what stops a second card. The Failure section names this as the one failure that does not end the remaining steps.
- The Failure section gains "no call creates a label, a custom field or an option" beside "no call creates a list".
- A second `create` finds the card by its back-link, finds it eligible and writes no mark.
- `plugins/milestone-feeder/README.md`: the Trello paragraph states the three keys, that a card must carry every mark to be used, that a missing field, option or label is never created, that a card which already exists is marked by its owner on the board, and that the custom field needs server 1.8.1 or later. The `integrations.trello` row of the key table names `boardId`, `lists.queue`, `customField` and `labels`.
- `plugins/milestone-feeder/tests/create-skill.test.js` pins the acceptance lines below.

**Acceptance:**
- In `trello.md`, `mcp__trello__get_board_labels` and `mcp__trello__get_board_custom_fields` first appear after `mcp__trello__get_lists` and before `mcp__trello__add_card_to_list`, and `mcp__trello__update_card_custom_field` first appears after `mcp__trello__add_card_to_list` and before `mcp__trello__get_checklist_items`.
- `trello.md` holds the three printed lines and the five worded reasons word for word, the text "no call creates a label, a custom field or an option", and none of `mcp__trello__create_label`, `mcp__trello__update_label`, `mcp__trello__delete_label` and `mcp__trello__update_card_details`.
- `trello.md` states that with no mark configured none of `get_board_labels`, `get_board_custom_fields`, `get_card` and `update_card_custom_field` is called.
- Step 1 of `SKILL.md` names the three keys, and the step "Mirror to Trello" hands them to `trello.md`.
- `trello.md` stays under 60 lines and `SKILL.md` under 500, as `create-skill.test.js` already requires.

## 3. The driver acts only on the project's card

**Evidence:** step 2 of `solve-milestone/references/trello.md` accepts any card of the board whose `shortLink` matches the back-link, and "The milestone description is other people's text". Its Start section finds the card by steps 1 and 2, so it moves any such card to `<inProgress>`. `readIntegrations` in `read-config.js` keeps `boardId`, `lists.inProgress` and `lists.inReview` alone. `close-out.test.js` records the digest of `trello.md` and pins "calls only the six tools".

**Work:**
- `read-config.js` also keeps `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels`, each checked for its type, and prints none that the profile leaves out.
- `references/trello.md` names the three among its values. With a mark configured, step 2 ends by resolving the marks and reading the card, so the Start section, which finds the card by steps 1 and 2, checks the marks too and no step is renumbered.
- A reason prints `Trello: selector skipped - <reason>` and the steps end. A card that is not eligible prints `Trello: card skipped - not marked for this project` and the steps end, so no item is ticked and the card is not moved or commented on. At the start the `build` launch follows either line.
- `Trello: card skipped - not on board <boardId>` keeps its bytes and its rule.
- The tool list grows from six to nine with `mcp__trello__get_board_labels`, `mcp__trello__get_board_custom_fields` and `mcp__trello__get_card`. The file keeps "creates no card, list, checklist or item".
- `plugins/milestone-driver/README.md` and the three rows of `docs/driver-config.md` state that the start move and the close-out skip a card that lacks a mark and that the custom field needs server 1.8.1 or later.
- `close-out.test.js` records the new digest, pins the nine tools and the two lines, and `read-config.test.js` covers the three leaves.

**Acceptance:**
- `node plugins/milestone-driver/scripts/read-config.js` prints `customField` and `labels` under `integrations.trello` for a profile that sets them, prints neither for one that does not, and exits 3 naming the key for a `labels` that is a string.
- `trello.md` calls exactly the nine tools, holds both lines and the five worded reasons word for word, places `mcp__trello__get_card` before `mcp__trello__update_checklist_item` and before the Start section, and stays under 60 lines.
- `trello.md` states that with no mark configured none of the three added tools is called.

## 4. Versions and changelogs

**Evidence:** on 2026-12-03 `main` and the GitHub releases hold bootstrapper 1.1.0, designer 1.0.1, feeder 2.0.2, driver 2.1.0 and coherence-reviewer 1.0.1. Item 1 changes a file in all five plugins, and `tests/cut-over.test.js` requires a CHANGELOG heading for each `plugin.json` version.

**Work:** this is the last issue of the milestone, so it sets each `version` and adds each `CHANGELOG.md` entry, "because an installed plugin only updates when the version changes" (CLAUDE.md, Release rule).

| Plugin | From | To | The entry says |
|---|---|---|---|
| milestone-feeder | 2.0.2 | 2.1.0 | `create` uses only a card that carries the marks of `integrations.trello.customField` and `integrations.trello.labels`, sets them on a card it makes, creates no field, option or label, and calls four more tools: `get_board_labels`, `get_board_custom_fields`, `get_card` and `update_card_custom_field` |
| milestone-driver | 2.1.0 | 2.2.0 | the start move and the close-out skip a card that lacks a mark, `read-config.js` keeps the three keys, and three more tools are called |
| milestone-bootstrapper | 1.1.0 | 1.2.0 | `plan` carries existing values of the three keys, and `write-config.js` accepts them |
| milestone-designer | 1.0.1 | 1.0.2 | the `driver.schema.json` copy gains the three keys |
| milestone-coherence-reviewer | 1.0.1 | 1.0.2 | the `driver.schema.json` copy gains the three keys |

The feeder, the driver and the bootstrapper take a minor version because each gains behavior behind new keys, and the other two take a patch because neither reads them (`.project/conventions.md`, Versioning). The feeder and driver entries each state that a profile which sets the mark keys needs feeder 2.1.0 and driver 2.2.0, because earlier versions ignore them and act on the board unfiltered.

**Acceptance:** the five versions are the ones above, each CHANGELOG holds a heading for its version, and `node scripts/preflight.js` exits 0.

---

## For Ken

No issue is made from this section.

1. Confirm the three key names in the first row of Open, and fenced before the release pull request from `develop` to `main`, because a rename after it breaks every profile that holds them.
2. After the milestone merges, one live run on a throwaway board on a Trello plan with custom fields. The board has the lists `Queue`, `In Progress` and `In Review`, a dropdown field `Project` with the options `Storefront` and `Billing`, and a label `Storefront`. The throwaway repo's `driver.json` holds the board's id, `"customField": { "name": "Project", "value": "Storefront" }` and `"labels": ["Storefront"]`.
   - Make a card by hand in `Queue` with the plan's milestone title and `Project` set to `Billing`. Run `/milestone-feeder:create`. Passing is a second card that carries `Project` `Storefront` and the label, with the checklist and the back-link, and the hand-made card unchanged.
   - Run `create` on the same plan again. Passing is no third card and no change to either card.
   - Start the driver on the milestone. Passing is that the suite's card moves from `Queue` to `In Progress` before `build` starts, with no comment, and the hand-made card stays in `Queue`.
   - Let the driver finish the milestone. Passing is that the suite's card is ticked and moved to `In Review`.
   - On a second milestone, change the card's `Project` to `Billing` before the driver starts. Passing is the line `Trello: card skipped - not marked for this project` at the start and at the close-out, a build that runs, and a card that is not ticked or moved.
   - Set `customField.value` to an option the board lacks and run `create` on a third plan. Passing is `Trello: selector skipped: 0 options "<value>" in custom field "Project"` and no card.
3. Before a repo that already has cards sets the keys, its owner marks those cards on the board, because a card that lacks a mark is skipped from then on.

## Open, and fenced

Each row has a default. The build uses it until Ken says otherwise.

| Question | Default |
|---|---|
| The key names, a one-way door once a consumer profile holds them | `integrations.trello.customField.name`, `integrations.trello.customField.value` and `integrations.trello.labels` |
| The field and the labels are both set | Both are required, and every label of the list is required |
| A field, an option or a label the board lacks | Not created. One line, and no Trello step runs |
| A custom field that is a text, number, date or checkbox field | Not supported. `custom field "<name>" is not a dropdown`, and no Trello step runs |
| A card that exists and lacks a mark: one made before the keys were set, or one whose custom field call failed | Skipped with one line. Its owner sets the mark on the board, and the next run uses it |
| A run killed between the card and its custom field | The rerun makes a second card, and the owner archives the first. Trello makes no card with a custom field in one call |
| A board with more than 50 labels | A label past the first 50 reads as missing, and no Trello step runs. The server's `get_board_labels` takes no `limit` |
| Marks from the driver, such as a status label on the move to `In Review` | None |
| `plan` proposing a field, a value or a label from the repo name | No. The existing value only, as for the other Trello keys |
| A version for a plugin whose only change is its schema copy | A patch bump (CLAUDE.md, Release rule) |
| A Trello step in `docs/live-check.md` | Not added. The Trello mirror has no live step there today, and step 2 of For Ken holds the run |
