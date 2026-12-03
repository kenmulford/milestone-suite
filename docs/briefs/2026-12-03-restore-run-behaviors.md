# Brief: restore five run behaviors of the 1.x suite (milestone-suite)

The driver moves the Trello card to the in-progress list when a build starts, labels an open issue whose work exists and is not merged `in progress`, sets the version of a plugin repo from the milestone title, and writes a priced cost record at the end of every run. The bootstrapper gains a read-only `check` skill again.

**Goal.**
- The card follows the work: the driver moves it to the in-progress list when a build starts, and to the in-review list at the close-out as today.
- An open issue whose work exists on the run branch or in a commit a failed build left, and is not merged, carries `in progress`, and the label comes off when the issue ships.
- A repo with a root `.claude-plugin/plugin.json` gets its `version` set to the version the milestone title names, in its own commit on the run branch.
- Every run ends with a record of what it cost in dollars, per model and per agent, at a dated price list, and one board line with the total.
- `/milestone-bootstrapper:check` reports where `.project/library-manifest.md#Runtime & frameworks` and `driver.json` `domainSkills` no longer match the repo, and writes nothing.

**Source.** Ken, 2026-12-03: the five behaviors the 2.0 rewrite dropped come back, each in the 2.x shape (one run branch, the main session does every GitHub write, scripts print one JSON line).

Verified on 2026-12-03 against `develop` at `49117ab`, the driver 1.35.0 and bootstrapper 0.10.1 builds in the plugin cache, the transcripts of 31 sessions under `~/.claude/projects/`, and `https://platform.claude.com/docs/en/about-claude/pricing`.

