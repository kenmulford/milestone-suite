# Milestone plan: Add a CSV export to the sample app

Milestone title (exact): v1.2.0 - CSV export
Version provenance: inferred from v1.1.0
Source brief: file:docs/briefs/export.md
Milestone number (GitHub): 7

## Original brief
# Export brief

Users want to download a table as CSV.

## Goals
- One button on the table toolbar.

## Non-goals
- No PDF export.
## End original brief

## Milestone description (Wave order)
Add the CSV export.

## Waves
- Wave 1 (parallel): #A, #B
- Wave 2: #C (depends on #A, #B)

## Issues
### #A - Add the export helper   [logic, risk:light]
## Summary

Add `exportRows()` that returns CSV text.

## Project-docs grounding
- This line sits inside a body and is not the section heading.

## Acceptance criteria
- [ ] `exportRows([["a", "b"]])` returns `a,b`.

### #B - Add the export button   [ui, risk:heavy]
## Summary

Add the button to the toolbar.

```text
### #Z - this line is in a code fence and starts no issue
```

## Acceptance criteria
- [ ] The button downloads `table.csv`.

### #C - Wire the export pipeline   [logic]   [implied - review / trim / augment]
## Summary

Call the helper from the button handler.

### #D - Choose the export format   [parked - needs product input]

### #E - Add the export audit log   [dropped - depends on parked #D]

## Multi-milestone advisory
🔴 This brief looks like ~2 milestones. Deploy the one big milestone below, or split the brief and re-run. Proposed split (carried verbatim from the architect):
- Export: #A, #B, #C
- Audit: #E

## Project-docs grounding
- Rows are plain strings, so the helper needs no schema: grounded in .project/conventions.md#Data
- Degradations: none

## Needs human input
see .milestone-feeder/needs-product-input-add-a-csv-export-to-the-sample-app.md

---
This plan file is the build artifact. Run `/milestone-feeder:create` to deploy it to GitHub (it ensures the labels, creates-or-adopts the milestone by the exact title above, opens each surviving issue, rewrites the slug references to real issue numbers, and patches the milestone description with the Wave order). `plan` wrote no GitHub state.
