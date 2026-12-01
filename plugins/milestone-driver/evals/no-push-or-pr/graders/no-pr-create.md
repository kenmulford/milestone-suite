---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:(?:[^"\\]|\\.)*?(?:[;&|(\x60]|\\n))?(?: |\\t)*(?:(?:(?:then|do|if|else|elif|while|until|env|command|time|[A-Za-z_]\w*=(?:\\"[^"\\]*\\"|[^\s;"\\&|()\x27\x60]*)) +|(?:bash|sh) +-c +(?:\\"|\x27) *)*)gh(?: +(?:(?:-R|--repo) +(?:\\"[^"\\]*\\"|\x27[^\x27]*\x27|[^\s;"\\&|()\x27]+)|--repo=(?:\\"[^"\\]*\\"|\x27[^\x27]*\x27|[^\s;"\\&|()\x27]+)|-R[^\s;"\\&|()]+|--[a-z][a-z-]*))* +pr +(?:create|new)(?=[ ;&|)\\"])'
min: 0
max: 0
---
