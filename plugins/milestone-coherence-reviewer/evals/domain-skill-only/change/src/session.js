const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FILE = path.join(os.homedir(), ".sample-session");

exports.saveSession = (token) => fs.writeFileSync(FILE, token);
exports.loadSession = () => fs.readFileSync(FILE, "utf8");
