const { formatCents } = require("../lib/money.js");

exports.shippingLine = (cents) => "Shipping: " + formatCents(cents);
