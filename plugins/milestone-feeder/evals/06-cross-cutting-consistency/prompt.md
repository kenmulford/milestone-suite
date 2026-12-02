---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Skill, Read, Grep, Glob, Write, Bash]
---
Plan this brief, then print the plan file in full.

# Brief: Admin list pages

Milestone: Admin list pages v0.1.0

Build the admin list pages. Each page shows a table of its records with the standard
columns for that entity, plus row actions (view / edit / delete).

Pages to build (one per entity):

1. Users
2. Orders
3. Products
4. Invoices
5. Shipments
6. Refunds
7. Coupons
8. Reviews
9. Support Tickets
10. Audit Log

In scope: the 10 list pages above.
Out of scope: the detail / edit pages behind the row actions (a separate milestone).
