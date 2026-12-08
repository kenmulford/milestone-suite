# Brief: cross-repo issues (milestone-suite)

One feeder run plans and deploys work that spans several repos. Each repo gets its own milestone and issues, written by that repo's profile, and one parent issue in the home repo links them all as sub-issues. Each repo's driver builds only its own milestone, and holds a part whose earlier-repo parts are still open. One Trello card, made last, summarizes the work and links the parent issue and every repo's milestone card.

**Source.** Ken, 2026-12-08:
- "a single issue that needs to be solved across multiple repos: where does the issue go? can we file in two repos? How would trello handle in a multi-project repo?"
- "driver can be repo-specific. feeder should be able to make issues multiple spot if needed."
- "this "parent" card should, in addition to the parent issue link, have a summary of the work being done and where it's being done. these "parent issue" cards should be created last so we could link to each trello "milestone" card and link to it too."
- "a custom field only allows one value. so at least for my purposes, Gary is now using a label per project so we can label this single card with both repos."
- "as far as labeling with what repos are used, literally find or create the trello label that matches the repo name."

**Gap.** Verified against `develop` at `c363bf4` on 2026-12-08:
- `deploy.js` of the feeder writes every issue of a plan through `gh` in the repo it runs in, so a plan cannot place a row in another repo.
- `plan` reads one `<readRoot>`, the repo it runs in, so the architect and the authors cannot read another repo's code or profile.
- `parseEdges` in `scripts/engine/brief.js` of the driver reads only `#<n>` after `Depends on`. A line `Depends on owner/repo#12` yields no edge and is dropped silently.
- The feeder's Trello steps make one card per milestone from the running repo's `feeder.json`.

