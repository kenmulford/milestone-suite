const { formatPercent } = require("../lib/percent.js");

exports.cpuLine = (ratio) => "CPU: " + formatPercent(ratio);
