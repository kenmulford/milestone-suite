"use strict";

// engine.js ship --run <branch>: what follows the last gate, up to the merge.
// It runs `ready`, reads the open pull request of the run branch and its title, waits for `ci` and saves the final board, and prints one line whose `next` (`push`, `fix`, `step9`, `merge` or `stop`) names the main session's move. It pushes nothing and writes no pull request, because the user's hooks and the permission check judge those commands and do not see one inside a script.

const { readConfig } = require("../read-config.js");
const { oneLine, isObject } = require("../shared/text.js");
const { ready } = require("./ready.js");
const ci = require("./ci.js");
const progress = require("./progress.js");
const { ghJson, resolveTarget, readRunFile, runFolderOf, RUN_BRANCH, PR_LIMIT } = require("./state.js");

const validPr = (p) => isObject(p) && Number.isSafeInteger(p.number) && typeof p.isCrossRepository === "boolean" && typeof p.headRefOid === "string" && typeof p.title === "string";

const stopped = (why, extra) => ({ next: "stop", stop: oneLine(why), ...extra });

// A fork can hold a branch of the run branch's name, so its pull request is not the run's.
function openPulls(repo, config, branch) {
  const args = ["pr", "list", "--state", "open", "--head", branch, "--base", config.integrationBranch, "--limit", String(PR_LIMIT), "--json", "number,isCrossRepository,headRefOid,title"];
  return ghJson(repo, args, (v) => Array.isArray(v) && v.every(validPr)).filter((p) => !p.isCrossRepository);
}

// The squash merge writes the pull request title as the commit subject, and `ready` can set a version past the one the milestone title names, so its record comes first.
function wantedTitle(repo, branch) {
  const record = readRunFile(repo, runFolderOf(repo, branch), "version.json", (v) => isObject(v) && typeof v.title === "string");
  if (record !== null) return record.title;
  const [, kind, number] = /^(milestone-|issue\/)(\d+)/.exec(branch);
  return resolveTarget(repo, kind === "issue/" ? { issue: number } : { milestone: number }).title;
}

// The merge deletes the run branch, so the board is saved before it. A summary gates nothing, so no failure here holds the merge back.
function saveBoard(repo, branch) {
  try {
    const result = progress.run({ repo, run: branch, final: true });
    const why = result.stop ?? result.error;
    return why === undefined ? {} : { summary: oneLine(why) };
  } catch (err) {
    return { summary: oneLine(err?.message ?? err) };
  }
}

function ship(repo, branch, config, deps) {
  const checked = ready({ repo, branch, spawn: deps.spawn, canaries: deps.canaries });
  if (checked.action !== undefined) {
    const { action, ...rest } = checked;
    return { next: action, ...rest };
  }
  const sha = checked.commit;

  const open = openPulls(repo, config, branch);
  if (open.length > 1) return stopped(`Run branch ${branch} has more than one open pull request: ${open.map((p) => p.number).join(", ")}`);
  const wanted = wantedTitle(repo, branch);
  if (open.length === 0) return { next: "push", sha, pr: null, title: wanted };

  const [{ number: pr, headRefOid, title }] = open;
  const titled = title.trim() === wanted.trim();
  // `ci` answers `moved` for a head other than the commit of `ready`, so that commit is pushed before any wait.
  if (headRefOid !== sha || !titled) return { next: "push", sha, pr, title: titled ? null : wanted };

  const verdict = ci.run({ _: [String(pr)], repo }, { sleep: deps.sleep, now: deps.now });
  if (verdict.stop !== undefined) return stopped(verdict.stop);
  if (verdict.result === "green") return { next: "merge", sha, pr, ...saveBoard(repo, branch) };
  if (verdict.result === "red") {
    const checks = verdict.checks.filter((c) => c.state === "fail").map((c) => c.name);
    return { next: "fix", stop: oneLine(`Checks failed on pull request ${pr}: ${checks.join(", ")}`), sha, pr, checks };
  }
  const line = verdict.result === "timeout" ? `Checks of pull request #${pr} did not finish, so nothing was merged or labeled. The next run continues there.` : verdict.line;
  return stopped(`ci answered ${verdict.result} for pull request #${pr}`, { line });
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  if (typeof args.run !== "string" || args.run === "") return "--run <branch> is required";
  if (!RUN_BRANCH.test(args.run)) return "--run must be a run branch: milestone-<number>[-slug] or issue/<number>[-slug]";
  return null;
}

function run(args, deps = {}) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  // `ready` reads the profile only after its tree checks, so it is read here: a profile that cannot be read always ends with exit 3.
  const config = readConfig(args.repo);
  try {
    return ship(args.repo, args.run, config, deps);
  } catch (err) {
    // engine.js prints a thrown error with no `next`, which the caller branches on.
    return stopped(err?.message ?? err);
  }
}

module.exports = { run };