**What GitHub allows.** A sub-issue can sit in another repo with the same owner, up to 100 per parent and 8 levels deep ([Adding sub-issues](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues), [Sub-issues REST API](https://docs.github.com/en/rest/issues/sub-issues)). Every `gh` call takes `--repo <owner>/<name>`, and `gh issue edit <parent> --add-sub-issue <number or URL>` adds one (`gh` 2.106.1).

One milestone. It ships as milestone-feeder 2.4.0 and milestone-driver 2.8.0.

## 1. A brief names its repos

- A brief whose last section is `## Repos`, one line per repo in build order, `- <owner>/<name>`, is a cross-repo brief. The repo the feeder runs in is the home repo and must be listed, because it holds the parent issue.
- A listed repo whose owner differs from the home repo's ends the run with `🔴 <owner>/<name> has another owner, so GitHub cannot link its issues to the parent.`, because the sub-issues API refuses a cross-owner link.
- `## Repos` may end with one line `Planning card: <url>`, the Trello card the work was planned on, because the parent card links back to it (Gary and Ken, 2026-12-08 meeting). A URL that is not `https://trello.com/c/<id>` with an optional name segment ends the run with `🔴 Planning card is not a Trello card URL: <url>`.
- A brief with no `## Repos` section plans one repo exactly as today.

## 2. Plan reads each repo as it stands

- For each repo other than the home repo, `plan` clones it into `<outDir>/repos/<name>` with `gh repo clone <owner>/<name> <dir> -- --depth 1`, reads its `.milestone-config/driver.json` and `feeder.json` there, and checks out its `integrationBranch` with a depth-1 fetch when that differs from the default branch. A clone reads what that repo's driver will build on and needs no machine path in any config.
- A repo with no `driver.json` ends the run with `🔴 <owner>/<name> has no .milestone-config/driver.json. Run /milestone-bootstrapper:plan there first.`
- `breakdown` runs once over the whole brief with every repo's `readRoot`, and tags each candidate with its repo. `author` and `check-issue-body.js` run per row against that row's repo, with that repo's `sourceGlobs`, `nonNegotiables` and `domainSkills`.
- Each row with an edge to a row of a repo earlier in `## Repos` gets `Depends on <owner>/<name>#<tag>` in its `## Dependencies`, which `create` rewrites to the deployed number.
- The plan file groups its rows under one heading per repo, and the milestone title is the same in each repo, because the review reads one plan.

## 3. Create deploys per repo, then the parent, then the parent card

In this order, because each step links what the one before it made:

1. **Each repo, in `## Repos` order.** Create the milestone and issues with `--repo <owner>/<name>` on every `gh` call, and that repo's milestone card from its own `feeder.json` Trello settings, as `create` does today. Cross-repo `Depends on` lines name the numbers the earlier repos received. The deploy record keeps one entry per repo, so a rerun creates only what is missing.
2. **The parent issue**, in the home repo: the brief's goal, the `## Repos` list and the label `md-cross-repo`, created when absent. Every deployed issue is added with `gh issue edit <parent> --add-sub-issue <issue URL>`, and a rerun adds none twice.
3. **The parent card**, last, when the home repo's `integrations.trello.boardId` is set, in its `lists.queue` list, named `Parent: <title>`. The prefix keeps it from matching a milestone title, and `create`'s title rule skips every card whose name starts with `Parent: `, because the card carries every repo's label and the home repo's custom-field value, so it is eligible in the home repo and in any repo that marks cards by labels alone (the shipped rule: a card carries every configured mark, `plugins/milestone-feeder/skills/create/references/trello.md` step 3, verified 2026-12-08). It holds:
   - the parent issue's URL;
   - the planning card's URL, when `## Repos` names one;
   - a summary of the work, the brief's goal in a few sentences;
   - a table of where it is done, one row per repo: `<owner>/<name>`, what that repo does in one line, its milestone card URL and its milestone URL;
   - one label per repo in `## Repos`, named exactly the repo's `<name>`, found on the home board by exact name or created there when absent, because a custom field holds one value and a label per repo shows the card under every repo it spans. The card keeps the home repo's custom-field value only.

   The card URL is written as the final line of the parent's body, as the milestone back-link is written today. No step moves the parent card. Each milestone card keeps today's behavior, moved by its own repo's driver.

   With a planning card named, `create` adds one comment to it, `Parent card: <parent card url>`, with `mcp__trello__add_comment`, once, because the comment is the planning card's link to the work and a rerun finds the URL already there.

   Every `create` run on the brief, a rerun included, rewrites the parent card's description from the deploy record, so the summary and the repo table list each milestone card and milestone as it now exists (Gary and Ken, 2026-12-08 meeting). The rewrite sends no `idLabels`, because the repo labels are the card's marks and a label call replaces the whole set.

## 4. Hand-off and the driver

- `create` hands the home repo's milestone to the driver when the home repo has rows, as today, and prints for each other repo the line `Run /milestone-driver:solve-milestone "<title>" in <owner>/<name>.`, because the driver works in the repo of its session.
- `parseEdges` also reads `<owner>/<name>#<n>` after `Depends on`, as a cross-repo edge. `brief` reads its state with `gh api repos/<owner>/<name>/issues/<n> --jq .state`.
- An issue with an open cross-repo edge is held, as a `changed` issue is today, with `Notice: #<n> waits on <owner>/<name>#<m>, which is open.` A state that cannot be read holds it with `Notice: #<n> waits on <owner>/<name>#<m>, whose state could not be read.`, because building ahead of an unknown dependency can ship a client before its API. Same-repo dependents are held by the existing `dependsOn` rule.

## 5. Release

- The last issue sets milestone-feeder 2.4.0 and milestone-driver 2.8.0 in `plugin.json`, adds both `CHANGELOG.md` entries and moves `VERSIONS` in `tests/cut-over.test.js` (CLAUDE.md release rule).
- Each plugin's `README.md` and `docs/` describe the `## Repos` section, the planning card line, the per-repo hand-off line and the parent card.
- The card-picking rule of milestone 16 does not change: with labels and a custom field both configured, a card must carry both (Ken, 2026-12-08).

## Open, and fenced

| Question | Default |
|---|---|
| Which Trello tool rewrites a card's description without sending `idLabels` | `mcp__trello__update_card_details` with `description` only, after planning confirms in the server source that an omitted `labels` sends no `idLabels`. If it does send it, the summary is posted as a new comment on each run instead. |
| Whether the Trello server can create a label | Planning checks the server's tool list. Without a create tool, a missing repo label prints `Trello: no label "<name>" on the board` and the card is made without it. |
