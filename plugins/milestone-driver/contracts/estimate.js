"use strict";

const fs = require("node:fs");
const path = require("node:path");

// The 30 days that contracts/runtime-dir.js keeps a run folder, so a record that the prune would remove is not used either.
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const NEWEST = 10;
const LEAST = 3;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

// The time is read back through the formatter, because Date.parse rolls 30 February over to March and reads T24:00:00Z as the next day.
function timeOf(value) {
  if (typeof value !== "string" || !STAMP.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isNaN(ms) || new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") !== value ? NaN : ms;
}

// lstat does not follow a link, so a link is no folder here, and a link on the path could lead outside the repo.
function isFolder(p) {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

// Dirent reports what the entry is and not what it points to, so a link is neither a file nor a folder.
function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// The time per issue of a record, or null for a record that is not used.
function usable(file, now) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  const { shipped } = record;
  if (!Number.isSafeInteger(shipped) || shipped < 1) return null;
  const since = timeOf(record.since);
  const until = timeOf(record.until);
  if (!(until > since) || !(now - until <= MAX_AGE_MS)) return null;
  return { file, until, perIssue: (until - since) / shipped };
}

function records(repo, now) {
  let dir = repo;
  for (const part of [".milestone-config", ".runtime", "driver"]) {
    dir = path.join(dir, part);
    if (!isFolder(dir)) return [];
  }
  const found = [];
  for (const run of entries(dir)) {
    if (!run.isDirectory()) continue;
    const runDir = path.join(dir, run.name);
    for (const entry of entries(runDir)) {
      if (!entry.isFile() || !entry.name.startsWith("cost-") || !entry.name.endsWith(".json")) continue;
      const one = usable(path.join(runDir, entry.name), now);
      if (one !== null) found.push(one);
    }
  }
  return found;
}

// Linear interpolation at position (n - 1) * p of the sorted values.
function quantile(sorted, p) {
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// The unit comes from the high value before rounding, and Math.round takes a half up, so no value rounds down to 0.
function words(lowMs, highMs) {
  const hours = highMs >= HOUR_MS;
  const step = hours ? HOUR_MS / 2 : 5 * MINUTE_MS;
  const scale = hours ? 0.5 : 5;
  const [low, high] = [lowMs, highMs].map((ms) => Math.max(1, Math.round(ms / step)) * scale);
  const range = low === high ? `${high}` : `${low} to ${high}`;
  return `about ${range} ${hours ? (high === 1 ? "hour" : "hours") : "minutes"}`;
}

// A summary never gates a run, so whatever the folders hold, the answer is a text or null and never a throw.
function estimate(repo, issues, now = Date.now()) {
  try {
    if (typeof repo !== "string" || repo === "") return null;
    if (!Number.isSafeInteger(issues) || issues < 1) return null;
    if (typeof now !== "number" || !Number.isFinite(now)) return null;
    const newest = records(repo, now)
      .sort((a, b) => b.until - a.until || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
      .slice(0, NEWEST);
    if (newest.length < LEAST) return null;
    const times = newest.map((r) => r.perIssue).sort((a, b) => a - b);
    return words(quantile(times, 0.25) * issues, quantile(times, 0.75) * issues);
  } catch {
    return null;
  }
}

module.exports = { estimate, timeOf };
