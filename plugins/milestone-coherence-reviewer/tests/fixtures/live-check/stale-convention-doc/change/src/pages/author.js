const { titleCase, toHandle } = require("../lib/text.js");

exports.authorPath = (name) => "/authors/" + toHandle(name);
exports.authorHeading = (name) => titleCase(name);