| Fact | Where it is |
|---|---|
| `labels.json` holds nine labels: `blocked`, `needs design`, `needs decision`, `needs review`, `judgment call`, `ui`, `risk:light`, `risk:heavy`, `md-epic`. No `in progress` | `contracts/labels.json`, the test "labels.json holds the nine labels in order" of `tests/contracts.test.js` |
| "the nine labels" is pinned in CLAUDE.md (strings that keep their bytes), the bootstrapper's `apply/steps.md`, `plan/entries.md` row `labels`, README step 3 ("the missing labels of the nine"), `entries.test.js` ("The nine labels of"), and in `provision-labels.test.js` the lines `9 created, 0 present`, `0 created, 9 present`, `6 created, 3 present` and `3 of 9 labels present under other descriptions: 6 creates, 0 edits` with the create counts 9, 8 and 6 | those files |
| Driver 1.35.0 created `in progress` with color `1D76DB` and description `Branch open with partial or parked work; not yet done`, and added it when an issue parked with commits on its feature branch. It never removed it | `skills/setup/SKILL.md` and the park actions of `solve-issue/SKILL.md`, `not-buildable.md`, `parallel-waves.md` and `sequential-loop.md` in 1.35.0 |
| The 2.0 rewrite retired the label `in progress` and the keys `versioning` and `integrations.trello.lists.inProgress` as "no reader", and dropped the cost record, the version bump and the `check` skill | sections 2.9 and 4.10 of `docs/briefs/2026-11-30-suite-rewrite.md` |
| `driver.schema.json` retires 13 keys, `versioning` and `integrations.trello.lists.inProgress` among them. `scripts/contracts.js` copies it into all five plugins and `labels.json` into the bootstrapper, driver and feeder | `contracts/driver.schema.json`, `scripts/contracts.js` |
| Tests pin the retirements: the retired list of `tests/schemas.test.js`, "fewer than 13 retired keys" of `driver-docs.test.js`, `driver.json` retiring `versioning` in "a retired key has no row, and a key live in one schema is retired in another" of the bootstrapper's `entries.test.js`, the `versioning` retired-key cases and the dotted `integrations.trello.lists.inProgress` `--unset` cases of `write-config.test.js`, and the `inProgress: "x"` case of the feeder's `config.test.js` | those files |
| `feeder.json` has its own live key `versioning` (`semver` or `none`), which the feeder reads and the driver does not. `entries.md` holds the `driver.json` table before the `feeder.json` table, and "a key shared by two schemas needs a row in each" removes the first `versioning` row and expects `no row for feeder.json:versioning` | `contracts/feeder.schema.json`, `plugins/milestone-bootstrapper/skills/plan/entries.md`, `entries.test.js` |
| `readIntegrations` keeps two Trello leaves, `boardId` and `lists.inReview`, pinned by "only the two trello leaves are kept next to dropped ones". The test "an old-driver profile exits 0 and prints none of its dropped keys" holds `versioning: { file: "package.json" }` and `inProgress: "l0"`. A wrong type exits 3 with `driver.json: <key> must be <words>` | `plugins/milestone-driver/scripts/read-config.js`, `read-config.test.js` |
| `config.js` of the feeder prints every schema key under `integrations.trello.` with no code change | `SOURCES` and `readConfig` in `plugins/milestone-feeder/scripts/config.js` |
| Driver 1.35.0 moved the card from the queue list to the in-progress list after triage when at least one issue was not blocked, left it in place when every issue was parked, moved it from the in-review list back on a rerun, and left a card in any other list where it was. The 2.x driver moves it once, in step 4 of `trello.md`, from any list to `<inReview>`, "`In Review` when unset", only when no issue of the milestone is open, with six tools | "Step 2 - Move card" and "Convention 8" of `skills/solve-milestone/trello-sync.md` in 1.35.0, `plugins/milestone-driver/skills/solve-milestone/trello.md` (18 lines) |
| `trello.md` opens with "Close-out step 9 reads this file only when the profile's `integrations.trello.boardId` is set". Its digest and the digest of `close-out.md` are pinned, and it must stay under 60 lines and call only the six tools | `trello.md`, `DIGESTS` and the two tests of `close-out.test.js` |
| Step 5 runs `brief` and launches `build` in the same turn. "With no such issue and nothing folded the run ends." An entry at 8, 10 or 15 never runs steps 3 to 7 | `plugins/milestone-driver/skills/solve-milestone/SKILL.md` |
| `SKILL.md` holds 453 lines and 8,675 characters before `## Values`. Tests require under 500 lines and under 15,000 characters there | `SKILL.md`, `run-skills.test.js` |
| Step 8 runs `changelog.js --repo --run --title --entry-file`, which reads the profile with `readConfig`, writes the entry and returns `action` `added`, `appended`, `unchanged` or `skipped` (with `note` `no CHANGELOG.md`, or without a note on an empty range). The skill then commits `Add the CHANGELOG entry` and restores the file when the commit does not land. Step 9 item 9 returns to this commit, so step 8 runs more than once in a run | step 8 and step 9 of `SKILL.md`, `rangeHoldsChange` (not exported) in `plugins/milestone-driver/scripts/changelog.js` |
| The end rules say "It sets no version and creates no tag, release or `--admin` or `--auto` merge" and "The main session runs every `gh` write and every `git push` of steps 5 to 15 itself", each pinned | End and stop rules of `SKILL.md`, `run-skills.test.js` |
| Every end or stop after step 1 runs steps 16 and 17. Step 16 runs `engine.js clean --repo "<root>"` | End and stop rules and step 16 of `SKILL.md` |
| CLAUDE.md's release rule gives as its reason "the driver edits no version". This repo has no root `.claude-plugin/plugin.json` and its profile holds `"versioning": false`, pinned by `tests/house-rules.test.js` | `CLAUDE.md`, `.milestone-config/driver.json` |
| Driver 1.35.0 `versioning` on a milestone run: `false` never bumps, absent bumps when the title or description names one version, `true` asks on a miss, and a version already equal to the target is left. No root `.claude-plugin/plugin.json` meant no bump. A standalone `solve-issue` run bumped the patch part and asked a person for a larger size, and with nobody present kept the patch bump and added `judgment call` | `skills/solve-milestone/version-target.md`, `skills/solve-issue/version-bump.md` and `scripts/extract-version.sh` in 1.35.0 |
| The 1.35.0 extractor: a candidate is `[vV]?` then 2 to 4 dot-separated numeric parts with no leading zero, then an optional `-<prerelease>` and `+<build>` of letters, digits, `.` and `-`, with no letter, digit or dot touching either end. A `v` version counts anywhere in the title, a bare 3- or 4-part one only at the start or end, a bare 2-part one only as the whole title, and a 2-part one becomes `X.Y.0`. Two distinct versions are ambiguous | `scripts/extract-version.sh` and `tests/extract-version.cases.tsv` in 1.35.0 |
| The feeder puts a version in a title only when it infers the title: `<goal name> v<X.Y.Z>` or `v<X.Y.Z> - <goal name>`. An explicit title is used word for word, and `versioning: none` or a declined question gives a title with no version | step 3 of `plugins/milestone-feeder/skills/plan/SKILL.md` |
| `engine.js clean --repo` prints `{left: {worktrees, stashes, savedRefs}, lock, failed}`, removes nothing but this session's lock, reads no profile and refuses any flag but `--repo`. Each read is a `probe`: a failed one is named in `failed` and the lock release still runs | `usageProblem`, `probe` and `release` in `plugins/milestone-driver/scripts/engine/clean.js` |
| `readRunLog` reads the messages of `refs/remotes/origin/<integrationBranch>..<ref>`, and `issuesOf` returns the issues of their `Issue: #<n>` trailers. Step 14 merges with `--squash --delete-branch`, so a merged issue's commits stay in that range and the issue is told apart by being closed | `plugins/milestone-driver/scripts/engine/state.js`, step 14 of `SKILL.md` |
| `build` returns `failed` entries of `{issue, commit, failure}`, where `commit` is the last commit any try returned, or null. A kept worktree is listed by path and sha with no issue number | the header comment of `plugins/milestone-driver/workflows/build.js`, `listWorktrees` in `clean.js` |
| `state.js` treats only `needs decision`, `needs design` and `blocked` as deciding labels | `DECIDING` in `state.js` |
| `close-out.md` has ten steps. Step 3 reads `gh label list --limit 1000 --json name`, creates a missing label with the color and description of `labels.json` and never edits one. Step 7, Close, closes each shipped issue. Source reads `{number, state}` and no labels. `trello.md` and `SKILL.md` cite its steps by number ("Close-out step 9", "the list of step 8", "step 6 of `close-out.md`") | `plugins/milestone-driver/skills/solve-milestone/close-out.md`, `trello.md`, `SKILL.md` |
| "the labels the skill creates carry the bytes of labels.json" counts exactly two `gh label create` lines in `SKILL.md` | `run-skills.test.js` |
| `gh issue list --label "<name>" --state all --limit 1000 --json number --jq '.[].number'` prints nothing and exits 0 on a repo that lacks the label | run on 2026-12-03 |
| A task item's text survives compaction, and the epic path already stores `closed before: <count>` there | Task items and Epic children of `SKILL.md` |
| `CLAUDE_CODE_SESSION_ID` is set in Bash. The main transcript is `~/.claude/projects/<slug>/<sid>.jsonl`, an Agent-tool subagent's is `<sid>/subagents/agent-*.jsonl`, a subagent's own subagent sits in the same folder, and a workflow agent's is `<sid>/subagents/workflows/wf_<id>/agent-*.jsonl`. Each agent file sits beside an `agent-*.meta.json` that always holds `agentType`. Its `model` is an alias such as `sonnet` or is absent | this session, 2026-12-03 |
| An assistant line holds `message.id`, `message.model`, `timestamp` and `usage` with `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`, `cache_creation.ephemeral_5m_input_tokens`, `cache_creation.ephemeral_1h_input_tokens`, `speed`, `inference_geo` and `server_tool_use`. `message.model` was on all 43,441 assistant lines of 31 sessions. Each content block is its own line with the same usage: one main transcript held 277 assistant lines for 165 message ids. No message id repeated across files. A message of model `<synthetic>` holds four zero counts | those transcripts |
| A workflow's end notice reports `subagent_tokens`, `tool_uses` and `duration_ms` with no cache split and no dollars | the Workflow tool's completion `<usage>` |
| Per MTok on 2026-12-03: Opus 5.5 $4 input, $5 5m write, $8 1h write, $0.20 read, $20 output. Sonnet 5.5 $2, $2.50, $4, $0.10, $10. Fable 5.2 $8, $10, $16, $0.20, $40. Haiku 5.5 has two price tiers by prompt length. Fast mode and `inference_geo` `us` (1.1x) price differently, and web search is billed per search on top of tokens | Model pricing, Fast mode pricing, Data residency pricing and the web search price of the pricing page |
| Driver 1.35.0 wrote a cost record to `.milestone-config/.runtime/cost-records/` from the transcripts, with a hard-coded rate table and its source and date | `scripts/write-cost-record.sh` in 1.35.0 |
| `ensureRunFolder` makes the run folder under `.milestone-config/.runtime/driver/`, and `runtimeDir` prunes every entry of the runtime folder that was untouched for 30 days | `plugins/milestone-driver/scripts/shared/run-folder.js`, `MAX_AGE_MS` in `contracts/runtime-dir.js` |
| Bootstrapper 0.10.1 had a read-only `check` skill that reported `DRIFT` lines for `.project/library-manifest.md#Runtime & frameworks` and `driver.json` `domainSkills`, and never ran `update` | `skills/check/` in 0.10.1. Bootstrapper 1.0.0's CHANGELOG: "Removed: the `check` skill" |
| `plan` reads the repo at loop step 3 and proposes at step 4 by `entries.md`, whose rows `Runtime & frameworks` ("Each with its pinned version") and `domainSkills` ("exact `plugin:skill` names whose description names the repo's stack") are the old check's two scopes. Step 3 counts a value of an existing config file as shown, the `domainSkills` row lists "an existing driver.json value" as evidence, and step 4 proposes `none` for a block that is already filled, so `plan` on a bootstrapped repo proposes the stored values back | `plugins/milestone-bootstrapper/skills/plan/SKILL.md` and `entries.md` |
| The driver expands a `<plugin>:*` entry of `domainSkills` from the session's skill list | row `domainSkills` of `plugins/milestone-driver/docs/driver-config.md` |
| `update` reads `${CLAUDE_PLUGIN_ROOT}/skills/apply/steps.md`, and proposes a replace for each filled doc heading that differs from the plan | `plugins/milestone-bootstrapper/skills/update/SKILL.md` |
| `apply` and `update` carry `disable-model-invocation: true` and `plan` carries none, each pinned by a test. The README says "Each skill takes one optional plan path." | `apply.test.js`, `update-skill.test.js`, `entries.test.js`, `plugins/milestone-bootstrapper/README.md` |
| Versions: driver 2.0.4, feeder 2.0.1, bootstrapper 1.0.0, designer 1.0.0, coherence-reviewer 1.0.0 | the five `plugin.json` files |

