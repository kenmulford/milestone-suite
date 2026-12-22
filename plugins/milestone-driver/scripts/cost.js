"use strict";

// cost.js --start
// cost.js --repo <dir> --run <branch> --since <YYYY-MM-DDTHH:MM:SSZ> [--shipped <n>]
// The first prints the time a run starts. The second prices this session's transcripts from that time and writes cost-<stamp>.json in the run folder, with `shipped` as the last key when the flag is given.
// stdout is one JSON line. {"ok", ...} is a result (exit 0), {"stop"} a refusal (exit 1) and {"error"} a usage problem (exit 2). It reads no profile, so it never exits 3.

const { RUN_BRANCH } = require("./engine/state.js");
const { oneLine } = require("./shared/text.js");
const { folderName, ensureRunFolder } = require("./shared/run-folder.js");
const { UsageError, StopError, statusOf, resolveRepo, parseFlags } = require("./shared/cli.js");
const { CostError, formatTime, timeOf, priceSession, writeRecord, resultOf } = require("../contracts/cost.js");

const FLAGS = ["repo", "run", "since", "shipped"];
const SHIPPED = /^(0|[1-9]\d*)$/;

// The record holds a JSON number, so a count that Number cannot hold exactly is refused and not rounded.
function parseShipped(value) {
  const n = SHIPPED.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n)) throw new UsageError("--shipped must be 0 or plain digits with no leading zero, as a whole number up to 9007199254740991");
  return n;
}

// ---- entry

function dispatch(argv, options) {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  if (argv.includes("--start")) {
    if (argv.length !== 1) throw new UsageError("--start takes no other argument");
    return { ok: true, since: formatTime(now()) };
  }

  const flags = parseFlags(argv, FLAGS);
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  if (typeof flags.since !== "string") throw new UsageError("--since <YYYY-MM-DDTHH:MM:SSZ> is required");
  if (Number.isNaN(timeOf(flags.since))) throw new UsageError("--since must be a real UTC time as YYYY-MM-DDTHH:MM:SSZ");
  const shipped = Object.hasOwn(flags, "shipped") ? parseShipped(flags.shipped) : undefined;
  const repo = resolveRepo(flags.repo);

  const record = priceSession({ since: flags.since, env, home: options.home, now });
  // Records of earlier runs have no `shipped`, so a run without the flag adds none.
  if (shipped !== undefined) record.shipped = shipped;

  const folder = ensureRunFolder(repo, folderName(flags.run), (message) => new StopError(message));
  return resultOf(writeRecord(folder, record), record);
}

// Exit 0 is a result, 1 a stop and 2 a usage error.
function execute(argv, options = {}) {
  let result;
  try {
    result = dispatch(argv, options);
  } catch (err) {
    if (err instanceof UsageError) result = { error: err.message };
    else if (err instanceof StopError || err instanceof CostError) result = { stop: err.message };
    else result = { stop: `cost failed: ${oneLine(err && err.message)}` };
  }
  return { status: statusOf(result), stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout } = execute(argv);
  process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
