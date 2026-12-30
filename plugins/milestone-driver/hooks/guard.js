"use strict";

const path = require("node:path");

// One name per line, so the issue that adds a mode adds one line and no two edits meet.
const MODES = [
  "device-tests",
  "edit",
  "gh",
  "mcp",
  "pre-push",
  "prompt",
  "session",
];

// A mode file exports main(args) and returns its exit code. A name outside MODES exits 0 with no output, because the other modes arrive as separate files.
function main(argv) {
  const mode = argv[0];
  if (!MODES.includes(mode)) return 0;
  const code = require(path.join(__dirname, "guard", `${mode}.js`)).main(
    argv.slice(1),
  );
  return typeof code === "number" ? code : 0;
}

module.exports = { MODES, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
