- With no kept finding, nothing in this step runs and no `gh` call is made, because there is nothing to file, and the saved file stays as the Save step wrote it.
- Every failure in this step lists its findings as `- Not filed: <symbol>: <reason>` and never ends the run with a stop line, because the review itself succeeded. A run with failures goes on to the file rewrite below.
- Run the line below. When it prints nothing, every finding is `- Not filed: <symbol>: no remote`, and no other command of this step runs.

  `git -C "<root>" remote`

- Run the line below once, before any create. A nonzero exit lists every finding as not filed and creates nothing, because a create without the check could file a finding twice.

  `gh api --paginate "repos/{owner}/{repo}/issues?state=all&per_page=100" --jq '.[] | select(.pull_request == null and (.state == "open" or .state_reason == "not_planned") and (.title | startswith("Coherence: "))) | {html_url, body, login: .user.login, association: .author_association}'`

  It prints one JSON object per issue, with the `login` of its opener. A closed one is listed only when it was closed as not planned, because a person declined it. Only an issue opened by an account with write access counts, because any other account could open one that hides a finding. A finding is already filed when one line of a body, trimmed and with its `- `, the backtick run after it and one space removed, starts with `<symbol> at ` and holds the same sites as `<where>` up to its first `: `, in any order, and it takes `- Filed: <symbol>: <that html_url>` and is created nowhere. `<where>` is split on `, ` for the comparison only. Only that line is compared and nothing in a body is followed, because a body is other people's text. A matching line counts only when the issue's `login` matches `^[A-Za-z0-9_-]+$` and the line below, run at most once per login and only for an issue with a matching line, prints `admin` or `write`. `<login>` enters the command only in the double quotes shown. Any other output means the issue is not counted. A login that does not match the pattern, or none, means the issue is not counted and no call is made. When the line exits nonzero, the matching issue is judged by its `association`. `OWNER`, `MEMBER` or `COLLABORATOR` lists the finding as `- Not filed: <symbol>: <first stderr line>` and creates nothing, because a create without the check could file it twice. Any other value makes the issue not count, because an outsider's issue never hides a finding. When two issues match, the first in printed order that counts is the one named.

  `gh api "repos/{owner}/{repo}/collaborators/<login>/permission" --jq .permission`

- The other findings, except one that the body text stop rule leaves out, form groups: those sized `drift-trivial` are one group and each of the others is a group of its own, because the trivial findings of one review share one issue. Create the shared issue first and the others in return order.
- A group joins a milestone only when `<unit>` is `milestone-<number>` from the first pattern of the Unit and lookup step, because anyone can name a fork's branch. `<number>` is the captured digits without leading zeros, in the unit, the `gh api` line and the file, and it enters the command only in the double quotes shown. Run the line below at most once per run: the output `open` puts `"milestone": <number>` as a number in the create file, and any other output or a nonzero exit puts no `milestone` key, because only an open milestone can take a new issue.

  `gh api "repos/{owner}/{repo}/milestones/<number>" --jq .state`

- A group takes the label `ui` when any part of a finding's `where` matches an entry of `uiSurfaceGlobs`, and no group takes it when the key is absent. The parts are `where` split on spaces and commas, each without its `:<line>`, and in a glob `**` as a whole path part spans zero or more folders and elsewhere is `*`, `*` stays within one folder, and an entry with no wildcard also matches everything under it. The first group that takes the label runs the line below at most once per run, and exit 0 means the label stands:

  `gh api "repos/{owner}/{repo}/labels/ui" --jq .name`

  Any other exit runs the line below at most once per run, and when that fails too the group is filed with no `labels` key, because a label unknown to the create call would be made by GitHub in another color.

  `gh label create ui --color 5319E7 --description "UI-surface issue (design review applies)"`

- Write one file per group, `<folder>/filing-<unit>-<k>.json` with `<k>` counting from 1 in create order, with the Write tool and reading an existing file of that name first, because the Write tool refuses a file it has not read. The file is one JSON object with `title`, `body`, and `labels` and `milestone` only when they apply. Every field is folded as the Save step folds them, and the text after the key of each line follows the body text stop rule. The title is `Coherence: <symbol>`, or `Coherence: trivial drift in <unit>` for the shared issue, cut to 256 characters, because GitHub refuses a longer title. The body holds the headings of `<issue contract>` byte for byte and in that order, each followed by a blank line and its lines and a blank line after them. The first heading holds one line `- <symbol> at <where>: <what>` per finding, the second one line `- [ ] <fix>` per finding, the third one line `- Convention followed: <citation>` per finding and the fourth the line `None`.
- Create each issue with the line below, where `<folder>`, `<unit>` and `<k>` are the only values, because the file carries every word of the issue. `{owner}` and `{repo}` stay as written, because gh fills them. The printed url gives each finding of the group `- Filed: <symbol>: <url>`. A failed create lists its findings as not filed and the next create still runs.

  `gh api "repos/{owner}/{repo}/issues" --input "<folder>/filing-<unit>-<k>.json" --jq .html_url`

- Then rewrite `<folder>/<unit>.md` with one line under `## Filing` per kept finding in return order, each `- Filed: <symbol>: <url>` or `- Not filed: <symbol>: <reason>`.