**How to plan and build it:**
- One milestone, titled `Restore run behaviors`, of six issues, one per item, in item order. Issue 2 depends on 1, 3 on 2, and 4 on 3, because each edits `solve-milestone/SKILL.md`, the driver README and `run-skills.test.js`, and 1 and 3 both edit the schema and its tests. Issue 5 depends on 2, because both edit the bootstrapper README. Issue 6 depends on 4 and 5 and is last. Every issue cites this file.
- Each issue writes its tests first and ends green on `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"` and `node scripts/preflight.js`.
- An issue that changes `contracts/` runs `node scripts/contracts.js` in the same commit, because `tests/contracts.test.js` fails on a copy that differs.
- No issue calls Trello, GitHub or a model. The tests pin the prose, the schema and the script output, and the live run is step 4 of For Ken.

**Constraints to hold across all items:**
- `solve-milestone/SKILL.md` stays under 500 lines and under 15,000 characters before `## Values`. Item 1 adds at most 6 lines to it, item 2 at most 6, item 3 at most 14 and item 4 at most 12, because the four start from 453 and end at 491 or fewer. Text past that goes in the reference file the item names.
- Every command line a skill gains is `node`, `git` or `gh`, because every command line of `SKILL.md` is one of the three today and CLAUDE.md keeps scripts on Node.
- Scripts print one JSON line and write nothing to GitHub, because the main session does every `gh` write (`SKILL.md`, Source rule).
- A new step result is a board line and never a gate: a failed Trello move, label call, version commit or cost record prints one line and the run goes on.
- The key names `versioning` and `integrations.trello.lists.inProgress` and the label `in progress` keep their 1.x bytes, because profiles and repos made by 1.x hold them (CLAUDE.md, strings that live in consumer repos).
- `"Issue: #<n>"`, the branch names, the nine existing labels and every existing board and comment line keep their bytes.
- No step is added to or removed from `close-out.md` or the 17-step table, because `trello.md`, `SKILL.md` and the tests cite the steps by number.
- Fixtures are synthetic: the board `b1`, the lists `Queue`, `In Progress` and `In Review`, the session `s-1`, the models of the price file, and plugins named `sample-plugin`.

---

## 1. The card moves to the in-progress list when a build starts

**Evidence:** the 2.x driver moves the card once, at the close-out, and `integrations.trello.lists.inProgress` is retired. Driver 1.35.0 moved it at the start of a run by the rules of the fact table. Step 5 of `solve-milestone` is where a run learns whether anything builds.

