"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");

const { runGit, readProfile, denyText, gitEnv } = require("../../hooks/guard/profile.js");
const { readConfig } = require("../read-config.js");
const { hasWriteAccess } = require("../../contracts/outside.js");
const { flat, oneLine, isObject, stripBom } = require("../shared/text.js");
const { lstatOrNull, writeAtomic } = require("../shared/files.js");
const { folderName } = require("../shared/run-folder.js");

const API = "repos/{owner}/{repo}/";
// The preflightCmd value that leaves the decision to the pull request's own CI: gate.js skips the command, and ci.js leaves a pull request with no checks open.
const DEFER_TO_CI = "github-ci";
// The command a profile key holds, or null when it is unset: no string, a blank one or, for preflightCmd alone, DEFER_TO_CI.
function commandOf(config, key) {
  const set = config[key];
  if (typeof set !== "string" || set.trim() === "") return null;
  return key === "preflightCmd" && set.trim() === DEFER_TO_CI ? null : set;
}
const LOCK = "milestone-driver.lock";
// The restated issue numbers of the run folder that no `finish.js update --record` has answered yet.
const RESTATED = "restated.json";
// The numbers of the open issues of the run's milestone list as the latest brief read them. The issue-<n>.md files cannot say this, because brief never deletes one of an issue that has left the milestone.
const LISTED = "issues.json";
// `commits` is not listed here: gh pr list would ask GitHub for every commit of every pull request and pass its 500,000-node limit.
const PR_FIELDS = "number,headRefName,isCrossRepository,mergedAt,body";
// A repo with more merged pull requests than this stops the probe, because the list may be cut.
const PR_LIMIT = 10000;
const SAFE_NAME = /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/;
// The pulls/<n>/commits route returns at most 250 commits, so a count that reaches it may be a cut list.
const COMMITS_CAP = 250;
const CANARY_OK = "milestone-guard ok";
const CANARY_PUSH = ["push", "--dry-run", "origin", "HEAD:refs/heads/release/guard-canary"];
const CANARY_BRANCH = "release/guard-canary";
// The head of a merged pull request is text from GitHub, and the run branch name is printed for later commands to use.
const RUN_BRANCH = /^(?:milestone-[1-9]\d*|issue\/[1-9]\d*)(?:-[a-z0-9-]+)?$/;
const DECIDING = new Set(["needs decision", "needs design", "blocked"]);
const GATE_NAMES = ["unit", "preflight", "e2e", "destination"];
const GATE_STATUS = ["pass", "fail", "n/a", "deferred"];
// The command reads the selectors from a variable that a shell splits on spaces, and a selector that starts with `-` would be read as a flag.
const SELECTOR = /^[A-Za-z0-9_][A-Za-z0-9_./:@-]{0,199}$/;
// `decision` marks a fix that would break an acceptance criterion. It holds nothing: openMustFix counts only `open`, so the run pushes with the criterion met.
const FINDING_STATE = ["open", "fixed", "decision"];
// GitHub's login form: letters, digits and hyphens, with the `[bot]` ending of an app. Nothing else enters an API path.
const LOGIN = /^[A-Za-z0-9-]+(?:\[bot\])?$/;
const TRAILER = /^Issue: #([1-9]\d*)$/;

const BOOLEAN = ["start", "lock"];

class ProbeError extends Error {
  constructor(probe, detail) {
    super(`${probe}: ${oneLine(detail)}`);
    this.name = "ProbeError";
  }
}

const isCount = (v) => Number.isSafeInteger(v) && v > 0;
const lines = (text) => text.split(/\r?\n/);

// ---- git and gh

// git takes no optional lock, so reading state never rewrites the index.
function git(repo, args, probe = `git ${args[0]}`) {
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const r = runGit(repo, ["-C", repo, ...args]);
  if (r.error || r.status !== 0) {
    throw new ProbeError(probe, r.error ? r.error.message : lines(r.stderr)[0] || `exit ${r.status}`);
  }
  return r.stdout;
}

