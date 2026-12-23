"use strict";

const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { oneLine, isObject } = require("../shared/text.js");
const { ProbeError, API, DEFER_TO_CI, ghJson, git, readRunFile, runFolderOf, verifyRef, RUN_BRANCH } = require("./state.js");

const INTERVAL_MS = 30000;
const NO_CHECK_MS = 90000;
const TIMEOUT_MS = 3600000;
// The polls at 0, 30, ... 3,600 s. A clock that stands still never reaches TIMEOUT_MS, so the count ends the poll as well.
const MAX_POLLS = TIMEOUT_MS / INTERVAL_MS + 1;
const PASSING = new Set(["success", "neutral", "skipped"]);
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const RED = "\u{1F534}";

// Check names and the head are text from GitHub: a line break would end the JSON line's field, and a leading red circle would make a name look like a line that needs a human.
const printable = (text) => oneLine(text).replace(/^\u{1F534}+/u, "(red circle)");

// The wait is synchronous because engine.js does not await a command.
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const validView = (v) => isObject(v) && typeof v.headRefName === "string" && typeof v.headRefOid === "string" && v.headRefOid !== "";

// Each page is an object holding `key` as an array, so the pages are checked and joined here and not by ghPages. The items counted must equal total_count: a short list is never read as the whole list, because an empty list leads to the local-gate rule.
function pagesOf(key, itemOk) {
  return (v) => {
    if (!Array.isArray(v) || v.length === 0) return false;
    const pageOk = (p) => isObject(p) && Number.isSafeInteger(p.total_count) && p.total_count >= 0 && p.total_count === v[0].total_count && Array.isArray(p[key]) && p[key].every(itemOk);
    return v.every(pageOk) && v.reduce((n, p) => n + p[key].length, 0) === v[0].total_count;
  };
}
const validRuns = pagesOf("check_runs", (r) => isObject(r) && typeof r.name === "string");
const validSuites = pagesOf("check_suites", isObject);

const slugOf = (suite) => (isObject(suite.app) && typeof suite.app.slug === "string" ? suite.app.slug : null);

// An unfinished suite counts when it lists a check run or belongs to Actions, whose later jobs register their run only when they start. Any other unfinished suite is an installed app that may never report, so it is not waited for. A count that is not a non-negative integer is read as "has runs", on the waiting side.
function suiteWaits(suite) {
  if (suite.status === "completed") return false;
  const n = suite.latest_check_runs_count;
  const known = Number.isSafeInteger(n) && n >= 0;
  return !known || n > 0 || slugOf(suite) === "github-actions";
}

// A completed suite with no check run and a conclusion that does not pass (startup_failure, action_required, a null) has no run to say it failed. A suite with runs is judged by its runs. A count that is not a non-negative integer is read as "no runs", the failing side, as the waiting rule reads it as "has runs".
function suiteFails(suite) {
  if (suite.status !== "completed") return false;
  const n = suite.latest_check_runs_count;
  if (Number.isSafeInteger(n) && n > 0) return false;
  return !(typeof suite.conclusion === "string" && PASSING.has(suite.conclusion));
}

const suiteEntry = (suite, state) => ({ name: printable(`${slugOf(suite) ?? "unknown"} suite`), state });

// Complete only with the status completed and a string conclusion; any other status waits and any other conclusion is red.
function stateOf(run) {
  if (run.status !== "completed") return "pending";
  return typeof run.conclusion === "string" && PASSING.has(run.conclusion) ? "pass" : "fail";
}

// {value} of a call that worked, null for a failed call, which is no verdict yet.
function attempt(read) {
  try {
    return { value: read() };
  } catch (err) {
    if (err instanceof ProbeError) return null;
    throw err;
  }
}

function verdict(o) {
  const { result, pr, sha, head, checks, basis, line } = o;
  const out = { result, pr, sha, head: head === null ? null : printable(head), checks };
  if (basis !== undefined) out.basis = basis;
  if (line !== undefined) out.line = line;
  return out;
}

