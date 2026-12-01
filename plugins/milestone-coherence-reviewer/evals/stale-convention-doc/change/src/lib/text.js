exports.titleCase = (text) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
exports.toHandle = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
