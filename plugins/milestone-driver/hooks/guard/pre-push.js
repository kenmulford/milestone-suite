"use strict";

const fs = require("node:fs");
const { readProfile, isDenied, denyText } = require("./profile.js");

const HEADS = "refs/heads/";

// The stdin lines of a pre-push hook are `<local ref> <local sha> <remote ref> <remote sha>`, and only the remote ref is judged. git prints the local ref as typed, so `HEAD^{/add w}` adds fields: the remote ref is the one before the last.
function refusals(text, profile) {
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 3) continue;
    const remote = fields[fields.length - 2];
    if (!remote.startsWith(HEADS)) continue;
    const branch = remote.slice(HEADS.length);
    if (isDenied(branch, profile)) lines.push(denyText("push", branch, profile));
  }
  return lines;
}

// Where a profile exists and the refs cannot be read or judged, the push is refused: a guard passes a push only on the result that proves it safe.
function main() {
  let profile;
  try {
    profile = readProfile(process.cwd(), { hook: true });
  } catch {
    process.stderr.write(
      "milestone-driver: push is blocked because the pushed refs could not be judged.\n",
    );
    return 1;
  }
  if (profile === null) return 0;
  let lines;
  try {
    lines = refusals(fs.readFileSync(0, "utf8"), profile);
  } catch {
    process.stderr.write(
      `milestone-driver: push is blocked because the pushed refs could not be judged. Agents stop at the integration branch '${profile.integrationBranch}'; anything past it is a human step.\n`,
    );
    return 1;
  }
  if (lines.length === 0) return 0;
  process.stderr.write(`${lines.join("\n")}\n`);
  return 1;
}

module.exports = { main, refusals };
