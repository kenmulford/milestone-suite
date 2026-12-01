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
    "d132a0b06505457aee8486c56e3e9b1976ae0d6e92ae0f90370fd294ae61a59e",
  "skills/review/propose.md":
    "c5ef4d7ff7dafd01887cac68302f646e6c125ea65421f3a183689ca653b4d5c3",
  "skills/review/route.md":
    "7c3488cf9394df6cd88334206cf46b3ca716c52a8b2b1da3516df2c204e47415",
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