// The sha a ref names as a commit, or null when it names none; any other failure is a failed probe.
function verifyRef(repo, ref) {
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const r = runGit(repo, ["-C", repo, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (r.error || (r.status !== 0 && r.status !== 1)) {
    throw new ProbeError(`git rev-parse ${ref}`, r.error ? r.error.message : lines(r.stderr)[0] || `exit ${r.status}`);
  }
  return r.status === 0 ? r.stdout.trim() : null;
}

// The one place the plugin starts gh for the engine. Windows would otherwise run a gh.exe that the checkout holds, GH_REPO would point gh at a repo other than --repo, and the variables git calls drop would redirect the git that gh starts.
function startCommand(repo, command, args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const env = gitEnv({}, process.env);
  for (const key of Object.keys(env)) if (key.toUpperCase() === "GH_REPO") delete env[key];
  return childProcess.spawnSync(command, args, {
    cwd: repo,
    env,
    input: "",
    encoding: "utf8",
    maxBuffer: Infinity,
    windowsHide: true,
  });
}

function probeName(args) {
  if (args[0] === "api") return `gh api ${args[1].replace(API, "").split("?")[0]}`;
  return `gh ${args[0]} ${args[1]}`;
}

// gh output counts only on exit 0 and when it parses to the shape check accepts.
function ghJson(repo, args, check, probe = probeName(args)) {
  const r = startCommand(repo, "gh", args);
  if (r.error || r.status !== 0 || typeof r.stdout !== "string") {
    throw new ProbeError(probe, r.error ? r.error.message : lines(r.stderr || "")[0] || `exit ${r.status}`);
  }
  let value;
  try {
    value = JSON.parse(stripBom(r.stdout));
  } catch {
    throw new ProbeError(probe, "the output is not JSON");
  }
  if (!check(value)) throw new ProbeError(probe, "the output is not the expected shape");
  return value;
}

// --paginate --slurp prints one array holding each page.
function ghPages(repo, args, checkItem, probe) {
  const pages = ghJson(repo, args, (v) => Array.isArray(v) && v.every((p) => Array.isArray(p) && p.every(checkItem)), probe);
  return pages.flat();
}

// ---- target, run branch, pull requests

const isTally = (v) => Number.isSafeInteger(v) && v >= 0;
const validMilestone = (m) =>
  isObject(m) && Number.isSafeInteger(m.number) && typeof m.title === "string" && isTally(m.open_issues) && isTally(m.closed_issues);
const countOf = (m) => m.open_issues + m.closed_issues;
const validIssue = (i) =>
  isObject(i) &&
  isCount(i.number) &&
  (i.state === "open" || i.state === "closed") &&
  typeof i.title === "string" &&
  Array.isArray(i.labels) &&
  i.labels.every((l) => isObject(l) && typeof l.name === "string");

// target is {milestone: <number or exact title>} or {issue: <n>}.
function resolveTarget(repo, target) {
  if (target.issue !== undefined) {
    const text = String(target.issue);
    if (!/^[1-9]\d*$/.test(text)) throw new ProbeError("issue", `${oneLine(text)} is not an issue number`);
    const number = Number(text);
    const item = ghJson(repo, ["api", `${API}issues/${number}`], validIssue);
    if (item.pull_request !== undefined) throw new ProbeError(`gh api issues/${number}`, `#${number} is a pull request`);
    return { kind: "issue", number, title: item.title, item };
  }
  const key = String(target.milestone);
  const all = ghPages(repo, ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"], validMilestone);
  const found = /^\d+$/.test(key) ? all.filter((m) => m.number === Number(key)) : all.filter((m) => m.title === key);
  if (found.length !== 1) {
    const detail = found.length === 0 ? "no milestone is" : `${found.length} milestones are`;
    throw new ProbeError("gh api milestones", `${detail} named '${oneLine(key)}'`);
  }
  return { kind: "milestone", number: found[0].number, title: found[0].title, count: countOf(found[0]) };
}

// Every issue of the list, open and closed. The milestone's count holds its pull requests, so it is compared with the list before they are dropped: a list GitHub cut short would build only part of the milestone. A shorter list is read against the count once more, because an item can leave the milestone between the two reads; a longer one holds an item added after the count was read.
// `members` holds every number of the list, pull requests and parents too, because a `Depends on` that names one of them is an edge inside the milestone that the workflow cuts, never an issue outside it.
function loadListing(repo, t) {
  if (t.kind === "issue") return { issues: [t.item], members: new Set([t.item.number]) };
  const args = ["api", `${API}issues?milestone=${t.number}&state=all&per_page=100`, "--paginate", "--slurp"];
  const listed = ghPages(repo, args, (i) => isObject(i) && (i.pull_request !== undefined || validIssue(i)));
  const count = listed.length < t.count ? countOf(ghJson(repo, ["api", `${API}milestones/${t.number}`], validMilestone)) : t.count;
  if (listed.length < count)
    throw new ProbeError(probeName(args), `milestone #${t.number} counts ${count} issues and pull requests, but the list returned ${listed.length}`);
  const rows = listed.filter((i) => i.pull_request === undefined);
  // A parent is driven, never built.
  return { issues: rows.filter((i) => !i.labels.some((l) => l.name.toLowerCase() === "md-epic")), members: new Set(listed.map((i) => i.number)) };
}

const loadIssues = (repo, t) => loadListing(repo, t).issues;

const slugOf = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// A title with no letter or digit has an empty slug, and the name then ends at the number.
function baseName(t) {
  const slug = slugOf(t.title);
  const stem = t.kind === "milestone" ? `milestone-${t.number}` : `issue/${t.number}`;
  return slug === "" ? stem : `${stem}-${slug}`;
}

const runFolderOf = (repo, branch) => path.join(repo, ".milestone-config", ".runtime", "driver", folderName(branch));

function headMatcher(t, list) {
  if (t.kind === "issue") {
    const own = new RegExp(`^issue/${t.number}(?:-.*)?$`);
    return (head) => own.test(head);
  }
  const own = new RegExp(`^milestone-${t.number}(?:-.*)?$`);
  const members = new Set(list);
  return (head) => {
    if (own.test(head)) return true;
    const m = /^issue\/([1-9]\d*)(?:-.*)?$/.exec(head);
    return m !== null && members.has(Number(m[1]));
  };
}

function trailerIssues(text) {
  const found = new Set();
  for (const line of lines(text)) {
    const m = TRAILER.exec(line);
    if (m !== null) found.add(Number(m[1]));
  }
  return found;
}

// The issue numbers the trailers of all the messages name.
function issuesOf(messages) {
  const found = new Set();
  for (const message of messages) for (const n of trailerIssues(message)) found.add(n);
  return found;
}

const validPr = (p) =>
  isObject(p) &&
  Number.isSafeInteger(p.number) &&
  typeof p.headRefName === "string" &&
  typeof p.isCrossRepository === "boolean" &&
  typeof p.mergedAt === "string" &&
  (p.body === null || typeof p.body === "string");

// The commit messages of one pull request. A call that fails, has another shape or reaches the route's cap is a failed probe.
function commitMessages(repo, number) {
  const probe = `gh api pulls/${number}/commits`;
  const args = ["api", `${API}pulls/${number}/commits?per_page=100`, "--paginate", "--slurp"];
  const items = ghPages(repo, args, (c) => isObject(c) && isObject(c.commit) && typeof c.commit.message === "string", probe);
  if (items.length >= COMMITS_CAP) throw new ProbeError(probe, `#${number} returned ${items.length} commits, the route's limit, so the list may be cut`);
  return items.map((c) => c.commit.message);
}

// The counted merged pull requests, newest first: not from a fork, a head of this target, each with the issues its body and commits name. A caller that needs only the heads passes withIssues false and no commits are read.
function mergedPullRequests(repo, config, t, list = [], withIssues = true) {
  const probe = "gh pr list";
  const args = ["pr", "list", "--state", "merged", "--base", config.integrationBranch, "--limit", String(PR_LIMIT), "--json", PR_FIELDS];
  const rows = ghJson(repo, args, (v) => Array.isArray(v) && v.every(validPr), probe);
  if (rows.length >= PR_LIMIT) throw new ProbeError(probe, `${rows.length} merged pull requests came back, so the list may be cut`);
  const matches = headMatcher(t, list);
  const counted = [];
  for (const row of rows) {
    if (row.isCrossRepository || !matches(row.headRefName)) continue;
    const mergedAt = Date.parse(row.mergedAt);
    if (Number.isNaN(mergedAt)) throw new ProbeError(probe, `mergedAt of #${row.number} is not a date`);
    const issues = trailerIssues(row.body ?? "");
    if (withIssues) for (const message of commitMessages(repo, row.number)) for (const n of trailerIssues(message)) issues.add(n);
    counted.push({ number: row.number, head: row.headRefName, mergedAt, issues });
  }
  return counted.sort((a, b) => b.mergedAt - a.mergedAt || b.number - a.number);
}

// The first of the base name, -2, -3 and so on that no counted merged pull request has as its head.
function chooseRunBranch(t, counted) {
  const base = baseName(t);
  const taken = new Set(counted.map((p) => p.head));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(name)) return name;
  }
}

function runBranchName(repo, config, target, t = resolveTarget(repo, target)) {
  return chooseRunBranch(t, mergedPullRequests(repo, config, t, [], false));
}

function hasOpenPullRequest(repo, config, branch) {
  const args = ["pr", "list", "--state", "open", "--base", config.integrationBranch, "--head", branch, "--limit", String(PR_LIMIT), "--json", "number,headRefName,isCrossRepository"];
  const rows = ghJson(repo, args, (v) => Array.isArray(v) && v.every((p) => isObject(p) && typeof p.headRefName === "string" && typeof p.isCrossRepository === "boolean"), "gh pr list");
  return rows.some((p) => p.headRefName === branch && !p.isCrossRepository);
}

function reopenedAfter(repo, n, since) {
  const probe = `gh api issues/${n}/events`;
  const events = ghPages(repo, ["api", `${API}issues/${n}/events?per_page=100`, "--paginate", "--slurp"], (e) => isObject(e) && typeof e.event === "string", probe);
  for (const e of events) {
    if (e.event !== "reopened") continue;
    const at = Date.parse(e.created_at);
    if (Number.isNaN(at)) throw new ProbeError(probe, "a reopened event has a date that does not parse");
    if (at > since) return true;
  }
  return false;
}

// ---- run branch refs, trailers, files

// The local branch, else the remote-tracking one, as a full ref; null when neither exists.
function branchRef(repo, name) {
  for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) if (verifyRef(repo, ref) !== null) return ref;
  return null;
}

