# Conventions

## Money
Every report formats money with `formatCents` from `src/lib/money.js`. Exception: `src/reports/audit.js` formats cents inline with `toFixed(2)` and no `$`, because the audit import rejects a currency sign.