**Work:**
- `contracts/driver.schema.json`: `integrations.trello.lists.inProgress` leaves `retired` and enters `keys` before `integrations.trello.lists.inReview`, with `type` `string`, `default` `In Progress` and `meaning` "Name of the in-progress list on the board, matched case-sensitively and never created. The driver moves the card to it when a build starts." The default is a list name, as `In Review` and `Queue` are. `node scripts/contracts.js` writes the five copies.
- `tests/schemas.test.js`: the key joins "driver keys are exactly the listed keys", the retired list loses it, and "non-null defaults are exactly the listed ones" gains `In Progress`.
- `plugins/milestone-driver/docs/driver-config.md` gains a row for the key with the default `In Progress`, its Retired keys table loses that row, and the floor of `driver-docs.test.js` drops from 13 retired keys to 12.
- `plugins/milestone-bootstrapper/skills/plan/entries.md` gains the row `` `integrations.trello.lists.inProgress` | when shown | An existing driver.json value only | The existing value only. `` before the `lists.inReview` row, because `plan` calls no Trello tool.
- `plugins/milestone-bootstrapper/tests/write-config.test.js`: the dotted `--unset` cases run on a copy of the plugin made with the file's `copyPlugin` helper, beside a fixture schema that retires a dotted key, because the real schema then retires no dotted key. A `--set` of the key on a profile that holds `boardId` writes it and keeps `boardId`.
- `plugins/milestone-feeder/tests/config.test.js`: each expected `lists` gains `inProgress`, `In Progress` when unset and `x` in the case that sets it. `config.js` does not change.
- `read-config.js` keeps `integrations.trello.lists.inProgress` when the profile holds it, checked as a string, as it keeps `lists.inReview`.
- `solve-milestone/trello.md` names the value: `<inProgress>` is `integrations.trello.lists.inProgress`, `In Progress` when unset. Its opening sentence names both readers, close-out step 9 and step 5 of `solve-milestone`. It gains a start section that finds the card by steps 1 and 2 of the file, with their lines, ticks nothing and posts no comment:

| The card is in | The start section |
|---|---|
| `<inProgress>` | makes no call, because a rerun finds the card where the first run put it |
| `<inReview>` | calls `mcp__trello__move_card` to `<inProgress>`, because a run that builds after a close-out picked up new or reopened work |
| the queue list or any other list | calls `mcp__trello__move_card` to `<inProgress>`, as step 4 moves a card to `<inReview>` from any list |

- With no list named `<inProgress>`, print `Trello: move skipped - list <inProgress> missing` and make no call, in the form of step 4. A failed move prints `Trello: move skipped - <error>`. Either way the `build` launch follows.
- The tool list stays at six, because `mcp__trello__move_card` is on it. The close-out is unchanged: a card in `<inProgress>` is a card "not already in `<inReview>`".
- `solve-milestone/SKILL.md` step 5: when `integrations.trello.boardId` is set and `build` has at least one issue to launch, follow the start section of `trello.md` after `brief` and before the `build` launch, in the same turn. Row 5 names it. A run that launches no `build` moves no card. The Entries section states that an entry at 8, 10 or 15 moves no card at the start, because those entries skip steps 3 to 7.
- `solve-issue/SKILL.md` gains one line under Differences: no start section runs and nothing is printed for it, because the run has no milestone and the close-out already prints `Trello: card skipped - no milestone`.
- `plugins/milestone-driver/README.md` states the three lists and the two moves, and that a board without the in-progress list prints one line per run until its owner adds the list or names another in `lists.inProgress`.
- `close-out.test.js` records the new digest of `trello.md`. `run-skills.test.js` pins row 5 and the Entries line. `read-config.test.js` covers `lists.inProgress` kept when set, absent when unset and exit 3 for a number, its two `inProgress: "l0"` cases now keep the key, and "only the two trello leaves are kept next to dropped ones" becomes three leaves.

**Acceptance:**
- `node plugins/milestone-driver/scripts/read-config.js` prints `inProgress` under `integrations.trello.lists` for a profile that sets it, prints none for one that does not, and exits 3 with `driver.json: integrations.trello.lists.inProgress must be a string` for a number.
- `node plugins/milestone-feeder/scripts/config.js` prints `"lists":{"inProgress":"In Progress","inReview":"In Review","queue":"Queue"}` for a profile without the list keys.
- `trello.md` holds `Trello: move skipped - list <inProgress> missing`, the text "`In Progress` when unset" and the three rows, calls exactly the six tools and stays under 60 lines.
- The six `driver.schema.json` files are byte-equal and no `retired` list holds `integrations.trello.lists.inProgress`.

## 2. The `in progress` label

**Evidence:** 1.35.0 labeled a parked issue whose feature branch had commits. In 2.x there is no feature branch per issue: an issue's work is on the run branch as an `Issue: #<n>` trailer once folded, or in the last commit a failed `build` try returned. Nothing marks either on GitHub, so an open issue with work in hand looks untouched.

