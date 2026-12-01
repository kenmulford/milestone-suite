const fs = require("node:fs");

exports.readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
