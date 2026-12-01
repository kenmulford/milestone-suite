const { formatPercent } = require("../lib/percent.js");

exports.memoryLine = (ratio) => "Memory: " + formatPercent(ratio);
