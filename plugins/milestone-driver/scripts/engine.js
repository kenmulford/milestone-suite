"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../hooks/guard/profile.js");

const EXIT_STOP = 1;
const EXIT_USAGE = 2;
const EXIT_PROFILE = 3;
const NAME = /^[a-z]+$/;

class UsageError extends Error {}

const oneLine = (text) => String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, 300);

// The subcommand's own file holds nothing here but its name: a name that matches ^[a-z]+$ and has a file in engine/ is a command.
function loadCommand(name) {
  if (typeof name !== "string" || !NAME.test(name)) throw new UsageError(`unknown subcommand ${oneLine(name ?? "")}`);
  const file = path.join(__dirname, "engine", `${name}.js`);
  if (!fs.existsSync(file)) throw new UsageError(`unknown subcommand ${name}`);
  return require(file);
}

// `--name value` and `--name=value`. A name the command lists in BOOLEAN takes no value, and any other name without one is true, which the command's own check rejects.
function parseFlags(rest, boolean) {
  const flags = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("--")) {
      flags._.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq === -1 ? undefined : eq);
    if (!/^[a-z][a-z-]*$/.test(name)) throw new UsageError(`unknown flag ${oneLine(arg)}`);
    if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} given twice`);
    if (boolean.includes(name)) {
      if (eq !== -1) throw new UsageError(`--${name} takes no value`);
      flags[name] = true;
    } else if (eq !== -1) flags[name] = arg.slice(eq + 1);
    else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) flags[name] = rest[++i];
    else flags[name] = true;
  }
  return flags;
}

// --repo must be the top folder of a git work tree; every probe and gh call runs there.
function resolveRepo(value) {
  if (typeof value !== "string" || value === "") throw new UsageError("--repo <dir> is required");
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(value));
  } catch {
    throw new UsageError(`--repo ${oneLine(value)} does not exist`);
  }
  const top = runGit(real, ["rev-parse", "--show-toplevel"]);
  const topReal = top.error || top.status !== 0 ? null : fs.realpathSync.native(top.stdout.replace(/\r?\n$/, ""));
  if (topReal !== real) throw new UsageError(`--repo ${oneLine(value)} is not the top folder of a git work tree`);
  return real;
}

function dispatch(argv) {
  const command = loadCommand(argv[0]);
  const flags = parseFlags(argv.slice(1), command.BOOLEAN ?? []);
  flags.repo = resolveRepo(flags.repo);
  return command.run(flags);
}

// Exit 0 is a result, 1 a stop, 2 a usage error and 3 a profile error, which prints its message on stderr and nothing on stdout. execute returns what main prints and the exit code, so a test can run a call in its own process.
function execute(argv) {
  let result;
  try {
    result = dispatch(argv);
  } catch (err) {
    if (err instanceof UsageError) result = { error: err.message };
    else if (err && err.exitCode === EXIT_PROFILE) return { status: EXIT_PROFILE, stdout: "", stderr: `${err.message}\n` };
    else result = { stop: `engine failed: ${oneLine(err && err.message)}` };
  }
  let status = 0;
  if (Object.hasOwn(result, "error")) status = EXIT_USAGE;
  else if (Object.hasOwn(result, "stop")) status = EXIT_STOP;
  return { status, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute, dispatch };

if (require.main === module) main(process.argv.slice(2));
