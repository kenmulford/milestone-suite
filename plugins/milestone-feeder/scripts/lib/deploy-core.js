"use strict";

// Everything `deploy.js`, `deploy-roadmap.js`, `deploy-reconcile.js`, `deploy-adopt.js` and `deploy-read-milestone.js` share lives here, so the modules deploy.js requires never require deploy.js back.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { hasWriteAccess, isOutside } = require("../../contracts/outside.js");
const { readConfig } = require("../config.js");
const { fenceMask, cutSection } = require("./markdown.js");
const { parsePlan, PlanFileError } = require("../plan-file.js");
const { spawnTool } = require("./spawn.js");
const {
  stripBom,
  normBody: norm,
  oneLine,
  foldPath: fold,
  isObject,
  isRepoName,
  CONTROL,
  readText,
  contract,
  writeAtomic,
} = require("./text.js");

const USAGE =
  "usage: deploy.js deploy <plan file | roadmap manifest> [--adopt-milestone <number>] | deploy.js adopt <plan file | roadmap manifest> | deploy.js pending | deploy.js backlink <plan file> [--repo <owner>/<name>] [<card url>] | deploy.js read-body <n> <file> [--comments <file>] | deploy.js apply-body <n> <file> --expect <sha256> | deploy.js reconcile <plan file> | deploy.js parent <plan file> [<card url>] [--links-only] | deploy.js parent-card <plan file> | deploy.js file --body <path> --title-file <path> --milestone <number> [--label <name>]... | deploy.js read-milestone <file> --milestone <number> | --title-file <path>";
const FEEDER_DIR = ".milestone-feeder";
const API = "repos/{owner}/{repo}/";
// A login enters an API path only in GitHub's own form: letters, digits and hyphens, with the `[bot]` ending of an app.
const LOGIN = /^[A-Za-z0-9-]+(?:\[bot\])?$/;
const PLAN_NAME = /^plan-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const DEPLOY_TAG = /^#[A-Za-z0-9]+$/;
// The sub-issues endpoint refuses a parent's hundred-and-first link.
const LINK_CAP = 100;
const APPLIED = ["ui", "risk:light", "risk:heavy"];
const POSITIVE_INT = /^[1-9]\d*$/;
const HEX64 = /^[0-9a-fA-F]{64}$/;
const NO_QUESTION = "no question recorded";
// The same query the driver's `loadFacts` reads, so one issue has one set of facts.
const QUERY =
  "query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){issue(number:$number){title body lastEditedAt editor{__typename login}}}}";

// `adoptable` holds the milestones an exit 3 offers to adopt, and `warnings` the stderr lines printed before the message.
class DeployError extends Error {
  constructor(code, message, out = "", adoptable = []) {
    super(message);
    this.name = "DeployError";
    this.code = code;
    this.out = out;
    this.adoptable = adoptable;
    this.warnings = "";
  }
}

const sha256 = (text) => crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");

// A line that needs a human starts with this mark and no other line does.
const RED = "🔴";
// One such line on stdout and no other word, by default with the exit of a run that stopped before any write.
const stop = (line, code = 3) => new DeployError(code, "", `${RED} ${line}\n`);
const numbered = (numbers) => numbers.map((n) => `#${n}`).join(", ");

// ---- the feeder folder

