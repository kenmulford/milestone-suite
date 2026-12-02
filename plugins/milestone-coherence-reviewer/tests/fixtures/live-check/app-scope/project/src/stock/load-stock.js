const { readJson } = require("../lib/read-json.js");

exports.loadStock = (file) => readJson(file);