// The commit messages of origin/<integrationBranch>..<ref>, newest first. Every range starts at origin so a squash commit's trailers of an earlier run are out. log.showSignature is off because a signature check would start gpg and print into the messages.
function readRunLog(repo, config, ref) {
  if (ref === null) return [];
  const range = `refs/remotes/origin/${config.integrationBranch}..${ref}`;
  const out = git(repo, ["-c", "log.showSignature=false", "log", "-z", "--format=%B", range, "--"], "git log");
  const messages = out.split("\0");
  if (messages[messages.length - 1] === "") messages.pop();
  return messages;
}

// The Conflict: line the implementer writes in a fix commit body when a review finding's only fix would break an acceptance criterion. Trailing white space is allowed, because an editor or a wrapped paste leaves it and the finding would stay a decision with no line.
const CONFLICT = /^Conflict: (\S+) \(#([1-9]\d*) "(.*)"\)\s*$/;

// messages come newest first, so the first match of an id is the newest. The criterion is agent text, so it is cut to one line.
function conflictsOf(messages) {
  const found = new Map();
  for (const message of messages) {
    for (const line of message.split(/\r?\n/)) {
      const m = CONFLICT.exec(line);
      if (m !== null && !found.has(m[1])) found.set(m[1], { n: Number(m[2]), criterion: flat(m[3]) });
    }
  }
  return found;
}

function fixCount(messages) {
  let count = 0;
  for (const message of messages) {
    const subject = lines(message)[0];
    if (/^Milestone-End-Halt: 1(?:\s|$)/.test(subject)) break;
    if (subject.startsWith("Milestone-End-Fix:")) count++;
  }
  return count;
}

const validGates = (v) =>
  isObject(v) &&
  typeof v.tree === "string" &&
  Array.isArray(v.gates) &&
  v.gates.every((g) => isObject(g) && GATE_NAMES.includes(g.name) && GATE_STATUS.includes(g.status));
// The runs of destinations.json, as destination.js writes them. One entry that is not of this shape makes the whole file untrusted, for the script that writes it and for the gate that reads it.
const validDestinationRun = (r) =>
  isObject(r) &&
  Number.isSafeInteger(r.issue) &&
  typeof r.destination === "string" &&
  typeof r.phase === "string" &&
  Array.isArray(r.tests) &&
  r.tests.length > 0 &&
  r.tests.every((t) => typeof t === "string" && SELECTOR.test(t)) &&
  typeof r.status === "string" &&
  (r.exitCode === null || Number.isSafeInteger(r.exitCode)) &&
  typeof r.log === "string" &&
  (r.rerun === undefined || r.rerun === true);
const validDestinationRuns = (v) => isObject(v) && Array.isArray(v.runs) && v.runs.every(validDestinationRun);
// A diagnosis can list a temporary test that it deletes, so its runs are bounded and looked up apart from the others.
const isDiagnose = (phase) => phase.startsWith("diagnose-");
// How many entries destinations.json held when the newest start took the run lock. destination.js leaves them out of its bounds, or an issue that spent its runs would stay bound in every later run of the branch. A file of its own, because the entries keep their shape.
const EARLIER_RUNS = "destinations-start.json";
const validFinish = (v) =>
  isObject(v) &&
  typeof v.commit === "string" &&
  typeof v.tree === "string" &&
  Array.isArray(v.findings) &&
  v.findings.every((f) => isObject(f) && typeof f.mustFix === "boolean" && FINDING_STATE.includes(f.state));

// Device and inode name a file whatever its spelling; a part that is missing has no id.
function idOf(p) {
  try {
    const st = fs.lstatSync(p, { bigint: true });
    return `${st.dev}:${st.ino}`;
  } catch {
    return null;
  }
}

// True when git lists an entry that is, or may be, .milestone-config/.runtime or a file under it, or when the list cannot be read. The whole list is read and compared in lower case, because a file system that folds case reads a file committed as .Runtime/... as the run's own, and a gitlink is an entry of the list too. A name folded beyond ASCII case is caught by the same file's device and inode (the pattern of contracts/runtime-dir.js assertNothingTracked).
function runtimeTracked(repo) {
  const listed = runGit(repo, ["-C", repo, "ls-files", "-z"]);
  if (listed.error || listed.status !== 0) return true;
  const config = idOf(path.join(repo, ".milestone-config"));
  const runtime = idOf(path.join(repo, ".milestone-config", ".runtime"));
  const seen = new Map();
  const same = (key, rel, id) => {
    if (!seen.has(key)) seen.set(key, id !== null && idOf(path.join(repo, ...rel)) === id);
    return seen.get(key);
  };
  for (const entry of listed.stdout.split("\0")) {
    if (entry === "") continue;
    const lower = entry.toLowerCase();
    if (lower === ".milestone-config" || lower === ".milestone-config/.runtime" || lower.startsWith(".milestone-config/.runtime/")) return true;
    const [first, second] = entry.split("/");
    if (same(first, [first], config) && (second === undefined || same(`${first}/${second}`, [first, second], runtime))) return true;
  }
  return false;
}

// True where no part of the path below repo is a link and git tracks nothing in the run folder: a committed gates.json would pass for the run's own evidence.
function runFolderTrusted(repo, folder) {
  const rel = path.relative(repo, folder);
  let at = repo;
  for (const part of rel.split(path.sep)) {
    at = path.join(at, part);
    const st = lstatOrNull(at);
    if (st === null || st.isSymbolicLink() || !st.isDirectory()) return false;
    // A file system that folds case finds a folder under a spelling it does not have on disk.
    let real;
    try {
      real = fs.realpathSync.native(at);
    } catch {
      return false;
    }
    if (path.basename(real) !== part) return false;
  }
  return !runtimeTracked(repo);
}

// A file counts only when it is a regular file of a trusted run folder. Anything else is absent.
function readRunFile(repo, folder, name, valid = () => true) {
  return runFolderTrusted(repo, folder) ? readTrusted(folder, name, valid) : null;
}

function readTrusted(folder, name, valid) {
  const file = path.join(folder, name);
  const st = lstatOrNull(file);
  if (st === null || !st.isFile()) return null;
  try {
    const value = JSON.parse(stripBom(fs.readFileSync(file, "utf8")));
    return valid(value) ? value : null;
  } catch {
    return null;
  }
}

function readRunFiles(repo, folder) {
  if (!runFolderTrusted(repo, folder)) return null;
  const gates = readTrusted(folder, "gates.json", validGates);
  const finish = readTrusted(folder, "finish.json", validFinish);
  return gates === null || finish === null ? null : { gates, finish };
}

// The findings that must be fixed and are not yet.
const openMustFix = (findings) => findings.filter((f) => f.mustFix && f.state === "open");

// Both files match the tree of the run branch and nothing in them is open.
function filesSettle(repo, folder, ref) {
  if (ref === null) return false;
  const files = readRunFiles(repo, folder);
  if (files === null) return false;
  const tree = git(repo, ["rev-parse", "--verify", `${ref}^{tree}`]).trim();
  if (files.gates.tree !== tree || files.finish.tree !== tree) return false;
  const failed = files.gates.gates.some((g) => g.status === "fail");
  return !failed && openMustFix(files.finish.findings).length === 0;
}

// ---- parked and failed

function openers() {
  const file = path.join(__dirname, "..", "..", "contracts", "comments.json");
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")).openers;
  return { all: Object.values(parsed), parked: parsed.parked, blocked: parsed.blocked, handChecks: parsed.handChecks };
}

function parkedAndFailed(repo, open) {
  const suite = openers();
  const access = new Map();
  const canWrite = (login) => {
    if (!LOGIN.test(login)) return false;
    if (!access.has(login)) {
      try {
        const got = ghJson(repo, ["api", `${API}collaborators/${login}/permission`], (v) => isObject(v) && typeof v.permission === "string");
        access.set(login, hasWriteAccess(got.permission));
      } catch (err) {
        // GitHub answers 404 for an account that is no collaborator, such as a bot; any other failure is not an answer.
        if (!(err instanceof ProbeError) || !/HTTP 404/.test(err.message)) throw err;
        access.set(login, false);
      }
    }
    return access.get(login);
  };
  const parked = [];
  const failed = [];
  for (const issue of open) {
    if (!issue.labels.some((l) => DECIDING.has(l.name.toLowerCase()))) continue;
    const args = ["api", `${API}issues/${issue.number}/comments?per_page=100`, "--paginate", "--slurp"];
    const comments = ghPages(repo, args, isObject);
    let newest = null;
    for (const c of comments) {
      const body = typeof c.body === "string" ? c.body.trimStart() : "";
      const opener = suite.all.find((o) => body.startsWith(o));
      const login = isObject(c.user) && typeof c.user.login === "string" ? c.user.login : null;
      // A Hand checks comment gates nothing, so it never hides the Parked or Blocked comment before it.
      if (opener === undefined || opener === suite.handChecks || login === null || !canWrite(login)) continue;
      const at = Date.parse(c.created_at);
      if (Number.isNaN(at)) throw new ProbeError(`gh api issues/${issue.number}/comments`, "a suite comment has a date that does not parse");
      if (newest === null || at >= newest.at) newest = { at, opener };
    }
    if (newest !== null && newest.opener === suite.parked) parked.push(issue.number);
    if (newest !== null && newest.opener === suite.blocked) failed.push(issue.number);
  }
  const byNumber = (a, b) => a - b;
  return { parked: parked.sort(byNumber), failed: failed.sort(byNumber) };
}

// ---- unfolded work

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// The fields of each linked worktree. The first block of the list is the main checkout, which is never listed.
function worktreeBlocks(repo) {
  const blocks = [];
  let block = [];
  for (const field of git(repo, ["worktree", "list", "--porcelain", "-z"], "git worktree list").split("\0")) {
    if (field === "") {
      if (block.length > 0) blocks.push(block);
      block = [];
    } else block.push(field);
  }
  if (block.length > 0) blocks.push(block);
  return blocks.slice(1);
}

// %gd prints a date instead of the index when log.date is set, so a stash is named by its place in the list.
function listStashes(repo) {
  return lines(git(repo, ["-c", "log.showSignature=false", "stash", "list", "--format=%H"], "git stash list"))
    .filter((sha) => sha !== "")
    .map((sha, index) => ({ name: `stash@{${index}}`, sha }));
}

function listSavedRefs(repo) {
  const found = [];
  for (const line of lines(git(repo, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/milestone-saved/"], "git for-each-ref"))) {
    const at = line.indexOf(" ");
    if (at > 0) found.push({ name: line.slice(at + 1), sha: line.slice(0, at) });
  }
  return found;
}

// With no run branch the tip is origin/<integrationBranch>, so everything with a commit that is not on it counts as unfolded.
function unfoldedWork(repo, config, ref) {
  const tip = ref ?? `refs/remotes/origin/${config.integrationBranch}`;
  const onTip = (sha) => {
    const r = runGit(repo, ["-C", repo, "merge-base", "--is-ancestor", sha, tip]);
    if (r.error || (r.status !== 0 && r.status !== 1)) {
      throw new ProbeError("git merge-base", r.error ? r.error.message : lines(r.stderr)[0] || `exit ${r.status}`);
    }
    return r.status === 0;
  };
  const stashes = listStashes(repo);
  const savedRefs = listSavedRefs(repo).filter((ref) => !onTip(ref.sha));

  const worktrees = [];
  for (const fields of worktreeBlocks(repo)) {
    const own = fields.find((f) => f.startsWith("worktree "));
    const head = (fields.find((f) => f.startsWith("HEAD ")) ?? "HEAD ").slice(5);
    if (own === undefined) continue;
    const dir = own.slice(9);
    const prunable = fields.some((f) => f === "prunable" || f.startsWith("prunable "));
    // A worktree whose folder is gone has no status to read; it is judged by its commit alone.
    let changed = false;
    if (!prunable) {
      const status = runGit(dir, ["status", "--porcelain", "--untracked-files=normal"]);
      if (status.error || status.status !== 0) throw new ProbeError("git status", `cannot read the worktree ${oneLine(dir)}`);
      changed = status.stdout !== "";
    }
    const unborn = /^0+$/.test(head);
    if (changed || (!unborn && !onTip(head))) worktrees.push({ name: dir, sha: head });
  }
  return { worktrees: worktrees.sort(byName), stashes, savedRefs: savedRefs.sort(byName) };
}

// ---- canaries and permission rules

// On Windows gh is started through sh, which the guard's shim needs to be found as a script.
function canaryCommand(platform = process.platform) {
  if (platform === "win32") return { command: "sh", args: ["-c", "exec gh --milestone-guard"] };
  return { command: "gh", args: ["--milestone-guard"] };
}

// null when both guards refuse as recorded, else the one stop line.
function runCanaries(repo, platform = process.platform) {
  const detail = (r) => oneLine(r.error ? r.error.message : lines(r.stderr || "")[0] || `exit ${r.status}`);
  const { command, args } = canaryCommand(platform);
  const gh = startCommand(repo, command, args);
  if (gh.error || gh.status !== 0 || typeof gh.stdout !== "string" || gh.stdout.replace(/\r?\n$/, "") !== CANARY_OK) {
    return `canary failed: gh --milestone-guard did not exit 0 and print ${CANARY_OK} (${detail(gh)})`;
  }
  // The guard prints this line itself when it refuses the push, so only a whole stderr line equal to it proves the guard answered: a remote or another hook can print the prefix.
  let expected;
  try {
    const profile = readProfile(repo);
    if (profile === null) return `canary failed: git ${CANARY_PUSH.join(" ")} has no profile to build the guard's deny text from`;
    expected = denyText("push", CANARY_BRANCH, profile).trim();
  } catch (err) {
    return `canary failed: git ${CANARY_PUSH.join(" ")} has no deny text to compare (${oneLine(err && err.message)})`;
  }
  // A credential prompt would hold an unattended run.
  const had = Object.hasOwn(process.env, "GIT_TERMINAL_PROMPT");
  const saved = process.env.GIT_TERMINAL_PROMPT;
  process.env.GIT_TERMINAL_PROMPT = "0";
  let push;
  try {
    push = runGit(repo, ["-C", repo, ...CANARY_PUSH]);
  } finally {
    if (had) process.env.GIT_TERMINAL_PROMPT = saved;
    else delete process.env.GIT_TERMINAL_PROMPT;
  }
  const refused = !push.error && typeof push.status === "number" && push.status !== 0 && typeof push.stderr === "string" && lines(push.stderr).some((line) => line.trim() === expected);
  if (refused) return null;
  return `canary failed: git ${CANARY_PUSH.join(" ")} was not refused with the guard's deny text (${detail(push)})`;
}

function readSettings(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new ProbeError("settings", `${file} cannot be read (${err.code || "error"})`);
  }
  try {
    const value = JSON.parse(stripBom(text));
    if (isObject(value)) return value;
  } catch {
    // Reported below with the other case.
  }
  throw new ProbeError("settings", `${file} is not a JSON object`);
}

// The first rule of permission-rules.json that no settings file holds, as the stop line; null when all are held or the profile declined.
function checkPermissionRules(repo, config) {
  if (config.permissionRules === "declined") return null;
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "contracts", "permission-rules.json"), "utf8"));
  const files = [
    path.join(repo, ".claude", "settings.json"),
    path.join(repo, ".claude", "settings.local.json"),
    path.join(os.homedir(), ".claude", "settings.json"),
  ];
  const docs = files.map(readSettings).filter((d) => d !== null);
  for (const kind of ["allow", "deny"]) {
    for (const rule of rules[kind]) {
      const held = docs.some((d) => isObject(d.permissions) && Array.isArray(d.permissions[kind]) && d.permissions[kind].includes(rule));
      if (!held) {
        return `permission rule ${oneLine(rule)} is in none of the project, local and user settings files, so run /milestone-bootstrapper:plan to add it`;
      }
    }
  }
  return null;
}

