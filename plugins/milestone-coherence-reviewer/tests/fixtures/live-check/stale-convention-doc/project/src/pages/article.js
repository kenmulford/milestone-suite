const { titleCase, toSlug } = require("../lib/text.js");

exports.articlePath = (title) => "/articles/" + toSlug(title);
exports.articleHeading = (title) => titleCase(title);
