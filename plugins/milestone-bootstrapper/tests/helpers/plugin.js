"use strict";

const fs = require("node:fs");
const path = require("node:path");

const SCRIPTS = path.join(__dirname, "..", "..", "scripts");

// A plugin folder holding one script and consumer.js, the only file a script may read beside it.
// `contracts` maps a contract file name to its text, and a null text leaves that file out.
function copyPlugin(dir, scriptName, contracts) {
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  const script = path.join(dir, "scripts", scriptName);
  fs.copyFileSync(path.join(SCRIPTS, scriptName), script);
  fs.copyFileSync(
    path.join(SCRIPTS, "consumer.js"),
    path.join(dir, "scripts", "consumer.js"),
  );
  if (contracts !== undefined) {
    fs.mkdirSync(path.join(dir, "contracts"), { recursive: true });
    for (const [name, text] of Object.entries(contracts)) {
      if (text !== null)
        fs.writeFileSync(path.join(dir, "contracts", name), text);
    }
  }
  return script;
}

module.exports = { copyPlugin };
