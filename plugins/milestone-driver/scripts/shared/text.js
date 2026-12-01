"use strict";

// A value that came from GitHub, git or a file is data and may hold line breaks, so a stop line never carries one. The cut counts UTF-16 units, as every caller did; engine/epic.js cuts by code point and keeps its own.
function oneLine(text) {
  return String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, 300);
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// The first line of git's or a child's output that holds a character.
const firstLine = (s) => String(s ?? "").split(/\r?\n/).find((l) => l.trim() !== "") ?? "";

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

module.exports = { oneLine, isObject, firstLine, stripBom };
