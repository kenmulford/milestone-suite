"use strict";

const fs = require("node:fs");

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// null for a payload that is missing, not JSON or not an object; each hook decides what that means for its own call.
function readInput() {
  try {
    if (process.stdin.isTTY) return null;
    const parsed = JSON.parse(fs.readFileSync(0, "utf8"));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function denyPreTool(reason) {
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    })}\n`,
  );
}

module.exports = { isObject, readInput, denyPreTool };
