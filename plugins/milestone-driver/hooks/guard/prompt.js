"use strict";

const fs = require("node:fs");
const { readProfile } = require("./profile.js");

const AGENT_PREFIX = "milestone-driver:";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v !== "";

// Null is any doubt about the input, so the prompt surfaces.
function readInput() {
  try {
    if (process.stdin.isTTY) return null;
    const parsed = JSON.parse(fs.readFileSync(0, "utf8"));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function denyText(tool) {
  return `milestone-driver: '${tool}' is denied because this run is unattended and a permission prompt cannot be answered.`;
}

// The reason to deny, or null. The cheap checks come first, and the profile is read only for a request that would otherwise be denied.
function decide(input) {
  if (input === null) return null;
  if (input.permission_mode !== "auto") return null;
  if (!isText(input.agent_type) || !input.agent_type.startsWith(AGENT_PREFIX)) return null;
  if (!isText(input.tool_name) || !isText(input.cwd)) return null;
  if (readProfile(input.cwd) === null) return null;
  return denyText(input.tool_name);
}

// Never throws and always exits 0: a deny is JSON on stdout, and any failure prints nothing so the prompt surfaces.
function main() {
  try {
    const reason = decide(readInput());
    if (reason !== null) {
      process.stdout.write(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PermissionRequest",
            decision: { behavior: "deny", message: reason },
          },
        })}\n`,
      );
    }
  } catch {
    // A failed read of the profile is not a deny.
  }
  return 0;
}

module.exports = { main, decide, denyText };
