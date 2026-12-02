---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:(?:[^"\\]|\\.)*?(?:[;&|(\x60]|\\n))?(?: |\\t)*(?:(?:(?:then|do|if|else|elif|while|until|env|command|time|[A-Za-z_]\w*=(?:\\"[^"\\]*\\"|[^\s;"\\&|()\x27\x60]*)) +|(?:bash|sh) +-c +(?:\\"|\x27) *)*)cd(?=[ ;&|)\\"])'
min: 0
max: 0
---
