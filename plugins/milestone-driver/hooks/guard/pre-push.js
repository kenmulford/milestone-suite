"use strict";

const fs = require("node:fs");
const { readProfile, isDenied, denyText, showBranch } = require("./profile.js");

const HEADS = "refs/heads/";

const unjudgedText = (profile) =>
  `milestone-driver: push is blocked because the pushed refs could not be judged. Agents stop at the integration branch '${showBranch(profile.integrationBranch)}'; anything past it is a human step.`;

// The stdin lines of a pre-push hook are `<local ref> <local sha> <remote ref> <remote sha>`, and only the remote ref is judged. git prints the local ref as typed, so `HEAD^{/add w}` adds fields: the remote ref is the one before the last. Lines split on the line feed and fields on the ASCII space only, because git allows other spaces in a ref name; a trailing carriage return stays on the last field. A line whose remote ref is missing or does not start with `refs/` cannot be judged, and a source that holds a line break splits into such lines. The result keeps the deny lines apart from that case.
function refusals(text, profile) {
  const lines = [];
  let unjudged = false;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const fields = line.split(" ");
    const remote = fields[fields.length - 2];
    if (remote === undefined || !remote.startsWith("refs/")) {
      unjudged = true;
      continue;
    }
    if (!remote.startsWith(HEADS)) continue;
    const branch = remote.slice(HEADS.length);
    if (isDenied(branch, profile)) lines.push(denyText("push", branch, profile));
  }
  return { lines, unjudged };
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
  let result;
  try {
    result = refusals(fs.readFileSync(0, "utf8"), profile);
  } catch {
    process.stderr.write(`${unjudgedText(profile)}\n`);
    return 1;
  }
  const out = result.unjudged ? [...result.lines, unjudgedText(profile)] : result.lines;
  if (out.length === 0) return 0;
  process.stderr.write(`${out.join("\n")}\n`);
  return 1;
}

module.exports = { main, refusals };