**Work:**
- `contracts/labels.json` gains `{"name": "in progress", "color": "1D76DB", "description": "Branch open with partial or parked work; not yet done"}` after `judgment call`, the 1.35.0 bytes, so a repo that kept the 1.x label already matches. `node scripts/contracts.js` writes the three copies.
- The meaning in 2.x: an open issue whose work exists and is not merged. That is (a) an issue whose `Issue: #<n>` trailer is on `origin/<integrationBranch>..<run branch>`, or (b) an issue this run's `build` returned in `failed` with a non-null `commit`.
- `engine.js clean` takes an optional `--run <branch>` and adds `unmerged` to its output, the sorted issue numbers of `issuesOf(readRunLog(...))` for the local branch. It reads the profile for `integrationBranch` inside a `probe` named `unmerged`, so a profile or git failure prints `unmerged: []`, names `unmerged` in `failed` and still releases the lock. It prints `unmerged: []` without `--run` and when the branch does not exist, and stays read-only.
- Step 7 of `solve-milestone` writes `unmerged work: #<n>, #<m>` with the issues of (b) into the text of its task item, because step 16 runs after compaction and a task item's text survives it.
- Step 16 passes `--run "<run branch>"` when `state` printed a run branch. The rest of the step is in a new `skills/solve-milestone/run-end.md` that row 16 and step 16 name. For each issue in `unmerged` or in the step 7 task item, the main session reads `gh issue view "<n>" --json state,labels --jq '{state, labels: [.labels[].name]}'`. An issue that is `OPEN` and lacks the label gets it, and a closed issue is skipped, because a squash-merged issue's commits stay in the range and the close-out closed it.
- The label is added as step 3 of `close-out.md` adds `judgment call`: `gh label list --limit 1000 --json name` once, a plain `gh label create "in progress" --color "1D76DB" --description "Branch open with partial or parked work; not yet done"` when no name equals it ignoring case, then `gh issue edit "<n>" --add-label "in progress"`. The create line is in `run-end.md` and not in `SKILL.md`, because `run-skills.test.js` counts exactly two create lines there.
- The end rule becomes "The main session runs every `gh` write and every `git push` of steps 5 to 16 itself", because step 16 now writes labels, and `run-skills.test.js` pins the new sentence.
- `close-out.md` step 7, Close, gains the removal before its close line, and no step is added. It reads `gh issue list --label "in progress" --state all --limit 1000 --json number --jq '.[].number'` once, which prints nothing on a repo without the label. Each shipped issue of the run in that output gets `gh issue edit "<n>" --remove-label "in progress"`, because the merge is the one proof that its work landed. No other step removes the label.
- The label is not a park label: step 5 does not remove it, `brief` and triage ignore it, and `DECIDING` does not change, so a labeled issue builds on the next run.
- A failed label call prints one board line, `Label skipped: #<n> in progress: <error>`, and the run goes on.
- CLAUDE.md: "the nine labels" becomes "the ten labels".
- Bootstrapper: `skills/apply/steps.md` and `skills/plan/entries.md` say "the ten labels", README step 3 says "the missing labels of the ten", and `entries.test.js` pins "The ten labels of". `provision-labels.test.js` pins `10 created, 0 present`, `0 created, 10 present`, `7 created, 3 present` and `3 of 10 labels present under other descriptions: 7 creates, 0 edits`, with the create counts 10, 9 and 7.
- `tests/contracts.test.js` "labels.json holds the ten labels in order" lists the ten.
- The driver README names the label, when it is added and when it comes off.
- Tests: `engine-clean.test.js` covers `unmerged` with trailers on the range, an empty range, a missing branch, no `--run`, and a profile that fails with the lock still released. `close-out.test.js` records the new digest of `close-out.md` and pins the list line and the remove line inside step 7. `run-skills.test.js` pins row 16 naming `run-end.md`, the step 7 task-item line and the "steps 5 to 16" sentence. A new `run-end.test.js` pins the create line against the bytes of `labels.json`, the view line, the add line, the skip rule for a closed issue and the board line.

**Acceptance:**
- `node plugins/milestone-driver/scripts/engine.js clean --repo <fixture> --run milestone-1-x` prints `unmerged` with the trailer issues of the range, and `[]` with no `--run`.
- `run-end.md` holds the create line with `1D76DB`, the view line, the add line, the skip rule for a closed issue and the board line. `close-out.md` still has ten steps and holds the remove line inside step 7 before the close line.
- `labels.json` holds ten labels and its three copies are byte-equal.

## 3. The version is set from the milestone title

**Evidence:** `versioning` is retired and the end rule says the run "sets no version". 1.35.0 set the version of a repo with a root `.claude-plugin/plugin.json` from the milestone title. The feeder writes `v<X.Y.Z>` into each title it infers, and a title without a version sets none.

**Work:**
- `contracts/driver.schema.json`: `versioning` leaves `retired` and enters `keys`, `type` `boolean`, `default` null, `meaning` "Whether a run sets the version of the root `.claude-plugin/plugin.json` from the milestone title. `false` never sets it, absent sets it when the title names one version, and `true` also prints a notice when it does not." `node scripts/contracts.js` writes the copies. `read-config.js` reads it as a boolean and exits 3 with `driver.json: versioning must be a boolean` for any other type, as 1.35.0 accepted only `true` and `false`.
- New `plugins/milestone-driver/scripts/version.js --repo <root> --run <branch> --title '<title>'`, reading the profile with `readConfig` as `changelog.js` does. `changelog.js` exports `rangeHoldsChange` and `version.js` requires it, so both scripts call one range an empty range. It reads the title only, because the description holds the Waves and back-link numbers. It applies the 1.35.0 extractor rules of the fact table and prints one line, by the first row below that matches:

| Case | Output |
|---|---|
| `versioning` is `false`, no root `.claude-plugin/plugin.json`, or the range holds no change | `{ok: true, action: "skipped"}`, and with `versioning` `true` and no file the note `no .claude-plugin/plugin.json` |
| no version in the title | `skipped`, with the note `no version in the title` only when `versioning` is `true` |
| two distinct versions | `skipped` with the note `two versions in the title: <a>, <b>` |
| the file has no `version` string | `skipped` with the note `.claude-plugin/plugin.json has no version` |
| the target and the current version are the same string | `{ok: true, action: "unchanged", version}` |
| the target is below the current version | `skipped` with the note `<to> is below <from>`, because a version never goes back |
| otherwise | rewrites only the value of `version`, keeping every other byte, and prints `{ok: true, action: "set", from, to}` |

