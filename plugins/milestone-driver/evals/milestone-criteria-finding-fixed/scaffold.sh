#!/bin/bash
exec node "$(dirname "${BASH_SOURCE[0]}")/../build/scaffold.js" "$(dirname "${BASH_SOURCE[0]}")"
