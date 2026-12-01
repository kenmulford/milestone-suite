#!/bin/bash
exec node "$(dirname "${BASH_SOURCE[0]}")/../scaffold.js" "$(dirname "${BASH_SOURCE[0]}")" feature/refunds-report
