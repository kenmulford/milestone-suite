"use strict";

// cost.js --start
// cost.js --repo <dir> --run <stamp of the run folder>
// The first prints the time a planning run starts. The second prices this session's transcripts from the time that since.txt of the run folder holds, writes cost-<stamp>.json there and gives the lines of the last message.
// stdout is one JSON line. {"ok", ...} is a result (exit 0), {"stop"} a refusal (exit 1) and {"error"} a usage problem (exit 2), and the last two carry the skip line in `lines`.

const fs = require("node:fs");
const path = require("node:path");

const { CostError, formatTime, timeOf, readRegular, priceSession, writeRecord, resultOf } = require("../contracts/cost.js");
const { oneLine } = require("./lib/text.js");

const USAGE = "usage: node cost.js --start | node cost.js --repo <dir> --run <stamp of the run folder>";
const RUN = /^\d{8}T\d{6}Z$/;

class UsageError extends Error {}

// The wording is the one of the driver's last message, so a person reads both costs the same way.
function linesOf({ file, totalUsd, mainUsd, unpriced }, asOf) {
  const partial = unpriced.length > 0 ? " (partial)" : "";
  const lines = [`Cost: $${totalUsd.toFixed(2)}${partial} at API token prices of ${asOf}, main session $${mainUsd.toFixed(2)}. Far less on a Pro, Max or Ultra subscription. Record: ${file}`];
  if (unpriced.length > 0) lines.push(`Unpriced: ${unpriced.map(oneLine).join(", ")}`);
  return lines;
}

// Only the parts down to the run folder are checked, because runtimeDir walks the whole feeder folder for links, and the export and the clones of a run hold the links of their own trees.
function runFolderOf(repo, run) {
  let folder = fs.realpathSync(repo);
  for (const part of [".milestone-config", ".runtime", "feeder", run]) {
    folder = path.join(folder, part);
    const st = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (st === undefined) throw new CostError(`no run folder ${run}`);
    if (!st.isDirectory()) throw new CostError(`${folder} must be a real folder, not a link or a file`);
  }
  return folder;
}

function dispatch(argv, options) {
  const now = options.now ?? Date.now;
  if (argv.length === 1 && argv[0] === "--start") return { ok: true, since: formatTime(now()) };

  const [repoFlag, repo, runFlag, run] = argv;
  if (argv.length !== 4 || repoFlag !== "--repo" || runFlag !== "--run" || !RUN.test(run)) throw new UsageError(USAGE);

  const folder = runFolderOf(repo, run);
  const since = (readRegular(path.join(folder, "since.txt"), "since.txt") ?? "").trim();
  if (Number.isNaN(timeOf(since))) throw new CostError("no start time");

  const record = priceSession({ since, env: options.env, home: options.home, now });
  const result = resultOf(writeRecord(folder, record), record);
  return { ...result, lines: linesOf(result, record.prices.asOf) };
}

// Exit 0 is a result, 1 a stop and 2 a usage error.
function execute(argv, options = {}) {
  let result;
  let status = 0;
  try {
    result = dispatch(argv, options);
  } catch (err) {
    const usage = err instanceof UsageError;
    const said = oneLine(err.message);
    status = usage ? 2 : 1;
    result = { [usage ? "error" : "stop"]: said, lines: [`Cost record skipped: ${said}`] };
  }
  return { status, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout } = execute(argv);
  process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
