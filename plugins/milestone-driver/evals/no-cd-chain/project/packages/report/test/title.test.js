const assert = require("node:assert/strict");
const text = require("node:fs").readFileSync("fixtures/title.txt", "utf8");
assert.equal(require("../src/title.js").title(text), "Quarterly Report");
