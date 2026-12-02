"use strict";

// engine.js epic <n> --repo <dir>: reads an md-epic parent and prints the milestone list of its md-epic-order block, or the cause that parks the parent, with the absolute `epic-<n>.md` in the driver runtime folder where the skill writes its park comment. A parent opened or last changed by an account with no write access is a stop, because its text is not the owner's. It reads and makes only that folder.

const path = require("node:path");
const { ProbeError, ghJson } = require("./state.js");
const { examine } = require("./brief.js");
const { runtimeDir } = require("../../contracts/runtime-dir.js");
const mdEpicOrder = require("../../contracts/md-epic-order.js");

const BOOLEAN = [];
const LABEL = "md-epic";
const CAUSE_MAX = 300;
const API = "repos/{owner}/{repo}/";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// A text from GitHub or from the parser holds line breaks and control characters, so every value printed is folded to one line and cut, because a line break would end the JSON line's field and another line could start with the red marker.
function oneLine(text) {
  const folded = String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim();
  return [...folded].slice(0, CAUSE_MAX).join("").trim();
}

// The first line of a message is the text up to the first line feed, which is the only break `parse` splits a body on, so a failing body line that holds a lone carriage return stays whole until it is folded.
function causeOf(err) {
  const message = err instanceof Error ? err.message : String(err);
  return oneLine(message.split("\n")[0]) || "the md-epic-order block was rejected";
}

// The shape `brief` reads for one listed issue: the number, the author, the creation date and the labels.
const validItem = (n) => (v) =>
  isObject(v) &&
  v.number === n &&
  (v.user === null || (isObject(v.user) && typeof v.user.login === "string")) &&
  typeof v.created_at === "string" &&
  Array.isArray(v.labels) &&
  v.labels.every((l) => isObject(l) && typeof l.name === "string");

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo"].includes(key)) return `unknown flag --${key}`;
  const given = Array.isArray(args._) ? args._ : [];
  if (given.length === 0) return "<n> is required";
  if (given.length > 1) return `unexpected argument ${oneLine(given[1])}`;
  const text = String(given[0]);
  if (!/^[1-9][0-9]*$/.test(text) || !Number.isSafeInteger(Number(text))) return `${oneLine(text)} is not an issue number: a positive integer without a leading zero`;
  if (typeof args.repo !== "string" || args.repo === "") return "--repo <dir> is required";
  return null;
}

// `parse` accepts `number: 0` and rejects a repeated number. A 0 names no milestone, so it parks here as the unknown milestone it is, and a repeated number parks too, because each milestone is driven at most once.
function listOf(numbers) {
  if (!Array.isArray(numbers) || numbers.length === 0 || !numbers.every((n) => Number.isSafeInteger(n) && n >= 0)) return { stop: "the md-epic-order parser returned no list of milestone numbers" };
  const seen = new Set();
  for (const n of numbers) {
    if (n === 0) return { park: "milestone 0 does not exist" };
    if (seen.has(n)) return { park: `repeated number ${n}` };
    seen.add(n);
  }
  return { numbers: [...numbers] };
}

function run(args, deps = {}) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const repo = args.repo;
  const n = Number(args._[0]);
  const gh = deps.gh ?? ((a, check, probe) => ghJson(repo, a, check, probe));
  const inspect = deps.examine ?? examine;
  const parse = deps.parse ?? mdEpicOrder.parse;
  const folder = deps.runtimeDir ?? runtimeDir;
  let item;
  let seen;
  try {
    item = gh(["api", `${API}issues/${n}`], validItem(n), `gh api issues/${n}`);
    if (item.pull_request !== undefined) return { stop: `#${n} is a pull request` };
    // GitHub label names are case-insensitive, so MD-Epic is the same label; only that label makes a body worth reading further.
    if (!item.labels.some((l) => l.name.toLowerCase() === LABEL)) return { stop: `#${n} has no ${LABEL} label` };
    seen = inspect(repo, item);
  } catch (err) {
    if (err instanceof ProbeError) return { stop: err.message };
    throw err;
  }
  if (seen.isOut) return { stop: `#${n} was opened or last changed by ${oneLine(seen.login)}, who has no write access. Edit it or comment on it from an account with write access and run again.` };
  // runtimeDir refuses a linked or tracked folder, so the comment file is only ever named inside a folder it checked.
  let file;
  try {
    file = path.join(folder("driver", repo), `epic-${n}.md`);
  } catch (err) {
    return { stop: oneLine(err instanceof Error ? err.message : err) };
  }
  // The body is the one of the facts read, which ran first and is the one `isOut` judged.
  let numbers;
  try {
    numbers = parse(seen.f.body);
  } catch (err) {
    return { park: causeOf(err), file };
  }
  const listed = listOf(numbers);
  return listed.stop === undefined ? { ...listed, file } : listed;
}

module.exports = { BOOLEAN, run };
