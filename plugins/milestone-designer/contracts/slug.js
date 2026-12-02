"use strict";

const MAX_LENGTH = 80;

function slug(text) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  const result = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LENGTH)
    .replace(/-+$/, "");
  if (result === "") {
    throw new Error(
      "the text has no ASCII letter or digit, so its slug is empty",
    );
  }
  return result;
}

const rows = [
  ["Hello, World!", "hello-world"],
  ["  --Add the #12 Feature--  ", "add-the-12-feature"],
  ["Café Menu", "caf-menu"],
  ["a".repeat(100), "a".repeat(80)],
  [`${"a".repeat(79)} b`, "a".repeat(79)],
];

module.exports = { slug, rows };
