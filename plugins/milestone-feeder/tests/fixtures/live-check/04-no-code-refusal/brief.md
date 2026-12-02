# Brief: Fix the export timeout

Milestone: Export timeout v0.1.0

The CSV export endpoint times out on large datasets (>100k rows). Fix it: stream the
results instead of buffering them in memory. Open a PR with the fix.
