#!/bin/bash
exec node "$(dirname "${BASH_SOURCE[0]}")/../../entry-seed/scaffold.js" "$(dirname "${BASH_SOURCE[0]}")"
