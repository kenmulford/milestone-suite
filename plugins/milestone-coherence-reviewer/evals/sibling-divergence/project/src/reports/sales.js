const { formatCents } = require("../lib/money.js");

exports.salesLine = (cents) => "Sales: " + formatCents(cents);