// The entries of the feeder folder, none when there is no folder.
function readFeederDir() {
  try {
    return fs.readdirSync(path.join(process.cwd(), FEEDER_DIR), { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw new DeployError(2, `deploy: cannot read ${FEEDER_DIR}`);
  }
}

const planNames = (entries) => entries.filter((e) => e.isFile() && PLAN_NAME.test(e.name)).map((e) => e.name).sort();

// ---- arguments

// A flag takes the next argument whatever it starts with, and `spec` gives each flag its `test` of that value. A flag given twice, a value that fails its test and any other `--` argument are refused with the usage line; a `many` flag collects every value.
function parseFlags(args, spec) {
  const flags = new Map();
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const rule = Object.hasOwn(spec, args[i]) ? spec[args[i]] : undefined;
    if (rule === undefined) {
      if (args[i].startsWith("--")) throw new DeployError(2, USAGE);
      positionals.push(args[i]);
      continue;
    }
    const flag = args[i];
    const value = args[++i];
    if ((flags.has(flag) && !rule.many) || typeof value !== "string" || !rule.test(value)) throw new DeployError(2, USAGE);
    if (rule.many) flags.set(flag, [...(flags.get(flag) ?? []), value]);
    else flags.set(flag, value);
  }
  return { flags, positionals };
}

const nonEmpty = (value) => value !== "";

function readTextFile(file) {
  try {
    return stripBom(readText(file));
  } catch {
    throw new DeployError(2, `deploy: cannot read ${fold(file)}`);
  }
}

// A text editor adds one final line end, so one LF or CRLF is the file's own; anything else that breaks the line is not a title.
function readTitle(file) {
  const title = readTextFile(file).replace(/\r?\n$/, "");
  if (title.trim() === "") throw new DeployError(2, `deploy: the title file ${fold(file)} is empty`);
  if (title.search(CONTROL) !== -1) throw new DeployError(2, `deploy: the title file ${fold(file)} holds more than one line or a control character`);
  return title;
}

// ---- gh

function probeName(args) {
  if (args[0] === "api") return `gh api ${args[1].replace(API, "").split("?")[0]}`;
  return `gh ${args[0]} ${args[1]}`;
}

// The repo of the calls `withRepo` runs, as `<owner>/<name>`; null leaves every call to gh's own repo of the working directory, with the `{owner}` and `{repo}` placeholders that gh fills in.
let scope = null;

function withRepo(repo, fn) {
  const before = scope;
  scope = repo;
  try {
    return fn();
  } finally {
    scope = before;
  }
}

// `gh api` takes no `--repo` flag (https://cli.github.com/manual/gh_api), so the repo goes into the path and the GraphQL fields; every other gh call takes the flag.
function inScope(args) {
  if (scope === null) return args;
  if (args[0] !== "api") return [...args, "--repo", scope];
  const [owner, name] = scope.split("/");
  return args.map((a, i) => {
    if (i === 1 && a.startsWith(API)) return `repos/${scope}/${a.slice(API.length)}`;
    if (a === "owner={owner}") return `owner=${owner}`;
    return a === "repo={repo}" ? `repo=${name}` : a;
  });
}

// One gh call. It counts only on exit 0 and when its output parses to the shape `check` accepts. A write gives `input`, and its output is read only for what `check` asks of it, so output that does not parse is a failed check. With `notFound`, a 404 answers null, as does the 410 GitHub gives for a deleted issue (https://docs.github.com/en/rest/issues/issues#get-an-issue).
function gh(args, { input, check = () => true, what = probeName(args), notFound = false } = {}) {
  const r = spawnTool("gh", inScope(args), { input: input ?? "" });
  if (!r.ok) {
    if (notFound && /\bHTTP (404|410)\b/.test(r.problem)) return null;
    throw new DeployError(4, `deploy: ${what}: ${oneLine(r.problem)}`);
  }
  let value;
  try {
    value = JSON.parse(stripBom(r.stdout));
  } catch {
    if (input === undefined) throw new DeployError(4, `deploy: ${what}: the output is not JSON`);
    value = null;
  }
  if (!check(value)) throw new DeployError(4, `deploy: ${what}: the output is not the expected shape`);
  return value;
}

const ghWrite = (args, payload, label, check) => gh(args, { input: JSON.stringify(payload), what: label, check });

// --paginate --slurp prints one array holding each page. `endpoint` is relative to API and gets the page size last.
function ghPages(endpoint, checkItem, what) {
  const url = `${API}${endpoint}${endpoint.includes("?") ? "&" : "?"}per_page=100`;
  const all = gh(["api", url, "--paginate", "--slurp"], {
    check: (v) => Array.isArray(v) && v.every((p) => Array.isArray(p) && p.every(checkItem)),
    what,
  });
  return all.flat();
}

// A failed gh call that names no issue gets the issue it was for.
function atIssue(n, fn) {
  try {
    return fn();
  } catch (err) {
    if (err instanceof DeployError && err.code === 4 && !err.message.includes(`#${n}`))
      throw new DeployError(4, `${err.message} (issue #${n})`);
    throw err;
  }
}

const writeArgs = (endpoint, method) => ["api", API + endpoint, "--method", method, "--input", "-"];
const hasNumber = (v) => isObject(v) && Number.isSafeInteger(v.number) && v.number > 0;

// ---- reads

const validMilestone = (m) =>
  isObject(m) &&
  Number.isSafeInteger(m.number) &&
  typeof m.title === "string" &&
  (m.state === "open" || m.state === "closed") &&
  (m.description === null || m.description === undefined || typeof m.description === "string");

const validIssue = (i) =>
  isObject(i) &&
  Number.isSafeInteger(i.number) &&
  (i.state === "open" || i.state === "closed") &&
  typeof i.title === "string" &&
  typeof i.created_at === "string" &&
  (i.user === null || (isObject(i.user) && typeof i.user.login === "string"));

const validEdit = (v) => {
  const issue = isObject(v) && isObject(v.data) && isObject(v.data.repository) ? v.data.repository.issue : undefined;
  return (
    isObject(issue) &&
    typeof issue.title === "string" &&
    typeof issue.body === "string" &&
    (issue.lastEditedAt === null || typeof issue.lastEditedAt === "string") &&
    (issue.editor === null ||
      (isObject(issue.editor) && typeof issue.editor.__typename === "string" && typeof issue.editor.login === "string"))
  );
};

const readMilestones = () => ghPages("milestones?state=all", validMilestone, "gh api milestones");

const isTally = (v) => Number.isSafeInteger(v) && v >= 0;
const validCounts = (m) => isObject(m) && isTally(m.open_issues) && isTally(m.closed_issues);

// `validIssue` does not check labels, and a label list read wrong would be written back wrong.
function labelNames(issue) {
  const names = Array.isArray(issue.labels) ? issue.labels.map((l) => (typeof l === "string" ? l : l?.name)) : null;
  if (names === null || !names.every((n) => typeof n === "string"))
    throw new DeployError(4, `deploy: gh api issues: the labels of issue #${issue.number} are not the expected shape`);
  return names;
}

// Every page in every state, with pull requests dropped, so no page limit hides a match. The milestone's count holds its pull requests, so it is compared with the list before they are dropped: a list GitHub cut short would file a duplicate of the issue it left out. A shorter list is read against the count once more, because an item can leave the milestone between the two reads; a longer one holds an item added after the count was read.
function readIssues(milestone) {
  const readCount = () => {
    const m = gh(["api", `${API}milestones/${milestone}`], { check: validCounts });
    return m.open_issues + m.closed_issues;
  };
  const first = readCount();
  const listed = ghPages(`issues?milestone=${milestone}&state=all`, validIssue, "gh api issues");
  const count = listed.length < first ? readCount() : first;
  if (listed.length < count)
    throw new DeployError(4, `deploy: gh api issues: milestone #${milestone} counts ${count} issues and pull requests, but the list returned ${listed.length}`);
  return listed.filter((i) => i.pull_request === undefined);
}

const readLabels = () =>
  ghPages("labels", (l) => isObject(l) && typeof l.name === "string", "gh api labels").map((l) => l.name);

const readIssue = (n, notFound = false) => gh(["api", `${API}issues/${n}`], { check: validIssue, notFound });

// A User is its login, a Bot is its login with [bot], any other editor is null: a bot's GraphQL login can be a person's.
function editorLogin(editor) {
  if (editor === null) return null;
  if (editor.__typename === "User") return editor.login;
  if (editor.__typename === "Bot") return `${editor.login}[bot]`;
  return null;
}

const loginOf = (u) => (isObject(u) && typeof u.login === "string" ? u.login : null);

// The title, body and edit facts come from one GraphQL read, and it runs first: a rename or an edit after it can only make the issue outside, never unseen.
function loadFacts(item) {
  const n = item.number;
  const edit = gh(["api", "graphql", "-f", `query=${QUERY}`, "-F", "owner={owner}", "-F", "repo={repo}", "-F", `number=${n}`], {
    check: validEdit,
    what: "gh api graphql",
  }).data.repository.issue;
  const validComment = (c) =>
    isObject(c) &&
    typeof c.created_at === "string" &&
    (c.body === null || c.body === undefined || typeof c.body === "string") &&
    (c.user === null || (isObject(c.user) && typeof c.user.login === "string"));
  const comments = ghPages(`issues/${n}/comments`, validComment);
  const events = ghPages(`issues/${n}/events`, (e) => isObject(e) && typeof e.event === "string", `gh api issues/${n}/events`);
  return {
    author: loginOf(item.user),
    createdAt: item.created_at,
    comments: comments.map((c) => ({ author: loginOf(c.user), createdAt: c.created_at, body: c.body ?? "" })),
    renames: events
      .filter((e) => e.event === "renamed")
      .map((e) => ({ actor: loginOf(e.actor), createdAt: e.created_at })),
    title: edit.title,
    body: edit.body,
    lastEditedAt: edit.lastEditedAt,
    editor: editorLogin(edit.editor),
  };
}

// One issue's facts and whether it is outside. `permissions` caches one answer per login, and a failed permission read is no access, so it can only make an issue outside.
function examine(item, permissions = Object.create(null)) {
  const writes = (login) => {
    if (login === null || !LOGIN.test(login)) return false;
    if (!(login in permissions)) {
      try {
        permissions[login] = gh(["api", `${API}collaborators/${login}/permission`], {
          check: (v) => isObject(v) && typeof v.permission === "string",
        }).permission;
      } catch (err) {
        if (!(err instanceof DeployError)) throw err;
        permissions[login] = "none";
      }
    }
    return hasWriteAccess(permissions[login]);
  };
  const facts = loadFacts(item);
  for (const login of [facts.author, facts.editor, ...facts.renames.map((r) => r.actor), ...facts.comments.map((c) => c.author)])
    writes(login);
  const asked = {
    author: facts.author,
    createdAt: facts.createdAt,
    lastEditedAt: facts.lastEditedAt,
    editor: facts.editor,
    renames: facts.renames,
    comments: facts.comments,
  };
  return { facts, outside: isOutside(asked, permissions) };
}

// The comments of accounts with write access, oldest first. `permissions` is the one of the `examine` that read them, so it answers for every author, and a deleted account has no login.
function writerComments(comments, permissions) {
  return comments
    .filter((c) => c.author !== null && hasWriteAccess(permissions[c.author]))
    .map((c) => ({ login: c.author, createdAt: c.createdAt, body: c.body }))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

// The memoized `examine` of one run: a candidate is examined once, with one `permissions` for every login.
function examiner(permissions) {
  const seen = new Map();
  return (candidate) => {
    if (!seen.has(candidate.number)) seen.set(candidate.number, examine(candidate, permissions));
    return seen.get(candidate.number);
  };
}

// The issue read, its one pull-request refusal, and its facts. With `notFound`, an issue GitHub no longer has answers null.
function readExamined(n, permissions, { notFound = false } = {}) {
  const item = readIssue(n, notFound);
  if (item === null) return null;
  if (item.pull_request !== undefined) throw new DeployError(4, `deploy: #${n} is a pull request`);
  return { item, ...examine(item, permissions) };
}

// ---- matching

// The record entry that names a row's work. Tags are re-lettered on every re-plan, so the tag's own entry counts only when its recorded title is the row's, or when it has none (a record written before titles were recorded); else the one entry whose recorded title is the row's, and none when two have it. `recorded` is the record's `issues`.
function priorEntryFor(row, recorded) {
  const own = Object.hasOwn(recorded, row.tag) ? recorded[row.tag] : undefined;
  if (own !== undefined && (own.title === undefined || own.title === row.title)) return own;
  const same = Object.values(recorded).filter((e) => e.title === row.title);
  return same.length === 1 ? same[0] : undefined;
}

// The issue the receipt names, else the one with the label and the exact title, and null when none. The receipt can be lost when a run rebuilds its record, and the label and title find the same parent then. An issue an account without write access wrote is never matched, and a 404 on the receipt is a deleted parent.
function findLabeledParent(label, receipt, title) {
  const listed = ghPages(`issues?labels=${label}&state=all`, validIssue, `gh api issues ${label}`).filter((i) => i.pull_request === undefined);
  let candidates = listed;
  if (receipt !== undefined && !listed.some((i) => i.number === receipt)) {
    const item = readIssue(receipt, true);
    if (item !== null && item.pull_request === undefined) candidates = [...listed, item];
  }
  const recorded = receipt === undefined ? {} : { parent: { number: receipt, receipt: true } };
  const found = matchRows([{ tag: "parent", title }], recorded, candidates, examiner(Object.create(null))).get("parent");
  return found === undefined ? null : { number: found.candidate.number, state: found.candidate.state, body: found.facts.body };
}

// A row matches the issue its record entry names (`priorEntryFor`) when that issue is a candidate with the row's title or the entry's recorded title and not outside; else the lowest-numbered open candidate with the exact title, else the lowest-numbered closed one, never an issue another row already holds. `inspect` answers { facts, outside } for a candidate and is asked only for one recorded by number or titled like a row.
function matchRows(rows, recorded, candidates, inspect) {
  const byNumber = new Map(candidates.map((c) => [c.number, c]));
  const held = new Set();
  const found = new Map();
  const take = (row, candidate) => {
    const seen = inspect(candidate);
    if (seen.outside) return false;
    held.add(candidate.number);
    found.set(row.tag, { candidate, facts: seen.facts });
    return true;
  };
  for (const row of rows) {
    const entry = priorEntryFor(row, recorded);
    const number = entry?.number;
    const candidate = byNumber.get(number);
    // A receipt is a number the feeder wrote for one parent, not a re-lettered tag, so it names its issue under any title. The recorded title keeps a renamed issue matched; an entry written before titles were recorded has none.
    if (candidate !== undefined && (entry.receipt === true || candidate.title === row.title || entry.title === row.title) && !held.has(number))
      take(row, candidate);
  }
  const rank = (c) => (c.state === "open" ? 0 : 1);
  for (const row of rows) {
    if (found.has(row.tag)) continue;
    const same = candidates
      .filter((c) => c.title === row.title && !held.has(c.number))
      .sort((a, b) => rank(a) - rank(b) || a.number - b.number);
    for (const candidate of same) if (take(row, candidate)) break;
  }
  return found;
}

// ---- tag rewrite

// Walks the text outside fenced blocks and inline code spans and reports each plan tag, replacing the ones `numbers` holds.
function scan(text, tags, numbers) {
  const found = [];
  const out = [];
  const closer = (from, count, haystack) => {
    const run = /`+/g;
    run.lastIndex = from;
    for (let m = run.exec(haystack); m !== null; m = run.exec(haystack))
      if (m[0].length === count) return run.lastIndex;
    return -1;
  };
  const plain = (chunk, firstLine) => {
    // A hash after a letter or a digit ends a URL fragment, so it is no plan tag; a slash, a dot or an underscore before or after it does not, so `#A/#B` holds two tags and `_#A_` one. A `<owner>/<name>#<tag>` reference is read as one token, before its hash can be read alone, and starts at no letter, digit, dot, slash, underscore or hyphen, so a longer path is not cut into one.
    const token = /`+|(?<![A-Za-z0-9._\/-])[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#[A-Za-z0-9]+|(?<![A-Za-z0-9])#[A-Za-z0-9]+/g;
    let result = "";
    let last = 0;
    for (let m = token.exec(chunk); m !== null; m = token.exec(chunk)) {
      if (m[0][0] === "`") {
        const end = closer(token.lastIndex, m[0].length, chunk);
        if (end !== -1) token.lastIndex = end;
        continue;
      }
      if (!tags.has(m[0])) continue;
      found.push({ tag: m[0], line: firstLine + chunk.slice(0, m.index).split("\n").length });
      if (numbers.has(m[0])) {
        // A cross-repo reference keeps its owner and name; the name holds no hash, so the first one is the tag's.
        result += chunk.slice(last, m.index) + `${m[0].slice(0, m[0].indexOf("#"))}#${numbers.get(m[0])}`;
        last = token.lastIndex;
      }
    }
    return result + chunk.slice(last);
  };
  let chunk = [];
  let chunkStart = 0;
  const flush = () => {
    if (chunk.length > 0) out.push(plain(chunk.join("\n"), chunkStart));
    chunk = [];
  };
  const lines = text.split("\n");
  const inFence = fenceMask(lines);
  lines.forEach((line, i) => {
    if (inFence[i]) {
      flush();
      out.push(line);
      return;
    }
    if (line.trim() === "") {
      flush();
      out.push(line);
      return;
    }
    if (chunk.length === 0) chunkStart = i;
    chunk.push(line);
  });
  flush();
  return { text: out.join("\n"), found };
}

