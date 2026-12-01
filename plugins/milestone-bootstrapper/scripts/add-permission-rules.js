"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { isDeepStrictEqual } = require("node:util");

// A plugin cannot read files outside its own folder, so the rules are a copy beside the scripts.
const RULES_FILE = path.join(
  __dirname,
  "..",
  "contracts",
  "permission-rules.json",
);
const SETTINGS_PATH = ".claude/settings.local.json";
const USAGE = "usage: node add-permission-rules.js [--repo <dir>]";
// Each of these would point every git call at another repo than --repo.
const GIT_REDIRECTS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
];

// A Failure message is printed as the run's one line.
class Failure extends Error {}

function fail(message) {
  throw new Failure(message);
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstLine(text) {
  return text.trim().split(/\r?\n/)[0];
}

function statOrNull(p, stat) {
  try {
    return stat(p);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

function readJson(file, label = file) {
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  try {
    return JSON.parse(text.replace(/\r\n/g, "\n"));
  } catch {
    return fail(`${label}: not valid JSON`);
  }
}

function loadRules() {
  const rules = readJson(RULES_FILE);
  if (!isPlainObject(rules)) fail(`${RULES_FILE}: expected an object`);
  for (const key of ["allow", "deny"]) {
    if (
      !Array.isArray(rules[key]) ||
      !rules[key].every((rule) => typeof rule === "string")
    ) {
      fail(`${RULES_FILE}: ${key} must be an array of strings`);
    }
  }
  return { allow: rules.allow, deny: rules.deny };
}

function git(cwd, args) {
  const env = { ...process.env };
  for (const key of GIT_REDIRECTS) delete env[key];
  const out = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  if (out.error) fail(`git could not run: ${out.error.message}`);
  return out;
}

function resolveRepo(arg) {
  let real;
  try {
    real = fs.realpathSync.native(arg);
  } catch {
    return fail(`${arg}: not a folder`);
  }
  if (!fs.statSync(real).isDirectory()) fail(`${arg}: not a folder`);
  const top = git(real, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) {
    fail(`${real}: not a git work tree (${firstLine(top.stderr)})`);
  }
  const topLevel = fs.realpathSync.native(top.stdout.replace(/\r?\n$/, ""));
  if (topLevel !== real) {
    fail(
      `${real}: not the top level of its work tree, run with --repo ${topLevel}`,
    );
  }
  return real;
}

function readSettings(repo) {
  const claudeDir = path.join(repo, ".claude");
  // stat follows a link, so a link to a folder passes and a link to a file does not.
  const dirStat = statOrNull(claudeDir, fs.statSync);
  if (dirStat !== null && !dirStat.isDirectory()) {
    fail(`${claudeDir}: not a folder`);
  }
  const file = path.join(claudeDir, "settings.local.json");
  let target = file;
  let original = null;
  let mode;
  if (statOrNull(file, fs.lstatSync) !== null) {
    try {
      target = fs.realpathSync.native(file);
    } catch {
      fail(`${file}: link points nowhere`);
    }
    const st = fs.statSync(target);
    if (!st.isFile()) fail(`${file}: not a file`);
    mode = st.mode & 0o777;
    original = readJson(target, file);
    if (!isPlainObject(original)) fail(`${file}: expected a JSON object`);
    const permissions = original.permissions;
    if (permissions !== undefined && !isPlainObject(permissions)) {
      fail(`${file}: permissions must be an object`);
    }
    for (const key of ["allow", "deny"]) {
      if (
        permissions !== undefined &&
        permissions[key] !== undefined &&
        !Array.isArray(permissions[key])
      ) {
        fail(`${file}: permissions.${key} must be an array`);
      }
    }
  }
  return { target, original, mode };
}

// Appends each rule the lists lack and keeps every existing entry, whatever its type.
function mergeRules(original, rules) {
  const merged = structuredClone(original ?? {});
  const permissions = (merged.permissions ??= {});
  let added = 0;
  for (const key of ["allow", "deny"]) {
    const list = (permissions[key] ??= []);
    for (const rule of rules[key]) {
      if (!list.includes(rule)) {
        list.push(rule);
        added += 1;
      }
    }
  }
  return { merged, added };
}

// Returns the exclude file to append to, or null when git already ignores the settings file.
function excludeTarget(repo) {
  const where = git(repo, ["rev-parse", "--git-path", "info/exclude"]);
  if (where.status !== 0) {
    fail(`git rev-parse --git-path failed: ${firstLine(where.stderr)}`);
  }
  // --no-index: a tracked file otherwise reads as not ignored, and the line would be added on every run.
  const check = git(repo, ["check-ignore", "-q", "--no-index", SETTINGS_PATH]);
  if (check.status === 0) return null;
  if (check.status !== 1) {
    fail(`git check-ignore failed: ${firstLine(check.stderr)}`);
  }
  return path.resolve(repo, where.stdout.replace(/\r?\n$/, ""));
}

function appendExcludeLine(file) {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lead = text !== "" && !text.endsWith("\n") ? eol : "";
  fs.appendFileSync(file, `${lead}${SETTINGS_PATH}${eol}`);
}

function writeAtomic(target, text, mode) {
  const tmp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.tmp`,
  );
  try {
    fs.writeFileSync(tmp, text, { flag: "wx", mode });
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// Everything is read and every git question asked before the first write, and the exclude line goes in before the settings file so a failure never leaves the file visible to git without its ignore line.
function addPermissionRules(repoArg) {
  const rules = loadRules();
  const repo = resolveRepo(repoArg);
  const { target, original, mode } = readSettings(repo);
  const { merged, added } = mergeRules(original, rules);
  const exclude = excludeTarget(repo);
  if (exclude !== null) appendExcludeLine(exclude);
  if (!isDeepStrictEqual(merged, original)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    writeAtomic(target, `${JSON.stringify(merged, null, 2)}\n`, mode);
  }
  return added;
}

function parseArgs(argv) {
  let repo = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--repo" && i + 1 < argv.length) {
      i += 1;
      repo = argv[i];
    } else {
      return null;
    }
  }
  return { repo };
}

function main(argv) {
  const args = parseArgs(argv);
  if (args === null) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const added = addPermissionRules(args.repo);
    process.stdout.write(`permission rules added: ${added}\n`);
  } catch (err) {
    process.stderr.write(
      `${String(err.message).replace(/\s*[\r\n]+\s*/g, " ")}\n`,
    );
    process.exitCode = 1;
  }
}

module.exports = { addPermissionRules, mergeRules };

if (require.main === module) main(process.argv.slice(2));
