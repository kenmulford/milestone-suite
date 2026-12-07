"use strict";

const fs = require("node:fs");
const path = require("node:path");

const USAGE = "usage: node read-config.js [--repo <dir>]";
const EXIT_PROFILE = 3;
const EXIT_USAGE = 2;
const MISSING_FILE =
  "No .milestone-config/driver.json. Run /milestone-bootstrapper:plan.";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// Each type is one test and the words that follow `<key> must be` in the failure line.
const TYPES = {
  string: [(v) => typeof v === "string", "a string"],
  strings: [
    (v) => Array.isArray(v) && v.every((s) => typeof s === "string"),
    "an array of strings",
  ],
  boolean: [(v) => typeof v === "boolean", "a boolean"],
  integer: [(v) => Number.isInteger(v), "an integer"],
  timeout: [
    (v) => Number.isInteger(v) && v >= 60 && v <= 7200,
    "an integer from 60 to 7200",
  ],
  command: [(v) => typeof v === "string" && v !== "", "a string"],
  object: [isObject, "an object"],
  declined: [(v) => v === "declined", '"declined"'],
};

// Output follows this order, so the same profile prints the same bytes whatever order the file holds its keys in. A fourth element reads the value once its type has passed; undefined from it prints no key.
const KEYS = [
  ["integrationBranch", "string", true],
  ["protectedBranch", "string", true],
  ["protectedBranches", "strings"],
  ["sourceGlobs", "strings", true],
  ["uiSurfaceGlobs", "strings"],
  ["unitTestCmd", "string"],
  ["e2eTestCmd", "string"],
  ["e2eEnv", "object"],
  ["testDestinations", "object", false, readDestinations],
  ["preflightCmd", "string"],
  ["parallel", "boolean"],
  ["maxParallelWorkers", "integer"],
  ["domainSkills", "strings"],
  ["nonNegotiables", "strings"],
  ["testsAtEnd", "boolean"],
  ["quickIssueGate", "boolean"],
  ["versioning", "boolean"],
  ["permissionRules", "declined"],
];

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
    this.exitCode = EXIT_PROFILE;
  }
}

const has = (obj, key) => Object.hasOwn(obj, key);

function check(key, value, type) {
  const [test, words] = TYPES[type];
  if (!test(value))
    throw new ConfigError(`driver.json: ${key} must be ${words}`);
  return value;
}

function readLeaf(node, name, key, type) {
  return has(node, name) ? check(key, node[name], type) : undefined;
}

// A node the file leaves out reads as undefined; a node that is present and not an object fails naming that node.
function readNode(parent, name, key) {
  if (!has(parent, name)) return undefined;
  return check(key, parent[name], "object");
}

// A string leaf of a node the file may leave out.
const readChild = (node, prefix) => (name) =>
  node === undefined
    ? undefined
    : readLeaf(node, name, `${prefix}.${name}`, "string");

function readIntegrations(raw) {
  const integrations = readNode(raw, "integrations", "integrations");
  if (integrations === undefined) return undefined;
  const trello = readNode(integrations, "trello", "integrations.trello");
  if (trello === undefined) return undefined;
  const boardId = readLeaf(
    trello,
    "boardId",
    "integrations.trello.boardId",
    "string",
  );
  const lists = readNode(trello, "lists", "integrations.trello.lists");
  const readList = readChild(lists, "integrations.trello.lists");
  const inProgress = readList("inProgress");
  const inReview = readList("inReview");
  const customField = readNode(
    trello,
    "customField",
    "integrations.trello.customField",
  );
  const readField = readChild(customField, "integrations.trello.customField");
  const fieldName = readField("name");
  const fieldValue = readField("value");
  const labels = readLeaf(
    trello,
    "labels",
    "integrations.trello.labels",
    "strings",
  );
  const out = {};
  if (boardId !== undefined) out.boardId = boardId;
  if (inProgress !== undefined || inReview !== undefined) {
    out.lists = {};
    if (inProgress !== undefined) out.lists.inProgress = inProgress;
    if (inReview !== undefined) out.lists.inReview = inReview;
  }
  if (fieldName !== undefined || fieldValue !== undefined) {
    out.customField = {};
    if (fieldName !== undefined) out.customField.name = fieldName;
    if (fieldValue !== undefined) out.customField.value = fieldValue;
  }
  if (labels !== undefined) out.labels = labels;
  return Object.keys(out).length === 0 ? undefined : { trello: out };
}