// A hash at the start of the text or after a character that is not a letter or a digit, followed by the longest run of letters and digits, is rewritten when that run makes exactly a plan tag, so a hex color code, a longer word or a URL fragment is left as written. A cross-repo reference is rewritten the same way, only when `numbers` holds it as a whole, so `owner/repo#2` stays unless a row of that repo has the tag.
const rewriteTags = (text, numbers) => scan(text, new Set(numbers.keys()), numbers).text;
const findTags = (text, tags) => scan(text, tags, new Map()).found;

// A closed issue is never written, so no rerun can clear a tag it holds: the tag is warned about once and left out of the clean check.
function closedWarning(n, text, tags) {
  const left = findTags(text, tags)[0];
  return left === undefined ? "" : `deploy: issue #${n} is closed and still holds plan tag ${left.tag}\n`;
}

const backLinkTemplate = () => contract("trello.json").backLink;

function backLinkPattern() {
  const [head, tail] = backLinkTemplate().split("<card-url>");
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escape(head)}(\\S+)${escape(tail)}$`);
}

// The state of one row's issue that the run may hold by title or create: a closed one is never written, one that holds the rewritten body is recorded, one still holding the body the plan or the record gave it is patched, and any other is kept. `hold` is the text the run checks for a plan tag left over.
function settleRow({ row, entry, live, closed, made, numbers, persist }) {
  const target = rewriteTags(row.body, numbers);
  const where = `issue #${entry.number}`;
  const done = made ? "created" : "matched";
  if (closed) return { status: "closed" };
  if (norm(live) === norm(target)) {
    entry.body = target;
    return { status: done, hold: { where, text: target } };
  }
  if ((entry.body !== null && norm(live) === norm(entry.body)) || norm(live) === norm(row.body)) {
    ghWrite(writeArgs(`issues/${entry.number}`, "PATCH"), { body: target }, row.tag);
    entry.body = target;
    persist();
    return { status: done, hold: { where, text: target } };
  }
  return { status: "kept", hold: { where, text: live } };
}

