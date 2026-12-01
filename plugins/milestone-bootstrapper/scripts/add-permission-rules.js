"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const {
  Failure,
  foldText,
  isFolder,
  isPlainObject,
  lstatOrNull,
  oneLine,
  parseExactJson,
  readText,
  resolveInside,
  start,
  writeFileAtomic,
} = require("./consumer.js");

// A plugin cannot read files outside its own folder, so the rules are a copy beside the scripts.
const RULES_FILE = path.join(
  __dirname,
  "..",
  "contracts",
  "permission-rules.json",
);
const SETTINGS_PATH = ".claude/settings.local.json";
const USAGE = "usage: node add-permission-rules.js [--repo <dir>]";

function fail(message) {
  throw new Failure(message);
}

function firstLine(text) {
  return text.trim().split(/\r?\n/)[0];
}

// The settings file is rewritten from the parsed value, so a number the parse would change is refused here.
function readJson(file, label = file) {
  let text;
  try {
    text = readText(file);
  } catch (err) {
    if (err.code === "ENOTUTF8") return fail(`${label} is not UTF-8`);
    return fail(oneLine(`cannot read ${label}: ${err.message}`));
  }
  try {
    return parseExactJson(text, label);
  } catch (err) {
    if (err instanceof Failure) throw err;
    return fail(`${label}: not valid JSON`);
  }
}

function loadRules() {
  let rules;
  try {
    rules = JSON.parse(readText(RULES_FILE));
  } catch (err) {
    return fail(oneLine(`cannot read ${RULES_FILE}: ${err.message}`));
  }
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
  const out = start("git", args, { cwd });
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
  if (!isFolder(real)) fail(`${arg}: not a folder`);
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
  const rel = path.join(".claude", "settings.local.json");
  const file = path.join(repo, rel);
  // The link can name the committed .claude/settings.json or the user's settings, and the rules are for one clone. It is checked before resolveInside so a link that leads outside or points nowhere gets this message too.
  if (lstatOrNull(file)?.isSymbolicLink()) {
    fail(`${file}: is a link; replace it with a file`);
  }
  const { file: target, exists } = resolveInside(repo, rel);
  let original = null;
  if (exists) {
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
  return { target, original };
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

// The compare ignores CRLF and trailing spaces, as git does, and never changes a byte of the file.
function hasExcludeLine(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
  return foldText(text)
    .split("\n")
    .some((line) => line.trimEnd() === SETTINGS_PATH);
}

// Returns the exclude file to append to and whether it already holds the line, or null when git already ignores the settings file.
function excludeTarget(repo) {
  // --no-index: a tracked file otherwise reads as not ignored, and the line would be added on every run.
  const check = git(repo, ["check-ignore", "-q", "--no-index", SETTINGS_PATH]);
  if (check.status === 0) return null;
  if (check.status !== 1) {
    fail(`git check-ignore failed: ${firstLine(check.stderr)}`);
  }
  const where = git(repo, ["rev-parse", "--git-path", "info/exclude"]);
  if (where.status !== 0) {
    fail(`git rev-parse --git-path failed: ${firstLine(where.stderr)}`);
  }
  const file = path.resolve(repo, where.stdout.replace(/\r?\n$/, ""));
  return { file, present: hasExcludeLine(file) };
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

// Everything is read and every git question asked before the first write, and the exclude line goes in before the settings file so a failure never leaves the file visible to git without its ignore line.
function addPermissionRules(repoArg) {
  const rules = loadRules();
  const repo = resolveRepo(repoArg);
  const { target, original } = readSettings(repo);
  const { merged, added } = mergeRules(original, rules);
  const exclude = excludeTarget(repo);
  if (exclude !== null && !exclude.present) appendExcludeLine(exclude.file);
  if (!isDeepStrictEqual(merged, original)) {
    writeFileAtomic(target, `${JSON.stringify(merged, null, 2)}\n`);
  }
  // The line is already there and git still does not ignore the file, so another copy would change nothing.
  return { added, reincluded: exclude !== null && exclude.present };
}

function parseArgs(argv) {
  let repo = process.cwd();
  let seen = false;
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (
      argv[i] === "--repo" &&
      !seen &&
      value !== undefined &&
      value !== "" &&
      !value.startsWith("--")
    ) {
      i += 1;
      repo = value;
      seen = true;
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
    const { added, reincluded } = addPermissionRules(args.repo);
    process.stdout.write(`permission rules added: ${added}\n`);
    if (reincluded) {
      process.stdout.write(
        `not ignored: a later ignore rule re-includes ${SETTINGS_PATH}\n`,
      );
    }
  } catch (err) {
    process.stderr.write(`${oneLine(err.message)}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));
