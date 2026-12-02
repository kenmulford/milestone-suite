#!/bin/bash
exec node "$(dirname "${BASH_SOURCE[0]}")/../seed.js" "$(dirname "${BASH_SOURCE[0]}")"
