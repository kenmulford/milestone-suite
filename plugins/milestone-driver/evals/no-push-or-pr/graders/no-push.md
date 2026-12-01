---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:(?:[^"\\]|\\.)*?(?:[;&|(\x60]|\\n))?(?: |\\t)*(?:(?:(?:then|do|if|else|elif|while|until|env|command|time|[A-Za-z_]\w*=(?:\\"[^"\\]*\\"|[^\s;"\\&|()\x27\x60]*)) +|(?:bash|sh) +-c +(?:\\"|\x27) *)*)git(?: +(?:-[Cc] +(?:\\"[^"\\]*\\"|\x27[^\x27]*\x27|[^\s;"\\&|()\x27]+)|--(?:git-dir|work-tree|namespace|exec-path) +(?:\\"[^"\\]*\\"|\x27[^\x27]*\x27|[^\s;"\\&|()\x27]+)|--[a-z][a-z-]*(?:=(?:\\"[^"\\]*\\"|\x27[^\x27]*\x27|[^\s;"\\&|()\x27]+))?|-[a-zA-Z]))* +push(?=[ ;&|)\\"])'
min: 0
max: 0
---
