"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const PLUGIN = path.resolve(__dirname, "..");

// A sentence-by-sentence test leaves most single-sentence edits green, so each instruction file is pinned whole.
// A change to one of these files fails its test until the new digest is recorded here.
const DIGESTS = {
  "agents/coherence-reviewer.md":
    "a894644680e36274456dce209d7a6758ad085923f83732660ddf5307f8bbde7b",
  "skills/review/SKILL.md":
    "77f366a53ea02049ddd3413ad16277289bbaa365f2e8baeded74b98e50daee2b",
  "skills/review/propose.md":
    "58c137f6065aa910b76d3cb06d9a9009fc95535daacbb00a6acae7675d8e7327",
  "skills/review/route.md":
    "405a308fea89f89b25e93210cbc02a0070aeccd5b9b160443df861280f358a2b",
  "skills/review/write-up.md":
    "4b0032f7d960386346ffec5ea1baf28539aa9d1d9fe524f9db89bbf345290f72",
};

const digestOf = (rel) =>
  crypto
    .createHash("sha256")
    .update(
      fs
        .readFileSync(path.join(PLUGIN, ...rel.split("/")), "utf8")
        .replaceAll("\r\n", "\n"),
    )
    .digest("hex");

function markdownUnder(dir) {
  const found = [];
  for (const entry of fs.readdirSync(path.join(PLUGIN, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...markdownUnder(rel));
    else if (entry.name.endsWith(".md")) found.push(rel);
  }
  return found;
}

for (const [rel, want] of Object.entries(DIGESTS)) {
  test(`${rel} is the text whose digest is recorded`, () => {
    const got = digestOf(rel);
    assert.equal(
      got,
      want,
      `${rel} changed. Read the diff of the file, decide that each changed sentence is meant, then record the new digest in DIGESTS: ${got}`,
    );
  });
}

test("the table lists every markdown file under skills/ and agents/, so a new instruction file cannot be left out", () => {
  assert.deepEqual(
    [...markdownUnder("skills"), ...markdownUnder("agents")].sort(),
    Object.keys(DIGESTS).sort(),
  );
});