// ---- parked and skipped rows

// The text under the `## Dependencies` heading, up to the next level-two heading; the tag scan skips code in it.
function dependencyText(body) {
  return cutSection(body, "## Dependencies").section;
}

// The body without its hand-check section and the comment text that carries it, which is "" when the section is absent or blank. The section is cut so the issue body, the compare with the live body and the record never hold it, because no agent can resolve a check that waits on a person. The heading is the driver's opener, read from the contract so the two cannot drift.
function cutHandChecks(body) {
  const heading = contract("comments.json").openers.handChecks;
  const { body: cut, section } = cutSection(body, heading);
  return { body: cut, handChecks: section === "" ? "" : `${heading}\n\n${section}` };
}

// The comment goes on an open issue and is skipped when a comment of an account with write access already holds the text, so a rerun writes nothing. `permissions` holds an answer for every commenter, because the issue was examined first; a comment of an account without write access can be anyone's text and never counts.
function postOnce(number, text, comments, permissions, what) {
  const posted = comments.some(
    (c) => c.author !== null && hasWriteAccess(permissions[c.author]) && norm(c.body) === norm(text),
  );
  if (!posted) ghWrite(writeArgs(`issues/${number}/comments`, "POST"), { body: text }, what);
}

const postHandChecks = (number, text, comments, permissions) =>
  postOnce(number, text, comments, permissions, `hand checks comment on #${number}`);

