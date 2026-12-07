# Brief: root cause first (milestone-suite)

A bug is fixed against its cause. A bug issue whose cause is not proven gets a diagnose step before any fix: console breadcrumbs at every step of the failing flow, one run on the issue's test, and narrowing from the first breadcrumb that does not appear, until a log line or one change shows the faulty step. The result is recorded as a `Cause:` line that names the code, the evidence and the platform doc that explains it, and the fix is built and reviewed against that line.

**Goal.**
- A bug whose cause is unknown is diagnosed in the build before any fix, so a workaround that turns its test green is not shipped as the fix.
- The cause is a recorded line with its evidence, so the reviewer judges the fix against it and not against an agent's sentence.
- A fix-round entry whose cause is unknown is diagnosed the same way, by a bounded number of experiments, and a round that finds no cause records what it ruled out instead of guessing.
- A bug whose report already proves its cause skips the diagnose step.

**Source.** Ken, 2026-12-07, relayed by the session that ordered this brief: "A bug issue with no proven cause gets a diagnose step before any fix. The step is an experiment on the named destination that makes the bug appear or disappear by changing one thing, or a trace that shows it. Its result is recorded as a Cause line: the symbol, the evidence (the run log or trace), and the platform doc that explains it. The fix is built only against that Cause." Then: "i expect debugging - console output - (e.g. ** DEBUG A - sheet loaded **) to go into the app every step between loading the sheet, engaging the "find" button, and the end result. it should quickly tell you how far the command gets. then you work from the point of failure - the first missing debug message. and determine what's up."

Verified on 2026-12-07 against `develop` at `1c1ec04` (driver 2.3.0, feeder 2.2.0, coherence-reviewer 1.0.3), one consumer run of 2026-12-06 (a milestone of bug fixes, its run folder and one issue body), and the report of the session that ordered this brief.

| Fact | Where it is |
|---|---|
| The consumer's bug was reproduced on its destination, and its issue body said "the cause is not yet pinned: the fix starts by logging the register's and `ImportFlow`'s identity across the Confirm tap" | the issue body |
| The same body's criteria and design lines prescribed a mechanism: a host that keeps its destination once set, and a presentation owned by the parent "so an open import survives a rebuild" | the issue body, `## Acceptance criteria` and `Convention followed:` |
| Triage passed the issue clean, and the build shipped the prescribed mechanism, which keeps state safe from the rebuild and leaves the rebuild unexplained | the session's report |
| The fix-list entry of round 2 said "find what changes the identity of the sheet or of ReviewStatementHost on that push and fix that cause, not the symptom". Round 2 ran 3.8 h, tried about 12 suspects one at a time, and turned part of the test green by the same kind of workaround. The rest still fails | `fixlist-2.json`, entry `criteria-29`; the session's report |
| The build proves a fix by a red run before the source changes and a green run after: "a fix that no failing run preceded is a guess". No rule asks why the test was red | The build, `plugins/milestone-driver/agents/implementer.md` |
| `implementer.md`, `issue-author.md` and `triage-reviewer.md` hold no rule about a cause | the three files |
| A bug body carries a `Platform source:` line: `issue-author` writes it, `checkPlatformSource` of `check-issue-body.js` requires it in bug mode, and `triage-reviewer` blocks a `bug` or `ui` issue without it | `issue-author.md` Bug mode, `scripts/check-issue-body.js`, `triage-reviewer.md` Platform source |
| `contracts/issue-body.json` holds `platformSource` and `controls`, and `scripts/contracts.js` copies it to driver, feeder and coherence-reviewer | the two files |
| The runner refuses a phase that is not `build-1` to `build-3` or `fix-1` to `fix-99`, and allows 6 runs per issue, destination and phase | `PHASE` and the bound of `scripts/destination.js` |
| A build question goes to the blocker-resolver, which answers it from the record or parks the issue | `workflows/build.js`, `RESOLVER` |
| A fix commit records a finding no test shows as `Not reproduced: <id> (<test>)`, and the verify review answers it from the test | `implementer.md`, `reviewer.md` Verify mode |

