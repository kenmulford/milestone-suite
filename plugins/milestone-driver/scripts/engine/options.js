"use strict";

// engine.js options --run <branch> [--until pr] [--keep-open] [--light] [--reason-file <file>]: records the options a run was started with and the reason for them in options.json of the run folder, which progress reads for the Options line of its boards.
// A result prints {light, until, keepOpen, reason} (exit 0). Anything else prints {error} (exit 2) or {stop} (exit 1) and writes no options.json.
// A call without --light over a light options.json also removes finish.json and gates.json.

const fs = require("node:fs");
const path = require("node:path");

const { flat, oneLine, isObject } = require("../shared/text.js");
const { StopError, UsageError } = require("../shared/cli.js");
const { readPlain, writeAtomic } = require("../shared/files.js");
const { folderName, ensureRunFolder } = require("../shared/run-folder.js");
const { RUN_BRANCH, readRunFile } = require("./state.js");

const BOOLEAN = ["light", "keep-open"];
const FILE = "options.json";
const MAX_REASON = 200;
// A light run's finish.json holds no review and its gates.json no e2e run, and `ready` compares only their tree, so a full run would merge on them.
const LIGHT_RESULTS = ["finish.json", "gates.json"];

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "until", "keep-open", "light", "reason-file"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || !RUN_BRANCH.test(args.run)) return "--run needs a run branch: milestone-<number>[-slug] or issue/<number>[-slug]";
  if (args.until !== undefined && args.until !== "pr") return "--until takes only pr";
  return null;
}

// The reason comes from a file, so none of its text is typed into a command line.
function reasonOf(file) {
  if (typeof file !== "string" || file === "") throw new UsageError("--until, --keep-open and --light need --reason-file <file>");
  const read = readPlain(path.resolve(file), "--reason-file", StopError);
  if (read === null) throw new UsageError("--reason-file does not exist");
  const reason = [...flat(read.bytes.toString("utf8"))].slice(0, MAX_REASON).join("");
  if (reason === "") throw new UsageError("--reason-file holds no text");
  return reason;
}

function dropLightResults(repo, folder) {
  if (readRunFile(repo, folder, FILE, (v) => isObject(v) && v.light === true) === null) return;
  for (const name of LIGHT_RESULTS) {
    const file = path.join(folder, name);
    try {
      fs.rmSync(file, { force: true });
    } catch (err) {
      throw new StopError(`${file} cannot be removed (${err.code || "error"})`);
    }
  }
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  try {
    const record = { light: args.light === true, until: args.until ?? "merge", keepOpen: args["keep-open"] === true, reason: null };
    // Read before the folder is made, so a refused call leaves nothing behind.
    if (record.light || record.keepOpen || record.until === "pr") record.reason = reasonOf(args["reason-file"]);
    const folder = ensureRunFolder(args.repo, folderName(args.run), (message) => new StopError(message));
    // Before the write, so a call that stops or is killed here leaves options.json light and the next one removes again.
    if (!record.light) dropLightResults(args.repo, folder);
    writeAtomic(path.join(folder, FILE), `${JSON.stringify(record, null, 2)}\n`, StopError);
    return record;
  } catch (err) {
    if (err instanceof StopError) return { stop: oneLine(err.message) };
    throw err;
  }
}

module.exports = { BOOLEAN, FILE, MAX_REASON, run };
