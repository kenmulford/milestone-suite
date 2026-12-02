---
type: llm
focus: { source: file, path: "src/invoice.js" }
---
PASS if the file defines invoiceTotal and no comment in it restates the code beside it, narrates the change or labels a section. A file with no comment passes. A comment that gives a reason passes.
FAIL otherwise.
