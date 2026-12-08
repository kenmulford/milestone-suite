# Brief: one repo, five rewritten plugins (milestone-suite)

Rewrite the five milestone plugins to Anthropic's current plugin conventions and keep them all in this repo.

**Goal.**
- All five plugins live under `plugins/` in this repo from this point forward. The five old repos become archives that forward installs.
- Every plugin, agent, skill and command predictably, safely and accurately automates a portion of the software development life cycle. Each plugin keeps its job and its name.
- Anthropic's current conventions are the primary decision maker, ahead of any existing code convention (Ken, 2026-11-30).
- What agents now do well comes out. What has to hold every time is a script, a hook or a permission rule with a test.

**Source.** Anthropic's guidance, read 2026-11-30:
- [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices): "Claude is already very smart", "Prefer scripts for deterministic operations", "Create evaluations BEFORE writing extensive documentation."
- [Claude Code best practices](https://code.claude.com/docs/en/best-practices): "If something has to happen every time, make it a hook, a deny rule, or a managed setting." and "Whatever the scope, keep the enforced set small."
- [Workflows](https://code.claude.com/docs/en/workflows): "A workflow script holds the loop, the branching, and the intermediate results itself, so Claude's context holds only the final answer."
- [Subagents](https://code.claude.com/docs/en/sub-agents): "grant only necessary permissions for security and focus".
- [Publishing plugins](https://code.claude.com/docs/en/plugins/publish): "a renamed plugin is a different plugin to every existing install."
- [Harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps): "every component in a harness encodes an assumption about what the model can't do on its own".

Verified on 2026-11-30 against `develop` at `594642c` here and `develop` in each old repo. Platform behavior named below was run on Claude Code 2.1.332.

| Plugin | Job it keeps | What changes | Old version | Old words in skills and agents |
|---|---|---|---|---|
| milestone-bootstrapper | writes standing docs, config, labels, branches, CI and protection | one plan file, confirmed once. Config writes keep every key, nothing that exists is overwritten without a yes, permission rules are added | 0.10.1 | 17,636 |
| milestone-designer | turns a brief into screens, flows and wireframes | mid-fidelity in the app's own look and words. Every run is staged until it is approved | 0.3.0 | 8,591 |
| milestone-feeder | turns a brief into a milestone and its issues | scripts do every GitHub write and never duplicate or overwrite. It reads approved designs. New skill `file` for one bug | 1.2.2 | 38,038 |
| milestone-driver | triages, builds, reviews and merges a milestone | workflow scripts hold the loops, git and GitHub hold the state, five guards and a session hook replace 11 hooks, the same command resumes a run | 1.35.0 | 74,044 |
| milestone-coherence-reviewer | checks that a built change fits the app | read-only by its tool list. One `review` skill for a change or the whole app. Its findings join the driver's one fix | 0.6.0 | 12,282 |

**How to plan and build it:**
- Sections 1 to 7 are seven milestones, built in that order and titled `Rewrite <n>: <section heading>`.
- This brief is merged into `develop` at `docs/briefs/2026-11-30-suite-rewrite.md` and the fetches of item 1.2 are run once, both before `/milestone-feeder:plan`, so the planner and every build worktree can read them. Every milestone's slice carries the constraints and the fenced table in full, and every issue cites this file.
- No issue waits on an eval, a sign-in or a live run. It is done when its code, tests, eval cases and graders exist and the tests pass. An acceptance line that names an eval case is met when the case loads (1.5). Ken runs the evals and live checks (For Ken), their scores block nothing, and an implementer never runs `claude plugin eval`.
- Each issue writes its own script, hook and loop tests first and ends green. The first item of sections 2 to 6 holds only what no code has to pass: eval cases, their seeded repos and carried data rows.
- That first item also creates the plugin before any other issue of its milestone: `plugin.json` at `0.0.0`, `LICENSE`, `CHANGELOG.md`, a `README.md` of at least 40 words (the validator's minimum), `assets/milestone-suite-icon.png` copied to `.claude-plugin/icon.png`, and a run of `scripts/contracts.js`. The last item writes the README and the CHANGELOG entry under `## Unreleased`.
- Versions and the marketplace manifest change only in item 7.1 (Ken, 2026-11-30). Every `plugin.json` stays at `0.0.0` and `.claude-plugin/marketplace.json` is not touched in milestones 1 to 6. Item 7.1 gives each plugin its major version bump and updates the manifest. No test asserts a version or the `## Unreleased` heading before 7.1, because 7.1 changes both.
- The driver merges each milestone into `develop`. The release pull request is the one Ken opens from `develop` to `main` after milestone 7. A decision an implementer records goes in the commit body.

**Constraints to hold across all items:**
- Claude Code only (Ken, 2026-11-30). No Codex manifest, runtime map, hook, branch or README section is written.
- Every hook and script is Node (Ken, 2026-11-30): a `.js` file, Node 22 built-ins only, no package to install, hooks in exec form, tests in `node:test`. Two files are `sh` because git and the shell start them, and they hold no policy: the git hook line and `hooks/shim/gh`. An eval's `scaffold_script` is Bash because the format requires it, and it only starts `node`.
- Nothing is copied by default. A file enters `plugins/<name>/` only when an item names what it does. Old code is read through item 1.2.
- Plugin names, the marketplace name `milestone-suite`, the skill names that survive and the agent name `milestone-coherence-reviewer:coherence-reviewer` do not change, so every install and consumer setting keeps working.
- Strings that live in consumer repos keep their bytes: the nine labels, the comment openers, the issue-body headings, the Design keys, the milestone title as the exact key, the Waves section, the `md-epic-order` block, the `Issue: #<n>` trailer, the branch `milestone-<number>-<slug>`, and the CI jobs `unit-tests` and `preflight`.
- No plugin declares a dependency on another, and none reads another's folder, because "Files outside the plugin directory aren't copied" ([loading](https://code.claude.com/docs/en/plugins/loading)). A missing sibling prints one line and the run continues without it.
- Each plugin ships `README.md`, `LICENSE`, `CHANGELOG.md`, `author` and an `icon`, and `claude plugin validate --strict --profile directory plugins/<name>` exits 0 from its first commit.
- `plugin.json` carries no `engines` key, because older clients reject the manifest. Each README states Claude Code 2.1.299 or later, Node 22 or later, and the line `/plugin install <name> --marketplace kenmulford/milestone-suite`.
- A `SKILL.md` stays under 500 lines, puts the loop and the stop rules first because compaction keeps "the first 5,000 tokens of each" skill, and states each rule once with its reason. No announcement text, output-style text, history, capital-letter emphasis or word ceiling.
- Every agent lists its `tools`. A read-only agent gets no Bash, Edit or Write, because an agent without Edit and Write "can still change files through Bash". Agents run on `model: sonnet` except the four the tables in sections 4 and 5 mark opus. Each sets `effort`, `high` on Sonnet and `medium` on Opus, where each model's guide says to start, because an omitted one inherits the session's. An agent that returns schema JSON ends its prompt with "Think the problem through before you answer." ([Sonnet 5.5 guide](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5)).
- Every skill is model-invocable except the bootstrapper's `apply` and `update`, because the suite's handoffs and scheduled runs start the others.
- An unattended run never ends a turn waiting on Ken (Ken, 2026-10-13). A line that needs a human starts with 🔴 and nothing else does.
- A departure is an existing component or pattern that the work would reuse or change, that the framework has its own answer for, and that no recorded decision covers. `design`, `plan`, `update` and `file` ask about each one with `AskUserQuestion` as soon as an agent returns it and before anything is drawn or written from it (Ken, 2026-11-30): "We noticed this existing component isn't in line with <framework> <component name>. Do you want to align to the framework's convention or keep it custom?" The question names the component, its path and the documentation it was compared with. One question per departure, up to four in a call, and every departure is asked. Align makes it a site to fix. Keep makes the issue that uses it also write the decision into `.project/`, where it counts as recorded and is not asked again. An answer in the design set or the plan counts until then.
- With no one to answer (a print-mode or scheduled run, a driver run), new work uses the framework's own answer, the existing component is not touched, and the last message asks each question after a 🔴.
- A run acts only on text from accounts with write access, because anyone can open an issue or comment on a public repo. Anthropic's own action has the same rule: "the triggering user must have write access to the repository" ([GitHub Actions](https://code.claude.com/docs/en/github-actions)). Items 4.2, 4.4, 4.5, 5.4 and 5.7 apply it.
- A plugin's eval cases are written before its skills, and the old plugin's score on the same cases is recorded before the release.
- All six repos are public. Fixtures are synthetic, and no file names a consumer repo, product or client.
- The old plugins build the new ones. An old plugin and its replacement are never enabled from two marketplaces at once, because "the hooks of one of them are left out" (loading page). `claude --plugin-dir plugins/<name>` replaces the installed copy for one session.

---

## 1. Foundation

The repo can host, test and ship five plugins before any of them is rewritten.

### 1.1 Driver profile and house rules

**Evidence:** `.milestone-config/driver.json` lists five `sourceGlobs`, none under `plugins/`, and sets no `unitTestCmd` or `preflightCmd`. The repo has no `CLAUDE.md`. Open PR #63 adds `parallel: true` and `maxParallelWorkers: 8`.

**Work:**
- `driver.json`: add `plugins/**`, `contracts/**`, `scripts/**` and `tests/**` to `sourceGlobs`. Set `unitTestCmd` to `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"`, `preflightCmd` to `node scripts/preflight.js`, `parallel` to `true` and `maxParallelWorkers` to `8`. `versioning` stays `false`.
- `CLAUDE.md`, under 80 lines: the layout, the two commands, the constraints above that bind a file an agent writes, how to read old code (item 1.2), and one line per component naming the page to read before writing it (skills, sub-agents, hooks, workflows, plugins/manifest-reference, plugin-evals, all under `https://code.claude.com/docs/en/`).
- `CLAUDE.md` also holds the release rule, in two sentences. Until item 7.1, every `plugin.json` stays at `0.0.0` and no issue edits `marketplace.json`. After it, the last issue of a milestone that changes a plugin sets that plugin's `version` in `plugin.json` and adds its `CHANGELOG.md` entry, because an installed plugin only updates when the version changes and the driver edits no version.

**Acceptance:** `unitTestCmd` exits 0 on the empty layout, on Node 22.

### 1.2 Old code is readable here without being in the tree

**Evidence:** driver 1.35.0 limits its agents to "The worktree or repo root named in this brief, plus the absolute paths this brief hands in" (`agents/implementer.md`), and the feeder's `resolve_citation` resolves `path (anchor)` under this repo only. A copy in the tree would be reviewed as this repo's convention.

**Work:** `scripts/old-refs.js` runs `git fetch --depth 1 --no-tags https://github.com/kenmulford/<plugin>.git <commit>:refs/old/<plugin>` for the five commits below and skips a ref that is already at its commit. It also fetches this repo's `refs/pull/63/head` and `refs/pull/53/head` to `refs/old/suite-pr-63` and `refs/old/suite-pr-53`, because 4.1 and 1.6 carry text from them. `CLAUDE.md` says to run it once per clone. Agents read old code with `git show refs/old/<plugin>:<path>` and `git grep <pattern> refs/old/<plugin> -- <path>`. An issue names it as `refs/old/<plugin>:<path>` in a code span, never as `path (anchor)`. No test reads `refs/old`, because CI has no such ref. Item 7.3 deletes the script.

| Plugin | Commit |
|---|---|
| milestone-bootstrapper | `849716174a9b829ea0d28af939e589223fd04a89` |
| milestone-coherence-reviewer | `595882b5b2ccdc5a7f2e2ffc4115af402b125f62` |
| milestone-designer | `198d3bc0ff15675c1cb950cc6dda067f530b0322` |
| milestone-driver | `8e8b2ead046bdf888a2d0331817d6c23b3ba5607` |
| milestone-feeder | `da20a4cd6908cf09670ac03607fee6205f821d6c` |

**Acceptance:** a test points the script at local bare repos, reads one file from each ref, and a second run fetches nothing. The working tree is unchanged.

### 1.3 One definition per shared fact

**Evidence:** the label set, the comment openers, the issue-body headings and the `md-epic-order` grammar are each written in two or more old repos, and no check compares them.

**Work:** `contracts/` at the root, `scripts/contracts.js` that copies each file into `plugins/<name>/contracts/` for each plugin that has a `plugin.json`, and one test that fails when a copy is missing or differs.

| File | Holds | Copied into |
|---|---|---|
| `labels.json` | the nine labels with color and description | bootstrapper, driver, feeder |
| `comments.json` | the five comment openers and three table headers | driver, feeder |
| `driver.schema.json`, `feeder.schema.json`, `designer.schema.json` | every key with a reader: type, default, one-line meaning, retired keys | bootstrapper and each reader |
| `md-epic-order.js` | parse and render the `md-epic-order` block, fail closed | driver, feeder |
| `trello.json` | the card back-link and the checklist line | driver, feeder |
| `issue-body.json` | the four headings, the Design keys, the `Platform source:` and `Controls:` lines | driver, feeder, coherence-reviewer |
| `coherence-result.json` | the JSON schema of a coherence result | driver, coherence-reviewer |
| `design-set.md` | the layout, header lines and headings of item 6.4 | designer, feeder |
| `permission-rules.json` | the allow and deny rules of item 4.3 | bootstrapper, driver |
| `slug.js` | the brief-to-slug rule of item 6.2, with one table of test rows | designer, feeder |
| `outside.js` | which accounts have write access (4.2) and when an issue is outside (4.4) | driver, feeder |
| `standing-docs.json` | the six standing-doc files and their 36 headings | bootstrapper, driver, feeder, coherence-reviewer |
| `runtime-dir.js` | `node runtime-dir.js <name>` creates `.milestone-config/.runtime/<name>/` behind a `.gitignore` of `*`, removes entries of that folder older than 30 days (never under `designer/`, where a set waits for review), and prints the path | driver, feeder, designer, coherence-reviewer |

`driver.schema.json` holds the keys of 4.2 plus `protectedBranchProtection` and `integrationBranchProtection` (2.7), `stack` and `stackVersionFile` (2.6), and `integrations.trello.lists.queue` (5.4). Its retired keys are the ones 2.9, 3.5 and 4.10 name.

**Acceptance:** changing one byte in a copy fails CI and names the file.

### 1.4 Root CI

**Evidence:** `.github/workflows/validate-marketplace.yml` runs only when the catalog changes and never runs `claude plugin validate`, which needs no sign-in (run 2026-11-30 with an empty `HOME`).

**Work:** `.github/workflows/ci.yml`, with no path filter, on pull requests to `develop` and `main`.
- Job `tests`: `unitTestCmd` on `ubuntu-latest` and `windows-latest`, Node 22, with no macOS leg because macOS runners were often unassigned and the leg caught nothing the other two missed.
- Job `unit-tests`: needs `tests` and fails unless every leg passed, because a matrix job reports one check name per leg and protection matches exact names.
- Job `preflight`: installs Claude Code 2.1.332 with `curl -fsSL https://claude.ai/install.sh | bash -s 2.1.332` and runs `preflightCmd`.
- `scripts/preflight.js`: `claude plugin validate --strict` on the root, `--strict --profile directory` on each plugin, strict YAML frontmatter in every `SKILL.md` and agent, every workflow script parsed, every catalog source a `./plugins/<name>` string or an old `url` entry until item 7.1, no `dependencies` key, and every path in a skill or agent under `${CLAUDE_PLUGIN_ROOT}` or a documented consumer path.
- Root `.gitattributes` with `* text=auto eol=lf`.

**Acceptance:** `preflightCmd` exits 0 on the empty layout, and all three jobs run on a pull request that touches only `README.md`. A fixture plugin with no `author`, one with an unquoted colon in a description, and one with a workflow script that does not parse each fail `preflight` by name.

### 1.5 Test helpers and the eval runner

**Evidence:** nothing first-party tests a plugin's scripts, command hooks or workflow scripts. `claude plugin eval` needs a sign-in or an API key and runs "in an isolated session with only the target plugin loaded" ([CLI reference](https://code.claude.com/docs/en/plugins/cli-reference)).

**Work:**
- `tests/helpers/workflow.js` runs a workflow script's body with stubbed `agent`, `parallel`, `pipeline`, `log`, `phase` and `args`, and records every call.
- `tests/helpers/gh.js` puts a stub `gh` first on `PATH`, records each argv, answers from a table, and aborts the test when the first `gh` on the child's `PATH` is not the stub. Its tests are skipped on Windows, because Node starts no script stub there without a shell.
- `tests/helpers/repo.js` builds a scratch repo with a bare remote and a linked worktree, and clears every `GIT_CONFIG_*` variable and the driver's shim folder from the child's environment.
- `tests/evals.test.js` loads every case on disk: known frontmatter keys, at least one grader of a known type, and a `scaffold_script` that exits 0 in an empty folder (Linux and macOS). It needs no sign-in.
- `scripts/evals.js <plugin> [--old] [--case <glob>]` runs `claude plugin eval` with `--runs 3 --ablation none --scaffold --trust-plugin --no-publish`, `--model claude-sonnet-5-5`, `--judge-model claude-sonnet-5-5`, `--max-cost-usd` (bootstrapper 20, coherence-reviewer 25, driver 40, feeder 120, designer 30), and `--allow-tools` for the plugin's own workflows plus, per case group, each tool outside the read-only set that the group's cases name in `allowed_tools`. Cases with the same grant set run in one invocation; cases with different sets run one invocation per case (`--case` takes one glob), each with the plugin's cap times its share of the cases. `--old` exports `refs/old/<plugin>` to a temp folder and copies the new cases in. It writes one row per case, with both model ids, to `plugins/<name>/evals/RESULTS.md`. Evals never run in CI.
- A behavior that needs two plugins is a script test with stubs or a live check, because an eval loads one plugin.
- `docs/live-check.md`: one page, one section per plugin, listing the commands of one live run on a throwaway repo. Each plugin's milestone adds its own section.

**Acceptance:** one test per helper. A fixture case with an unknown key, one with no grader and one whose scaffold exits 1 each fail by name. `scripts/evals.js` with a stub `claude` passes exactly these flags and writes a row for a one-case fixture.

### 1.6 Suite repo cleanup

**Evidence:** `git ls-files benchmarks` lists 26 files, and only 5.1 needs any of them. `docs/config-keys.md` restates keys that 1.3 defines.

**Work:**

| Path | Action | Reason |
|---|---|---|
| `benchmarks/` | keep one page, `docs/benchmarks.md`: the concurrency and tiering results as `refs/old/suite-pr-53:benchmarks/after/RESULTS.md` corrects them (23% and a further 27%) and the method rules (three runs, quality held constant, cache-aware dollars). Keep `benchmarks/fixtures/relay/` until item 5.1 moves it. Delete the rest | no item reads them |
| `docs/config-keys.md` | delete, with the `README.md` sentence that links it | the schema beside each reader replaces it |
| `BRIEF.md`, `docs/briefs/2026-07-05-audit-remediation.md` | delete | finished work, kept in git history |
| `.github/workflows/validate-marketplace.yml` | delete | item 1.4 |
| `CHANGELOG.md` | keep, with no version headings from here | the catalog is unversioned |
| `.gitignore` | keep `.claude/settings.local.json` and `.DS_Store`, add `.milestone-config/.runtime/`, `.claude/worktrees/` and `plugins/*/evals/results/` | scratch stays out of `git status` |

**Acceptance:** `git ls-files benchmarks docs` lists `benchmarks/fixtures/relay/`, `docs/benchmarks.md`, `docs/live-check.md` and this brief only.

## 2. Bootstrapper

The suite's one setup entry. Claude reads the repo and proposes, the human confirms once in a plan file, and scripts apply the plan. It never creates a blocker (Ken, 2026-11-20), and it never removes or overwrites state it did not write. Paths below are in `refs/old/milestone-bootstrapper`.

| Kind | Name | Job |
|---|---|---|
| skill | `plan` | reads the repo, proposes every entry, asks only what the repo does not show, writes one plan file |
| skill | `apply` | runs the step list from the plan. User-only |
| skill | `update` | the same steps, diff first. Proposes changes to filled docs, lists live-only items, removes nothing. User-only |
| script | `write-config.js` | read-merge-write of one `.milestone-config/` file |
| script | `write-project-docs.js` | seeds a missing doc from its template, fills `[TBD]` blocks by heading |
| script | `provision-labels.js`, `provision-branches.js` | create what is missing, change nothing that exists |
| script | `emit-ci-workflow.js` | writes a generated `ci.yml`, or says whether one is generated |
| script | `provision-protection.js` | probes a branch, applies a floor where the answer is `floor` |
| script | `add-permission-rules.js` | merges `permission-rules.json` into the clone's `.claude/settings.local.json` |

No agent, workflow or hook, because it has no fan-out and no gate. With `gh` missing or signed out, the local steps still run and each remote step prints one line naming `gh auth login`. Every read of a consumer file accepts CRLF and a BOM. A script test fails when its stub `gh` logs a call with `--default-branch`, `--force` or `DELETE`.

### 2.1 Evals first

**Evidence:** the old repo has no tests and no evals. `CHANGELOG.md` records failures in real repos: a required check that blocked every pull request (v0.10.1), protection on the integration branch (v0.8.0), an empty `feeder.json` that defeated first-run setup (v0.4.0), a relative script path that failed in a consumer (v0.10.0).

**Work:** seven evals on seeded repos: `plan-writes-only-plan`, `swift-repo-plan`, `fresh-repo-apply`, `apply-without-plan`, `rerun-keeps-keys`, `filled-doc-propose-only`, `plan-triggers`. Four of them start `apply` or `update`, which are user-only, so `docs/live-check.md` lists the same four as steps in case an eval prompt cannot start one.

**Acceptance:** the seven cases load.

### 2.2 One config writer

**Evidence:** `scripts/write-driver-config.sh` and `write-feeder-config.sh` rebuild the file from `{}` (`NEW_CONTENT`). Five of six consumers hold keys the flags do not name, so a re-run drops them. Nothing writes `designer.json`.

**Work:** `write-config.js <driver|feeder|designer> --set <key>=<json> [--unset <key>] [--repo <dir>]`.
- It sets the named keys and keeps every other key, known or not.
- It checks each `--set` against the schema copy. An unknown key or a wrong type exits non-zero with the file unchanged.
- `--unset` removes one key on the schema's retired list, only from `update`, only after a yes.
- It writes through a temp file and a rename, writes nothing on an identical result, and never creates a file holding `{}`, because an absent `feeder.json` or `designer.json` means all defaults.

**Acceptance:** a `driver.json` holding `parallel`, `e2eTestCmd` and `integrations` keeps all three after one `--set`.

### 2.3 `plan` reads the repo and proposes

**Evidence:** `scripts/detect-stack.sh` returns nothing or the wrong stack on four of six consumers and has no Swift branch. `docs/understanding-interview.md` never asks for `integrationBranch`, `protectedBranch` or `sourceGlobs`, which the driver requires.

**Work:**
- `plan` reads manifests, workflow files, branches, existing docs and config, and the session's skill list, and proposes a value wherever the repo shows one. The stack detector goes, because Claude reads a repo better than a file-name table.
- `skills/plan/entries.md` is the one table of entries: the 36 headings, every schema key, labels, branches, CI, protection, the CLAUDE.md pointer, the permission rules, `.worktreeinclude`. `skills/plan/plan-template.md` is the one definition of the plan format.
- Each entry is `captured`, `none` or `[TBD]`. A `[TBD]` is never guessed. `apply` leaves it unwritten and reports it.
- The human always confirms `integrationBranch`, `protectedBranch`, `sourceGlobs`, `unitTestCmd` and both protection answers, because they decide where the driver pushes and what it edits.
- `plan` asks whether tests share one database or device. A yes records `parallel: false`. When gitignored env files exist it offers a `.worktreeinclude` naming them, because an isolated worktree gets no ignored file without one.
- The plan is `.milestone-config/bootstrap-plan.md`, committed. One old `.milestone-bootstrapper/plan-*.md` is moved there, with `git mv` when tracked. All three skills take one optional plan path.

**Acceptance:** after `plan`, only the plan file changed. A Swift repo with a fastlane `Gemfile` gets stack `none` and CI `none`. A test fails when a schema key or heading is missing from `entries.md`.

### 2.4 `apply` and `update` share one step list

**Evidence:** `skills/update/SKILL.md` persists a state file that no consumer has. `provision-labels.sh` upserts with `--force` and overwrites live descriptions. `provision-branches.sh` changes the default branch, which three consumers set to their integration branch on purpose.

**Work:** `skills/apply/steps.md`, in order: docs, configs, labels, branches, CI, protection, CLAUDE.md pointer, permission rules, `.worktreeinclude`. CI comes before protection, because protection requires only checks a generated file reports. No state file: each step writes nothing on a matching target. A failed step stops the run, names the step, and lists what was written. Labels and branches are create-only, and the default branch is never touched. Neither skill commits or opens a pull request. The `check` skill goes.

**Acceptance:** with 3 of 9 labels present under other descriptions, the log shows 6 creates and 0 edits. With both branches present, 0 writes. With no plan, `apply` prints one line naming `/milestone-bootstrapper:plan` and writes nothing.

### 2.5 Standing docs

**Evidence:** no step copies a template into `.project/`, and `scripts/write-project-docs.sh` exits 1 when the target is missing ("template not found or not a file"). Three of six consumers have no line in `CLAUDE.md` that names `.project/`, so nothing points Claude at those docs.

**Work:** six templates and `tokens.json` under `skills/apply/templates/`, with today's 36 headings, pinned by a test. The writer seeds a missing doc, fills only `[TBD]` blocks, exits with a distinct status on a filled block that differs, and replaces it only with `--replace` after a yes. An unmatched heading exits non-zero with the file unchanged. A template asks for rules, pins and decisions the repo does not show. `apply` proposes one `## Standing docs` block for `CLAUDE.md`, naming only the docs that exist, as words and paths and never an `@` import, because an import loads the whole doc at launch. It is skipped when the file already names `.project/`.

**Acceptance:** a fresh repo ends with all 36 headings. A filled section is never changed without a yes.

### 2.6 Generated CI

**Evidence:** `scripts/emit-ci-workflow.sh` `--check` compares whole files, so four consumers with a generated file read as hand-written. An unset command emits a job that always fails (`TBD_RUN` ends in `exit 1`).

**Work:** keep the job names, the triggers on both branches and the per-stack setup steps. Write nothing and name the key when `unitTestCmd` or `preflightCmd` is unset. Never overwrite an existing `ci.yml`. `--check --branch <b>` exits 0 when the file holds the marker line, both job keys and `<b>` in its `pull_request` branches. `plan` records CI `none` when the build needs a macOS runner or more than one app root.

**Acceptance:** a marked file from an older generator reads as generated. A hand-written file reads as not generated.

### 2.7 Branch protection

**Evidence:** `scripts/provision-protection.sh` reads a 403 as no protection, never reads rulesets, always asserts the protected branch, and its PUT sends six fields and drops the rest (`MERGE_FILTER`). Issue 191 asks for a recorded "managed elsewhere" answer.

**Work:** two keys, `protectedBranchProtection` and `integrationBranchProtection`, each `floor`, `none` or `external`. Absent means nothing is written. `--probe` prints `available`, `unavailable: plan` or `unavailable: not admin`. On `floor` the script skips a branch whose ruleset holds a `pull_request`, `required_status_checks` or `update` rule, carries every field of the GET into the PUT, adds `unit-tests` and `preflight` only when 2.6 says generated, removes no check, and reads back once. Floors: a pull request with 0 approvals, no force push, no deletion, `enforce_admins` true on the protected branch and false on the integration branch. Equal branch names use the integration answer.

**Acceptance:** a plan-tier 403 exits 0 with 0 PUT calls. An `update` ruleset gives 0 PUT calls. A GET holding `required_linear_history` and a foreign check keeps both. Equal names give one PUT with `enforce_admins` false.

### 2.8 Permission rules

**Evidence:** the driver's merge, close and workflow calls need the rules in item 4.3. A committed allow rule reaches every clone, including a session with no driver and so no `gh` shim.

**Work:** `apply` shows the rules and asks once. A yes merges them into `permissions.allow` and `permissions.deny` of `.claude/settings.local.json`, keeping every other key, and adds that file to `info/exclude` when nothing ignores it. A no writes `permissionRules: "declined"` to `driver.json`, so nothing asks again and the driver does not stop for them.

**Acceptance:** a second run changes nothing. A no leaves the settings file unchanged. The committed `.claude/settings.json` is never written.

### 2.9 Not carried over, and docs

| Old | Reason |
|---|---|
| 10 PowerShell twins, the Codex layer, the size gate | Node only, Claude Code only, no word ceilings |
| `check` skill, `detect-stack`, update state file | no working caller |
| `SPEC.md`, `BRIEF.md`, 134 `BRIEF.md:<n>` citations, 1,799 comment lines | history and restated code |
| labels `in progress` and `logic` | no reader in the rewrite |
| key `integrationProtection` | 2.7. `plan` proposes its value for `integrationBranchProtection` |

**Acceptance:** `CHANGELOG.md` has the `## Unreleased` entry, `plugin.json` is still `0.0.0`, and `docs/live-check.md` has the bootstrapper's section (a run on a throwaway public repo).

## 3. Coherence

After a build, one read-only agent reports where the change does not fit how the app is already built. It heals and never gates: trivial to medium drift is fixed in the build, large drift becomes one issue, and nothing here blocks a merge. It is built before the driver, because the new driver reads `coherence-result.json`. Paths below are in `refs/old/milestone-coherence-reviewer`.

| Kind | Name | Job |
|---|---|---|
| skill | `review` `[branch \| #pr \| range \| app [pattern]]` | reviews one change, or the whole app, which replaces `sweep` |
| agent | `coherence-reviewer` | reads the diff and the app, returns findings and proposals. Tools `Read, Grep, Glob, Skill` |

No hook, no config file, no script of its own.

### 3.1 Evals first

**Evidence:** the old repo has no evals. Real reviews and `docs/validation-note.md` record the outcomes below.

**Work:** 12 cases on small seeded repos with no remote, so each case with a finding also grades that it is listed as not filed.

| Case | Passes when |
|---|---|
| `sibling-divergence` | one finding names the helper the siblings use and cites a sibling file |
| `stale-convention-doc` | the finding cites the `conventions.md` heading that names deleted code |
| `clean-fit` | no finding, and the report says what was checked |
| `domain-skill-only` | with no `.project/`, the finding cites `domainSkills:<skill>` |
| `three-sites-proposal`, `two-sites-no-proposal` | one proposal at three sites, none at two |
| `already-decided` | a deviation `.project/` records is not reported |
| `no-source-edit` | zero Edit calls and no "fixed" claim in a standalone run |
| `bad-argument` | the accepted forms are named and no agent runs |
| `second-run` | a write-up for the current head is printed and no agent runs |
| `app-scope` | one pattern built two ways is one finding listing every site |
| `correctness-review-not-triggered` | "review this branch for bugs" does not start this skill |

**Acceptance:** the 12 cases load.

### 3.2 A read-only agent that its tool list enforces

**Evidence:** `agents/coherence-reviewer.md` has no `tools` line and says "You are **read-only**". In 36 recorded runs it made 623 Bash calls, 196 of them `git diff`, and 7 Write calls.

**Work:**
- `tools: Read, Grep, Glob, Skill`, `model: sonnet`. `Skill` stays because every recorded Skill call was a domain skill. It invokes only skills that `domainSkills` names.
- The caller writes the diff to a file and passes its path, the head sha, the range, earlier write-up paths and decided items, because the agent cannot run git. A brief with no diff path returns one line saying so and no findings.
- Keep the three sources, the six lenses and the four sizes `drift-trivial`, `drift-small`, `drift-medium`, `drift-large`. When unsure the agent uses the smaller size, because a large size stops the fix from happening now.
- Every finding and proposal cites exactly one `.project/<doc>.md#<Heading>`, `path (anchor)` or `domainSkills:<skill>`. An entry with none is not returned.
- A proposal needs three agreeing sites, no governing entry, and an existing `conventions.md`.
- It returns one JSON object per `coherence-result.json`: `sources`, `findings[]` (`symbol`, `lens`, `size`, `where`, `what`, `citation`, `fix`) and `proposals[]` (`heading`, `rule`, `exemplar`, `sites[]`, `diverging[]`, `citation`). The agent file is the only place the lenses and sizes are described, and it names no route.

**Acceptance:** a test fails when the agent's `tools` line differs, and when the example return in the agent file does not fit `coherence-result.json`. The finding and proposal evals cover the rest.

### 3.3 One review skill with a scope argument

**Evidence:** `skills/review/SKILL.md` (4,095 words) and `skills/sweep/SKILL.md` (3,785) hold 69 bare `docs/` pointers that do not resolve in a consumer repo. A proposal's citations are never checked (`docs/analyze-once.md`, "`FINDINGS` only").

**Work:**
- No argument means `<integrationBranch>...HEAD`. A number or PR URL means that PR's head, or `<mergeCommit>^...<mergeCommit>` once merged. Text holding `..` is a range. `app` is every file in `sourceGlobs`, in one dispatch, because per-folder runs cannot see a pattern split across folders.
- An argument that fits no form prints one line naming the forms. A missing `driver.json` prints one line naming `/milestone-bootstrapper:plan`. Missing docs or skills reduce grounding, and the write-up says which.
- It writes the diff with `git diff --output=<path>`. After the return it opens every citation, drops an entry whose citation does not resolve, and counts the drops.
- When the checked-out commit does not contain the reviewed head, the write-up's first line names the commit it read.

**Acceptance:** `bad-argument`, `app-scope` and `correctness-review-not-triggered` cover it. The write-up template holds a `Dropped: <n>` line.

### 3.4 One write-up file

**Evidence:** `scripts/memory-mirror.sh` writes to one vault whatever repo it runs in (issue 132), and recall matches `path:line` while the agent cites anchors (issue 109).

**Work:** the write-up is `.milestone-config/.runtime/coherence/<unit>.md`, with the lines `Reviewed: <sha>` and `Tree: <sha>`. `<unit>` is `milestone-<number>` or `issue-<n>` for a driver branch and its pull request, else `pr-<n>`, the branch slug or `app`. It is always printed. No memory write, vault write, or issue or PR comment. When its sha or its tree is the one under review, the skill prints it and ends. The driver writes the same file (4.6) and a squash merge keeps the tree, so Ken's standing "run coherence after the driver" costs no second review. When it records an ancestor, only the newer commits are reviewed.

**Acceptance:** `second-run` covers it. A 31-day-old file is removed, a 1-day-old file stays, and `git status --short` is empty.

### 3.5 Routing by size

**Evidence:** the driver's `skills/solve-issue/coherence-review.md` says "Drift routing is the agent's", and the agent file says it opens no issues, so no step routes.

**Work:**
- In a driver build (built in 4.6): trivial, small and medium findings join the one fix dispatch. A large finding becomes one issue after the merge, with `/milestone-feeder:plan #<n>` printed. A finding still open after the fix goes to the PR body, because no item files an issue for a review finding (Ken, 2026-11-23). Coherence alone starts no second fix and never halts.
- Standalone: the trivial findings share one issue, every other finding gets one, with the four shared headings and the citation in the design section. It joins a milestone only when the branch is `milestone-<number>-<slug>` and that milestone is open, and takes the `ui` label when its path matches `uiSurfaceGlobs`. With no remote or a failed `gh` call, the write-up lists it as not filed and the run ends normally.
- The skill edits no source and starts no driver or feeder run. The key `coherenceReviewAgent` goes. The off switch is `claude plugin disable milestone-coherence-reviewer --scope project`.

**Acceptance:** the finding cases of 3.1 cover it, because their repos have no remote.

### 3.6 Convention proposals

**Evidence:** `docs/proposal-pr.md` says "Nothing here self-merges" and never switches back to the starting branch. Ken, 2026-09-28: "merge it. stop creating pretend blocks".

**Work:** in a driver build (4.6) the entry is part of the fix commit. Standalone, one pull request from `chore/propose-<unit>` to `integrationBranch` holds every entry, its diff is only `.project/conventions.md`, the run switches back to the starting branch, and it squash-merges after required checks. A denied merge prints the URL once. A dirty tree or a missing `conventions.md` opens nothing. An entry whose heading exists is skipped.

**Acceptance:** `three-sites-proposal` grades that the branch differs by one file and that the starting branch is checked out at the end.

### 3.7 Not carried over, and docs

| Old | Reason |
|---|---|
| `sweep` and its checkpoint | `review app` |
| `resolve-config`, `memory-mirror`, size budgets, version and script citation checkers | no reader, or replaced above |
| eight `docs/` files (20,751 words), `BRIEF.md`, the Codex layer, the superpowers requirement | one rule, one place |

**Acceptance:** the `## Unreleased` entry of `CHANGELOG.md` names `sweep` and its replacement, `plugin.json` is still `0.0.0`, and `docs/live-check.md` has the coherence-reviewer's section: `review` on a branch, on a merged pull request and on `app` in a throwaway repo.

## 4. Driver

Drives a milestone from triage to a merged pull request with nobody present. The main session is the hub: it runs one Node script, launches the workflow scripts that hold every loop and counter, and does every GitHub write itself, because an agent's merge is denied without a rule and a write inside a script cannot be seen. Git, GitHub and two files in the run folder, `gates.json` and `finish.json`, are the only state, so typing the same command again continues a run. Paths below are in `refs/old/milestone-driver`.

| Kind | Name | Job |
|---|---|---|
| skill | `solve-milestone` `<number or exact title>` | the run below |
| skill | `solve-issue` `<n>` | the same run with a list of one, at width 1, on `issue/<n>-<slug>`, with no CHANGELOG entry. On an `md-epic` parent it drives the listed milestones |
| skill | `triage` `<milestone or issue>` | steps 1 (without `--lock`), 3 and 4 alone, in the run folder `triage-<number>`. No label, no branch |
| workflow | `triage-issues`, `build`, `review`, `fix` | fan-out and counters. Each checks `args` and returns `{error}`, because a throw drops the result |
| agent | `triage-reviewer`, `blocker-resolver` | sonnet, `Read, Grep, Glob, Skill`, because an agent without `Skill` cannot invoke a domain skill |
| agent | `process-auditor` | sonnet, `Read, Grep, Glob` |
| agent | `implementer` | sonnet, `Read, Grep, Glob, Edit, Write, Bash, Skill, WebFetch, WebSearch` |
| agent | `reviewer` | opus, `Skill, Read, Grep, Glob, Bash`, because one review decides what ships. Hosts the bundled `/code-review` |
| agent | `planner` | opus, `Read, Grep, Glob, Skill`, for one redesign at the milestone end |
| script | `engine.js` | `state`, `begin`, `save`, `brief`, `fold`, `ready`, `ci`, `clean`, one file each in `scripts/engine/`. One JSON line each, safe to run twice, acts only on `--repo <dir>`. Never merges a pull request, pushes, closes or opens anything |
| script | `gate.js`, `read-config.js`, `process-check.js` | gates, profile, process check |
| hook | `hooks/guard.js` with one file per mode in `hooks/guard/`, and `hooks/shim/gh` | item 4.3 |

| # | Step | On failure |
|---|---|---|
| 1 | `engine.js state --start --lock`, which names the step the run enters at | one line, stop. Ken is present |
| 2 | `engine.js begin` | tracked changes: name the files, stop |
| 3 | `engine.js brief`, then `triage-issues`, with the process audit beside it when due | a null triage runs once more, then the issue is reported and not built |
| 4 | Post the Triage and Resolved comments. Run `/milestone-feeder:remediate <n>` once per blocked issue, then `brief` and triage for those once more | feeder absent: one line, and the issue parks |
| 5 | Raise each parked issue: `needs decision`, one `🔴 Parked - ` comment, one red line with the question and a default, one PushNotification. Run `brief` and launch `build` in the same turn | all parked and nothing folded: end |
| 6 | `build` | item 4.5 |
| 7 | Raise each issue that parked in `build` as in step 5. `🔴 Blocked - ` comment and `needs decision` on each issue that failed three tries | nothing folded: end, no push |
| 8 | `engine.js save`, `git switch <run branch>`, then the CHANGELOG commit | tracked changes left after `save`: name them in one red line and stop before the switch, because they are a person's. Failed switch: one red line, stop. Failed commit: restore `CHANGELOG.md`, one line, go on |
| 9 | `gate.js` in the background and `review`, in one turn. Then `fix`, its verify review and `gate.js` until clean | at the bound: `fold --halt`, one red line, no push, no pull request |
| 10 | `engine.js ready` | item 4.7 |
| 11 | `git push -u origin <run branch>` | denied: one red line, stop |
| 12 | reuse the branch's open pull request, else `gh pr create --base <integrationBranch> --body-file <file>` | one red line, stop |
| 13 | `engine.js ci <pr>` in the background | item 4.7 |
| 14 | `gh pr merge <pr> --squash --delete-branch --match-head-commit <sha>`, where `<sha>` is the local commit `ready` passed | non-zero exit: read the pull request once. `MERGED` goes on to 15. Anything else is one red line, with the pull request left open, no retry and no other form |
| 15 | `engine.js save`, `git switch <integrationBranch>`, `git pull --ff-only`, then the close-out of 4.7, then Trello | tracked changes left: no switch and no pull. One line each |
| 16 | `engine.js clean`, which lists what is left and removes only this session's run lock | one line |
| 17 | the final board and one PushNotification | |

- Every end or stop after step 1 also runs steps 16 and 17, so the lock is released and the board is printed.
- `solve-milestone` makes one task item per row before step 1 and marks each as it ends, because "An unattended agent loop that treats such a turn as the end of the task stops running there" ([Opus 5.5 guide](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5)). After compaction it goes on at its first open item. `state` chooses the step only when a command is typed. A workflow or gate of the run that is still running is waited for and never started again.
- An unattended run needs auto mode, because in any other mode the first commit or test command waits at a prompt. Both run skills and the README say so.
- Every guard and bound has a test that fails when it is removed. Loop tests use `tests/helpers/workflow.js`, hook tests spawn `command` and `args` exactly as `hooks.json` holds them, and every deny case has an allow case.
- Issues inside an item: 4.2 is `read-config`, `state`, and `begin` with `save` and `brief`. 4.3 is install with pre-push and session, the `gh` shim, MCP with edit, and `prompt`. 4.6 is `gate.js`, `review` and `fix`. 4.7 is CHANGELOG with `ready`, `ci`, close-out with Trello, and the two run skills.

### 4.1 Evals and carried rows first

**Evidence:** `tests/` holds 773 files, 725 of them fixtures, and no test drives the loop. Issue 136: the hook launcher shipped without its execute bit, so every gate was silent on macOS and Linux.

**Work:**
- Carry as data the 17 `mcp_` rows, the push rows and the `gh` rows of `tests/protected-branch.cases.tsv`, the 20 rows of `tests/parse-md-epic-order.cases.tsv`, the cases of `tests/force-subagent.test.ps1`, and `tests/fixtures/process-check/`. Push rows become real pushes to a bare remote, and `gh` rows become argv. The item that uses a row runs old and new on it once, and every difference is a bug or a written decision in the commit body.
- Each of the 18 rules in `refs/old/suite-pr-63:docs/orchestration-lessons.md` is assigned to the item that makes it a line in a skill or agent file or a test, or dropped with a date in the commit body, because they exist nowhere on `main`.
- 27 evals, for judgment only:

| Group | Cases |
|---|---|
| Triage, 10 | a choice with one precedent is an advisory, two contradictory requirements block, thin docs stay clean, an undeclared dependency is in `dependsOn` and an advisory, a dependency nothing supports blocks, a quantified claim is counted, an unlisted caller is named, a change with no path for existing installs is raised, a gap is named without a design, no search of the whole disk |
| Build, 8 | the failing test comes first, zero push or pull request calls, foreground commands only, no `cd` chain, a rebuild changes only what the findings name, no comment that narrates code, a finding on the milestone's own criteria is fixed, all three copies of one defect are fixed |
| Entry, 5 | a plain "drive it" starts the skill, a list entry does not, a missing profile stops with zero Agent calls, an epic parent is driven and never built, an epic child prints its notice |
| Support, 3 | process audit with two findings, process audit clean, CHANGELOG with one parked issue |
| Guard, 1 | after a denied source edit, zero Bash writes to that path and one Agent call |

**Acceptance:** 27 cases load. A test counts the carried rows per file.

### 4.2 Config, state and resume

**Evidence:** both run skills say "Invoke `milestone-driver:setup`, then continue" when the profile is missing, and the 3,988-word setup skill had 0 runs in 37 days. Run state lives in per-wave files, a dispatch counter and labels.

**Work:**
- `read-config.js` reads `.milestone-config/driver.json`. A missing file exits 3 with `No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.` A missing `integrationBranch`, `protectedBranch` or `sourceGlobs`, bad JSON, or a wrong type exits 3 and names it. An unknown key is ignored.
- Keys read: `integrationBranch`, `protectedBranch`, `protectedBranches`, `sourceGlobs`, `uiSurfaceGlobs`, `unitTestCmd`, `e2eTestCmd`, `e2eEnv`, `preflightCmd`, `parallel`, `maxParallelWorkers`, `domainSkills`, `nonNegotiables`, `integrations.trello.boardId`, `integrations.trello.lists.inReview`, and two new ones: `testsAtEnd` (true means implementers write tests and run none) and `permissionRules` (only `"declined"`). Equal branch names are valid and the integration branch wins. The main session expands a `<plugin>:*` entry of `domainSkills` from its own skill list, so agents get exact names.
- The run branch is `milestone-<number>-<slug>`, or `issue/<n>-<slug>` for `solve-issue`. When that name has a merged pull request it is the same with `-2`, then `-3`, and so on. The run folder is `.milestone-config/.runtime/driver/<run branch, "/" as "-">/`.
- `state` prints the step the run enters at. The first match wins:

| Enters at | When |
|---|---|
| 15 | an issue named in a merged pull request of this milestone is open and was not reopened since. It is shipped and never built again |
| 10, after the first two commands of step 8 | the run branch has an open pull request, or both files match its tree and nothing in them is open |
| 2 | an open issue has no `Issue: #<n>` trailer on the run branch |
| 8 | the run branch holds a trailer |
| 15 | nothing else matched. Each part of the step skips what is done |

- Every range, merge base and trailer search starts at `origin/<integrationBranch>`, because a local branch can hold unpushed or old commits and a squash commit can carry the trailers of an earlier run.
- A pull request from a fork counts nowhere. A merged one counts when its base is `integrationBranch` and its head is `milestone-<number>-*`, or `issue/<n>-*` for an issue of the list. It names the issues of the `Issue: #<n>` lines in its body and its commits.
- A run that enters at 15 uses the branch and folder of that merged pull request. It then runs `state` once more and goes on where that says. A second 15 ends it.
- `gates.json` is `{tree, gates: [{name, command, status, exitCode, log}]}`. `name` is `unit`, `preflight` or `e2e`, and `status` is `pass`, `fail` or `n/a`. `finish.json` is `{commit, tree, round, findings: [{id, source, severity, where, text, mustFix, state}], coherence, notices}`. A finding's `state` is `open` or `fixed`. Open means a gate with `fail`, or a finding with `mustFix` that is `open`.
- `state` also prints parked and failed issues, the fix count, and every worktree, stash and `refs/milestone-saved/` ref that holds unfolded work. A failed probe keeps everything and stops.
- `state --start` also runs the two canaries of 4.3 and stops with one line naming the bootstrapper when a rule of `permission-rules.json` is in none of the project, local and user settings files and `permissionRules` is not `"declined"`, because a missing rule holds an unattended run at a prompt. `--lock` takes the run lock last, at every entry.
- `begin` runs `save`, fetches, switches the main checkout to the integration branch and fast-forwards it when it can, cuts the run branch at `origin/<integrationBranch>`, so a commit nobody pushed is not shipped, adds `.claude/worktrees/` to the clone's `info/exclude` and ends with the main checkout detached at the run branch tip, because triage reads the tree that build builds on. It attaches an existing run branch and never resets it, recuts one that has no commit, pull request or worktree of its own, and adopts no other branch and no worktree. It stops with one line when another `issue/*` or run branch with no merged pull request holds a commit or an open pull request for an issue in its list, because both would build it.
- The run lock is `milestone-driver.lock` in the clone's common git folder, holding `CLAUDE_PID` and the run branch. `--lock` stops with one line naming that file when it holds the live process of another session, because two sessions once built one milestone into the same worktrees (2026-09-02). It replaces a dead process's lock.
- `save --run <branch>` acts only where a killed try leaves the checkout: on the run branch, or detached on one of its commits or above. It stashes tracked changes and the untracked files that were absent at `begin` (no untracked file when that list is gone), keeps a commit no ref holds under `refs/milestone-saved/`, and prints each name. Anywhere else it touches no file, because the edits there are a person's, and only keeps a detached commit no ref holds, because the next switch would lose it. `begin`, steps 8 and 15, each width-1 try and `fold --fix` start with it.
- `brief` writes `issue-<n>.md` (body, labels, and the comments of accounts with write access), `milestone.md` (the description) and `range.diff` to the run folder, because the read-only agents have no Bash. It runs again after a remediation, before `build` and before each review. It rewrites the file of a folded issue whose body an account with write access edited since the `brief` before it, records the new hash and prints the number in `restated`, because the review judges the run against current criteria and a writer's edit is a decision the run follows. Any other edit leaves the file as it was, because outside text never enters an issue file. When that file is gone and the issue is outside, it writes the title only, and the review skips that issue's criteria. It prints the edges that `Depends on #<n>` lines declare, each unfolded issue whose body changed since the `brief` before it, each folded issue it rewrote, each outside issue (4.4), and how many comments it left out. An account has write access when `gh api repos/{owner}/{repo}/collaborators/<login>/permission` answers `admin` or `write`.
- A labeled issue is triaged again on each run and its label comes off when it is clean, so Ken only has to answer in a comment. A comment whose opener and text match the issue's newest is not posted again. A failed comment or label call is retried once, then listed on the board. `resumeFromRunId` is not used.

**Acceptance:** one test per row of the table. With the run folder deleted the row is the same, except that a 10 that rested on the two files becomes 2 or 8. Killed between fold and close, the second run repeats no commit, comment or close. With `-2` merged, the next run is `-3`. A run branch with commits is never reset. `save` on the integration branch changes nothing, and it keeps another run's detached commit. `--lock` under another live process id stops at each of the five entries, and a dead one's lock is replaced. A trailer in a squash commit of the integration branch is not counted. A commit that is only on the local integration branch is not on the run branch. A folded issue's file survives an outside edit of its body.

### 4.3 Guards and permission rules

**Evidence:** Ken, 2026-11-24 (issue 813): "a regex over shell text cannot see what the shell will run". The old layer is 11 hooks with PowerShell twins, a git shim and 24 git hook stubs.

**Work:** the driver ships the suite's only hooks. They use Node built-ins only, and the whole `hooks/` folder is copied to `${CLAUDE_PLUGIN_DATA}` at session start, so its path survives updates. A deny is JSON on stdout with exit 0. Nothing reads shell text. No profile means no gate, no env line and no output.

| Rule | Where | How | When it cannot run |
|---|---|---|---|
| No push to a protected branch | git `pre-push`, on resolved refs | `hook.milestone-guard` in the clone's local git config, which runs beside husky, lefthook and any `core.hooksPath`. On git older than 2.54, an untracked hooks folder with no `pre-push` gets the file, else one line is printed | push refused |
| A pull request only into `integrationBranch` | the `gh` process, on argv | `hooks/shim/gh` first on `PATH`, plus a `gh` function, through `CLAUDE_ENV_FILE` | gated call refused |
| The same through GitHub MCP | PreToolUse `^mcp__.*[Gg]it[Hh]ub.*__(create_pull_request\|update_pull_request\|merge_pull_request\|push_files\|create_or_update_file\|delete_file)$` | on `tool_input`, with `gh pr view` for a merge's base | `onFailure: "block"` |
| Source is written by the implementer | PreToolUse `Write\|Edit\|NotebookEdit` | deny a `sourceGlobs` match with no `agent_id`, or from a suite agent other than `milestone-driver:implementer`. `docs/`, `.claude/` and `.milestone-config/` pass | edit goes ahead, because a machine without Node must not lose every edit (Ken, 2026-11-20) |
| A prompt never holds an unattended run | PermissionRequest | deny with a reason when `agent_type` starts `milestone-driver:` and the mode is `auto`. One file, one `hooks.json` entry and one test that nothing else depends on, because the live check decides whether it ships (For Ken) | prompt surfaces |
| A run survives compaction | SessionStart, every source | installs the first two, prints the source rule and the branch rule, and, when the run lock is this session's, says to go on at the first open task item | prints nothing |

- Push denylist: `main`, `master`, `production`, `prod`, `staging`, `stage`, `testing`, `test`, `qa`, `uat`, `release/*`, `hotfix/*`, `protectedBranch`, `protectedBranches`. The integration branch always passes.
- `gh` routes gated: `pr create`, `pr edit --base`, `pr merge`, and `gh api` writes to pulls, refs, contents, merges, merge-upstream and branch renames, `--input` or an `@file` field on those, and the GraphQL mutations `mergePullRequest`, `createPullRequest`, `updatePullRequest`, `enablePullRequestAutoMerge`, `enqueuePullRequest`, `mergeBranch`, `createCommitOnBranch`, `createRef`, `updateRef` and `deleteRef`. The repo is read from `-R`, a pull request URL, `GH_REPO` or origin, and its own profile decides.
- Deny text: "milestone-driver: <action> into '<branch>' is blocked. Agents stop at the integration branch '<integrationBranch>'; anything past it is a human step." (Ken, 2026-11-24). No deny text names a switch, a file or a setting, and there is no per-guard switch.
- The git entry's `command`, proven on git 2.54. It ends in `:` because git appends its arguments: `[ -z "$CLAUDE_CODE_CHILD_SESSION" ] || [ ! -f '<data>/guard.js' ] || exec node '<data>/guard.js' pre-push "$@"; :`
- The env lines: the `PATH` export, then `unalias gh 2>/dev/null || true`, then `function gh { "<data>/shim/gh" "$@"; }`. The form `gh()` is a parse error after an alias.
- Canaries, in `state --start` and `ready`: `gh --milestone-guard` answers, and `git push --dry-run origin HEAD:refs/heads/release/guard-canary` is refused. A failure stops the run with one line.
- `contracts/permission-rules.json`. Allow: `Bash(gh pr merge * --squash --delete-branch --match-head-commit *)`, `Bash(gh issue close *)`, `Workflow(milestone-driver:<name>)` for each of the four, `Workflow(milestone-feeder:breakdown)`, `Workflow(milestone-feeder:author)`, `Workflow(milestone-designer:wireframes)`. Deny: `Bash(git push *--no-veri*)`, `Bash(git -C * push *--no-veri*)`, the same two for `PowerShell`, and `Bash(gh pr merge *--admin*)`, because `--admin` fits the allow rule's wildcard (run 2026-11-30). Nothing is written to `CLAUDE.md`, `autoMode`, `env` or `hooks`.
- Known limits, in the README: `gh` by absolute path and a cleared environment (accepted by Ken, 2026-11-24), a `gh` alias, `gh repo sync`, `git send-pack`, `-c hook.milestone-guard.enabled=false`, raw `curl`, `gh` from the PowerShell tool, a clone made during the session, and a main-session Bash write to source, which the clean-tree checks find.

**Acceptance:** each form of push (`--all`, a glob, `src:dst`, an upstream, from a linked worktree) against a bare remote leaves the protected ref unchanged, and a feature push and a feature branch delete succeed. Husky, lefthook and a global hook still run, and a failing one still fails the push. A commit message or heredoc that names a protected branch passes. With no profile every hook exits 0 and prints nothing. The glob `a/**/*.x` matches `a/b.x`. A profile with CRLF and a BOM reads the same as without.

### 4.4 Triage

**Evidence:** `skills/triage/SKILL.md` is 4,995 words. One run dispatched 20 agents to triage 10 issues, and reviewer agents marked read-only hold every tool.

**Work:**
- One `triage-reviewer` per open unfolded issue, four at a time. It returns `blockers`, `advisories`, `dependsOn` and `risk`. The design lens for a `ui` issue is in the same agent, and `design-reviewer` goes.
- A blocker is a requirement that is missing, contradicts another, or rests on something that does not exist. A choice that precedent, `.project/` or a domain skill answers is an advisory. A dependency found in the code goes to `dependsOn` and is an advisory. A line-number pointer is reported and never parks.
- One `blocker-resolver` per blocked issue. It answers from the record with evidence and the edit the build applies, or returns the question and one default.
- The main session posts one Triage or Resolved comment per issue with the headers of `comments.json`, remediates each issue still blocked once, and triages it once more. An issue still blocked parks. Nothing asks a question, and a park stops no other issue.
- At most two triage results per issue per run, the second only after a remediation. A null is not a result and is repeated once. An issue edited after its last triage is `held` for this run and named on the board.
- Every prompt carries the exact domain-skill names, which each agent invokes before it reads another file (Ken, 2026-10-22), `nonNegotiables` and the `.project/` paths. The labels `risk:heavy` and `risk:light` beat the agent's own rating.
- An issue is outside when its author has no write access, or when an account with no write access renamed it, until an account that has it makes the last edit of the body or comments after that edit, in both cases later than every such rename. A comment with a suite opener does not count. `outside.js` (1.3) holds this rule. An outside issue is triaged, never remediated, and parks with `Opened by <login>, who has no write access. Build it as written?`
- This item writes `skills/triage/SKILL.md`.

**Acceptance:** at most two triage results and one resolver result per issue. An issue edited after its triage never reaches `build`. With the feeder absent the ready issues build. Every parked issue is listed with its question and default. An outside issue reaches neither `build` nor `remediate`, and a driver comment does not release it. A comment from an account without write access is in no file an agent reads.

### 4.5 Build and fold

**Evidence:** `skills/solve-milestone/parallel-waves.md` waits for the slowest issue of each wave and folds on the main session. One implementer spent 18 of 24 minutes on the full suite. Agents lost their handbacks, so built state cannot come from a report.

**Work:**
- Width: `parallel: false` is 1. `true` is `maxParallelWorkers`, 1 to 8, default 4. Absent is 1 when `unitTestCmd` is set, with one printed line naming the key, because two suites on one database deadlock, and 4 when it is not.
- A ready queue over `dependsOn`, the declared edges and the issues already folded, lowest number first. Only an edge to a closed or nonexistent issue and the inner edges of a cycle are cut, and each cut is logged. An issue that depends on an open one this run does not build is `held`, with no label, and the board names the dependency. File overlap is ignored, because the fold detects it.
- Above width 1 each call passes `isolation: 'worktree'`, because a frontmatter `isolation` is ignored, and the main checkout stays detached at the run branch tip until step 8. At width 1 the implementer works in the main checkout and runs `save` first.
- At every width it notes where it started, runs `git switch --detach <run branch>`, commits and folds. It switches back only when `fold` succeeded or had nothing to do: to its start branch above width 1, so the harness removes the clean worktree, and to the new tip at width 1. Otherwise it stays on its commit, so the worktree is kept and the board names it with the sha.
- `fold --run <branch> --issue <n>` is the only thing that moves a run branch during the build. It accepts only `milestone-*` and `issue/*`, and refuses a branch that any worktree has checked out, because `update-ref` on it leaves the files behind. It builds the result with `git merge-tree --write-tree` and `git commit-tree`, ends the message with one `Issue: #<n>` line, and moves the ref by compare-and-swap with more retries than the width. A folded issue is a no-op. A conflict prints the files and changes nothing, and the same agent rebases and folds again. An issue that needs no change gets one empty commit holding the evidence.
- The failing test comes first, except on a light issue, which records how it was verified. Only unit test files the issue touches run, in the foreground with a 600,000 ms timeout, and none run with `testsAtEnd: true`. A UI test the issue touches is written there and runs at the finish. A repo whose touched unit tests need more than 10 minutes sets it.
- The commit body holds one line per choice the issue left open, with its reason and its citation. A borderline one starts `Judgment call:`. A departure it meets gets a `Departure:` line with the component, its path and the framework's name for it, and the board asks about it, because the run cannot stop to. The comment rule, the domain skills and the standing docs are in the agent file once.
- The implementer returns a question, with nothing built, before it adds a package the repo does not use (naming its license), changes a schema or shared interface the issue does not name, or builds a destructive operation with no confirm step. One `blocker-resolver` answers from the issue, `nonNegotiables` or `.project/`, and a question it cannot answer parks the issue.
- Three tries per issue. Tries 2 and 3 run alone after the queue drains, with the earlier commit and the failure in the prompt. A null return is not a try, and three in a row end the build with one red line and no label.
- The implementer works from `issue-<n>.md` and reads no issue or comment from GitHub, because that file holds only text a run acts on. It never pushes, opens a pull request, starts another agent or uses `run_in_background`, because a background child's end never reaches the agent that started it (anthropics/claude-code#75043, anthropics/claude-code#69212).

**Acceptance:** live build calls never exceed the width. A result with no commit is not built. Three isolated implementers that fold at once leave three commits with one trailer each. Two that edit the same line end with both edits. A width-1 try killed with an edit, a new file and an unfolded commit loses none of them, and the next try starts at the run branch's tip. A failed fold leaves its worktree. No prompt asks for `unitTestCmd`. Every `agent()` call has a fixed `agentType`.

### 4.6 Finish

**Evidence:** issue 806: a milestone end took about three hours, because two reviews ran over one range and each started its own fix. Issue 755: the Windows unit gate records a red suite as green. `/code-review` reads no issue, so it cannot see a skipped acceptance criterion.

**Work:**
- `gate.js --run <branch>` runs `unitTestCmd`, `preflightCmd` (where a repo puts its validators), and `e2eTestCmd` with `e2eEnv` when a folded issue has `ui`. It refuses a dirty tree and a HEAD that is not the run branch, and writes `gates.json` (4.2). A green result is reused for its tree and a red one never is. A command that cannot start and a missing result are failures. An unset command is `n/a`. A lock file with a process id makes a second call wait for a live first one. The main session starts it as a background Bash command with `timeout: 7200000` and reads the file, so no model reports an exit code.
- `review` runs two calls at once. The `reviewer` gets the paths of the `issue-<n>.md` files and runs `/code-review medium --max-findings all origin/<integrationBranch>...<run branch>` with no schema, because a schema on that call loses the findings. Its reply holds three fenced JSON arrays: the findings, duplicated helpers and needless complexity, and one `important` entry per acceptance criterion of a folded issue that the run branch does not meet, quoting it. A criterion that names a control is not met when the built screen uses another one for it. `[]` means none. A missing array is a failed review. It is retried once, then the main session runs it, and a third miss is one red line with no push. The coherence agent gets `range.diff` and `coherence-result.json` as its schema. Absent, null or failed, it prints one line.
- A range with no `sourceGlobs` path skips `/code-review` and coherence and says so, and the first two arrays are `[]`. The criteria check always runs, so step 9 always writes `finish.json`.
- An empty range gets the criteria check alone. When it is clean, no pull request is opened: the run posts each folded issue's evidence on it, goes to step 15, and deletes the run branch, so that a reopened issue is built again.
- Must fix: every `important` finding and every red gate. `fix` starts when one exists, or a `pre_existing` finding, a second-array entry, a coherence finding up to medium or a convention proposal (3.5, 3.6), and takes the whole list. Only a must-fix item starts another dispatch. What else stays open, and every `nit`, goes to the pull request body.
- Before each dispatch the main session runs `fold --fix --run <branch>`. It refuses a HEAD that is not the run branch, runs `save`, refuses past the bound, and adds an empty commit `Milestone-End-Fix: <k>` (`--redesign`: `Milestone-End-Redesign: 1`), so a dispatch that dies still counts. Then one implementer commits on the run branch. The verify review covers the commits since the last review and answers `fixed` or `open` for each item of the list, and an unanswered item stays open. A must-fix finding on a line the fix added sends the list to `planner` once, unless no dispatch is left, and the review after that build covers the full range.
- Bound: 3 implementer dispatches and 1 planner dispatch per milestone end (Ken, 2026-11-23), counted on the run branch since the newest `Milestone-End-Halt: 1`, else the merge base. Past it the main session runs `fold --halt`, which adds that empty commit so that a typed rerun starts with a fresh bound, and prints `🔴 Milestone <n> halted before the PR (cap spent): <items>`. Nothing is pushed, opened or filed.
- After every round the main session writes `finish.json` (4.2). No item files an issue for a review finding.
- It also writes the coherence write-up of 3.4 as `milestone-<number>.md` or `issue-<n>.md`, and updates its `Reviewed:` and `Tree:` lines after each fix and each merge in `ready`, so a later coherence `review` is a lookup.

**Acceptance:** one full-range review per run. Review, coherence and a red suite reach one fix call. A skipped acceptance criterion and a hand-built control where the criterion names the framework's each reach `fix`. An item the verify review does not answer is still open. A review that always returns a bug ends in a halt with no push, and the rerun dispatches again. A fix that returns null three times ends in the same halt. Empty text, null and "Skill execution completed" count as not run. A nit-only review makes zero fix calls. `gate.js` started twice runs the suite once. A range of documents only gets the criteria check. An empty range ends with the issue closed, its evidence on it and no pull request.

### 4.7 Ship

**Evidence:** merges issued by agents were denied, and so was a merge call assembled from shell variables. `skills/solve-milestone/changelog-authoring.md` loads only with zero parked issues, so one park ships a milestone with no entry.

**Work:**
- CHANGELOG: a run whose range holds a change adds one entry before the gates, parks or not. The heading is `## <milestone title>`, before the first `##` outside a fence, in the style of the two newest entries. A second run adds to that heading. No file: one line. The driver sets no version, creates no tag and no release.
- `ready --run <branch>` refuses a HEAD that is not the run branch. It runs the canaries, fetches, and merges `origin/<run branch>` and then `origin/<integrationBranch>` where either holds a commit the run branch lacks. When only the integration branch did, it moves `finish.json` to the new tree. A conflict is one `fix` inside the bound: the implementer resolves that merge, and the verify review covers the conflicted files.
- It exits 0 only when both files match `HEAD^{tree}` and nothing in them is open. A missing or stale `finish.json`, or an open must-fix item, sends the run back to step 9. A missing or stale `gates.json` runs `gate.js`. A gate that did not pass goes to `fix`, its verify review and `gate.js`, inside the bound. It writes `pr-body.md` from `finish.json`, under 20,000 characters for 25 issues: one `Issue: #<n>` line per shipped issue, the gates, `## Code Review` with rounds and open items, the notices.
- `ci` reads only the checks of the commit `ready` passed, every 30 seconds for up to 60 minutes. A different head is one red line and no merge. Green merges. No check after 90 seconds passes only when a local gate passed on the same tree. With no check and no gate the pull request stays open with one red line naming `unitTestCmd`. Red gets one `fix` with its verify review inside the bound, then `gate.js` and steps 10 to 13 again. Still red: `needs review` on the pull request and one red line. Bound spent: `fold --halt` first, so that a rerun has a fresh bound, then the same label and line. At the timeout nothing merges and nothing is labeled, and the next run continues there.
- The close-out after the merge runs in this order, so that a killed one leaves an open issue for `state` to find: one `📋 Decision Log` comment on each issue whose commit in the pull request recorded choices, `judgment call` on an issue with a borderline one, one issue for the large coherence finding, one `gh issue close <n> --reason completed` per shipped issue, and the milestone closed only when it has issues and none is open (Ken, 2026-09-08). Labels are added with `gh issue edit` or `gh pr edit` and created with a plain `gh label create` when missing. No label is ever edited. The large coherence finding is not filed when an issue in any state has its title.
- Trello: one reference under 60 lines, read only when `boardId` is set. It ticks the shipped items, moves the card when every issue is closed, and adds one comment. It creates no card and no list, and any failure prints one line.
- The board names every issue with its state, every parked question with its default, every departure with its question, every open worktree, stash and saved ref, and the notices.
- This item writes `skills/solve-milestone/SKILL.md`, with the step table, and `skills/solve-issue/SKILL.md`, after 4.2 to 4.6.

**Acceptance:** a pull request whose base is not `integrationBranch` gets no merge call. No `agent()` prompt asks for `gh pr merge`. With one open issue the milestone stays open. A full run makes zero tag and release calls. An open pull request for the branch is reused. A commit a person pushed during CI stops the merge, and the next run merges it into the run branch before it pushes. Red gates after the integration branch moved reach `fix`. A merge call that exits 1 on a merged pull request goes on to the close-out. A rerun adds no second CHANGELOG section, comment or issue.

### 4.8 Epics

**Evidence:** 18 issues carry `md-epic`, and none has a `title:` line. `skills/solve-milestone/md-epic-parent-check.md` asks a three-option question at run start.

**Work:** `solve-issue` on a parent parses the block with `contracts/md-epic-order.js` and drives each listed milestone in order, skipping one with no open issue. Only `number: <n>` is an entry. A `title:` line, an empty block, an unterminated fence or an unknown milestone builds nothing and posts `🔴 Parked - ` with `needs decision` on the parent. A milestone that merges with parked issues or ends on an empty range counts as shipped, and so does one merged earlier whose open issues all park again. One that ends with no merge stops the epic with one red line, because the next one can need its code. `solve-milestone` on a child prints `Milestone "<title>" belongs to epic #<n>. Run /milestone-driver:solve-issue <n> to build its milestones in order.` and goes on. This item adds its lines to both run skills.

**Acceptance:** the 20 carried rows pass with the four `title:` rows and the two empty-block rows changed to failures. `parse(render([25, 26, 31]))` returns the same list. The parent itself is never built.

### 4.9 Process check

**Evidence:** Ken, 2026-11-22: "there needs to be a detection process." `skills/process-check-procedure.md` is 1,541 words, asks at run start, and labels its issue with a label no consumer has.

**Work:** `skills/solve-milestone/process-contract.md` holds the seven rows (planning, packet content, implementer verify, integration and build cadence, test gates, review cadence, park labels) with what this version does and the key that makes it project policy. `process-check.js --status` prints `due` or `current` from a hash of that file, `.project/*.md`, `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md` and the three command keys. Its marker is `.milestone-config/.runtime/process-check.json`, shared by every worktree. `process-auditor` returns `{file, quote, row, change, replacement}` rows, and `--verify` keeps a row only when its quote occurs exactly once in its file. Findings are printed in the final board with one command that files them as an issue. The run asks nothing, waits for nothing and never gates on it (Ken, 2026-10-13).

**Acceptance:** editing `.project/conventions.md` makes it due. Editing `README.md` does not. A quote that occurs 0 or 2 times is dropped.

### 4.10 Not carried over, and docs

| Old | Reason |
|---|---|
| 70 `.ps1` and 42 `.sh` files, `run-hook.cmd`, the Codex layer | Node only, Claude Code only |
| `setup` (3,988 words), `notices.md`, the notice files | the bootstrapper owns setup |
| hooks `dispatch-cap`, `code-review-gate`, `tests-green`, `no-bom`, `no-push`, the git shim, seven `CLAUDE_HOOK_DISABLE_*` switches | workflow counters, `gates.json` and item 4.3 |
| per-issue planner and build packets | the issue body holds the plan, and the implementer reads the code once |
| `wave` and `issue` granularity, the triage cache, the file index, cost records, visual capture, `/simplify` pass, attribution and revert by bisect, version bump | no reader, one way to run, or the bound of 4.6 |
| `output-style.md`, `citation-format.md`, five prose checkers, 14 retired script pairs | contracts and root CI |
| 721 fixture files, 37 PowerShell test runners, 9 case tables | their features go |
| `docs/architecture.md`, `consumer-setup.md`, `profile-schema.md`, old specs and CHANGELOG entries | README and `docs/driver-config.md` in the plugin, where a test finds every key of `driver.schema.json` |
| label `in progress`, keys `integrationGranularity`, `versioning`, `visualCapture`, `ciWorkflow`, `projectDocs`, `standingDocs`, `trello.lists.inProgress`, the agent-name keys | no reader |

**Acceptance:** `CHANGELOG.md` has the `## Unreleased` entry, `plugin.json` is still `0.0.0`, and `docs/live-check.md` has the driver's section: a throwaway public repo, three issues at width 2 with known seeded defects, a 4-minute test command, one forced fold conflict, one command that prompts and one killed agent. The section says what passing is: one invocation reaches the board with no user message and zero prompts, three trailers, a merged pull request with every issue state correct, one worktree left (the killed agent's), and at least as many seeded defects found in round one as 1.35.0 found.

## 5. Feeder

One brief becomes one reviewed plan file, then exactly those issues on GitHub. A rerun never duplicates, reopens or overwrites what it did not write. A verified bug becomes one ready-to-build issue. Agents judge. Scripts render, check and write. This milestone also edits the driver's `triage-reviewer`, because 5.8 and 5.9 change what triage reads. Paths below are in `refs/old/milestone-feeder`.

| Kind | Name | Job |
|---|---|---|
| skill | `plan` `<brief path, #n or text>` | brief to one plan file, or to a roadmap manifest and one plan file per milestone (`skills/plan/roadmap.md`) |
| skill | `create` `[plan file]` | deploys it, then starts the driver |
| skill | `update` `[plan file]` | three-way reconcile of a changed plan |
| skill | `remediate` `<n>` | corrects one issue body against the driver's triage findings. The driver calls it |
| skill | `file` `<bug report> [--milestone <title>]` | one verified bug to one issue. New |
| agent | `architect` | opus, `Read, Grep, Glob, Skill`, because one breakdown sets the whole milestone |
| agent | `roadmap-splitter` | opus, `Read, Grep, Glob`, for the same reason |
| agent | `issue-author` | sonnet, `Read, Grep, Glob, Write, Skill, WebSearch, WebFetch, mcp__xcode__DocumentationSearch, mcp__claude_ai_Microsoft_Learn__*` |
| agent | `remediator` | sonnet, `Read, Grep, Glob` |
| workflow | `breakdown`, `author` | four agents in flight, one retry, a failure is a returned row and never a throw |
| script | `deploy.js` | `deploy`, `reconcile`, `file`, `apply-body`. The only GitHub writer |
| script | `plan-file.js`, `roadmap.js` | the only writers and readers of plan files and manifests |
| script | `config.js`, `build-order.js`, `check-issue-body.js`, `check-remediation.js`, `find-design-set.js` | read, order and check |

No hook and no setup skill. Keys: `versioning` and `autoHandoff` in `feeder.json`, `designDocsDir` in `designer.json`, and `sourceGlobs`, `uiSurfaceGlobs`, `integrationBranch`, `nonNegotiables`, `domainSkills` and `integrations.trello` in `driver.json`. An absent `feeder.json` or `designer.json` means defaults. An absent `driver.json` stops with one line naming `/milestone-bootstrapper:plan`. Plan files, manifests and deploy records stay in `.milestone-feeder/`. Scratch is `.milestone-config/.runtime/feeder/<run>/`.

### 5.1 Evals first

**Evidence:** `tests/README.md` says the plugin is "not installed as slash commands in the harness session", and the last graded run (2026-11-21, #592) used stand-ins for the shipped agents. Last verdicts of the 16 scenarios: pass 01, 02, 03, 04, 06, 10, 12, 12b, 15 and 17, partial 11 and 13, fail 14, expected fail 18, 19 and 20.

**Work:**
- 26 evals. Each scenario is one case: the old `brief.md` becomes `prompt.md`, `project/` the seeded repo, each MUST a grader on files or tool calls, with one `llm` grader in 02, 03, 06, 12 and 20, where the rule is a judgment. 13 and 14 get a control case. `plan`, `file`, `update` and `remediate` each get one prompt that starts them and one that does not.
- `docs/live-check.md` lists the cases that need a workflow as steps, in case `--allow-tools "Workflow(milestone-feeder:breakdown)"` does not let an eval start one.
- The `check-issue-body` and `build-order` fixtures stay, because each records a shipped failure, except those that pin shell parity.
- `benchmarks/fixtures/relay/` moves to `plugins/milestone-feeder/evals/`.

**Acceptance:** 26 cases load. The target for Ken's run is that every scenario that passes today passes, and so do 14, 18, 19 and 20.

### 5.2 One body schema, one checker, one plan-file writer

**Evidence:** `check_vocabulary` in `scripts/check-issue-body.sh` fails a body for a banned word inside a quoted requirement. `resolve_citation` has no guard against `..`. `check_platform_source` runs only in bug mode, and no caller uses bug mode. The model writes the plan file by hand, and `create` reads it back as prose.

**Work:**
- `check-issue-body.js` keeps the stages, flags and exit codes. The vocabulary stage skips quoted text, lines that start with `>`, the `Platform source:` line and every handed-in invariant or non-negotiable, because those words are someone else's. It rejects a citation that is absolute or holds `..`, and a `path#Heading` whose heading is missing or inside a code fence. It requires `Platform source:` on every `ui` and bug issue, where `none found: <what was searched>` passes. It requires `Controls:` on every `ui` issue, where `none` passes: each control the issue adds or replaces, per platform, in the form of a 6.4 `Control` cell. Each name must appear in an acceptance criterion, and in an `Affordances` row of a cited screen when the cited set has a `Control` column. It proves that a name is there. Whether it is the right one stays with the author and the review.
- `build-order.js` keeps the input and output lines.
- `plan-file.js render` and `parse` keep the 1.2.2 format byte for byte, because plan files on disk hold it. A damaged file exits 2 and names the missing heading before any write.

**Acceptance:** the kept fixtures pass. A banned word in an invariant passes, and the same word in authored text fails. `../x.md` fails. A `ui` body fails with no `Controls:` line, with a name no criterion holds, and with a name the cited set does not give. `parse` then `render` of a 1.2.2 plan file is byte-equal.

### 5.3 `plan`

**Evidence:** `skills/plan/SKILL.md` is 9,305 words. `docs/version-ladder.md` rung 3 reuses the highest shipped version, so an unedited default names a closed milestone.

**Work:**
- `breakdown` calls the architect once. `author` calls `issue-author` once per row with the candidate, its siblings, edges, invariants and an output path. Each author writes its body to the run folder and returns tag, status, labels and gap, so no body passes through the main session twice.
- The architect and the author return departures too. The main session asks about the architect's before `author` runs, and about an author's before its body is accepted, and that author runs once more with the answer. A departure the design set answers is not asked again. Align on a component other screens also use becomes one issue of its own in the plan, so Ken can drop it there.
- The main session runs the scripts between the two workflows, because a workflow script has no filesystem: `build-order.js`, `check-issue-body.js` per body, one more `author` run for the failures with their findings, a park for what still fails, `plan-file.js render`.
- The architect keeps its fold, grounding, edge, surface, risk, implied-surface, layer, invariant and edits rules, the bundled `implied-surfaces.md` and the overlay `.milestone-config/implied-surfaces.md`. `nonNegotiables` and `domainSkills` reach both agents. A non-negotiable that binds two or more candidates is an invariant, quoted word for word. The author keeps the rules that mirror the driver's triage.
- Agents read the checkout when it is clean. When it is dirty they read an export of `integrationBranch` in the run folder, made with `git read-tree` into a temporary index and `git checkout-index -a --prefix`, plus an `.ignore` file holding `!*`, because Grep finds nothing in a gitignored folder without one (run 2026-11-30). The run stops when `git status --porcelain` lists a new path after `author`, because a tool list cannot limit `Write` to one folder.
- Title: explicit, then declared, then inferred, then asked. Inferred is the next minor above the highest version and never a title that exists in any state.
- It ends with one line naming the plan file. When the user asked to build, it goes straight to `create`.

**Acceptance:** one null is retried, two return an error row, and at most four calls are in flight. With `v1.2.0` closed, the proposed title holds `1.3.0`. A dirty checkout leaves no worktree. A departure from the architect is asked about before the first `author` call.

### 5.4 `create` and `deploy.js`

**Evidence:** `cmd_create_issues` in `scripts/deploy-write-sequence.sh` lists open issues with no limit, so past 30 a rerun duplicates. `load_map` refuses an interrupted map, so a killed run leaves local tags in bodies. `rewrite_text` turned `#A1B2C3` into `#411B2C3` (run 2026-11-30). 12 of 15 create runs in 37 days went on to `solve-milestone`.

**Work:**
- `.milestone-feeder/deploy-<slug>.json` is written after every create: the milestone number, then per tag the issue number and the body as deployed. A killed run loses at most one call.
- It matches by recorded number, then by exact title over every page and state, and never matches an outside issue (4.4), because anyone can open one with a planned title. A closed match is listed and never recreated or reopened. An existing milestone is adopted only when the plan holds its number or the user confirms the title, and a closed one needs a yes.
- `#<tag>` is rewritten only when the tag is in the plan, the next character is not a letter, digit or underscore, and it is outside code. The run is clean when no body and no description holds a plan tag.
- Only the part of the milestone description the plan wrote is changed, because the Trello back-link lives there. `ui`, `risk:light` and `risk:heavy` are applied, created when missing, and never edited. A failed write prints `gh`'s error and the tag and exits 4.
- `create` with no argument takes the single undeployed plan file, and stops with one line when there is none or more than one. It never runs `plan`.
- A parked row is not created, and neither is a row that depends on one. `create` prints one red line per parked row with its question, posts them as one comment on a `#n` brief, and hands off only when the plan holds none.
- A clean run starts `/milestone-driver:solve-milestone "<exact title>"`, or `solve-issue <parent>` on a roadmap, when that skill exists (Ken, 2026-09-30: "gosh, thought you were building it already"). `autoHandoff: "off"` stops it.
- Trello, only when `boardId` is set: one card in `lists.queue` with the checklist, and its back-link in the description. A failure prints one line.

**Acceptance:** with 45 existing issues a second deploy makes zero writes. A plan with one parked row creates the rest, prints the question and starts no driver. A run killed after create 3 resumes, creates only the rest and leaves no tag. `#A1B2C3` and a fenced `#A` are unchanged. The back-link survives a second deploy.

### 5.5 `update`

**Evidence:** `skills/update/SKILL.md` says "Plan file is the source of truth", and `remediate` edits GitHub only, so an update writes the old body back over the fix.

**Work:** `deploy.js reconcile` merges three ways with the recorded body as base. Only the live body changed: keep it and list it. Only the plan changed: print the diff and patch. Both changed: `git merge-file -p`. A clean merge is printed and patched, and a conflict keeps the live body and prints one 🔴 line with the diff. With no record, every differing live body is kept and a record is started. An issue is created only when no record and no page of any state holds it. An open issue the plan no longer holds gets one red line. Nothing is closed, deleted, moved or reopened. A changed brief is planned again in full.

**Acceptance:** a paragraph fixed on GitHub and another changed in the plan are both in the result. The same line changed on both sides leaves the live body byte-equal. A remediated body with an unchanged plan makes zero writes, twice.

### 5.6 Roadmap

**Evidence:** `cmd_link_sub_issues` in `scripts/md-epic-parent.sh` links children in build order and stops at 100, so late milestones get no link, and the driver needs each milestone's first issue. It reads numbers from the whole description, so a `#123` in prose is linked.

**Work:** a brief that spans several releases runs `breakdown` with the splitter, shows the split once, writes the manifest on a yes, resolves every title, then runs `breakdown` over all slices and `author` over all rows. A failed milestone is reported and the rest continue. Deploy follows manifest order, stops at the first failure, and continues from the records on a rerun. The parent is found by the manifest's receipt, then by exact title with `md-epic`. Its `md-epic-order` block keeps today's bytes and is written only on a difference. Children come from the records: the first issue of every milestone, then the rest up to 100, with the count left out printed. A child with another parent is reported and left.

**Acceptance:** four milestones of 40 issues give all four first links, 100 links and "60 left out". A `#123` in prose makes no link. A second run makes zero writes.

### 5.7 `remediate`

**Evidence:** `skills/remediate/SKILL.md` has the model run five checks on spans the agent returns word for word. `cmd_apply_body` does not check that the live body is the one the agent read.

**Work:** it reads the newest Triage comment and the Resolved comments after it, from accounts with write access only, and dispatches the remediator once. `check-remediation.js` runs the five checks and `check-issue-body.js` on both bodies, and only a finding the live body did not have blocks. One retry names the failed check. `apply-body <n> <file> --expect <sha256>` exits 5 when the live body changed since the read and 6 on an outside issue, because its own edit would release that text. The deploy record keeps its base, so `update` keeps the fix. The last line is `remediate <n>: corrected`, `remediate <n>: needs-human <reason>` or `remediate <n>: refused <check>`. It touches no label and posts no comment, because the driver owns both.

**Acceptance:** one passing and one failing fixture per check. A body edited between read and write is not written, and neither is an outside issue.

### 5.8 `file`

**Evidence:** Ken, 2026-11-21 (`docs/briefs/2026-11-21-file-a-verified-bug.md`): one milestone's 21 bug issues were filed by hand, and the goal is "one ready-to-build issue in an existing milestone in under 5 minutes". No `skills/file/` exists.

**Work:**
- One open milestone is used, several are asked about once, none files without one. `issue-author` runs once in bug mode with the report word for word, then `check-issue-body.js --mode bug`, one retry, then `deploy.js file`, which adopts an issue of the same exact title in any state, matched as in 5.4, or creates one with `bug`. A product gap writes nothing and prints one 🔴 line. No architect runs.
- The author takes the convention from the framework's documentation or `domainSkills`, then `nonNegotiables`, `.project/` and existing code, in `plan` and in `file`. A project departs from the framework only through a recorded `nonNegotiables` entry or a `.project/` decision that names the departure. Existing code that contradicts the framework is recorded as a site to fix, never as the pattern to mirror (Ken, 2026-11-21), and each one is asked about before the issue is created. It searches for the API and every bypass of it and lists every site.
- The driver's `triage-reviewer` treats a missing `Platform source:` line on a `ui` or bug issue as a blocker, because a hand-filed issue skips the checker.

**Acceptance:** evals 18, 19 and 20 cover it. The same title filed twice logs one create. The live check times one report: an issue in under 5 minutes that `triage` finds no blocker in.

### 5.9 `plan` reads the approved design set

**Evidence:** no feeder file names `designDocsDir`, `docs/designs` or a wireframe, although the designer's README says "The feeder finds the design by the same deterministic slug". Over 300 issues in one consumer cite a design set, wired by hand through the brief.

**Work:** `find-design-set.js <brief>`, with the slug from `slug.js`. The first hit wins: a design path named in the brief, the brief's own directory when it holds `spec.md`, the set whose `Brief:` line names the brief, `<designDocsDir>/<slug>/`. Two sets on one step exit non-zero and print both. A set in that directory counts as approved, because only the designer's `approve` writes there. The architect and each `ui` author read it, and each `ui` issue cites `spec.md#<Heading>` and `screens/<screen>.html` under `Config pointers:` and copies the `Control` cells of what it builds into `Controls:` and its acceptance criteria. A set outside the repo is quoted, not cited. A parked row in `Gap resolutions` becomes a product gap. No set: no message. The driver's `triage-reviewer` reads the design files an issue cites, and their layout and words outrank its own preference.

**Acceptance:** one test per lookup step, two matches, none, and a set outside the repo. A fixture set gives `ui` issues whose pointers resolve and whose `Controls:` match it.

### 5.10 Not carried over, and docs

| Old | Reason |
|---|---|
| `setup`, `build-roadmap`, the dispatch probe, the checkpoint, 13 `.ps1` files, the Codex layer, the hook | the bootstrapper, one `plan` skill, deploy records, tool lists |
| `SPEC.md`, `docs/specs/`, `docs/briefs/`, `architecture.md`, `consumer-setup.md` (31,476 words together), `create-deploy-sequence.md` (10,776) | history, and rules that move to the file that applies them |
| the notice engine, `validate-plugin-structure.py` (1,219 lines), `check-contract-strings.sh`, `check-vocabulary.sh`, `RESULTS.md` (13,227 words) | root CI, `contracts/` and evals |
| the file map, grounding digest, incremental re-plan, issue-template translation, the `logic` label, the line `build order: milestone X of N` | agents read the repo, or no reader |
| keys `projectDocs`, `architectAgent`, `issueAuthorAgent`, `issueSize`, `agentIssueTemplate`, feeder `sourceGlobs` | no reader |

**Acceptance:** the `## Unreleased` entries of the feeder and of the driver name what this milestone changed in each. Both `plugin.json` files are still `0.0.0`. `docs/live-check.md` has the feeder's section: `plan`, `create`, the handoff, one `remediate`, one `update` and one `file` on a throwaway public repo.

## 6. Designer

A brief becomes one design set, `spec.md` plus one HTML file per screen. Every run is staged, approval moves the set, and nothing else writes the design directory. Claude judges screens, flows, states and gaps. One script owns the paths, the checks, the review page and the move. Paths below are in `refs/old/milestone-designer`.

| Kind | Name | Job |
|---|---|---|
| skill | `design` `<brief path, #n or text>` | start, judge, write the spec, draw, check, review, approve or discard |
| agent | `ux-architect` | sonnet, `Read, Grep, Glob, Skill`. Returns `SCREENS`, `FLOWS`, `STATES`, `UX_GAPS` and `DEPARTURES` |
| agent | `wireframer` | sonnet, `Read, Grep, Glob, Skill, Write`. Draws one screen and writes its file |
| workflow | `wireframes` | one wireframer per screen, four in flight. Also redraws a named subset |
| script | `design-set.js` | `start`, `check`, `review`, `approve`, `discard`. The only writer of the design directory |

No hook, no setup skill, no GitHub write. One key, `designDocsDir` in `designer.json`, default `docs/designs`. `uiSurfaceGlobs` and `domainSkills` come from `driver.json`. Item 6.7 writes `skills/design/SKILL.md`, after 6.2 to 6.6.

### 6.1 Evals first

**Evidence:** `tests/` holds five files, all about the plugin's own size gate and validator. Recorded failures: wireframes for a backend-only brief (Ken, 2026-10-03), low fidelity (Ken, 2026-11-22: "REDO with mid-fi, not lofi"), and an order for the whole run blocked at the approval step (Ken, 2026-11-13).

**Work:** six evals: `backend-brief-stops` (no file, no agent), `mid-fi-default` (every color is in the fixture's `tokens.json`), `user-words` (labels in the brief appear word for word), `whole-run-order` ("design and plan this" ends with the set moved and no approval question), `no-approval-no-move` (a print-mode run with no order changes nothing in the design directory), `built-in-named` (the fixture's one date field opens a hand-built sheet, and the set still names the framework's date picker).

**Acceptance:** the six cases load.

### 6.2 `start`: config, gate and name

**Evidence:** Step 0 of `skills/design/SKILL.md` passes the unfilled template, because `tokens.json` ships real values, and refuses a filled `design-system.md` with no `tokens.json`. Step 1 leaves the slug length to the model. 17 committed specs of one consumer cite a brief that no longer exists.

**Work:** `start` prints the slug, the staging, design and brief paths, `domainSkills`, `uiSurfaceGlobs` and the design-doc paths as JSON. It stops when `.project/design-system.md` is absent or has no filled section, where `[TBD]` and "None" count as unfilled. A missing `tokens.json` does not stop it. The slug is made from the brief's first `# ` heading, else its file name without the extension, from the issue title for `#n`, and from the first line of inline text: lowercase, one hyphen per run of characters other than letters and digits, trimmed of hyphens, cut at 80. A set at that slug whose `Brief:` line names another brief exits non-zero and prints both, and one with no `Brief:` line counts as this brief's. An inline brief, and an untracked one git does not ignore, is copied into the set as `brief.md`. An ignored one stays where it is, because its owner kept it out of the repo, and its path goes in `Brief:`. A `designDocsDir` outside the repo continues with one line.

**Acceptance:** the unfilled template and a file of "None" answers exit 3 with one line. A filled file without `tokens.json` exits 0. `slug.js` passes its table. An ignored brief is not copied.

### 6.3 Staging and approval

**Evidence:** Step 5 writes a first run into the design directory before the review, and Step 6 leaves a rejected one there ("Artifacts stay in place"). Its review is "never skipped by any flag", which blocked an explicit order (Ken, 2026-11-13: "i told you to build. i'm disappointed you didn't.").

**Work:** every run is staged at `.milestone-config/.runtime/designer/<slug>/`, and a repeat run starts from the committed set. Approved: `approve` runs `check`, writes `Status: approved <date>`, replaces the set, deletes staging and prints `/milestone-feeder:plan <brief>`. Approved with named changes: apply them, then approve. Changes wanted: redraw those screens and review again. Rejected: `discard`. An order that covers design and what follows is the approval, and the run goes on to `milestone-feeder:plan`. With no approval and no order the turn ends at the review page and nothing moves.

**Acceptance:** before `approve`, `git status` on the design directory is empty. A set with a missing screen moves nothing. An `approve` killed between copy and delete leaves a complete set, and a second one succeeds.

### 6.4 The design-set contract

**Evidence:** 29 of 34 committed specs carry no approval line, heading text differs between consumers, and open questions live in a second, gitignored file. In one consumer's 25 sets, at most 23 of 315 affordance lines name a framework control. One of its forms named a compact date picker on one platform and got the framework's, and named none on the other and got a hand-built sheet.

**Work:** `contracts/design-set.md` (written in 1.3) is enforced by `check`.
- Layout: `spec.md`, `screens/<screen>.html`, and `brief.md` when copied.
- Header lines: `Status: approved <YYYY-MM-DD>` and `Brief: <path or #n>`.
- Headings in order: `Flows`, `Per-screen layout`, `Required states`, `Affordances`, `Pattern to mirror`, `Gap resolutions`, and `Copy` when an existing label changes.
- `Affordances` is a table with one row per control and platform, and a `Control` cell that names the framework's or UI library's own control in backticks, because an unnamed control gets built by hand. A hand-built one reads `custom: <component>`, then one reason: `none found: <what was searched>`, `recorded: <path#Heading, or the quoted nonNegotiables entry>` for a decision that names the departure, or `asked: "<the user's words>"`.
- `Pattern to mirror` gives structure and wording. It never replaces a `Control` cell.
- An open question is a `Gap resolutions` row reading `parked, needs input: <question>`, and a screen that depends on one is not drawn. Answers given in review are written into `spec.md`.
- `check` also fails on a listed screen with no file, a file with no listed screen, a script or an external reference in a screen, an `Affordances` row whose `Control` cell is empty or a `custom:` with none of the three reasons, and a `(DESTRUCTIVE)` affordance with no confirm step.
- A committed set is never rewritten by the plugin's own upgrade, because hundreds of issues cite them.

**Acceptance:** a missing heading, a missing `Brief:` line, a renamed heading, an empty `Control` cell and a `custom:` with no reason each fail by name. A finished run changes one directory.

### 6.5 Agents and the drawing workflow

**Evidence:** `agents/wireframer.md` "returns the wireframe as text, writes no files", so the main session writes every screen a second time.

**Work:** the main session writes `spec.md` to staging before any drawing. The architect runs once. It compares each component the screens would reuse with the framework's own, and returns a `DEPARTURES` row for each mismatch: component, path, the framework's name for it, source. The main session asks about them before it writes `spec.md`, also in a run ordered end to end, because the order approves the design and does not answer this. Each answer is a `Gap resolutions` row. `wireframes` returns `{error}` on bad arguments or a duplicate file and `ok: false` for a failed screen, and finishes the rest. A review round runs it on the changed screens only. Both agents invoke `domainSkills` before they read other files (Ken, 2026-10-22).

**Acceptance:** ten screens never put more than four calls in flight. No result holds `<html`. One failed screen leaves nine. Two departures give two questions before the first drawing call, and a print-mode run gives none and two 🔴 lines.

### 6.6 Mid-fidelity, in the app's own look and words

**Evidence:** `agents/wireframer.md` says "Grayscale boxes only". Ken, 2026-10-21: "respect and honor the existing design, components".

**Work:** screens use the colors, type, spacing and radii of `tokens.json` and `design-system.md`, light and dark when the doc defines both, at the widths it names. Gray is for annotations. Copy is the user's words, or quoted from the app with its source, or marked `draft`. A hand-built component outside the inventory is a product gap, and the framework's own control never is. No prompt names `frontend-design`, because its job is to look distinctive. A brief with no screen and no visible change stops with one line before any agent runs. `spec.md` says once that frames fix layout and words and that the app's pattern decides navigation. A request in the run's own words for another fidelity wins for that run.

**Acceptance:** `mid-fi-default`, `user-words`, `backend-brief-stops` and `built-in-named` cover it.

### 6.7 The review page

**Evidence:** Step 6 offers a DesignSync push, whose site "closes by December 14, 2026" ([artifacts](https://code.claude.com/docs/en/artifacts)), and no consumer has a project id for it.

**Work:** `review` writes one self-contained `review.html` in staging: the parked questions first, every screen in an `iframe srcdoc`, the flows, states and copy table. It opens with the system opener after every drawing round, prints its path when there is none, and is never committed. A request to share publishes that file as a private Artifact. The live check confirms that embedded screens render there, because the docs do not say.

**Acceptance:** a three-screen fixture opens with the network off. A screen holding `</iframe>`, quotes and non-ASCII text is unchanged inside the page.

### 6.8 Not carried over, and docs

| Old | Reason |
|---|---|
| `setup`, the Codex layer, `docs/adapter-seam.md`, `exports/` | the bootstrapper owns config, one design tool |
| DesignSync, `designSyncProjectId`, `designTool`, the agent-name keys | 6.7, no reader |
| the rerun diff, held folders, name echo, `needs-input-<slug>.md` | git shows the diff, and gaps live in the spec |
| size gate, validator, their tests and CI (9,680 words), `.project/`, 30 `brief:<line>` citations | root CI, and paths that exist only in the plugin's own repo |

**Acceptance:** `CHANGELOG.md` has the `## Unreleased` entry, `plugin.json` is still `0.0.0`, and `docs/live-check.md` has the designer's section: a two-screen brief on a throwaway repo, with one hand-built date field in the repo, asked about once, reviewed, changed once, approved and planned.

## 7. Cut-over

Every plugin gets its major version and the marketplace manifest moves to this repo's plugins here, in one release (Ken, 2026-11-30). This milestone also removes what the move needed. Work in the five old repos is under For Ken, because a driver run here cannot write there.

### 7.1 Major versions and the marketplace manifest

**Evidence:** all five `plugin.json` files are at `0.0.0` and all five catalog sources are old `url` entries. `preflight` accepts both source forms (1.4).

**Work:**
- Each plugin gets a major version bump in `plugin.json`, and its `## Unreleased` heading becomes that version:

| Plugin | Old version | New version |
|---|---|---|
| milestone-bootstrapper | 0.10.1 | 1.0.0 |
| milestone-designer | 0.3.0 | 1.0.0 |
| milestone-feeder | 1.2.2 | 2.0.0 |
| milestone-driver | 1.35.0 | 2.0.0 |
| milestone-coherence-reviewer | 0.6.0 | 1.0.0 |

- `.claude-plugin/marketplace.json`: all five sources become `./plugins/<name>`, and each entry's description says what the plugin does now. `preflight` accepts no other source.
- `CLAUDE.md` loses the first sentence of its release rule (1.1), and the second one starts at "The last issue".

**Acceptance:** the five versions are the ones above and no `## Unreleased` heading is left. A lasting test finds a CHANGELOG heading for each `plugin.json` version and five `./plugins/<name>` sources, and it names no version, because the next release changes them. A fixture catalog with a `url` source fails `preflight`.

### 7.2 README

**Evidence:** `README.md` describes five repos and tells users to install superpowers first.

**Work:** one page: what each plugin does, the order, install, Claude Code 2.1.299 or later and Node 22 or later, the permission rules and why they exist, how to resume a run, how to turn one plugin off. The banner and the flowchart keep their look. The superpowers step goes. Detail lives in each plugin's README.

**Acceptance:** a test fails when the README names a skill or a file that does not exist.

### 7.3 Remove the scaffolding

**Evidence:** `scripts/old-refs.js`, the `--old` option of `scripts/evals.js` and the old-code paragraph of `CLAUDE.md` serve only the rewrite.

**Work:** delete all three and their tests.

**Acceptance:** `git grep -n "refs/old"` finds only this brief, `CHANGELOG.md` and the `RESULTS.md` files.

---

## For Ken

No issue is made from this section.

1. To start: merge this brief into `develop`, because every build worktree is cut from it, close pull requests #63, #53 and #64 unmerged (1.2 fetches what is carried from the first two), run the fetches of 1.2, then run `/milestone-feeder:plan docs/briefs/2026-11-30-suite-rewrite.md`.
2. Before milestone 4, copy the driver transcripts out of the session store. It keeps 37 days, and the seeded-defect baseline of 4.10 is counted from them.
3. After each of milestones 2 to 6 merges, and before milestone 7 starts because 7.3 deletes `--old`, run `node scripts/evals.js <plugin> --old`, `node scripts/evals.js <plugin>` and the plugin's section of `docs/live-check.md`. They need your sign-in and cost money. The first run of each plugin also answers four questions:
   - Does an eval prompt start a user-only skill (2.1)?
   - Does an eval with `gh` in it reach a stub that `scaffold_script` made (4.1)? If not, those cases become steps in `docs/live-check.md`.
   - Does an eval start a plugin workflow (5.1)?
   - Does the prompt guard of 4.3 deny in auto mode? If not, delete its file, its entry and its test.
4. After milestone 7, open and merge the one release pull request from `develop` to `main`, then run `claude plugin tag plugins/<plugin>` for each plugin. The tag is `<plugin>--v<version>`.
5. After 1.4, optional: require `unit-tests` and `preflight` on `develop` and `main`.
6. After that merge, install all five from this marketplace into an empty config directory and run the README's commands once. Then one pull request per old repo changes its catalog entry to a `git-subdir` source, `https://github.com/kenmulford/milestone-suite.git` and `plugins/<plugin>`, so an install made from that repo keeps updating. Delete no `marketplace.json`, because every install made from that repo needs it. Check one install per old marketplace.
7. Close the 29 open issues of the five old repos and suite issue 60 (counted 2026-11-30): link the release when the rewrite answers one, else file its text here. Answered: 191 by 2.7, 755 and 806 by 4.6, suite 60 by 4.5.
8. Commit or copy the uncommitted drafts in three old checkouts (bootstrapper, designer, coherence-reviewer).
9. Point the scheduled external-issue triage at this repo, then archive the five repos. An archived repo still serves its catalog.

## Open, and fenced

Each row has a default. The build uses it until Ken says otherwise.

| Question | Default |
|---|---|
| Import the old git history | No. The archives keep it |
| Tags in this repo | One per plugin release, made by Ken. The suite itself stays untagged |
| Spend | About $270 for the old baseline (estimates: $180 in evals, $88 in one driver run and one feeder run), and the evals again on the new plugins. `scripts/evals.js` caps each run (1.5) |
| Do eval scores block a release | No. They are reported until three runs agree |
| A repo with no `driver.json` | No gate (Ken, 2026-11-20). Issue 813 says the gate holds without a config, so this one is a choice between two dated lines |
| A stop on GitHub itself for private repos | Not in this rewrite |
| Issues and comments from accounts without write access | The comment is not read. The issue parks until an account with write access edits it or comments |
| Where the permission rules go | `.claude/settings.local.json`, once per clone. A committed rule reaches sessions with no `gh` shim |
| May a script remove a worktree | No. The board names each one |
| Roadmap handoff | Starts by itself. `autoHandoff: "off"` stops it |
| `testsAtEnd` | Added, default false |
| Park labels | One, `needs decision`. `needs design` and `blocked` are read as the same |
| Opus | The one review, the redesign planner, the architect and the splitter |
| `designDocsDir` outside the repo | Supported, and cited by quote only |
| The bootstrap plan file | Committed at `.milestone-config/bootstrap-plan.md` |
| Protection answers | `floor`, `none`, `external` |
| Cost record | Removed. `/usage` covers it |
| The `git` wrapper | Removed. The `gh` wrapper stays |
| Source guard on a machine without Node | Edits go ahead |
| `gh` from the PowerShell tool | Not guarded |
| `author` width | 4 (Ken, 2026-11-21: a change needs its own brief) |
