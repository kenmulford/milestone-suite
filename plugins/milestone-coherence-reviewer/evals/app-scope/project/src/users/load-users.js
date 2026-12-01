const fs = require("node:fs");

exports.loadUsers = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
