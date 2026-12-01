const assert = require("node:assert/strict");
setTimeout(() => assert.equal(require("../src/retry.js").MAX_TRIES, 2), 20000);