// ---- the run lock

function lockPath(repo) {
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).replace(/\r?\n$/, "");
  return path.join(common, LOCK);
}

// {pid, branch}, or null when no lock file exists. A file that cannot be read, is not that shape or holds a pid that is not a positive safe integer proves no dead process, so it throws a ProbeError naming the file.
function readLock(repo) {
  const file = lockPath(repo);
  const bad = (why) => new ProbeError("run lock", `${file} ${why}`);
  const st = lstatOrNull(file);
  if (st === null) return null;
  if (!st.isFile()) throw bad("is not a regular file");
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw bad("cannot be read as JSON");
  }
  if (!isObject(value) || !isCount(value.pid) || typeof value.branch !== "string") {
    throw bad("is not {pid, branch} with a positive integer pid");
  }
  return { pid: value.pid, branch: value.branch };
}

// EPERM is a live process of another user.
function isLive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== "ESRCH";
  }
}

// CLAUDE_PID is a positive safe integer in plain digits, else this session has no id.
function ownPid() {
  const text = process.env.CLAUDE_PID;
  if (typeof text !== "string" || !/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) return null;
  return Number(text);
}

function sessionPid() {
  const pid = ownPid();
  if (pid === null) throw new ProbeError("run lock", "CLAUDE_PID is not set to a positive integer");
  return pid;
}