// The one loop. `gh` is (args, check, probe) and throws a ProbeError for a failed call; `gate` is true when gates.json passed on the tree of `sha`, and "rerun" when its unit gate ran the failed tests alone, which proves nothing of the other tests.
//
// A poll reads the head first, so a list of check runs is only ever read after the head was seen to equal `sha`. The list is of `sha` itself, whatever the head is by then: a push between the two reads moves the head after the read, never the list, and the verdict names `sha`.
function watch({ pr, sha, gh, sleep: wait, now, gate, first = null, defer = false }) {
  let start = null;
  let previous = null;
  let checks = [];
  // The pending and the failed suites of the last suite list that was read.
  let waiting = [];
  let failing = [];
  let head = first === null ? null : first.headRefOid;
  // A failed suite follows the runs in every verdict. Only a timeout names a pending suite, and only when no listed run is pending.
  const shown = (result) => [...checks, ...failing, ...(result === "timeout" && !checks.some((c) => c.state === "pending") ? waiting : [])];
  const done = (result, extra = {}) => verdict({ result, pr, sha, head, checks: shown(result), ...extra });
  for (let polls = 1; ; polls++) {
    const t = now();
    // A clock that goes backwards or is not a number ends the poll: no limit can be judged on it.
    if (!Number.isFinite(t) || (previous !== null && t < previous)) return done("timeout");
    previous = t;
    start ??= t;
    const elapsed = t - start;

    const found = poll(polls, elapsed);
    if (found !== null) return found;
    if (elapsed >= TIMEOUT_MS || polls >= MAX_POLLS) return done("timeout");
    wait(INTERVAL_MS);
  }

  // null: no verdict yet, either a failed call, a check still pending or no check run before the no-check limit.
  function poll(polls, elapsed) {
    const viewed = attempt(() => (polls === 1 && first !== null ? first : gh(["pr", "view", String(pr), "--json", "headRefName,headRefOid"], validView, `gh pr view ${pr}`)));
    if (viewed === null) return null;
    head = viewed.value.headRefOid;
    if (head !== sha) {
      const line = `${RED} Pull request #${pr} head is ${printable(head)}, not ${sha}, the commit ready passed. Not merged; the next run merges it into the run branch before it pushes.`;
      return done("moved", { line });
    }
    // The suites are read before the runs: a job that needs another has no run until it starts, and a suite that completes between the two reads would otherwise hide a run that is not in the list.
    const suites = attempt(() => gh(["api", `${API}commits/${sha}/check-suites?per_page=100`, "--paginate", "--slurp"], validSuites, `gh api commits/${sha}/check-suites`));
    if (suites === null) return null;
    const suiteList = suites.value.flatMap((p) => p.check_suites);
    waiting = suiteList.filter(suiteWaits).map((s) => suiteEntry(s, "pending"));
    failing = suiteList.filter(suiteFails).map((s) => suiteEntry(s, "fail"));
    const runs = attempt(() => gh(["api", `${API}commits/${sha}/check-runs?per_page=100`, "--paginate", "--slurp"], validRuns, `gh api commits/${sha}/check-runs`));
    if (runs === null) return null;
    checks = runs.value.flatMap((p) => p.check_runs).map((r) => ({ name: printable(r.name), state: stateOf(r) }));
    if (checks.length === 0 && waiting.length === 0 && failing.length === 0) {
      if (elapsed < NO_CHECK_MS) return null;
      // The profile named the pull request's own CI as the decider, so a passing local gate is not read.
      if (defer) return done("none", { line: `${RED} Pull request #${pr} has no checks, and preflightCmd ${DEFER_TO_CI} leaves the decision to them. Left open.` });
      const local = gate();
      if (local === true) return done("green", { basis: "gate" });
      const why = local === "rerun" ? "has no checks, and its unit gate was a rerun of the failed tests alone. Left open." : "has no checks and no passing local gate. Left open. Set unitTestCmd so a local gate can run.";
      return done("none", { line: `${RED} Pull request #${pr} ${why}` });
    }
    if (waiting.length > 0 || checks.some((c) => c.state === "pending")) return null;
    if (failing.length > 0 || checks.some((c) => c.state === "fail")) return done("red");
    return done("green", { basis: "checks" });
  }
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo"].includes(key)) return `unknown flag --${key}`;
  if (typeof args.repo !== "string" || args.repo === "") return "--repo <dir> is required";
  const given = Array.isArray(args._) ? args._ : [];
  if (given.length === 0) return "<pr> is required";
  if (given.length > 1) return `unexpected argument ${oneLine(given[1])}`;
  const text = String(given[0]);
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) return `${oneLine(text)} is not a pull request number: a positive integer without a leading zero`;
  return null;
}

function run(args, deps = {}) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const repo = args.repo;
  const pr = Number(args._[0]);
  // Read once, before any gh call: a profile that cannot be read throws the ConfigError that engine.js ends with exit 3, and never reaches a verdict.
  const set = readConfig(repo).preflightCmd;
  const defer = typeof set === "string" && set.trim() === DEFER_TO_CI;
  const gh = deps.gh ?? ((a, check, probe) => ghJson(repo, a, check, probe));
  try {
    let first;
    try {
      first = gh(["pr", "view", String(pr), "--json", "headRefName,headRefOid"], validView, `gh pr view ${pr} failed`);
    } catch (err) {
      if (err instanceof ProbeError) return { stop: err.message };
      throw err;
    }
    // The head name is text from GitHub and names a folder, so only a run branch name reaches runFolderOf.
    if (!RUN_BRANCH.test(first.headRefName)) return { stop: `the head branch of pull request #${pr} is not a run branch name` };
    const folder = runFolderOf(repo, first.headRefName);
    const where = path.relative(repo, folder).split(path.sep).join("/");
    const finish = readRunFile(repo, folder, "finish.json", isObject);
    if (finish === null) return { stop: `${where}/finish.json is missing, a link or not a JSON object` };
    const sha = finish.commit;
    if (typeof sha !== "string" || !SHA.test(sha)) return { stop: `${where}/finish.json has no commit that is 40 or 64 lowercase hex` };
    if (verifyRef(repo, sha) !== sha) return { stop: `commit ${sha} of finish.json is not a commit in the repo` };

    const gate = () => {
      const gates = readRunFile(repo, folder, "gates.json", (v) => isObject(v) && typeof v.tree === "string" && Array.isArray(v.gates) && v.gates.every((g) => isObject(g) && typeof g.status === "string"));
      if (gates === null) return false;
      if (gates.tree !== git(repo, ["rev-parse", "--verify", `${sha}^{tree}`]).trim()) return false;
      if (gates.gates.some((g) => g.name === "unit" && g.rerunOf !== undefined)) return "rerun";
      return gates.gates.some((g) => g.status === "pass") && !gates.gates.some((g) => g.status === "fail");
    };
    return watch({ pr, sha, gh, sleep: deps.sleep ?? sleep, now: deps.now ?? (() => performance.now()), gate, first, defer });
  } catch (err) {
    if (err instanceof ProbeError) return { stop: err.message };
    throw err;
  }
}

module.exports = { run, watch, sleep, INTERVAL_MS, NO_CHECK_MS, TIMEOUT_MS, MAX_POLLS };
