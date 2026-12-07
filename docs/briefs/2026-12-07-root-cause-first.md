# Brief: root cause first (milestone-suite)

A bug is fixed against its proven cause. A bug whose cause is not proven is diagnosed in the build before any fix, and the fix is reviewed against the cause the build recorded.

**Source.** Ken, 2026-12-07: "A bug issue with no proven cause gets a diagnose step before any fix. [...] Its result is recorded as a Cause line: the symbol, the evidence (the run log or trace), and the platform doc that explains it. The fix is built only against that Cause." Then: "i expect debugging - console output - (e.g. ** DEBUG A - sheet loaded **) to go into the app every step between loading the sheet, engaging the "find" button, and the end result. it should quickly tell you how far the command gets. then you work from the point of failure - the first missing debug message. and determine what's up." Then: "for each variant, make a button that calls the distinct code. then build once. saves time." Then: "any time we can reduce the number of builds/test suite executions we should be doing that."

**Gap.** The red-then-green rule of the build (`implementer.md`, The build) proves a fix works, not that it removes the cause. In a consumer run of 2026-12-06, a bug whose body said its cause was not pinned shipped as a workaround that turned its test green, and a fix round then spent 3.8 h trying about 12 suspects one at a time. A diagnose run rebuilt the app 12 times, at about 5 minutes a build, before it moved its variants into a file the app reads at run time.

One milestone, `Root cause first`.

## 1. The feeder records the cause

- In bug mode, `issue-author` writes a `Cause:` line in the design block. It names the code, the evidence and the platform doc only when the report quotes a run, log or trace that shows the faulty step, because the author runs nothing. Otherwise it writes `Cause: unproven:` and what is known.
- An unproven body states the fixed behavior and never how the fix works.
- `check-issue-body.js` requires the line on a bug body, as it requires `Platform source:`. The two forms live once in `contracts/issue-body.json`, so the feeder, the build and the reviewer read the same bytes.

## 2. The build diagnoses before it fixes

- A `bug` issue with no `Cause:` line, such as a hand-filed one, is unproven.
- A `bug` issue without a proven `Cause:` line is worked after its red run in four steps, with as few builds as the work needs:
  1. **Find the root cause.** When the runner can drive a platform tool that observes the running build with no rebuild, use it first, logging in the breadcrumb form below. On Apple these are Xcode breakpoints with a Log Message action and auto-continue (`/documentation/Xcode/diagnosing-and-resolving-bugs-in-your-running-app#Inspect-variables-and-execution-sequence-without-pausing`) and the Instruments SwiftUI template's cause-and-effect graph (`/documentation/Xcode/understanding-and-improving-swiftui-performance#Reduce-the-frequency-of-view-updates`). Otherwise build once with a console breadcrumb, `** DEBUG <letter> - <step> **`, at every step of the failing flow from its entry to its end result, and run the test once. The first missing or out-of-order breadcrumb is the point of failure. Narrow only from there, with finer breadcrumbs or one change at that point, in at most 6 more runs.
  2. **Read the docs.** With the cause found, read the platform doc for the code it names, to confirm the cause and the approach the platform prescribes, before writing the fix.
  3. **Pick the cheapest way to try fixes.** When more than one fix fits or the right one is unclear, and a change needs a build, put every candidate into one build behind a runtime switch (a temporary debug button or page, a launch argument or a file the app reads) and run each. Where code runs without a build step, try them one at a time.
  4. **Finish clean.** With the fix verified, run the tests green and remove every breadcrumb, switch and temporary screen before the commit.
- A change that hides the symptom, by keeping state safe from the faulty step or redoing the step, proves no cause.
- The commit body holds the `Cause:` line with the code, the breadcrumb sequence or the trace as evidence and the platform doc. The fix changes the code the line names, and no breadcrumb stays in the commit.
- With no cause after those runs, build nothing and park the issue with a question that starts `Cause not found:` and gives the runs. The blocker-resolver does not answer it, because only a run settles a cause.
- A fix-round entry whose built code still fails and whose cause is unnamed gets the same four steps. With no cause, its commit records `Not diagnosed:` with the runs, the entry stays open, and the next round starts from those runs.
- Root-cause runs on a destination have their own runner bound in `destination.js`, so they do not spend the fix's runs, and fix trials run under the fix's bound.

## 3. The reviewer checks the fix against its cause

- A `bug` issue is unmet when its commit has no `Cause:` line or the range does not change the code that line names.

## Names consumer repos will hold

`Cause:`, `unproven:`, `** DEBUG <letter> - <step> **`, `Cause not found:` and `Not diagnosed:`.