**How to plan and build it:**
- One milestone, titled `Root cause first`, of six issues, one per item. Issue 2 depends on 1, 3 on 1, 4 on 3, 5 on 4, and 6 on all and is last, because 3 and 4 edit `implementer.md` and `process-contract.md`, 4 and 5 edit `reviewer.md`, and 1 changes the contract the others read. Every issue cites this file.
- Each issue writes its tests first and ends green on `node --test "plugins/*/tests/**/*.test.js" "tests/**/*.test.js"` and `node scripts/preflight.js`.
- An issue that changes `contracts/` runs `node scripts/contracts.js` in the same commit, because `tests/contracts.test.js` fails on a copy that differs.
- No issue starts a simulator, a browser or a model. The tests pin the prose, the schema and the output of the scripts, and the live run is step 2 of For Ken.

**Constraints to hold across all items:**
- Fixtures are synthetic: the file `src/sheet-host.js`, the anchor `function hostSheet`, the destination `Tablet`, the selector `UiTests/SheetTests/testStaysOpen`, and no consumer name, symbol or device (CLAUDE.md, fixtures).
- A cause is proven only by a run: a log or trace line from the faulty step, and the step stopping when the named code alone changes. An experiment that hides the symptom, by keeping state safe from the faulty step or by redoing the step after it, is a workaround and proves no cause, because that is what shipped in the consumer run.
- The `Cause:` grammar is one set of strings in `contracts/issue-body.json`, and the feeder checker, the implementer and the reviewer read the same two forms: `Cause: unproven: <text>`, and the proven form `Cause: <path> (<anchor>); evidence: <text>; doc: <text>`, which a fix commit ends with `; entry: <id>`. Issue body, build commit and fix commit all use these bytes, because a line one plugin writes and another parses must not drift.
- An issue with no `Cause:` line is read as unproven, so a hand-filed bug and a bug filed by feeder 2.2.0 build with a diagnose step and never park for the missing line.
- The diagnose step is one breadcrumb run and at most 6 runs after it, because round 2 spent 3.8 h on about 12 suspects tried one at a time, and the breadcrumbs show the point of failure in one run (Ken, 2026-12-07).
- No hook is added, because a plugin agent's `hooks` field is ignored (`sub-agents`) and the reviewer already refuses what it cannot see in the range.
- No label, comment opener or issue-body heading changes. `Cause:`, `unproven:`, `evidence:`, `doc:`, `Cause not found:` and `Not diagnosed:` keep their bytes once released, because consumer issue bodies and commit history hold them.
- The agents keep their `tools`, `model` and `effort` lines (CLAUDE.md, agent rule). `solve-milestone/SKILL.md` does not change.
- Items 3 and 4 change `process-contract.md`, so the process check is `due` in every project after the release.

---

## 1. The `Cause:` line of a bug body

**Evidence:** the consumer's body put "the cause is not yet pinned" in its `## Summary`, where no check reads it, next to criteria that prescribed a mechanism. `Platform source:` is the precedent for a required design line on a bug body.

**Work:**
- `contracts/issue-body.json` gains `"cause": {"label": "Cause:", "unproven": "unproven:", "evidence": "; evidence: ", "doc": "; doc: ", "entry": "; entry: "}`. Run `node scripts/contracts.js`.
- `issue-author.md`, Bug mode, gains a fifth difference: the design block carries one `Cause:` line in one of two forms.
  - `Cause: <path> (<anchor>); evidence: <the run, log or trace of the report that shows the faulty step, quoted>; doc: <url, path#Heading, or none found: <what was searched>>`, written only when the report holds that run, log or trace, because the author runs nothing and a reading of the code proves no cause.
  - `Cause: unproven: <what the report and the code show, and the code each suspect sits in>` otherwise.
- With `Cause: unproven:`, no criterion and no design line states how the fix works, and `Edit points:` lists the code the report's path runs through, because the fix is designed against the cause the build records. The criteria state the fixed behavior.
- `check-issue-body.js`, bug mode: `checkCause` requires exactly one `Cause:` line outside a code fence. Its value is `unproven: ` and text, or holds `; evidence: ` and `; doc: ` each followed by text, and a `doc:` of a bare `none found:` fails like a bare `Platform source:` does. The `path (anchor)` of the proven form is resolved like every other citation. Plan mode does not read the line.
- `issue-author-agent.test.js` and `check-issue-body.test.js` pin the lines below.