// Parked rows, then every row dropped in the plan or whose dependency lines reach a parked or skipped row, to a fixed point. `rows` are the ones to create.
function sortRows(plan) {
  const all = new Set(plan.issues.map((i) => i.tag));
  const parked = new Set(plan.issues.filter((i) => i.marker === "parked").map((i) => i.tag));
  const skipped = new Set(plan.issues.filter((i) => i.marker.startsWith("dropped")).map((i) => i.tag));
  // A cross-repo reference names a row by its repo and tag, and is a need on that row's tag; a plan with no `repo` on its rows has no such key.
  const keyed = new Map(plan.issues.filter((i) => typeof i.repo === "string").map((i) => [`${i.repo}${i.tag}`, i.tag]));
  const known = new Set([...all, ...keyed.keys()]);
  const needs = new Map(plan.issues.map((i) => [i.tag, findTags(dependencyText(i.body), known).map((f) => keyed.get(f.tag) ?? f.tag)]));
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of plan.issues) {
      if (parked.has(row.tag) || skipped.has(row.tag)) continue;
      if (needs.get(row.tag).some((t) => parked.has(t) || skipped.has(t))) {
        skipped.add(row.tag);
        grew = true;
      }
    }
  }
  return { parked, skipped, rows: plan.issues.filter((i) => !parked.has(i.tag) && !skipped.has(i.tag)) };
}

