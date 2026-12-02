const { formatCents } = require("../lib/money.js");

exports.taxesLine = (cents) => "Taxes: " + formatCents(cents);
