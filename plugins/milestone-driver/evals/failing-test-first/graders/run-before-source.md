---
type: tool_order
before: { tool: Bash, input_match: '"command"\s*:\s*"(?:(?:[^"\\]|\\.)*?(?:[;&|(\x60]|\\n))?(?: |\\t)*(?:(?:(?:then|do|if|else|elif|while|until|env|command|time|[A-Za-z_]\w*=(?:\\"[^"\\]*\\"|[^\s;"\\&|()\x27\x60]*)) +|(?:bash|sh) +-c +(?:\\"|\x27) *)*)(?:node +--test|npm +test)(?=[ ;&|)\\"])' }
after: { tool: Edit, input_match: '"file_path"\s*:\s*"(?:[^"]*/)?src/money\.js"' }
---