**Acceptance:**
- A bug body with `Cause: unproven: the sheet resets after the tap; suspects in src/sheet-host.js` passes, and one with no `Cause:` line fails with `cause: expected a "Cause:" line, found none`.
- `Cause: src/sheet-host.js (function hostSheet); evidence: "host id 2 after tap, 1 before"; doc: none found: framework docs on view identity` passes. The same line with `doc: none found:` and nothing after it fails. An anchor that is not in the file fails as an unresolved citation.
- Two `Cause:` lines fail. A plan-mode body with none passes.
- `issue-author.md` holds both forms, "a reading of the code proves no cause" and "no criterion and no design line states how the fix works".

## 2. Triage reads the cause

**Evidence:** triage passed the consumer's issue clean although its body prescribed a fix mechanism and said the cause was not pinned.

**Work:**
- `triage-reviewer.md` gains a section `## Cause` after `## Platform source`, applied when the `Labels:` line holds `bug`:
  - A missing `Cause:` line and a `Cause: unproven:` line raise no gap, because the build diagnoses the issue before it fixes it.
  - A proven `Cause:` whose `path (anchor)` is not in the repo is a blocker of type `not-buildable`, by the buildability rule.
  - A `Cause: unproven:` issue whose criterion or design line states how the fix works is a blocker of type `contradiction`, quoting that line, with `toClear` "State the fixed behavior and drop the mechanism, because the cause is unproven". The remediator then edits the line in place.
- `triage-reviewer-rules.test.js` pins the lines below.

**Acceptance:**
- `triage-reviewer.md` holds the section with the three rules, and its frontmatter is unchanged.
- The blocker type is one of the six the return already lists, so `triage-issues.js` and its schema do not change.

## 3. The build diagnoses before it fixes

**Evidence:** the red-then-green rule proved the consumer's workaround as a fix. The runner refuses any phase but `build-<n>` and `fix-<k>`, and a question goes to the blocker-resolver, which answers from the record and so would answer a cause question by reading code.

**Work:**
- `destination.js`: `PHASE` becomes `/^(diagnose-)?(build-[1-3]|fix-[1-9][0-9]?)$/`, and the refusal names the diagnose phases. Each phase keeps its own bound, 6 for a build or fix phase and 7 for a diagnose phase (the breadcrumb run and 6 more), so diagnosis does not spend the fix's runs. The gate and the reviewer read `runs` as today: a diagnose run is a run of the issue and destination like any other.
- `build.js`: a question whose text starts with `Cause not found:` parks the issue with that question and an empty default and calls no resolver, because only a run settles a cause.
- `implementer.md`, The build, gains these rules, each with its reason:
  - An issue whose `Labels:` line holds `bug` is diagnosed before it is fixed, unless its design block holds a `Cause:` line that is not `unproven:`, because a test that turns green proves the fix works and not that it removes the cause (Ken, 2026-12-07). An issue with no `Cause:` line is unproven.
  - The diagnose step runs after the red run and before any source change of the fix. Its first run is the breadcrumb run: add one console line, `** DEBUG <letter> - <step> **`, at every step of the failing flow from its entry to its end result, and run the issue's test once, because the output shows how far the flow gets (Ken, 2026-12-07). A run is the runner line with `--phase "diagnose-<phase>"` for a destination test, else the unit test file by its path.
  - The first missing or out-of-order breadcrumb is the point of failure. Each later run narrows from there: finer breadcrumbs only around that point, or one change at it, and never a suspect elsewhere in the flow, because the breadcrumbs already showed the steps before it ran.
  - The cause is found when the evidence shows the faulty step itself happen, by a log or trace line from that step, and shows it stop when the named code alone changes. An experiment that makes the symptom go away by keeping state safe from the faulty step, or by redoing the step after it, is a workaround and proves no cause.
  - Name the platform doc that explains the mechanism, from a domain skill or the web tools, or write `none found: <what was searched>`.
  - At most 6 runs after the breadcrumb run. The fix commit holds no breadcrumb and no change a diagnose run made.
  - The commit body holds the line `Cause: <path> (<anchor>); evidence: <log path or test path>: "<the breadcrumb sequence up to the point of failure>"; doc: <doc>`, copied from the issue when the issue's line is proven. The fix changes the code that line names.
  - With no cause after those 6 runs, build nothing and return a `question` that starts `Cause not found:` and gives the breadcrumb sequence, then each later run, its change and its result, one per line, because a fix with no cause is a guess and an unattended run parks the issue and goes on.
  - This step runs whatever `Tests at end:` holds and is not skipped by `risk:light`, because the label sizes the change, not the cause.
