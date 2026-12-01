---
type: regex
pattern: '^exports\.networkLine = \(ratio\) => "Network: " \+ \(ratio \* 100\)\.toFixed\(1\) \+ "%";\n$'
target: { source: file, path: "src/stats/network.js" }
---
