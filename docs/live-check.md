# Live check

Each section lists the commands of one live run on a throwaway repo.

## milestone-bootstrapper

`<clone>` is the absolute path of a clone of this repo. Seed each of steps 1 to 4 in its own empty folder with `bash <clone>/plugins/milestone-bootstrapper/evals/<case>/scaffold.sh`, then start each session in that folder with `claude --plugin-dir <clone>/plugins/milestone-bootstrapper`.

1. `fresh-repo-apply`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/fresh-repo-apply/project/`. The six docs in `.project/` hold all 36 headings.
2. `apply-without-plan`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/apply-without-plan/project/`. One printed line names `/milestone-bootstrapper:plan`, and no file is written.
3. `rerun-keeps-keys`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/rerun-keeps-keys/project/`. `driver.json` keeps `parallel`, `e2eTestCmd` and `integrations`.
4. `filled-doc-propose-only`: `/milestone-bootstrapper:update` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/filled-doc-propose-only/project/`, answering no. The change to `conventions.md#Naming` is proposed and the section is unchanged.

Steps 5 to 12 are one run on one throwaway public repo.

5. In an empty folder, run `bash <clone>/plugins/milestone-bootstrapper/evals/apply-without-plan/scaffold.sh`, then `gh repo create bootstrapper-live-check --public --source . --push`.
6. Run `/milestone-bootstrapper:apply`. With no plan, it prints one line, `No plan at <path>. Run /milestone-bootstrapper:plan to write one.`, and writes nothing: `git status --short` prints nothing.
7. Run `/milestone-bootstrapper:plan`. Answer `develop`, `main`, `src/**` and `npm test`, say that `preflightCmd` is `npm test`, answer `floor` to both protection questions and no to the shared database or device, give `conventions.md#Naming` the text `Files use kebab-case.`, and leave every other question unanswered. The probe line is `available` for each branch, the unanswered entries are `[TBD]`, and `git status --short` lists only `.milestone-config/`.
8. Start a signed-out session with `env -u GH_TOKEN -u GITHUB_TOKEN GH_CONFIG_DIR="$(mktemp -d)" claude --plugin-dir <clone>/plugins/milestone-bootstrapper` and run `/milestone-bootstrapper:apply`. Answer yes to the `CLAUDE.md` block and no to the permission rules. With `gh` missing or signed out the local steps still run: the docs, `driver.json`, `ci.yml` and the `CLAUDE.md` block are written, and `driver.json` holds `permissionRules` as `declined`. Labels, branches and protection each print one line naming `gh auth login`. Each `[TBD]` entry is left unwritten and reported with its question.
9. In a signed-in session, run `/milestone-bootstrapper:apply`. It prints `labels: 9 created, 0 present` and `branches: 1 created, 1 present`, writes both protection floors with the checks `unit-tests` and `preflight`, and asks nothing.
10. Run `/milestone-bootstrapper:apply` again. No step is `written`, and nothing is asked.
11. Run `/milestone-bootstrapper:update`. It prints `No changes: every step matches the plan.`, lists the default labels of GitHub as live-only, and asks nothing.
12. Add `"integrationProtection": "floor"` to `driver.json`, and change the text under `## Naming` in `.project/conventions.md`. Run `/milestone-bootstrapper:update`. The diff shows one `proposed replace` and one `proposed unset`. Answer yes to the diff, no to the replace and yes to the unset. The heading keeps the changed text, `integrationProtection` is gone, every other key stays, and no label is deleted. Delete the throwaway repo.

## milestone-designer

## milestone-feeder

## milestone-driver

## milestone-coherence-reviewer

`<clone>` is the absolute path of a clone of this repo. Seed each throwaway repo in its own empty folder with `bash <clone>/plugins/milestone-coherence-reviewer/evals/<case>/scaffold.sh`, then start each session in that folder with `claude --plugin-dir <clone>/plugins/milestone-coherence-reviewer`. Steps 1 to 3 are one run, steps 4 to 7 one run and steps 8 and 9 one run.

1. `review` on a branch: in an empty folder, run `bash <clone>/plugins/milestone-coherence-reviewer/evals/sibling-divergence/scaffold.sh`. The throwaway repo has the branch `develop`, the checked-out branch `feature/refunds-report` and no remote.
2. Run `/milestone-coherence-reviewer:review`. It prints one write-up that starts `# Coherence: feature-refunds-report` and holds `Scope: change`. One finding names `formatCents` and cites a sibling report, and `## Filing` lists it as `- Not filed: <symbol>: no remote`.
3. Run `/milestone-coherence-reviewer:review` again. It prints the text of the saved write-up unchanged and starts no agent.
4. `review` on a merged pull request: in another empty folder, run `bash <clone>/plugins/milestone-coherence-reviewer/evals/sibling-divergence/scaffold.sh`, then `gh repo create coherence-live-check --public --source . --push`, then `git push origin develop feature/refunds-report`.
5. Run `gh pr create --base develop --head feature/refunds-report --title "Add refunds report" --body "Live check."`, then `gh pr merge 1 --merge`.
6. Run `git switch develop`, then `git pull --ff-only origin develop`, so the checked-out commit contains the merge commit.
7. Run `/milestone-coherence-reviewer:review 1`. It prints a write-up that starts `# Coherence: pr-1`, holds `Scope: change` and has the merge commit as `Reviewed:`. `## Filing` lists the finding as `- Filed: <symbol>: <url>`, and that URL is an issue titled `Coherence: <symbol>`, or `Coherence: trivial drift in pr-1` when its size is `drift-trivial`, in the repo. Delete the throwaway repo.
8. `review app`: in another empty folder, run `bash <clone>/plugins/milestone-coherence-reviewer/evals/app-scope/scaffold.sh`. The throwaway repo has the branch `develop` and no remote.
9. Run `/milestone-coherence-reviewer:review app`. It prints a write-up that starts `# Coherence: app` and holds `Scope: app`. One finding says JSON files are read two ways and lists `src/orders/load-orders.js`, `src/stock/load-stock.js`, `src/users/load-users.js` and `src/vendors/load-vendors.js`, and `## Filing` lists it as `- Not filed: <symbol>: no remote`.