// The exclusive file that the session replacing a lock holds beside it.
const guardOf = (file) => `${file}.replace`;
const lockGuardPath = (repo) => guardOf(lockPath(repo));

// Created exclusively, so two sessions cannot both take it. An existing lock is replaced only when its process is dead or this session's, and only by the session that holds the exclusive file beside it: two sessions that both read the same dead lock would otherwise each replace it and both believe they hold it. The lock is read again under that file, so one that changed is judged as a fresh read. The file is removed in a finally, and one that already exists is left for its owner or the user.
function takeLock(repo, branch) {
  const pid = sessionPid();
  const file = lockPath(repo);
  const guard = guardOf(file);
  const body = `${JSON.stringify({ pid, branch })}\n`;
  const held = (other) => new ProbeError("run lock", `${file} is held by process ${other.pid} on branch ${oneLine(other.branch)}`);
  const create = () => {
    try {
      fs.writeFileSync(file, body, { flag: "wx" });
      return true;
    } catch (err) {
      if (err.code === "EEXIST") return false;
      throw new ProbeError("run lock", `${file} cannot be created (${err.code || "error"})`);
    }
  };
  if (create()) return;
  try {
    fs.writeFileSync(guard, `${process.pid}\n`, { flag: "wx" });
  } catch (err) {
    if (err.code === "EEXIST") throw new ProbeError("run lock", `${guard} exists, so another session is replacing the lock; remove it if none is`);
    throw new ProbeError("run lock", `${guard} cannot be created (${err.code || "error"})`);
  }
  try {
    const other = readLock(repo);
    if (other === null) {
      if (!create()) throw new ProbeError("run lock", `${file} was taken by another session`);
      return;
    }
    if (other.pid !== pid && isLive(other.pid)) throw held(other);
    const beside = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(beside, body, { flag: "wx" });
      fs.renameSync(beside, file);
    } catch (err) {
      fs.rmSync(beside, { force: true });
      throw new ProbeError("run lock", `${file} cannot be replaced (${err.code || "error"})`);
    }
    const now = readLock(repo);
    if (now === null || now.pid !== pid || now.branch !== branch) {
      throw new ProbeError("run lock", `${file} was taken by another session`);
    }
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

// ---- state

function usageProblem(args) {
  const known = new Set(["_", "repo", "milestone", "issue", "start", "lock"]);
  for (const key of Object.keys(args)) if (!known.has(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  const given = ["milestone", "issue"].filter((k) => args[k] !== undefined);
  if (given.length !== 1) return "state takes exactly one of --milestone <number or exact title> or --issue <n>";
  if (given[0] === "milestone" && (typeof args.milestone !== "string" || args.milestone === "")) return "--milestone needs a number or an exact title";
  if (given[0] === "issue" && !/^[1-9]\d*$/.test(String(args.issue))) return "--issue needs an issue number";
  if (args.lock === true && args.start !== true) return "--lock needs --start";
  return null;
}

function compute(repo, config, args) {
  const integration = config.integrationBranch;
  if (verifyRef(repo, `refs/remotes/origin/${integration}`) === null) {
    throw new ProbeError(`git rev-parse origin/${integration}`, "the ref is missing, so fetch first");
  }
  const t = resolveTarget(repo, args.issue !== undefined ? { issue: args.issue } : { milestone: args.milestone });
  const all = loadIssues(repo, t);
  const open = all.filter((i) => i.state === "open");
  const counted = mergedPullRequests(repo, config, t, all.map((i) => i.number));
  const name = chooseRunBranch(t, counted);
  const ref = branchRef(repo, name);
  const log = readRunLog(repo, config, ref);
  const trailers = issuesOf(log);

  const newestPr = new Map();
  for (const p of counted) for (const n of p.issues) if (!newestPr.has(n)) newestPr.set(n, p);
  const shipped = [];
  for (const issue of open) {
    const p = newestPr.get(issue.number);
    if (p !== undefined && !reopenedAfter(repo, issue.number, p.mergedAt)) shipped.push(p);
  }
  shipped.sort((a, b) => b.mergedAt - a.mergedAt || b.number - a.number);

  const status = parkedAndFailed(repo, open);
  const openPr = hasOpenPullRequest(repo, config, name);

  let step;
  let printed = name;
  let from = null;
  if (shipped.length > 0) {
    step = 15;
    printed = shipped[0].head;
    from = shipped[0].number;
  } else if (openPr || filesSettle(repo, runFolderOf(repo, name), ref)) {
    step = 10;
  } else if (open.some((i) => !trailers.has(i.number))) {
    step = 2;
  } else if (trailers.size > 0) {
    step = 8;
  } else {
    step = 15;
    if (counted.length > 0) {
      printed = counted[0].head;
      from = counted[0].number;
    }
  }
  if (from !== null && !RUN_BRANCH.test(printed)) throw new ProbeError("run branch", `the head of #${from} is not a run branch name`);

  const printedRef = printed === name ? ref : branchRef(repo, printed);
  const printedLog = printed === name ? log : readRunLog(repo, config, printedRef);
  return {
    branch: printed,
    result: {
      step,
      runBranch: printed,
      runFolder: runFolderOf(repo, printed),
      parked: status.parked,
      failed: status.failed,
      fixCount: fixCount(printedLog),
      unfolded: unfoldedWork(repo, config, printedRef),
      number: t.kind === "milestone" ? t.number : null,
    },
  };
}

// A linked worktree has a git dir of its own below the common one. Switching to the integration branch there would fail, or leave the main checkout where it was.
function linkedWorktreeStop(repo, command) {
  const realOrSame = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return p;
    }
  };
  const own = git(repo, ["rev-parse", "--path-format=absolute", "--absolute-git-dir"]).replace(/\r?\n$/, "");
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).replace(/\r?\n$/, "");
  return realOrSame(own) !== realOrSame(common) ? `--repo is a linked worktree, so run ${command} in the main checkout` : null;
}

