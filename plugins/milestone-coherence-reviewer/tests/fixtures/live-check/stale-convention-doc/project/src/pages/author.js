const { titleCase, toSlug } = require("../lib/text.js");

exports.authorPath = (name) => "/authors/" + toSlug(name);
exports.authorHeading = (name) => titleCase(name);