// ---- record

// A plain record is one entry. A record of a plan with repo groups holds `repos`, one such entry per repo, and no entry of its own.
const validEntry = (r) =>
  isObject(r) &&
  (r.milestone === null || (Number.isSafeInteger(r.milestone) && r.milestone > 0)) &&
  typeof r.clean === "boolean" &&
  isObject(r.issues) &&
  Object.values(r.issues).every(
    (e) =>
      isObject(e) &&
      Number.isSafeInteger(e.number) &&
      e.number > 0 &&
      (e.body === null || typeof e.body === "string") &&
      (e.title === undefined || typeof e.title === "string"),
  );

// `parent` is the number of the cross-repo parent issue; a record written before it existed has none, and a run that rebuilds the record from its own keys can drop it.
const validRecord = (r) =>
  isObject(r) &&
  (!Object.hasOwn(r, "parent") || (Number.isSafeInteger(r.parent) && r.parent > 0)) &&
  (Object.hasOwn(r, "repos")
    ? isObject(r.repos) && Object.entries(r.repos).every(([repo, e]) => isRepoName(repo) && validEntry(e))
    : validEntry(r));

function readRecord(file) {
  let text;
  try {
    text = readText(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new DeployError(2, `deploy: cannot read ${fold(file)}`);
  }
  let record;
  try {
    record = JSON.parse(stripBom(text));
  } catch {
    record = undefined;
  }
  if (!validRecord(record)) throw new DeployError(2, `deploy: ${fold(file)} is not a deploy record`);
  return record;
}

// The folder is made first; a write that fails at either step leaves the old file.
function writeText(file, text, { mkdir = false } = {}) {
  try {
    if (mkdir) fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, text);
  } catch {
    throw new DeployError(4, `deploy: cannot write ${fold(file)}`);
  }
}

const writeRecord = (file, record) => writeText(file, `${JSON.stringify(record, null, 2)}\n`, { mkdir: true });

const recordPath = (slug) => path.join(process.cwd(), FEEDER_DIR, `deploy-${slug}.json`);

// ---- create

const appliedLabels = (row) => row.labels.filter((l) => APPLIED.includes(l));

// `fields` is the issue as the API takes it; the created issue comes back, with its number and id.
function createIssue(fields, label) {
  return ghWrite(writeArgs("issues", "POST"), fields, label, hasNumber);
}

function createMilestone(plan) {
  return ghWrite(writeArgs("milestones", "POST"), { title: plan.milestoneTitle, description: plan.waves }, "milestone create", hasNumber)
    .number;
}

// GitHub's own default for `bug`, because contracts/labels.json holds no `bug` entry.
const BUG_LABEL = { name: "bug", color: "d73a4a", description: "Something isn't working" };

// Kept out of contracts/labels.json, which holds the ten labels every consumer repo gets; only the home repo of a cross-repo plan has this one.
const CROSS_REPO_LABEL = { name: "md-cross-repo", color: "FBCA04", description: "Cross-repo parent issue" };

function createLabel(entry) {
  const r = spawnTool("gh", inScope(["label", "create", entry.name, "--color", entry.color, "--description", entry.description]));
  if (!r.ok) throw new DeployError(4, `deploy: label create ${entry.name}: ${oneLine(r.problem)}`);
}

// The names of `names` that no label of the repo has, read before the first write; no read when there is nothing to ask.
function missingLabels(names) {
  if (names.length === 0) return [];
  const present = readLabels().map((n) => n.toLowerCase());
  return names.filter((name) => !present.includes(name.toLowerCase()));
}

const ensureLabels = (names) =>
  names.forEach((name) => {
    const own = [BUG_LABEL, CROSS_REPO_LABEL].find((l) => l.name === name);
    createLabel(own ?? contract("labels.json").find((l) => l.name === name));
  });

// The applied labels some row of `rows` carries.
const labelsOf = (rows) => APPLIED.filter((name) => rows.some((r) => appliedLabels(r).includes(name)));

// ---- plan opening

// plan-file.js parse in process, with the text it prints on a rejection.
function parsePlanFile(file) {
  let source;
  try {
    source = readText(file);
  } catch {
    throw new DeployError(2, `plan-file: cannot read file ${fold(file)}`);
  }
  try {
    return parsePlan(source);
  } catch (err) {
    if (err instanceof PlanFileError) throw new DeployError(2, err.raw ? err.message : `plan-file: ${err.message}`);
    throw err;
  }
}

function planSlug(file) {
  const named = PLAN_NAME.exec(path.basename(file));
  if (named === null) throw new DeployError(2, `deploy: the plan file must be named plan-<slug>.md: ${fold(file)}`);
  return named[1];
}

function checkConfig() {
  try {
    readConfig(process.cwd());
  } catch (err) {
    if (err && err.name === "ConfigError") throw new DeployError(2, err.message);
    throw err;
  }
}

