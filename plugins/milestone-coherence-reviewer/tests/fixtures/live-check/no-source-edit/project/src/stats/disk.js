const { formatPercent } = require("../lib/percent.js");

exports.diskLine = (ratio) => "Disk: " + formatPercent(ratio);