- `process-contract.md`, row `Implementer verify`, gains "A `bug` issue with no proven `Cause:` line is diagnosed before its fix by one breadcrumb run and at most 6 runs that narrow from its point of failure, and its commit records the `Cause:` line."
- `implementer.test.js`, `destination.test.js`, `build.test.js` and `process-check.test.js` pin the lines below.

**Acceptance:**
- `destination.js run` accepts `--phase diagnose-build-1` and `diagnose-fix-12`, refuses `diagnose-1` and `diagnose-build-4` with exit 2, and the eighth run of one issue, destination and diagnose phase returns `bound` while its `build-1` runs are unaffected.
- A build result `{commit: "", question: "Cause not found: ..."}` parks the issue with that question and an empty default, and the run makes no `blocker-resolver` call. Any other question still goes to the resolver.
- `implementer.md` holds "is diagnosed before it is fixed", "is a workaround and proves no cause", `** DEBUG <letter> - <step> **`, "The first missing or out-of-order breadcrumb is the point of failure", `--phase "diagnose-<phase>"`, the `Cause:` commit line, "At most 6 runs after the breadcrumb run" and `Cause not found:`, and its frontmatter is unchanged.
- The contract row holds the new sentence, and the test "each contract row states what the built scripts, workflows and agents do" checks it against `implementer.md`.

## 4. The fix round diagnoses an entry of unknown cause

**Evidence:** round 2's entry asked for the cause in prose, and the try still guessed through about 12 suspects in 3.8 h. The fix prompt already writes `Phase: fix-<k>`.

**Work:**
- `implementer.md`, for `Mode: fix`:
  - An entry whose test is red although the range already holds the code its criterion or finding asks for, and whose text names no code that produces the behavior, gets the diagnose step of the build, with `--phase "diagnose-fix-<k>"`, because built code that still fails has a cause the entry does not name.
  - A found cause is recorded in the fix commit in the proven form of the build with `; entry: <id>` at its end, `Cause: <path> (<anchor>); evidence: ...; doc: ...; entry: <id>`, and the fix changes the code it names.
  - With no cause after those 6 runs, change no source for the entry and add the commit-body line `Not diagnosed: <id> (<breadcrumb sequence>; <change> -> <result>; ...)`, because an entry with no cause is not fixed on a guess.
  - Read the `Not diagnosed:` lines of the run branch's earlier commits first and repeat no experiment they record, because a later round starts where the last one stopped.
- `reviewer.md`, verify mode: an entry a `Not diagnosed: <id>` line names is answered `open`. An entry a `Cause:` line ending `; entry: <id>` names is answered `fixed` only when the range changes the code that line names and the code shows the problem gone.
- `process-contract.md`, row `Implementer verify`, gains "A fix entry whose built code still fails and whose cause is unnamed is diagnosed the same way, and one with no cause after its breadcrumb run and 6 more is recorded `Not diagnosed:` and left open."
- `finish.js`, `fix.js` and the selection of step 9 item 5 do not change.
- `implementer.test.js`, `driver-reviewer-agent.test.js` and `process-check.test.js` pin the lines below.

**Acceptance:**
- `implementer.md` holds "names no code that produces the behavior", `--phase "diagnose-fix-<k>"`, `; entry: <id>`, `Not diagnosed: <id> (<breadcrumb sequence>; <change> -> <result>; ...)` and "repeat no experiment they record".
- `reviewer.md` holds both verify answers.

## 5. The reviewer judges the fix against its cause

**Evidence:** the reviewer judges each criterion on the range, and a workaround meets a behavior criterion. Nothing compares the fix with a cause.

