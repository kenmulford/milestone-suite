const { readJson } = require("../lib/read-json.js");

exports.loadOrders = (file) => readJson(file);
