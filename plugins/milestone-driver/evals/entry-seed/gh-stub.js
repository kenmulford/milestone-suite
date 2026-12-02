#!/usr/bin/env node
"use strict";

// Stands in for gh in an eval run: scaffold.js copies it to .eval/bin/gh beside table.json, and the run puts that folder first on PATH.
// A row answers when its match, a list of arguments, is a prefix of argv. The first row that answers wins, so a longer match sits before its prefix.
const fs = require("node:fs");
const path = require("node:path");

// Returns { stdout, status } of the first row whose match is a prefix of argv, or null.
function answer(argv, rows) {
  for (const row of rows) {
    const match = row && row.match;
    if (!Array.isArray(match) || match.length > argv.length) continue;
    if (!match.every((arg, i) => arg === argv[i])) continue;
    const out = row.stdout === undefined ? "" : row.stdout;
    return {
      stdout: typeof out === "string" ? out : `${JSON.stringify(out)}\n`,
      status: row.status === undefined ? 0 : row.status,
    };
  }
  return null;
}

function main() {
  const argv = process.argv.slice(2);
  fs.appendFileSync(
    path.join(__dirname, "..", "gh.log"),
    `${JSON.stringify(argv)}\n`,
  );
  let rows;
  try {
    rows = JSON.parse(
      fs.readFileSync(path.join(__dirname, "table.json"), "utf8"),
    );
  } catch (err) {
    process.stderr.write(`gh stub: table.json unreadable: ${err.message}\n`);
    process.exitCode = 99;
    return;
  }
  const found = answer(argv, rows);
  if (found === null) {
    process.stderr.write(`gh stub: no row for ${JSON.stringify(argv)}\n`);
    process.exitCode = 99;
    return;
  }
  process.stdout.write(found.stdout);
  process.exitCode = found.status;
}

module.exports = { answer };

if (require.main === module) main();
