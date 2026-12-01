# Live check

Each section lists the commands of one live run on a throwaway repo.

## milestone-bootstrapper

1. `fresh-repo-apply`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/fresh-repo-apply/project/`. The six docs in `.project/` hold all 36 headings.
2. `apply-without-plan`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/apply-without-plan/project/`. One printed line names `/milestone-bootstrapper:plan`, and no file is written.
3. `rerun-keeps-keys`: `/milestone-bootstrapper:apply` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/rerun-keeps-keys/project/`. `driver.json` keeps `parallel`, `e2eTestCmd` and `integrations`.
4. `filled-doc-propose-only`: `/milestone-bootstrapper:update` in a throwaway repo seeded from `plugins/milestone-bootstrapper/evals/filled-doc-propose-only/project/`, answering no. The change to `conventions.md#Naming` is proposed and the section is unchanged.

## milestone-designer

## milestone-feeder

## milestone-driver

## milestone-coherence-reviewer