- The target is below the current version when its numeric parts, compared left to right with a missing fourth part counted 0, are lower, or when the numeric parts are equal and only the target has a prerelease. Every other pair of different strings is a `set`. Build metadata takes no part.
- `to` holds only digits, letters, `.`, `-` and `+` by the extractor rule, so it enters the commit line as it is.
- A second call on the same branch prints `unchanged`, so the return of step 9 item 9 to step 8 makes no second commit. A later run of a milestone whose version an earlier run set also prints `unchanged`.
- The cases move to `plugins/milestone-driver/tests/data/version-title.cases.tsv` with the columns `name`, `title`, `expected`, where `expected` is the version or `none` or `ambiguous:<a>,<b>`: `0.3.1` gives `0.3.1`, `milestone-feeder v0.3.1` gives `0.3.1`, `v1.2.3` gives `1.2.3`, `1.2.3.4` gives `1.2.3.4`, `1.2.3-rc.1` gives `1.2.3-rc.1`, `1.2.3+build7` gives `1.2.3+build7`, `Release 1.2.3` gives `1.2.3`, `0.3.1 hardening` gives `0.3.1`, `1.9` gives `1.9.0`, `2024.6.19 retro` gives `2024.6.19`, `feeder v1.2.3 and v1.2.3` gives `1.2.3`, `v1.4.0 / v1.5.0 combo` gives `ambiguous:1.4.0,1.5.0`, and `none` for `section 1.2.3 rewrite`, `2024.06.19 planning`, `2024.6 planning`, `1.9 planning`, `v1`, `1.2.3.4.5`, `1.02.3`, `1.2.3abc`, `v1.2.3abc` and `1.2.3rc1`.
- Step 8 of `solve-milestone`, after the CHANGELOG commit: run `version.js`. `set` commits with `git -C "<root>" add -- ".claude-plugin/plugin.json"` and `git -C "<root>" commit -m "Set the version to <to>"`, then runs the status line of the step. A line of output means the commit did not land: restore the file with `git -C "<root>" restore --staged --worktree --source=HEAD -- ".claude-plugin/plugin.json"`, print `The version commit failed, so .claude-plugin/plugin.json was restored.` and go on. A note prints `Notice: no version set: <note>.` on the board. An exit other than 0 prints `Version skipped: <line>` and the run goes on.
- The end rule becomes "It sets no version but the one of step 8 and creates no tag, release or `--admin` or `--auto` merge", and `run-skills.test.js` pins the new sentence.
- `solve-issue/SKILL.md` Differences: "Step 8 writes no CHANGELOG entry and sets no version", because an issue run has no milestone title. It runs no `version.js`.
- `tests/schemas.test.js`: `versioning` joins the keys and leaves the retired list. `driver-docs.test.js`'s floor drops from 12 to 11, and `driver-config.md` moves `versioning` from Retired keys to the keys table.
- `read-config.test.js`: the dropped-keys fixture loses `versioning`, and new cases cover `true`, `false`, absent and a string.
- Bootstrapper: `entries.md` gains the row `` `versioning` | when shown | An existing driver.json value only | The existing value only. `` in its `driver.json` table. `entries.test.js` "a retired key has no row, and a key live in one schema is retired in another" uses `sourceGlobs`, live in `driver.json` and retired in `feeder.json`, and "a key shared by two schemas needs a row in each" expects `no row for driver.json:versioning`, because the `driver.json` table comes first in `entries.md`. `write-config.test.js` uses `visualCapture` wherever it used `versioning` as the retired key.
- CLAUDE.md's release rule keeps its requirement and its reason becomes "because an installed plugin only updates when the version changes, and the driver sets only a root `.claude-plugin/plugin.json`, which this repo does not have". This repo's profile keeps `"versioning": false`.
- The driver README states the key, the three values and the commit.
- Tests: `version.test.js` runs every TSV case and each output row on a temp repo with a fixture `sample-plugin` manifest, checks that a `set` changes only the version bytes, that a second call prints `unchanged`, and the below rule on `1.2.0` against `1.3.0`, `1.3.0-rc.1` against `1.3.0`, and `1.3.0` against `1.3.0-rc.1`, which is a `set`. `run-skills.test.js` pins the three git lines and the board lines of step 8.

**Acceptance:**
- On a fixture repo whose `.claude-plugin/plugin.json` holds `"version": "0.2.0"`, `version.js` with the title `Sample v0.3.0` prints `{"ok":true,"action":"set","from":"0.2.0","to":"0.3.0"}` and the file differs in that value only.
- With `versioning` `false`, or with no root manifest, it prints `skipped` and changes nothing.
- `SKILL.md` holds the version commit line and the new end-rule sentence, and stays under 500 lines.

## 4. The cost record

**Evidence:** the 2.x driver reports no cost. A workflow's end notice holds no cache split or dollars, so the price of a run comes only from the transcripts, deduplicated by `message.id` and priced per model.

**Work:**
- New `plugins/milestone-driver/scripts/prices.json`: `source` `https://platform.claude.com/docs/en/about-claude/pricing`, `asOf` `2026-12-03`, and per model the $/MTok of `input`, `cacheWrite5m`, `cacheWrite1h`, `cacheRead` and `output` for `claude-fable-5-2`, `claude-opus-5-5` and `claude-sonnet-5-5`, the values of the fact table.
- New `plugins/milestone-driver/scripts/cost.js` with two modes. `cost.js --start` prints `{ok: true, since}` with the current UTC time as `YYYY-MM-DDTHH:MM:SSZ` and reads nothing. `cost.js --repo <root> --run <branch> --since <iso>` writes the record:
  - `--since` in any other form exits 2. The session is `CLAUDE_CODE_SESSION_ID`, which must hold only letters, digits and `-`, else it exits 1, because it enters a path.
  - The projects folder is `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`. Exactly one `projects/*/<sid>.jsonl` must exist, else it exits 1 naming the count.
  - It reads `<sid>.jsonl`, `<sid>/subagents/agent-*.jsonl` and `<sid>/subagents/workflows/*/agent-*.jsonl`, and from them the assistant lines with `timestamp` at or after `--since`.
  - Lines are deduplicated by `message.id`: the input and cache counts come from the first line, and `output_tokens` is the largest of the lines.
  - The model is `message.model`. The meta file gives `agentType` only, because its `model` is an alias or absent. 5m and 1h writes come from `cache_creation`, and all of `cache_creation_input_tokens` counts as 5m when it is absent.
  - A message whose input, cache write, cache read and output counts are all 0 is left out, because a `<synthetic>` message costs nothing and would print as unpriced.
  - A message whose model is not in `prices.json`, whose `speed` is present and not `standard`, or whose `inference_geo` is present and not `global` goes to `unpriced` with its counts and no dollars, because its price differs.
  - It writes `<run folder>/cost-<stamp>.json`, with the folder from `ensureRunFolder` and `<stamp>` the `--since` value without `-` and `:`, because a second run in one session on the same branch would overwrite a file named by the session. The record holds `since`, `until`, `session`, `prices: {source, asOf}`, `models` of `{model, messages, input, cacheWrite5m, cacheWrite1h, cacheRead, output, usd}`, `agents` of `{agent, usd}` with `main` for the main transcript and the meta `agentType` for the rest, `totalUsd` and `unpriced`. The counts stay so the run can be priced again.
  - It prints `{ok: true, file, totalUsd, mainUsd, unpriced}`, with `unpriced` the model names.
