"use strict";

const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const {
  Failure,
  isPlainObject,
  oneLine,
  parseExactJson,
  printed,
  readText,
  resolveInside,
  writeFileAtomic,
} = require("./consumer.js");

const KINDS = ["driver", "feeder", "designer"];
const USAGE = `usage: node write-config.js <${KINDS.join("|")}> [--set <key>=<json>]... [--unset <key>]... [--repo <dir>]`;

const CHECKS = {
  string: (v) => typeof v === "string",
  "string[]": (v) => Array.isArray(v) && v.every((x) => typeof x === "string"),
  boolean: (v) => typeof v === "boolean",
  integer: Number.isInteger,
  object: isPlainObject,
};

function parseArgs(argv) {
  const opts = { kind: null, sets: [], unsets: [], repo: null };
  const bad = (what) => new Error(`${what}; ${USAGE}`);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--set" || arg === "--unset" || arg === "--repo") {
      const value = argv[++i];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw bad(`${arg} needs a value`);
      }
      if (arg === "--set") opts.sets.push(value);
      else if (arg === "--unset") opts.unsets.push(value);
      else if (opts.repo === null) opts.repo = value;
      else throw bad("--repo given twice");
    } else if (!arg.startsWith("--") && opts.kind === null) {
      opts.kind = arg;
    } else {
      throw bad(`unknown argument ${JSON.stringify(arg)}`);
    }
  }
  if (opts.kind === null) throw bad("missing kind");
  return opts;
}

function loadSchema(kind) {
  if (!KINDS.includes(kind))
    throw new Error(`unknown kind ${JSON.stringify(kind)}`);
  const file = path.join(__dirname, "..", "contracts", `${kind}.schema.json`);
  try {
    return JSON.parse(readText(file));
  } catch (err) {
    throw new Error(oneLine(`cannot read ${file}: ${err.message}`));
  }
}

// Own-property lookups only, so __proto__, constructor and toString are unknown keys.
function parseEdits(opts, schema) {
  const edits = [];
  const seen = new Set();
  const claim = (key) => {
    if (seen.has(key))
      throw new Error(`key ${JSON.stringify(key)} is named by two flags`);
    seen.add(key);
  };

  for (const text of opts.sets) {
    const eq = text.indexOf("=");
    const key = eq === -1 ? text : text.slice(0, eq);
    claim(key);
    if (!Object.hasOwn(schema.keys, key)) {
      const why = Object.hasOwn(schema.retired, key)
        ? "is retired"
        : "is an unknown key";
      throw new Error(`key ${JSON.stringify(key)} ${why}`);
    }
    if (eq === -1)
      throw new Error(
        `key ${JSON.stringify(key)} needs a value as ${key}=<json>`,
      );
    let value;
    try {
      value = parseExactJson(
        text.slice(eq + 1),
        `value for key ${JSON.stringify(key)}`,
      );
    } catch (err) {
      if (err instanceof Failure) throw err;
      throw new Error(`value for key ${JSON.stringify(key)} is not JSON`);
    }
    const spec = schema.keys[key];
    const check = CHECKS[spec.type];
    if (!check)
      throw new Error(
        `schema type ${spec.type} of key ${JSON.stringify(key)} is not supported`,
      );
    if (!check(value))
      throw new Error(
        `value for key ${JSON.stringify(key)} is not of type ${spec.type}`,
      );
    if (typeof value === "number") {
      const below = spec.min !== undefined && value < spec.min;
      const above = spec.max !== undefined && value > spec.max;
      if (below || above) {
        const both = spec.min !== undefined && spec.max !== undefined;
        const range = both
          ? `not between ${spec.min} and ${spec.max}`
          : below
            ? `below ${spec.min}`
            : `above ${spec.max}`;
        throw new Error(`value for key ${JSON.stringify(key)} is ${range}`);
      }
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
      throw new Error(
        `value for key ${JSON.stringify(key)} is not one of ${spec.enum.join(", ")}`,
      );
    }
    edits.push({ key, value, unset: false });
  }

  for (const key of opts.unsets) {
    claim(key);
    if (!Object.hasOwn(schema.retired, key)) {
      const why = Object.hasOwn(schema.keys, key)
        ? "is not retired"
        : "is an unknown key";
      throw new Error(`key ${JSON.stringify(key)} ${why}`);
    }
    edits.push({ key, unset: true });
  }
  return edits;
}

function setPath(doc, key, value) {
  const parts = key.split(".");
  const leaf = parts.pop();
  let cur = doc;
  for (const part of parts) {
    if (!Object.hasOwn(cur, part)) cur[part] = {};
    else if (!isPlainObject(cur[part])) {
      throw new Error(
        `cannot set key ${JSON.stringify(key)}: ${part} is not an object`,
      );
    }
    cur = cur[part];
  }
  cur[leaf] = value;
}

function unsetPath(doc, key) {
  const parts = key.split(".");
  const leaf = parts.pop();
  let cur = doc;
  for (const part of parts) {
    if (!Object.hasOwn(cur, part) || !isPlainObject(cur[part])) return;
    cur = cur[part];
  }
  delete cur[leaf];
}

// A link is read through and written at its real path, so the link survives the rename.
function readDoc(repo, rel, target) {
  const { file: real, exists } = resolveInside(repo, rel);
  if (!exists) return { real, original: {}, working: {} };
  let text;
  try {
    text = readText(real);
  } catch (err) {
    if (err.code !== "ENOTUTF8") throw err;
    throw new Error(`${target} is not UTF-8`);
  }
  let original;
  try {
    original = parseExactJson(text, target);
  } catch (err) {
    if (err instanceof Failure) throw err;
    throw new Error(`${target} is not valid JSON`);
  }
  if (!isPlainObject(original))
    throw new Error(`${target} is not a JSON object`);
  return { real, original, working: structuredClone(original) };
}

function run(argv, cwd = process.cwd()) {
  try {
    const opts = parseArgs(argv);
    const schema = loadSchema(opts.kind);
    const edits = parseEdits(opts, schema);

    const repo = path.resolve(cwd, opts.repo ?? ".");
    const rel = path.join(".milestone-config", `${opts.kind}.json`);
    const target = path.join(repo, rel);
    const { real, original, working } = readDoc(repo, rel, target);
    for (const edit of edits) {
      if (edit.unset) unsetPath(working, edit.key);
      else setPath(working, edit.key, edit.value);
    }
    if (isDeepStrictEqual(original, working)) {
      return { code: 0, out: printed(`unchanged ${target}`), err: "" };
    }
    writeFileAtomic(real, `${JSON.stringify(working, null, 2)}\n`);
    return { code: 0, out: printed(`wrote ${target}`), err: "" };
  } catch (err) {
    return { code: 1, out: "", err: printed(`write-config: ${err.message}`) };
  }
}

module.exports = { run };

if (require.main === module) {
  const result = run(process.argv.slice(2));
  process.stdout.write(result.out);
  process.stderr.write(result.err);
  process.exitCode = result.code;
}