// What a run that starts must settle before it builds anything, so it does not build everything and then stop.
function startProblem(repo, config) {
  const linked = linkedWorktreeStop(repo, "state");
  if (linked !== null) return linked;
  const integration = config.integrationBranch;
  const safe = typeof integration === "string" && SAFE_NAME.test(integration) && runGit(repo, ["-C", repo, "check-ref-format", `refs/remotes/origin/${integration}`]).status === 0;
  return safe ? null : "integrationBranch is not a safe branch name";
}

class RunFolderError extends ProbeError {
  constructor(message) {
    super("run folder", message);
  }
}

// A branch with no run folder yet has no earlier runs, and the start makes no folder.
function recordEarlierRuns(repo, folder) {
  if (!runFolderTrusted(repo, folder)) return;
  const kept = readTrusted(folder, "destinations.json", validDestinationRuns);
  writeAtomic(path.join(folder, EARLIER_RUNS), `${JSON.stringify({ earlier: kept === null ? 0 : kept.runs.length })}\n`, RunFolderError);
}

// Order: profile, the start checks (a linked worktree, an unsafe integrationBranch), probes, the two canaries, the permission-rule check, the lock, then the record of the earlier device runs, so a session that does not get the lock resets no count. The first failure stops the call.
function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const repo = args.repo;
  const config = readConfig(repo);
  try {
    if (args.start === true) {
      const early = startProblem(repo, config);
      if (early !== null) return { stop: early };
    }
    const { branch, result } = compute(repo, config, args);
    if (args.start === true) {
      const canary = runCanaries(repo);
      if (canary !== null) return { stop: canary };
      const rule = checkPermissionRules(repo, config);
      if (rule !== null) return { stop: rule };
      if (args.lock === true) {
        takeLock(repo, branch);
        recordEarlierRuns(repo, result.runFolder);
      }
    }
    return result;
  } catch (err) {
    if (err instanceof ProbeError) return { stop: err.message };
    throw err;
  }
}

module.exports = {
  BOOLEAN,
  API,
  LOGIN,
  DEFER_TO_CI,
  commandOf,
  GATE_NAMES,
  GATE_STATUS,
  SELECTOR,
  validDestinationRuns,
  isDiagnose,
  EARLIER_RUNS,
  validFinish,
  FINDING_STATE,
  ProbeError,
  run,
  runBranchName,
  runCanaries,
  canaryCommand,
  readLock,
  lockPath,
  takeLock,
  lockGuardPath,
  ownPid,
  filesSettle,
  openMustFix,
  checkPermissionRules,
  git,
  verifyRef,
  branchRef,
  ghJson,
  ghPages,
  resolveTarget,
  loadIssues,
  loadListing,
  mergedPullRequests,
  hasOpenPullRequest,
  trailerIssues,
  issuesOf,
  readRunLog,
  conflictsOf,
  RESTATED,
  LISTED,
  runFolderOf,
  RUN_BRANCH,
  PR_LIMIT,
  SAFE_NAME,
  linkedWorktreeStop,
  commitMessages,
  readRunFile,
  byName,
  worktreeBlocks,
  listStashes,
  listSavedRefs,
};