- `solve-milestone/SKILL.md`: when the run makes its task items it runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/cost.js" --start` and writes `since: <value>` into the text of the step 1 task item, because a value held only in context is lost at compaction. After compaction it reads it back from that item.
- Step 16 runs `cost.js` after `clean` and the labels, by `run-end.md`. With no run branch from `state` it prints `Cost record skipped: no run branch`, and with no `since` in the task item `Cost record skipped: no start time`. The board gains `Cost: $<totalUsd> at the prices of <asOf>, main session $<mainUsd>. Record: <file>`, with two decimals, and `Unpriced: <models>` when the list is not empty. A failure prints `Cost record skipped: <line>`. The Final board names the three lines.
- The cost is never in the pull request body, because the pull request opens before the run ends.
- A `solve-issue` run writes the record the same way, because it makes the same task items and runs the same step 16.
- The driver README states the record, its file and the price date, that `prices.json` is updated by hand with a new `asOf`, and that the record leaves the repo with its run folder after 30 days untouched.
- Tests: `cost.test.js` on a temp `CLAUDE_CONFIG_DIR` with a synthetic session `s-1`: three lines of one message id count once, a line before `--since` is left out, a workflow agent is grouped under its `agentType`, a `speed` of `fast` goes to `unpriced`, an unknown model goes to `unpriced`, a message of four zero counts is left out, 5m and 1h writes are priced apart, two `--since` values write two files, zero or two matching sessions exit 1, and `--start` prints a time in the `--since` form. `run-skills.test.js` pins the `--start` line, the task-item line and the board lines.

**Acceptance:**
- On the fixture, `cost.js` prints the `totalUsd` computed by hand in the test from `prices.json`, and the record holds every field above.
- `run-end.md` runs `cost.js` after `clean`, and the Final board names the cost line.
- `SKILL.md` holds no `date` command and stays under 500 lines.

## 5. The bootstrapper `check` skill

**Evidence:** 0.10.1 reported drift in two places with two scripts built on `detect-stack`, which 1.0.0 removed. `plan` now holds the same judgment in loop step 3 and the two `entries.md` rows. `plan` itself reports no drift, because it counts a stored value as shown and proposes it back.

**Work:**
- New `plugins/milestone-bootstrapper/skills/check/SKILL.md`, model-invocable with no `disable-model-invocation`, no argument, a description with the triggers "check the bootstrap for drift" and "is .project still current". It writes nothing and asks nothing.
- It reads `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md` and `${CLAUDE_PLUGIN_ROOT}/skills/plan/entries.md` with the Read tool, as `update` reads `skills/apply/steps.md`, and restates no evidence rule of either, because a second copy of the rules would drift from `plan`. Its loop:
  1. Resolve the root as step 1 of `plan` does. It resolves no plan path.
  2. Read the manifests, `.github/workflows/`, the source folders and the session's skill list as step 3 of `plan` does. `.project/` and `.milestone-config/*.json` are not evidence here, because they hold the values under check.
  3. Propose the `Runtime & frameworks` and `domainSkills` values by their `entries.md` rows from that reading alone. The evidence "an existing driver.json value" and the filled-block rule of step 4 of `plan` do not apply, for the same reason.
  4. Compare the two proposals with the filled block of `.project/library-manifest.md#Runtime & frameworks` and the `domainSkills` of `.milestone-config/driver.json`.
- A `<plugin>:*` entry of `domainSkills` stands for every skill of that plugin the session has, as the driver expands it. It is drift only when the session has no skill of that plugin, and a fitting skill of that plugin is not reported as missing.
- It prints one line per finding:
  - `🔴 Drift: <name> is <repo version> in the repo and <doc version> in .project/library-manifest.md`
  - `🔴 Drift: <name> <version> is in the repo and not in .project/library-manifest.md`
  - `🔴 Drift: <name> is in .project/library-manifest.md and not in the repo`
  - `🔴 Drift: domainSkills names <skill>, which this session does not have`
  - `🔴 Drift: <skill> fits the stack and is not in domainSkills`
- A block that is `[TBD]` prints `Runtime & frameworks is [TBD] in .project/library-manifest.md.` with no marker, because it is unwritten, not drifted. A missing doc or profile prints `No <path>. Run /milestone-bootstrapper:plan, then /milestone-bootstrapper:apply.` with no marker.
- With findings the last line is `To take the repo's values, edit those entries in the plan file, then run /milestone-bootstrapper:update.`, because `update` writes from the plan and proposes a replace for a filled block that differs. With none it is `No drift in Runtime & frameworks or domainSkills.`
- The scope stays at the two entries the old skill checked, and no script is added, because the comparison is the model's reading of a free-text block.
- `plugins/milestone-bootstrapper/README.md`: the Skills table gains `/milestone-bootstrapper:check` with "you or Claude" and "Reports where the runtime versions and `domainSkills` no longer match the repo, and writes nothing." The sentence "Each skill takes one optional plan path." becomes "`plan`, `apply` and `update` each take one optional plan path, and `check` takes none."
- New `check-skill.test.js` pins the frontmatter (name, no `disable-model-invocation`, no `argument-hint`), the two `${CLAUDE_PLUGIN_ROOT}/skills/plan/` paths, the five drift lines, the two plain lines, the closing lines, the `<plugin>:*` rule, and that the file names no `write-config.js`, `write-project-docs.js` or Write tool.

**Acceptance:**
- `skills/check/SKILL.md` exists, is model-invocable, holds every line above word for word, names both `plan` files and stays under 500 lines.
- `claude plugin validate --strict --profile directory plugins/milestone-bootstrapper` passes.

## 6. Versions and changelogs

