const assert = require("node:assert/strict");
const { isLate } = require("../src/late.js");
assert.deepEqual([isLate(29), isLate(30), isLate(31)], [false, true, true]);
