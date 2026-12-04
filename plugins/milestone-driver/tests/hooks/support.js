"use strict";

// Shared by the guard-*.test.js suites: the profile writer, the child env, the hooks.json entry and the plugin copy.
const fs = require("node:fs");
const path = require("node:path");

const PLUGIN = path.resolve(__dirname, "..", "..");
const HOOKS = path.join(PLUGIN, "hooks");
const PROFILE = { integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["src/**"] };

// The hook writes the data path with forward slashes on Windows, because the sh of Windows git takes them.
const slashed = (data) => (process.platform === "win32" ? data.replace(/\\/g, "/") : data);

// A PATH entry reads `:` as the separator, so install writes a drive path in the MSYS form `/c/x` on Windows, while the file arguments keep `C:/x`.
const pathEntry = (data) =>
  process.platform === "win32" ? slashed(data).replace(/^([A-Za-z]):(?=\/|$)/, (_, drive) => `/${drive.toLowerCase()}`) : data;

// The PATH line as install writes it, kept as a literal so a change to the filter in install.js fails the suites that assert it.
const PATH_LINE = (data) =>
  `export PATH='${pathEntry(data)}/shim'"$(r=$PATH:; o=; while [ -n "$r" ]; do d=\${r%%:*}; r=\${r#*:}; case $d in (*/milestone-driver/*/shims|*/milestone-driver-*/shim) ;; (*) o=$o:$d ;; esac; done; printf %s "$o")"`;

// A string is written as given, so a case can write a profile that is not JSON.
function writeProfile(dir, profile = PROFILE) {
  const text = typeof profile === "string" ? profile : JSON.stringify(profile);
  fs.mkdirSync(path.join(dir, ".milestone-config"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".milestone-config", "driver.json"), text);
}

// `base` is the env object the child starts from; a value of undefined in `extra` removes the variable.
function envOf(base, extra = {}) {
  const env = { ...base };
  env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${env.PATH}`;
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

// The first hook of the event's group with that matcher (the first group when `matcher` is undefined), as hooks.json holds it, with the one variable Claude Code fills in.
function hookCommand(event, matcher, root = PLUGIN) {
  const file = JSON.parse(fs.readFileSync(path.join(HOOKS, "hooks.json"), "utf8"));
  const groups = file.hooks[event];
  const group = matcher === undefined ? groups[0] : groups.find((g) => g.matcher === matcher);
  const entry = group.hooks[0];
  return { command: entry.command, args: entry.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", root)), group, entry };
}

function copyReadConfig(dir) {
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(PLUGIN, "scripts", "read-config.js"), path.join(dir, "scripts", "read-config.js"));
}

// A plugin folder holding hooks/ and scripts/read-config.js; `readConfig: false` leaves the reader out, so the profile read throws.
function copyPlugin(dir, { readConfig = true } = {}) {
  fs.cpSync(HOOKS, path.join(dir, "hooks"), { recursive: true });
  if (readConfig) copyReadConfig(dir);
}

module.exports = { PLUGIN, HOOKS, PROFILE, slashed, PATH_LINE, writeProfile, envOf, hookCommand, copyReadConfig, copyPlugin };