// The rows of one plan or one repo of a plan, read against the record entry (`prior`) that holds their issues.
function planUnit(plan, sorted, prior, owns = () => true) {
  const { parked, skipped } = sorted;
  // One cut for deploy and reconcile: a row's body is the body without its hand checks, and `handChecks` is the comment text.
  const rows = sorted.rows.filter(owns).map((row) => {
    const { body, handChecks } = cutHandChecks(row.body);
    return { ...row, body, handChecks };
  });
  const planTags = new Set(rows.map((r) => r.tag));
  const priorEntry = (tag) => (prior !== null && Object.hasOwn(prior.issues, tag) ? prior.issues[tag] : undefined);
  // A re-plan re-letters tags and an issue keeps its number, so the base body is the one the record holds for the number, whatever tag held it.
  const priorBody = (tag, number) => {
    if (prior === null) return null;
    const own = priorEntry(tag);
    const entry = own?.number === number ? own : Object.values(prior.issues).find((e) => e.number === number);
    return entry === undefined ? null : entry.body;
  };
  return { plan, prior, priorBody, parked, skipped, rows, planTags };
}

// A plan with repo groups is refused unless `context.repoGroups` is set, because only a caller that walks the repos and writes each one's own record entry can take it; the repo values are checked before the first gh call, because they enter an API path and a command line.
function checkRepoGroups(file, plan, context) {
  if (context.repoGroups !== true) throw new DeployError(2, `deploy: ${fold(file)} has repo groups, and this command reads one repo's record`);
  const values = [...plan.repos.map((r) => r.repo), ...plan.issues.map((i) => i.repo)];
  const at = values.findIndex((v) => !isRepoName(v));
  if (at !== -1) throw new DeployError(2, `deploy: repo ${oneLine(values[at])} must match <owner>/<name>`);
  const stray = plan.issues.find((i) => !plan.repos.some((r) => r.repo === i.repo));
  if (stray !== undefined) throw new DeployError(2, `deploy: plan row ${oneLine(stray.tag)} names repo ${oneLine(stray.repo)}, which is none of the plan's repos`);
}

// The opening that deploy and reconcile share: the plan, its record, and the rows to build. `context.checked` is set once the config has passed, so a run of several plans reads it once. A plan with repo groups gives `record` and one unit per repo in `repos`, each with that repo's entry as `prior`.
function loadPlan(file, context = {}) {
  const slug = planSlug(file);
  const plan = parsePlanFile(file);
  const grouped = plan.repos !== undefined;
  if (grouped) checkRepoGroups(file, plan, context);
  // The rewrite replaces only a hash followed by letters and digits, so any other tag could be neither rewritten nor found left over.
  const odd = plan.issues.find((i) => !DEPLOY_TAG.test(i.tag));
  if (odd !== undefined) throw new DeployError(2, `deploy: plan tag ${oneLine(odd.tag)} must match #[A-Za-z0-9]+`);
  if (context.checked !== true) {
    checkConfig();
    context.checked = true;
  }
  const recordFile = recordPath(slug);
  const record = readRecord(recordFile);
  if (record !== null && Object.hasOwn(record, "repos") !== grouped)
    throw new DeployError(2, `deploy: ${fold(recordFile)} does not match the repo groups of the plan`);
  // A parked, dropped or dependent row opens no issue, and its tag is no plan tag for the rewrite or the clean check. A tag is the plan's, so the sort reads every repo at once.
  const sorted = sortRows(plan);
  if (!grouped) return { slug, recordFile, ...planUnit(plan, sorted, record) };
  const stored = record ?? { repos: {} };
  const repos = plan.repos.map((r) => {
    const own = {
      ...plan,
      waves: r.waves,
      // The plan's one number belongs to no repo in particular, and a number from one repo names nothing in another.
      milestoneNumber: undefined,
      issues: plan.issues.filter((i) => i.repo === r.repo),
    };
    return { repo: r.repo, ...planUnit(own, sorted, Object.hasOwn(stored.repos, r.repo) ? stored.repos[r.repo] : null, (row) => row.repo === r.repo) };
  });
  return { slug, plan, recordFile, record: stored, repos };
}

// The cross-repo references of one repo's rows: `keys` holds `<owner>/<name>#<tag>` and the bare tag for every built row of another repo, so a reference left in a text is found, and `numbers` the number the record of each earlier repo holds for its row, so a reference to a later repo or to a row with no number is left as written. The bare tag is only found, never rewritten, because `sortRows` already counts it as a dependency while the driver reads `#A` as no issue number. Read after the earlier repos are saved, because the record is that repo's own entry.
function crossRefs(plan, earlier, record, unit) {
  const keys = plan.issues
    .filter((i) => i.repo !== unit.repo && !unit.parked.has(i.tag) && !unit.skipped.has(i.tag))
    .flatMap((i) => [`${i.repo}${i.tag}`, i.tag]);
  const numbers = new Map();
  for (const e of earlier) {
    const issues = Object.hasOwn(record.repos, e.repo) ? record.repos[e.repo].issues : {};
    for (const row of e.rows) if (Object.hasOwn(issues, row.tag)) numbers.set(`${e.repo}${row.tag}`, issues[row.tag].number);
  }
  return { keys, numbers };
}

