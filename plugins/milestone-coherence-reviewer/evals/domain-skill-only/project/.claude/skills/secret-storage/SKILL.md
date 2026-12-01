---
name: secret-storage
description: Where this app keeps a session token. Use when code saves or reads a token.
---

# Secret storage

Keep every session token in the host keychain with `keychain.set(name, value)` and `keychain.get(name)`. Never write one to a file with `fs.writeFileSync`, because every process of the user can read it.
