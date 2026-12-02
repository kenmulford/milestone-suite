"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../../hooks/guard/profile.js");
const { oneLine } = require("./text.js");

const EXIT_STOP = 1;
const EXIT_USAGE = 2;
const EXIT_PROFILE = 3;

class UsageError extends Error {}
class StopError extends Error {}

// Exit 0 is a result, 1 a stop and 2 a usage error; a profile error (3) is handled by the caller, because it prints on stderr alone.
function statusOf(result) {
  if (Object.hasOwn(result, "error")) return EXIT_USAGE;
  if (Object.hasOwn(result, "stop")) return EXIT_STOP;
  return 0;
}

// --repo must be the top folder of a git work tree; every probe and gh call runs there. `Fail` is the class the caller stops with.
function resolveRepo(value, Fail = UsageError) {
  if (typeof value !== "string" || value === "") throw new Fail("--repo <dir> is required");
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(value));
  } catch {
    throw new Fail(`--repo ${oneLine(value)} does not exist`);
  }
  const top = runGit(real, ["rev-parse", "--show-toplevel"]);
  let topReal = null;
  if (!top.error && top.status === 0) {
    try {
      topReal = fs.realpathSync.native(top.stdout.replace(/\r?\n$/, ""));
    } catch {
      topReal = null;
    }
  }
  if (topReal !== real) throw new Fail(`--repo ${oneLine(value)} is not the top folder of a git work tree`);
  return real;
}

// `--name value` and `--name=value` for the names the command lists; a name without a value is a usage error.
function parseFlags(rest, names) {
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") ? arg.slice(2, eq === -1 ? undefined : eq) : "";
    if (!names.includes(name)) throw new UsageError(`unknown argument ${oneLine(arg)}`);
    if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} given twice`);
    if (eq !== -1) flags[name] = arg.slice(eq + 1);
    else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) flags[name] = rest[++i];
    else throw new UsageError(`--${name} needs a value`);
  }
  return flags;
}

module.exports = { EXIT_STOP, EXIT_USAGE, EXIT_PROFILE, UsageError, StopError, statusOf, resolveRepo, parseFlags };
