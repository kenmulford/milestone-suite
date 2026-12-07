"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stripBom, isObject, readJson } = require("./lib/text.js");

const USAGE = "usage: node config.js [--repo <dir>]";
const EXIT_PROFILE = 3;
const EXIT_USAGE = 2;
const MISSING_DRIVER =
  "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.";
const CONTRACTS = path.join(__dirname, "..", "contracts");

// Each schema type is one test and the words that follow `<key> must be` in the failure line.
const TYPES = {
  string: [(v) => typeof v === "string", "a string"],
  "string[]": [
    (v) => Array.isArray(v) && v.every((s) => typeof s === "string"),
    "an array of strings",
  ],
  boolean: [(v) => typeof v === "boolean", "a boolean"],
  integer: [(v) => Number.isInteger(v), "an integer"],
  object: [isObject, "an object"],
};

// Printed keys, in output order. A driver key outside this list is read only when the schema marks it required.
const SOURCES = [
  { file: "feeder", keys: ["versioning", "autoHandoff"] },
  { file: "designer", keys: ["designDocsDir"] },
  {
    file: "driver",
    keys: [
      "sourceGlobs",
      "uiSurfaceGlobs",
      "integrationBranch",
      "nonNegotiables",
      "domainSkills",
      "testDestinations",
    ],
    prefix: "integrations.trello.",
  },
];

// `kind` (unreadable, json or shape) and `code` let a caller word a file failure in its own text.
class ConfigError extends Error {
  constructor(message, kind, code) {
    super(message);
    this.name = "ConfigError";
    this.exitCode = EXIT_PROFILE;
    this.kind = kind;
    this.code = code;
  }
}

const has = (obj, key) => Object.hasOwn(obj, key);

function check(file, key, value, type) {
  const [test, words] = TYPES[type];
  if (!test(value)) throw new ConfigError(`${file}.json: ${key} must be ${words}`);
  return value;
}

// An unset list prints as [], because the workflows refuse null for a list and a profile without these keys is the common case.
const unset = (spec) => (spec.type === "string[]" && spec.default === null ? [] : spec.default);

function readSchema(file) {
  return readJson(path.join(CONTRACTS, `${file}.schema.json`)).keys;
}

function readRaw(repoDir, file, optional) {
  const target = path.join(repoDir, ".milestone-config", `${file}.json`);
  let text;
  try {
    text = fs.readFileSync(target, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") {
      if (optional) return {};
      throw new ConfigError(MISSING_DRIVER);
    }
    throw new ConfigError(`${file}.json: cannot read it (${err.code || "error"})`, "unreadable", err.code);
  }
  let raw;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    throw new ConfigError(`${file}.json: invalid JSON`, "json");
  }
  if (!isObject(raw)) throw new ConfigError(`${file}.json: must be a JSON object`, "shape");
  return raw;
}

// A dotted schema key names a nested path; a node on the way that is present and not an object fails naming that node.
function lookup(file, raw, key) {
  const parts = key.split(".");
  let node = raw;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!has(node, parts[i])) return { found: false };
    node = check(file, parts.slice(0, i + 1).join("."), node[parts[i]], "object");
  }
  const leaf = parts[parts.length - 1];
  return has(node, leaf) ? { found: true, value: node[leaf] } : { found: false };
}

function setPath(target, key, value) {
  const parts = key.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) node = node[part] ??= {};
  node[parts[parts.length - 1]] = value;
}

// One key of one config file, unchecked: the file's own value, else the schema default. An absent file is an empty one, and driver.json is not read.
function readKey(repoDir, file, key) {
  const { found, value } = lookup(file, readRaw(repoDir, file, true), key);
  return found ? value : readSchema(file)[key].default;
}

function readConfig(repoDir) {
  if (typeof repoDir !== "string" || repoDir === "")
    throw new TypeError("readConfig needs the repo folder as a string");
  const out = {};
  for (const { file, keys, prefix } of SOURCES) {
    const schema = readSchema(file);
    const raw = readRaw(repoDir, file, file !== "driver");
    const nested = (key) => prefix !== undefined && key.startsWith(prefix);
    const wanted = Object.keys(schema).filter(
      (key) => keys.includes(key) || nested(key) || schema[key].required,
    );
    const values = {};
    for (const key of wanted) {
      const { found, value } = lookup(file, raw, key);
      if (found) values[key] = check(file, key, value, schema[key].type);
      else if (schema[key].required) throw new ConfigError(`${file}.json: missing ${key}`);
      else values[key] = unset(schema[key]);
    }
    for (const key of keys) setPath(out, key, values[key]);
    for (const key of wanted) if (nested(key)) setPath(out, key, values[key]);
  }
  return out;
}

function parseArgs(argv) {
  let repo = ".";
  let seen = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--repo")
      throw Object.assign(new Error(`unknown argument ${argv[i]}; ${USAGE}`), {
        usage: true,
      });
    if (seen)
      throw Object.assign(new Error(`--repo given twice; ${USAGE}`), { usage: true });
    seen = true;
    const value = argv[++i];
    if (typeof value !== "string" || value === "" || value.startsWith("--"))
      throw Object.assign(new Error(`--repo needs a folder; ${USAGE}`), {
        usage: true,
      });
    repo = value;
  }
  return repo;
}

function main(argv) {
  let repo;
  try {
    repo = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = EXIT_USAGE;
    return;
  }
  try {
    process.stdout.write(`${JSON.stringify(readConfig(repo))}\n`);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    process.stderr.write(`${err.message}\n`);
    process.exitCode = err.exitCode;
  }
}

module.exports = { readConfig, readKey, ConfigError };

if (require.main === module) main(process.argv.slice(2));