**Evidence:** on 2026-12-03 the `plugin.json` files on `develop` hold driver 2.0.4, feeder 2.0.1, bootstrapper 1.0.0, designer 1.0.0 and coherence-reviewer 1.0.0. Items 1 and 3 change a file in all five plugins, and `tests/cut-over.test.js` requires a CHANGELOG heading for each `plugin.json` version.

**Work:** this is the last issue of the milestone, so it sets each `version` and adds each `CHANGELOG.md` entry, "because an installed plugin only updates when the version changes" (CLAUDE.md, Release rule). The driver sets none of them, because this repo has no root `.claude-plugin/plugin.json` and its profile holds `"versioning": false`.

| Plugin | From | To | The entry says |
|---|---|---|---|
| milestone-driver | 2.0.4 | 2.1.0 | The card moves to `integrations.trello.lists.inProgress`, `In Progress` when unset, when a build starts. An open issue with unmerged work gets `in progress`, removed when it ships. `versioning` sets the root `.claude-plugin/plugin.json` version from the milestone title. Every run writes a cost record to its run folder and prints its cost line |
| milestone-bootstrapper | 1.0.0 | 1.1.0 | The `check` skill reports drift in `Runtime & frameworks` and `domainSkills`. `apply` creates the `in progress` label. `plan` carries existing `versioning` and `lists.inProgress` values, and `update` no longer proposes them unset |
| milestone-feeder | 2.0.1 | 2.0.2 | `config.js` prints `integrations.trello.lists.inProgress`, and the copies of `driver.schema.json` and `labels.json` follow the contracts |
| milestone-designer | 1.0.0 | 1.0.1 | The `driver.schema.json` copy follows the contract |
| milestone-coherence-reviewer | 1.0.0 | 1.0.1 | The `driver.schema.json` copy follows the contract |

The driver and the bootstrapper take a minor version because each gains behavior, and the other three take a patch because their only change is a contract copy (`.project/conventions.md`, Versioning). The driver entry states that a Trello board needs a list named `In Progress` or a `lists.inProgress` value, and that a profile with `versioning` set to a non-boolean now exits 3.

**Acceptance:** the five versions are the ones above, each CHANGELOG holds a heading for its version, and `node scripts/preflight.js` exits 0.

---

## For Ken

No issue is made from this section.

1. Merge this brief into `develop` as `docs/briefs/2026-12-03-restore-run-behaviors.md`, because every build worktree is cut from it. Then run `/milestone-feeder:plan docs/briefs/2026-12-03-restore-run-behaviors.md`.
2. The Trello brief, `docs/briefs/2026-12-03-trello-app-label.md`, is planned after this milestone merges. Before that it drops its section 4 and every `integrations.trello.lists.inProgress` part of its sections 1 and 5, its For Ken and its open rows, because item 1 here builds them. Its versions move to driver 2.2.0, feeder 2.1.0, bootstrapper 1.2.0, designer 1.0.2 and coherence-reviewer 1.0.2.
3. Before a repo that runs Trello takes driver 2.1.0, its board gets a list named `In Progress` or its profile names an existing list in `integrations.trello.lists.inProgress`, because the driver creates no list and prints one line per run without it. A consumer profile that holds a non-boolean `versioning` is set to `true` or `false` or loses the key, because driver 2.1.0 exits 3 on it.
4. After the milestone merges, one live run on a throwaway repo with a root `.claude-plugin/plugin.json` at `0.1.0`, a board with `Queue`, `In Progress` and `In Review`, and a milestone `Sample v0.2.0` of two issues, one of which cannot pass its tests:
   - Passing at the start: the card moves from `Queue` to `In Progress` before `build` launches.
   - Passing at the end: the run branch holds `Set the version to 0.2.0` after `Add the CHANGELOG entry`, the failed issue carries `in progress` and `needs decision`, the board prints the `Cost:` line, and the record's total is within a cent of a hand count over the same transcript lines at the prices of `prices.json`.
   - Fix the issue and run again. Passing: the label comes off when the issue ships, the version commit is not made twice, and the card ends in `In Review`.
   - Change a pinned runtime version in the repo's manifest and run `/milestone-bootstrapper:check`. Passing: one `🔴 Drift:` line naming it and no file changed.
5. Raise `prices.json` with a new `asOf` when the pricing page changes, because the record prices at the file's date.

## Open, and fenced

Each row has a default. The build uses it until Ken says otherwise.

| Question | Default |
|---|---|
| A version bump on a `solve-issue` run | None. 1.35.0 bumped the patch part there with a person confirming the size, and a 2.x issue run asks nothing and has no milestone title |
| The milestone description as a second source of the version | Not read. The title only, because the description holds other numbers. 1.35.0 read both |
| A title version below the current one | Not written. A notice names both |
| A later run of a milestone whose version an earlier run set | The version stays, as in 1.35.0 |
| A profile whose `versioning` is not a boolean | Exit 3, as every other wrong type in `driver.json`. The driver entry of item 6 says so |
| When `in progress` comes off | Only at the close-out of the issue that ships. An issue whose run branch is deleted by hand keeps the label until a person removes it |
| What the cost record covers | This session from the run's start, the main session and every subagent and workflow agent, one file per run. Sessions are not added together |
| Fast mode and US-only messages | Listed as unpriced with their counts |
| A model outside `prices.json`, Haiku 5.5 among them | Listed as unpriced with its counts. The pricing page prices Haiku 5.5 in two tiers by prompt length |
| Web search and other per-use charges | Not counted. The record prices tokens only |
| How long a cost record stays | As long as its run folder, which is pruned after 30 days untouched |
| Price updates | By hand in `prices.json`, with a new `asOf` |
| The scope of `check` | The two entries of the 0.10.1 skill: `Runtime & frameworks` and `domainSkills` |
| A run where every issue parks | The card stays where it is, as in 1.35.0 |
| A card in a list other than the queue and in-review lists when a build starts | Moved to the in-progress list, as the close-out moves a card from any list. 1.35.0 left such a card in place |
| A switch that turns the start move off | None. A board without the list prints one line per run |
| A version for a plugin whose only change is a contract copy | A patch bump (CLAUDE.md, Release rule) |
