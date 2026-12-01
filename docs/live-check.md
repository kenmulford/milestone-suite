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
