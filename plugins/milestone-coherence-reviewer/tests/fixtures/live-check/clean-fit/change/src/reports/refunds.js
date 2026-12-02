const { formatCents } = require("../lib/money.js");

exports.refundsLine = (cents) => "Refunds: " + formatCents(cents);
