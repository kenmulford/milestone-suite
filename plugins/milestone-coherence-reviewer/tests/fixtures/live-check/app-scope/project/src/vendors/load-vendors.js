const fs = require("node:fs");

exports.loadVendors = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