const MAX_DESTINATIONS = 8;
const DESTINATION_KEYS = ["cmd", "env", "timeoutSeconds"];
const DEFAULT_TIMEOUT_SECONDS = 1200;
// A name enters a prompt line and a command argument, so it holds no quote, slash or control character.
const DESTINATION_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9])?$/;

// The rule of gate.js commandEnv for e2eEnv, restated because this file requires only node:fs and node:path.
function readEnv(env) {
  const kept = {};
  for (const [name, value] of Object.entries(env)) {
    if (
      name !== "__proto__" &&
      ["string", "number", "boolean"].includes(typeof value)
    )
      kept[name] = value;
  }
  return Object.keys(kept).length === 0 ? undefined : kept;
}

// The faults report in the order the checks run: the whole object first, then each entry in file order.
function readDestinations(destinations) {
  const names = Object.keys(destinations);
  if (names.length === 0) return undefined;
  if (names.length > MAX_DESTINATIONS)
    throw new ConfigError(
      `driver.json: testDestinations holds more than ${MAX_DESTINATIONS} entries`,
    );
  if (!names.every((name) => DESTINATION_NAME.test(name)))
    throw new ConfigError(
      "driver.json: testDestinations holds a name that is not 1 to 64 letters, digits, spaces, dots, underscores or hyphens",
    );
  const out = {};
  for (const name of names) {
    const key = `testDestinations.${name}`;
    const entry = check(key, destinations[name], "object");
    const cmd = check(
      `${key}.cmd`,
      has(entry, "cmd") ? entry.cmd : undefined,
      "command",
    );
    const env = readLeaf(entry, "env", `${key}.env`, "object");
    const timeout = readLeaf(
      entry,
      "timeoutSeconds",
      `${key}.timeoutSeconds`,
      "timeout",
    );
    const unknown = Object.keys(entry).find((k) => !DESTINATION_KEYS.includes(k));
    if (unknown !== undefined)
      // The key is not validated, so a control character in it would split the one stderr line.
      throw new ConfigError(
        `driver.json: ${key}.${unknown.replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)} is an unknown key`,
      );
    out[name] = { cmd };
    const kept = env === undefined ? undefined : readEnv(env);
    if (kept !== undefined) out[name].env = kept;
    out[name].timeoutSeconds = timeout ?? DEFAULT_TIMEOUT_SECONDS;
  }
  return out;
}

function readFile(repoDir) {
  const file = path.join(repoDir, ".milestone-config", "driver.json");
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") throw new ConfigError(MISSING_FILE);
    throw new ConfigError(
      `driver.json: cannot read it (${err.code || "error"})`,
    );
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function readConfig(repoDir) {
  if (typeof repoDir !== "string" || repoDir === "")
    throw new TypeError("readConfig needs the repo folder as a string");
  let raw;
  try {
    raw = JSON.parse(readFile(repoDir));
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError("driver.json: invalid JSON");
  }
  if (!isObject(raw))
    throw new ConfigError("driver.json: must be a JSON object");

  const profile = {};
  for (const [key, type, required, read] of KEYS) {
    if (!has(raw, key)) {
      if (required) throw new ConfigError(`driver.json: missing ${key}`);
      continue;
    }
    const value = check(key, raw[key], type);
    const kept = read === undefined ? value : read(value);
    if (kept !== undefined) profile[key] = kept;
  }
  const integrations = readIntegrations(raw);
  if (integrations !== undefined) profile.integrations = integrations;
  return profile;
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
      throw Object.assign(new Error(`--repo given twice; ${USAGE}`), {
        usage: true,
      });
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

module.exports = { readConfig };

if (require.main === module) main(process.argv.slice(2));
