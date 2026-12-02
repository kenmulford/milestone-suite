exports.titleCase = (text) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
exports.toSlug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