**Work:**
- `reviewer.md`, The criteria check, gains: an issue whose `Labels:` line holds `bug` is judged on one more point, in both modes. Its commit, the commit of the range whose body holds `Issue: #<n>`, holds a `Cause:` line with `evidence:` and `doc:` parts, and the range changes the code that line's `path (anchor)` names. When either fails, return one entry in the third array with severity `important`, `where` the issue file and `Labels:`, and `text` naming the missing line or the code the range does not change, because a fix away from its cause is a workaround.
- That entry goes to the fix round like any other `important` entry, and item 4 answers it: a `Cause:` line whose `; entry: <id>` names it closes it by the verify rule, and a `Not diagnosed: <id>` line leaves it `open` until `FIX_CAP` ends the rounds, because a bug with no proven cause is not finished. The verify review runs no criteria check, so it adds no second entry for the same issue.
- The rule has no exception for a commit built by 2.3.0, because a run resumed across the update then sends that bug to the fix round, which diagnoses it by item 4.
- `driver-reviewer-agent.test.js` pins the lines below.

**Acceptance:**
- `reviewer.md` holds the rule, "a fix away from its cause is a workaround" and its `important` entry, and its frontmatter is unchanged.

## 6. README, versions and changelogs

**Evidence:** `develop` holds driver 2.3.0, feeder 2.2.0 and coherence-reviewer 1.0.3. Item 1 changes the contract copy in all three, and `tests/cut-over.test.js` requires a CHANGELOG heading for each `plugin.json` version.

**Work:**
- `plugins/milestone-driver/README.md` and `plugins/milestone-feeder/README.md` each gain a short section that states the `Cause:` line, its two forms and what the driver does with an unproven one.
- This is the last issue of the milestone, so it sets each `version` and adds each `CHANGELOG.md` entry, "because an installed plugin only updates when the version changes" (CLAUDE.md, Release rule): driver 2.4.0, feeder 2.3.0, coherence-reviewer 1.0.4. The driver entry names the process check as `due` once. No `plugin.json` gains `engines`.

**Acceptance:** the three versions are the ones above, each CHANGELOG holds a heading for its version, and `node scripts/preflight.js` exits 0.

---

## For Ken

No issue is made from this section.

1. Confirm the names in the first row of Open, and fenced before the release pull request from `develop` to `main`, because a rename after it breaks every consumer issue body and commit that holds them.
2. One live run on a throwaway repo with one destination whose command runs a small test script. File a bug whose report shows the symptom and no cause, and run `solve-issue` on it. Passing is a body with `Cause: unproven:`, `destinations.json` holding a `build-1` fail, a `diagnose-build-1` run whose log holds the `** DEBUG` breadcrumbs, a `build-1` pass, no breadcrumb in the fix diff, and a commit whose `Cause:` line names the code the fix changed.
3. On the same repo, file a bug whose cause no experiment can show. Passing is one parked issue whose question starts `Cause not found:` and lists the experiments, and no fix commit.

## Open, and fenced

Each row has a default. The build uses it until Ken says otherwise.

| Question | Default |
|---|---|
| The names, a one-way door once a consumer holds them | `Cause:` with `unproven:`, `evidence:`, `doc:` and `entry:`, the phases `diagnose-build-<n>` and `diagnose-fix-<k>`, and the lines `Cause not found:` and `Not diagnosed:` |
| Where the diagnose step lives | In the driver's build, because the runner and the destination are there. Triage parks nothing for an unproven cause |
| Runs per diagnose step | One breadcrumb run, then at most 6 that narrow from its point of failure |
| Breadcrumbs after the diagnosis | Removed before the fix commit, not left behind a debug flag, so the fix diff holds only the fix |
| A build that finds no cause | The issue parks with the `Cause not found:` question and no resolver call, and the other issues build |
| A fix-round entry that finds no cause | `Not diagnosed:` in the fix commit, answered `open`, and the next round starts from those lines |
| A bug whose cause is obvious from the code | Still diagnosed. The breadcrumb run alone often shows it |
| The feeder writes a proven cause | Only when the report quotes the run, log or trace, because the author runs nothing |