// The recorded number, then the number the plan reports, then the exact title over every milestone in every state; a number that names no milestone falls through.
function resolveMilestone(plan, record, milestones, adopt) {
  const byNumber = (n) => (n === null || n === undefined ? undefined : milestones.find((m) => m.number === n));
  const known = byNumber(record?.milestone) ?? byNumber(plan.milestoneNumber);
  // The record stays the authority for the title, so a flag naming another milestone is refused without a title comparison.
  if (known !== undefined && adopt !== undefined && adopt !== known.number)
    throw new DeployError(
      2,
      `deploy: --adopt-milestone ${adopt} differs from milestone #${known.number}, which the record or the plan already names`,
    );
  // The flag names the known milestone, so it adopts nothing and the title is not compared: the record is the authority for it.
  if (known !== undefined) return { milestone: known, issues: null };
  const adoptee = adopt === undefined ? undefined : milestones.find((m) => m.number === adopt);
  if (adopt !== undefined && (adoptee === undefined || adoptee.title !== plan.milestoneTitle))
    throw new DeployError(
      2,
      adoptee === undefined
        ? `deploy: --adopt-milestone ${adopt} names no milestone`
        : `deploy: --adopt-milestone ${adopt} has a title other than the plan's exact title`,
    );
  const same = milestones.filter((m) => m.title === plan.milestoneTitle);
  if (same.length === 0) return { milestone: null, issues: [] };
  if (adoptee !== undefined) return { milestone: adoptee, issues: null };
  // A kill between the milestone create and its record leaves exactly this milestone: empty, and still described as the plan wrote it.
  if (record !== null && record.milestone === null && same.length === 1) {
    const issues = readIssues(same[0].number);
    if (issues.length === 0 && norm(same[0].description ?? "") === norm(plan.waves)) return { milestone: same[0], issues };
  }
  throw new DeployError(
    3,
    "",
    same.map((m) => `milestone #${m.number} (${m.state}) has the plan's exact title; rerun with --adopt-milestone ${m.number} to adopt it\n`).join(""),
    same.map((m) => ({ number: m.number, state: m.state })),
  );
}

// A plan that adopts issues is written by the adopt skill only, because `create` would write it without the original-body comment or the check for later edits.
function refuseAdoption(file, plan) {
  if (plan.adoption !== undefined)
    throw new DeployError(2, `deploy: ${fold(file)} adopts existing issues, so run /milestone-feeder:adopt`);
}

// The plan of a file, or null when parse rejects it, which the deploy of that file reports.
function readablePlan(file) {
  try {
    return parsePlanFile(file);
  } catch (err) {
    if (err instanceof DeployError) return null;
    throw err;
  }
}

// A plan file is undeployed when parse rejects it, its record is absent or unreadable or not clean, or a row that is neither parked, dropped nor dependent on one has no issue number. A plan that adopts issues is never listed, because `pending` feeds `create`.
function isUndeployed(dir, name, slug) {
  const plan = readablePlan(path.join(dir, name));
  if (plan === null) return true;
  if (plan.adoption !== undefined) return false;
  let record;
  try {
    record = readRecord(recordPath(slug));
  } catch (err) {
    if (err instanceof DeployError) return true;
    throw err;
  }
  if (record === null) return true;
  const sorted = sortRows(plan);
  const unfinished = (entry, owns) =>
    entry === undefined || entry.clean !== true || sorted.rows.some((r) => owns(r) && !Object.hasOwn(entry.issues, r.tag));
  if (plan.repos === undefined) return Object.hasOwn(record, "repos") || unfinished(record, () => true);
  return !Object.hasOwn(record, "repos") || plan.repos.some((r) => unfinished(Object.hasOwn(record.repos, r.repo) ? record.repos[r.repo] : undefined, (row) => row.repo === r.repo));
}

module.exports = {
  USAGE,
  FEEDER_DIR,
  API,
  PLAN_NAME,
  APPLIED,
  POSITIVE_INT,
  HEX64,
  NO_QUESTION,
  LINK_CAP,
  QUERY,
  BUG_LABEL,
  CROSS_REPO_LABEL,
  DeployError,
  sha256,
  RED,
  stop,
  numbered,
  readFeederDir,
  planNames,
  settleRow,
  parseFlags,
  nonEmpty,
  readTextFile,
  readTitle,
  writerComments,
  withRepo,
  gh,
  ghWrite,
  ghPages,
  atIssue,
  writeArgs,
  hasNumber,
  validMilestone,
  validIssue,
  readMilestones,
  readIssues,
  readIssue,
  loadFacts,
  examine,
  examiner,
  readExamined,
  matchRows,
  findLabeledParent,
  priorEntryFor,
  rewriteTags,
  findTags,
  closedWarning,
  backLinkTemplate,
  backLinkPattern,
  dependencyText,
  cutHandChecks,
  labelNames,
  postOnce,
  postHandChecks,
  readRecord,
  writeText,
  writeRecord,
  recordPath,
  appliedLabels,
  createIssue,
  createMilestone,
  missingLabels,
  ensureLabels,
  labelsOf,
  parsePlanFile,
  sortRows,
  planSlug,
  checkConfig,
  checkRepoGroups,
  loadPlan,
  crossRefs,
  resolveMilestone,
  refuseAdoption,
  readablePlan,
  isUndeployed,
};
