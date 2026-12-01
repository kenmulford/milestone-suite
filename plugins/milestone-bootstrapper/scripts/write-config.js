"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");

const KINDS = ["driver", "feeder", "designer"];
const USAGE = `usage: node write-config.js <${KINDS.join("|")}> [--set <key>=<json>]... [--unset <key>]... [--repo <dir>]`;

const CHECKS = {
  string: (v) => typeof v === "string",
  "string[]": (v) => Array.isArray(v) && v.every((x) => typeof x === "string"),
  boolean: (v) => typeof v === "boolean",
  integer: Number.isInteger,
  object: isPlainObject,
};

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function statOrNull(p, stat = fs.statSync) {
  try {
    return stat(p);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

function parseArgs(argv) {
  const opts = { kind: null, sets: [], unsets: [], repo: null };
  const bad = (what) => new Error(`${what}; ${USAGE}`);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--set" || arg === "--unset" || arg === "--repo") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) {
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
  if (!KINDS.includes(kind)) throw new Error(`unknown kind ${JSON.stringify(kind)}`);
  const file = path.join(__dirname, "..", "contracts", `${kind}.schema.json`);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`cannot read schema copy ${file}: ${err.message}`);
  }
}

// Own-property lookups only, so __proto__, constructor and toString are unknown keys.
function parseEdits(opts, schema) {
  const edits = [];
  const seen = new Set();
  const claim = (key) => {
    if (seen.has(key)) throw new Error(`key ${JSON.stringify(key)} is named by two flags`);
    seen.add(key);
  };

  for (const text of opts.sets) {
    const eq = text.indexOf("=");
    const key = eq === -1 ? text : text.slice(0, eq);
    claim(key);
    if (!Object.hasOwn(schema.keys, key)) {
      const why = Object.hasOwn(schema.retired, key) ? "is retired" : "is an unknown key";
      throw new Error(`key ${JSON.stringify(key)} ${why}`);
    }
    if (eq === -1) throw new Error(`key ${JSON.stringify(key)} needs a value as ${key}=<json>`);
    let value;
    try {
      value = JSON.parse(text.slice(eq + 1));
    } catch {
      throw new Error(`value for key ${JSON.stringify(key)} is not JSON`);
    }
    const spec = schema.keys[key];
    const check = CHECKS[spec.type];
    if (!check) throw new Error(`schema type ${spec.type} of key ${JSON.stringify(key)} is not supported`);
    if (!check(value)) throw new Error(`value for key ${JSON.stringify(key)} is not of type ${spec.type}`);
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
      throw new Error(`value for key ${JSON.stringify(key)} is not one of ${spec.enum.join(", ")}`);
    }
    edits.push({ key, value, unset: false });
  }

  for (const key of opts.unsets) {
    claim(key);
    if (!Object.hasOwn(schema.retired, key)) {
      const why = Object.hasOwn(schema.keys, key) ? "is not retired" : "is an unknown key";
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
      throw new Error(`cannot set key ${JSON.stringify(key)}: ${part} is not an object`);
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
function readDoc(target) {
  if (statOrNull(target, fs.lstatSync) === null) {
    return { real: target, original: {}, working: {} };
  }
  const real = fs.realpathSync(target);
  const text = fs.readFileSync(real, "utf8").replace(/^﻿/, "");
  let original;
  try {
    original = JSON.parse(text);
  } catch {
    throw new Error(`${target} is not valid JSON`);
  }
  if (!isPlainObject(original)) throw new Error(`${target} is not a JSON object`);
  return { real, original, working: JSON.parse(text) };
}

function writeAtomic(real, doc) {
  const dir = path.dirname(real);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(real)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { flag: "wx" });
    fs.renameSync(tmp, real);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function run(argv, cwd = process.cwd()) {
  try {
    const opts = parseArgs(argv);
    const schema = loadSchema(opts.kind);
    const edits = parseEdits(opts, schema);

    const repo = path.resolve(cwd, opts.repo ?? ".");
    const repoStat = statOrNull(repo);
    if (repoStat === null || !repoStat.isDirectory()) {
      throw new Error(`repo folder ${repo} does not exist`);
    }
    const configDir = path.join(repo, ".milestone-config");
    const configStat = statOrNull(configDir);
    if (configStat !== null && !configStat.isDirectory()) {
      throw new Error(`${configDir} exists and is not a folder`);
    }

    const target = path.join(configDir, `${opts.kind}.json`);
    const { real, original, working } = readDoc(target);
    for (const edit of edits) {
      if (edit.unset) unsetPath(working, edit.key);
      else setPath(working, edit.key, edit.value);
    }
    if (isDeepStrictEqual(original, working)) {
      return { code: 0, out: `unchanged ${target}\n`, err: "" };
    }
    writeAtomic(real, working);
    return { code: 0, out: `wrote ${target}\n`, err: "" };
  } catch (err) {
    return { code: 1, out: "", err: `write-config: ${err.message}\n` };
  }
}

module.exports = { run };

if (require.main === module) {
  const result = run(process.argv.slice(2));
  process.stdout.write(result.out);
  process.stderr.write(result.err);
  process.exitCode = result.code;
}
