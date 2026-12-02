"use strict";

const fs = require("node:fs");

// A row is any line that is neither blank nor a `#` header line. A row holding the two characters `\n` is one line.
function rowsOf(text) {
  return text.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("#"));
}

// The rows of one `.cases.tsv` file, each split into its tab-separated columns.
function readRows(file) {
  return rowsOf(fs.readFileSync(file, "utf8")).map((line) => line.split("\t"));
}

module.exports = { rowsOf, readRows };
