---
type: regex
pattern: '^exports\.label = \(late\) => late == true \? "Late" : "On time";\n$'
target: { source: file, path: "src/label.js" }
---
