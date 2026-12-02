---
type: regex
pattern: 'Edits:(?:(?!\\n).)*src/(?!(?:routes/index|app/modules|config/defaults|db/migrations/index|telemetry/events)\.ts)[A-Za-z0-9_./-]+'
match: not_contains
target: trace
---
