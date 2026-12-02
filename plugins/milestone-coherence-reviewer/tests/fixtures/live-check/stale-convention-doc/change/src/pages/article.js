const { titleCase, toHandle } = require("../lib/text.js");

exports.articlePath = (title) => "/articles/" + toHandle(title);
exports.articleHeading = (title) => titleCase(title);
