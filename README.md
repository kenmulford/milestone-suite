<p align="center">
  <img src="assets/milestone-suite.svg" alt="milestone-suite — AI dev tooling for Claude Code" width="554">
</p>

Five Claude Code plugins that take a feature from a brief to merged pull requests. This page covers what each does, the order they run in, install, the permission rules, resuming a run and turning a plugin off. Each plugin's README holds its commands, settings and limits.

## Plugins

- **[milestone-bootstrapper](plugins/milestone-bootstrapper/README.md)** reads a repo and writes its standing docs under `.project/`, its config under `.milestone-config/`, and its labels, branches, CI and branch protection. Commands: `/milestone-bootstrapper:plan`, `/milestone-bootstrapper:apply`, `/milestone-bootstrapper:update`.
- **[milestone-designer](plugins/milestone-designer/README.md)** turns a feature brief into a `spec.md` and mid-fidelity wireframes that you approve before anything is planned. Command: `/milestone-designer:design`.
- **[milestone-feeder](plugins/milestone-feeder/README.md)** turns a brief into a reviewed plan, then creates the milestone and its issues on GitHub. Commands: `/milestone-feeder:plan`, `/milestone-feeder:create`, `/milestone-feeder:update`, `/milestone-feeder:remediate`, `/milestone-feeder:file`.
- **[milestone-driver](plugins/milestone-driver/README.md)** triages each issue of a milestone, builds it test-first, reviews it and merges one pull request when CI is green. Commands: `/milestone-driver:solve-milestone`, `/milestone-driver:solve-issue`, `/milestone-driver:triage`.
- **[milestone-coherence-reviewer](plugins/milestone-coherence-reviewer/README.md)** checks that a built change fits how the rest of the app is built, and files every finding as an issue. Command: `/milestone-coherence-reviewer:review`.

## Order

Run the bootstrapper once per repo. For each feature, run the designer when the feature has a UI, then the feeder, then the driver. The coherence-reviewer runs after each build. An issue the driver parks at triage goes back to the feeder with `/milestone-feeder:remediate`.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 280, "nodeSpacing": 30, "rankSpacing": 32, "padding": 8}} }%%
flowchart TD
    boot(["milestone-bootstrapper · run once<br/>preps the repo &amp; writes the shared config"])

    plan[/"your brief / feature plan<br/>(a file, an epic #, or a plan)"/]

    subgraph loop [the build loop — repeats per feature]
        direction TB
        subgraph sgG [milestone-designer — designs the UI]
            direction LR
            g1["map screens ·<br/>flows · states"] --> g2["mid-fidelity wireframes<br/>+ spec.md"] --> g3["you approve<br/>the design"]
        end
        subgraph sgF [milestone-feeder — plans the work]
            direction LR
            f1["read your plan"] --> f2["milestones + issues,<br/>ordered"] --> f3["create on GitHub<br/>(epic + sub-issues)"]
        end
        subgraph sgD [milestone-driver — does the work]
            direction LR
            d1["triage · find<br/>the root cause"] --> d2["solve test-first"] --> d3["review the diff ·<br/>merge on green CI"]
        end
        subgraph sgR [coherence-reviewer — vets the work]
            direction LR
            r1["review the<br/>built change"] --> r2["fits your patterns<br/>&amp; framework?"] --> r3["every finding →<br/>a filed issue"]
        end

        sgG -->|approved spec.md| sgF
        sgF -->|issue or milestone ID| sgD
        sgD -->|after each build| sgR
        sgD -.->|"parked at triage →<br/>remediate rewrites it"| sgF
    end

    boot ~~~ plan
    plan -->|has UI| sgG
    plan -.->|no UI| sgF
    boot <-.-|all four read the config| loop

    style boot fill:#DEEBF5,stroke:#3A82B4,color:#15212B
    style plan fill:#FFFFFF,stroke:#94A9B8,color:#33506B
    style loop fill:#F5F9FC,stroke:#B9CFDF,color:#33506B
    style sgG fill:#FFFFFF,stroke:#5AA6D4,color:#3A82B4
    style sgF fill:#FFFFFF,stroke:#5AA6D4,color:#3A82B4
    style sgD fill:#FFFFFF,stroke:#3A82B4,stroke-width:2px,color:#3A82B4
    style sgR fill:#FFFFFF,stroke:#5AA6D4,color:#3A82B4
    classDef action fill:#EDF4FA,stroke:#7FAECE,color:#15212B
    class g1,g2,g3,f1,f2,f3,d1,d2,d3,r1,r2,r3 action
```

## Install

If you installed a plugin from its old repo, disable that copy before the new install, because two enabled copies of one plugin leave out the hooks of one:

```
claude plugin disable milestone-bootstrapper --scope user
claude plugin disable milestone-designer --scope user
claude plugin disable milestone-feeder --scope user
claude plugin disable milestone-driver --scope user
claude plugin disable milestone-coherence-reviewer --scope user
```

Then install the five plugins:

```
/plugin install milestone-bootstrapper --marketplace kenmulford/milestone-suite
/plugin install milestone-designer --marketplace kenmulford/milestone-suite
/plugin install milestone-feeder --marketplace kenmulford/milestone-suite
/plugin install milestone-driver --marketplace kenmulford/milestone-suite
/plugin install milestone-coherence-reviewer --marketplace kenmulford/milestone-suite
```

## Requirements

Claude Code 2.1.299 or later and Node 22 or later. The bootstrapper, feeder, driver and coherence-reviewer also call `gh` for their GitHub steps, so sign in with `gh auth login`.

## Permission rules

The allow rules let an unattended run merge its pull request with `gh pr merge --squash --delete-branch`, close issues with `gh issue close`, and start the triage, build, review and fix workflows of the driver, the breakdown and author workflows of the feeder, and the wireframes workflow of the designer. The deny rules block `git push` with `--no-verify` and `gh pr merge` with `--admin`.

`/milestone-bootstrapper:apply` shows the rules and asks once before it merges them into `.claude/settings.local.json`. A missing rule holds an unattended run at a prompt, because in auto mode nobody is there to answer it.

## Resume a run

Run the same command again. The driver reads git and GitHub to find the step a run stopped at, and repeats no commit, comment or close. A rerun of the feeder never duplicates the issues it created.

## Turn a plugin off

Disable one plugin for the project without uninstalling it:

```
claude plugin disable milestone-bootstrapper --scope project
claude plugin disable milestone-designer --scope project
claude plugin disable milestone-feeder --scope project
claude plugin disable milestone-driver --scope project
claude plugin disable milestone-coherence-reviewer --scope project
```

A disabled plugin starts no run.
