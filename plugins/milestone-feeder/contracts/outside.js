"use strict";

const fs = require("node:fs");
const path = require("node:path");

function hasWriteAccess(permission) {
  return permission === "admin" || permission === "write";
}

function openers() {
  const file = path.join(__dirname, "comments.json");
  try {
    return Object.values(JSON.parse(fs.readFileSync(file, "utf8")).openers);
  } catch (err) {
    throw new Error(`cannot read ${file} (comments.json): ${err.message}`);
  }
}

function isOutside(issue, permissions) {
  // First, so an author with write access cannot skip it: a caller that never fetched renames must stop.
  if (!Array.isArray(issue.renames)) {
    throw new TypeError("issue.renames must be an array (renames)");
  }
  const can = (login) => login != null && hasWriteAccess(permissions[login]);
  const edited = issue.lastEditedAt != null;
  const editedByWriter = edited && can(issue.editor);
  const renameTimes = issue.renames
    .filter((r) => !can(r?.actor))
    .map((r) => Date.parse(r?.createdAt));
  // An unreadable rename date cannot be ordered against a release, so nothing releases it.
  if (renameTimes.some(Number.isNaN)) return true;
  // An edit date that cannot be ordered cannot show the writer's edit followed the author's text.
  if (
    !can(issue.author) &&
    edited &&
    Number.isNaN(Date.parse(issue.lastEditedAt))
  ) {
    return true;
  }
  const bodyOutside = !can(issue.author) && !editedByWriter;
  if (!bodyOutside && renameTimes.length === 0) return false;
  const lastRename = Math.max(...renameTimes);
  if (
    editedByWriter &&
    (renameTimes.length === 0 || Date.parse(issue.lastEditedAt) > lastRename)
  ) {
    return false;
  }
  const bodyTime = Date.parse(edited ? issue.lastEditedAt : issue.createdAt);
  const outsideSince = Math.max(lastRename, bodyOutside ? bodyTime : -Infinity);
  const suite = openers();
  return !issue.comments.some(
    (c) =>
      can(c.author) &&
      Date.parse(c.createdAt) > outsideSince &&
      // trimStart also strips a BOM: a suite comment with one before its opener is still the suite's.
      !suite.some((opener) => (c.body ?? "").trimStart().startsWith(opener)),
  );
}

module.exports = { hasWriteAccess, isOutside };
