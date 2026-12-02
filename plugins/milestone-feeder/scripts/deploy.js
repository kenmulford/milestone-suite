"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { hasWriteAccess, isOutside } = require("../contracts/outside.js");
const { readConfig } = require("./config.js");
const { fenceMask } = require("./lib/markdown.js");
const { parsePlan, PlanFileError } = require("./plan-file.js");
const { spawnTool } = require("./lib/spawn.js");
const {
  stripBom,
  normBody: norm,
  CONTROL,
  oneLine,
  foldPath: fold,
  isObject,
  readText,
  readJson,
  writeAtomic,
} = require("./lib/text.js");

const USAGE =
  "usage: deploy.js deploy <plan file | roadmap manifest> [--adopt-milestone <number>] | deploy.js pending | deploy.js backlink <plan file> [<card url>] | deploy.js read-body <n> <file> [--comments <file>] | deploy.js apply-body <n> <file> --expect <sha256> | deploy.js reconcile <plan file> | deploy.js file --body <path> --title-file <path> --milestone <number> [--label <name>]...";
const FEEDER_DIR = ".milestone-feeder";
// A card URL is written into a milestone description as the contract's comment line, so it cannot hold a space, a query or the comment's own closing.
const CARD_URL = /^https:\/\/trello\.com\/c\/[A-Za-z0-9]+(?:\/[A-Za-z0-9._~%-]*)?$/;
const NO_QUESTION = "no question recorded";
const API = "repos/{owner}/{repo}/";
// A login enters an API path only in GitHub's own form: letters, digits and hyphens, with the `[bot]` ending of an app.
const LOGIN = /^[A-Za-z0-9-]+(?:\[bot\])?$/;
const PLAN_NAME = /^plan-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const DEPLOY_TAG = /^#[A-Za-z0-9]+$/;
const APPLIED = ["ui", "risk:light", "risk:heavy"];
const POSITIVE_INT = /^[1-9]\d*$/;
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

// ---- gh

function probeName(args) {
  if (args[0] === "api") return `gh api ${args[1].replace(API, "").split("?")[0]}`;
  return `gh ${args[0]} ${args[1]}`;
}

// One gh call. It counts only on exit 0 and when its output parses to the shape `check` accepts. A write gives `input`, and its output is read only for what `check` asks of it, so output that does not parse is a failed check. With `notFound`, a 404 answers null.
function gh(args, { input, check = () => true, what = probeName(args), notFound = false } = {}) {
  const r = spawnTool("gh", args, { input: input ?? "" });
  if (!r.ok) {
    if (notFound && /\bHTTP 404\b/.test(r.problem)) return null;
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

// Every page in every state, with pull requests dropped, so no page limit hides a match.
const readIssues = (milestone) =>
  ghPages(`issues?milestone=${milestone}&state=all`, validIssue, "gh api issues").filter((i) => i.pull_request === undefined);

const readLabels = () =>
  ghPages("labels", (l) => isObject(l) && typeof l.name === "string", "gh api labels").map((l) => l.name);

const readIssue = (n) => gh(["api", `${API}issues/${n}`], { check: validIssue });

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

// The memoized `examine` of one run: a candidate is examined once, with one `permissions` for every login.
function examiner(permissions) {
  const seen = new Map();
  return (candidate) => {
    if (!seen.has(candidate.number)) seen.set(candidate.number, examine(candidate, permissions));
    return seen.get(candidate.number);
  };
}

// The issue read, its one pull-request refusal, and its facts.
function readExamined(n, permissions) {
  const item = readIssue(n);
  if (item.pull_request !== undefined) throw new DeployError(4, `deploy: #${n} is a pull request`);
  return { item, ...examine(item, permissions) };
}

// ---- matching

// A row matches its recorded number when that issue is a candidate and not outside, else the lowest-numbered open candidate with the exact title, else the lowest-numbered closed one, never an issue another row already holds. `inspect` answers { facts, outside } for a candidate and is asked only for one recorded by number or titled like a row.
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
    const number = Object.hasOwn(recorded, row.tag) ? recorded[row.tag].number : undefined;
    const candidate = byNumber.get(number);
    if (candidate !== undefined && !held.has(number)) take(row, candidate);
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
    const token = /`+|#[A-Za-z0-9_]+/g;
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
        result += chunk.slice(last, m.index) + `#${numbers.get(m[0])}`;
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

// A hash followed by the longest run of letters, digits and underscores is rewritten when that run makes exactly a plan tag, so a hex color code or a longer word is left as written.
const rewriteTags = (text, numbers) => scan(text, new Set(numbers.keys()), numbers).text;
const findTags = (text, tags) => scan(text, tags, new Map()).found;

// The contracts are read once per run.
const contracts = new Map();
function contract(name) {
  if (!contracts.has(name)) contracts.set(name, readJson(path.join(__dirname, "..", "contracts", name)));
  return contracts.get(name);
}

const backLinkTemplate = () => contract("trello.json").backLink;

function backLinkPattern() {
  const [head, tail] = backLinkTemplate().split("<card-url>");
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escape(head)}(\\S+)${escape(tail)}$`);
}

// ---- parked and skipped rows

// The text under the `## Dependencies` heading, up to the next level-two heading; the tag scan skips code in it.
function dependencyText(body) {
  const out = [];
  const lines = body.split("\n");
  const inFence = fenceMask(lines);
  let inside = false;
  lines.forEach((line, i) => {
    if (inFence[i]) {
      if (inside) out.push(line);
    } else if (/^## /.test(line)) {
      inside = line.trimEnd() === "## Dependencies";
    } else if (inside) {
      out.push(line);
    }
  });
  return out.join("\n");
}

// Parked rows, then every row dropped in the plan or whose dependency lines reach a parked or skipped row, to a fixed point. `rows` are the ones to create.
function sortRows(plan) {
  const all = new Set(plan.issues.map((i) => i.tag));
  const parked = new Set(plan.issues.filter((i) => i.marker === "parked").map((i) => i.tag));
  const skipped = new Set(plan.issues.filter((i) => i.marker.startsWith("dropped")).map((i) => i.tag));
  const needs = new Map(plan.issues.map((i) => [i.tag, findTags(dependencyText(i.body), all).map((f) => f.tag)]));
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

// The Item cell of the first row of the report whose comma-separated Blocks cell holds the tag.
function questionFor(tag, slug) {
  let text;
  try {
    text = fs.readFileSync(path.join(process.cwd(), FEEDER_DIR, `needs-product-input-${slug}.md`), "utf8");
  } catch {
    return NO_QUESTION;
  }
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length !== 4 || !/^[0-9]+$/.test(cells[0])) continue;
    if (cells[3].split(",").some((t) => t.trim() === tag)) return oneLine(cells[1]) || NO_QUESTION;
  }
  return NO_QUESTION;
}

const fenceOf = (text) => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));

// The epic issue named by `Source brief: epic #<n>`, read before any write; the comment is posted only on an issue that is not outside and that has no comment of an account with write access with the same body.
function planComment(plan, redLines, permissions, warnings) {
  const named = /^epic #([1-9][0-9]*)$/.exec(plan.sourceBrief);
  if (named === null || redLines.length === 0) return null;
  const n = Number(named[1]);
  const { facts, outside } = readExamined(n, permissions);
  if (outside) {
    warnings.push(`deploy: epic #${n} holds text from an account without write access; no comment is posted\n`);
    return null;
  }
  const text = redLines.join("\n");
  const fence = fenceOf(text);
  const body = `${fence}\n${text}\n${fence}`;
  const posted = facts.comments.some(
    (c) => c.author !== null && hasWriteAccess(permissions[c.author]) && norm(c.body) === norm(body),
  );
  return posted ? null : { n, body };
}

// The rewritten plan description, then one blank line and the live description's final line when that line is a Trello back-link.
function targetDescription(description, numbers, live) {
  const rewritten = rewriteTags(description, numbers);
  const liveLines = norm(live).split("\n");
  const last = liveLines[liveLines.length - 1];
  if (!backLinkPattern().test(last)) return rewritten;
  const head = rewritten.replace(/\n+$/, "");
  return head === "" ? last : `${head}\n\n${last}`;
}

// ---- record

function validRecord(r) {
  return (
    isObject(r) &&
    (r.milestone === null || (Number.isSafeInteger(r.milestone) && r.milestone > 0)) &&
    typeof r.clean === "boolean" &&
    isObject(r.issues) &&
    Object.values(r.issues).every(
      (e) => isObject(e) && Number.isSafeInteger(e.number) && e.number > 0 && (e.body === null || typeof e.body === "string"),
    )
  );
}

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

// ---- create

const recordPath = (slug) => path.join(process.cwd(), FEEDER_DIR, `deploy-${slug}.json`);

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

function createLabel(entry) {
  const r = spawnTool("gh", ["label", "create", entry.name, "--color", entry.color, "--description", entry.description]);
  if (!r.ok) throw new DeployError(4, `deploy: label create ${entry.name}: ${oneLine(r.problem)}`);
}

// The names of `names` that no label of the repo has, read before the first write; no read when there is nothing to ask.
function missingLabels(names) {
  if (names.length === 0) return [];
  const present = readLabels().map((n) => n.toLowerCase());
  return names.filter((name) => !present.includes(name.toLowerCase()));
}

const ensureLabels = (names) =>
  names.forEach((name) => createLabel(name === BUG_LABEL.name ? BUG_LABEL : contract("labels.json").find((l) => l.name === name)));

// The applied labels some row of `rows` carries.
const labelsOf = (rows) => APPLIED.filter((name) => rows.some((r) => appliedLabels(r).includes(name)));

// ---- deploy

function parseDeployArgs(args) {
  const { flags, positionals } = parseFlags(args, { "--adopt-milestone": { test: (v) => POSITIVE_INT.test(v) } });
  if (positionals.length !== 1) throw new DeployError(2, USAGE);
  const adopt = flags.get("--adopt-milestone");
  return { file: positionals[0], adopt: adopt === undefined ? undefined : Number(adopt) };
}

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

// The opening that deploy and reconcile share: the plan, its record, and the rows to build. `context.checked` is set once the config has passed, so a run of several plans reads it once.
function loadPlan(file, context = {}) {
  const slug = planSlug(file);
  const plan = parsePlanFile(file);
  // The rewrite replaces only a hash followed by letters and digits, so any other tag could be neither rewritten nor found left over.
  const odd = plan.issues.find((i) => !DEPLOY_TAG.test(i.tag));
  if (odd !== undefined) throw new DeployError(2, `deploy: plan tag ${oneLine(odd.tag)} must match #[A-Za-z0-9]+`);
  if (context.checked !== true) {
    checkConfig();
    context.checked = true;
  }
  const recordFile = recordPath(slug);
  const prior = readRecord(recordFile);
  // A parked, dropped or dependent row opens no issue, and its tag is no plan tag for the rewrite or the clean check.
  const { parked, skipped, rows } = sortRows(plan);
  const planTags = new Set(rows.map((r) => r.tag));
  const priorEntry = (tag) => (prior !== null && Object.hasOwn(prior.issues, tag) ? prior.issues[tag] : undefined);
  return { slug, plan, recordFile, prior, priorEntry, parked, skipped, rows, planTags };
}

function checkConfig() {
  try {
    readConfig(process.cwd());
  } catch (err) {
    if (err && err.name === "ConfigError") throw new DeployError(2, err.message);
    throw err;
  }
}

// The recorded number, then the number the plan reports, then the exact title over every milestone in every state; a number that names no milestone falls through.
function resolveMilestone(plan, record, milestones, adopt) {
  const adoptee = adopt === undefined ? undefined : milestones.find((m) => m.number === adopt);
  if (adopt !== undefined && (adoptee === undefined || adoptee.title !== plan.milestoneTitle))
    throw new DeployError(
      2,
      adoptee === undefined
        ? `deploy: --adopt-milestone ${adopt} names no milestone`
        : `deploy: --adopt-milestone ${adopt} has a title other than the plan's exact title`,
    );
  const byNumber = (n) => (n === null || n === undefined ? undefined : milestones.find((m) => m.number === n));
  const known = byNumber(record?.milestone) ?? byNumber(plan.milestoneNumber);
  if (known !== undefined) return { milestone: known, issues: null };
  const same = milestones.filter((m) => m.title === plan.milestoneTitle);
  if (same.length === 0) return { milestone: null, issues: [] };
  if (adoptee !== undefined) return { milestone: adoptee, issues: null };
  // A kill between the milestone create and its record leaves exactly this milestone: empty, and still described as the plan wrote it.
  if (record !== null && record.milestone === null && same.length === 1) {
    const issues = readIssues(same[0].number);
    if (issues.length === 0 && (same[0].description ?? "") === plan.waves) return { milestone: same[0], issues };
  }
  throw new DeployError(
    3,
    "",
    same.map((m) => `milestone #${m.number} (${m.state}) has the plan's exact title; rerun with --adopt-milestone ${m.number} to adopt it\n`).join(""),
    same.map((m) => ({ number: m.number, state: m.state })),
  );
}

function runDeploy(args) {
  const { file, adopt } = parseDeployArgs(args);
  if (path.basename(file).startsWith("roadmap-")) return runRoadmapDeploy(file, adopt);
  const r = deployPlan(file, adopt);
  process.stdout.write(r.out);
  process.stderr.write(r.err);
  return r.code;
}

// Deploys one plan and returns what the run prints and its exit code: 0, or 4 when a plan tag is left in a body. Any other failure is thrown. `context` is shared by the plans of one roadmap run, so it holds the milestone list once; `ids` is the issue id of each row's issue, for the roadmap's links.
function deployPlan(file, adopt, context = {}) {
  const warnings = [];
  try {
    return deployRun(file, adopt, context, warnings);
  } catch (err) {
    if (err instanceof DeployError) err.warnings = warnings.join("");
    throw err;
  }
}

function deployRun(file, adopt, context, warnings) {
  const { slug, plan, recordFile, prior, priorEntry, parked, skipped, rows, planTags } = loadPlan(file, context);
  const redLines = plan.issues
    .filter((i) => parked.has(i.tag))
    .map((i) => `🔴 ${i.tag} ${oneLine(i.title)}: ${questionFor(i.tag, slug)}`);

  // Every read finishes before the first write.
  context.milestones ??= readMilestones();
  const resolved = resolveMilestone(plan, prior, context.milestones, adopt);
  const candidates = resolved.milestone === null ? [] : (resolved.issues ?? readIssues(resolved.milestone.number));
  const permissions = Object.create(null);
  const matched = matchRows(rows, prior?.issues ?? {}, candidates, examiner(permissions));
  const toCreate = rows.filter((r) => !matched.has(r.tag));
  const missing = missingLabels(labelsOf(toCreate));
  const comment = planComment(plan, redLines, permissions, warnings);

  const entries = new Map();
  const ids = new Map();
  for (const [tag, { candidate }] of matched) {
    const recorded = priorEntry(tag);
    entries.set(tag, { number: candidate.number, body: recorded?.number === candidate.number ? recorded.body : null });
    ids.set(candidate.number, candidate.id);
  }
  let milestoneNumber = resolved.milestone === null ? null : resolved.milestone.number;
  const persist = (clean = false) =>
    writeRecord(recordFile, {
      milestone: milestoneNumber,
      clean,
      issues: Object.fromEntries(rows.filter((r) => entries.has(r.tag)).map((r) => [r.tag, entries.get(r.tag)])),
    });

  // Writes.
  persist();
  let liveDescription;
  if (milestoneNumber === null) {
    milestoneNumber = createMilestone(plan);
    context.milestones.push({ number: milestoneNumber, title: plan.milestoneTitle, state: "open", description: plan.waves });
    liveDescription = plan.waves;
    persist();
  } else {
    liveDescription = resolved.milestone.description ?? "";
  }
  ensureLabels(missing);
  const createdTags = new Set();
  for (const row of toCreate) {
    const created = createIssue({ title: row.title, body: row.body, labels: appliedLabels(row), milestone: milestoneNumber }, row.tag);
    entries.set(row.tag, { number: created.number, body: row.body });
    ids.set(created.number, created.id);
    createdTags.add(row.tag);
    persist();
  }

  const numbers = new Map(rows.map((r) => [r.tag, entries.get(r.tag).number]));
  const status = new Map();
  const holds = [];
  for (const row of rows) {
    const entry = entries.get(row.tag);
    const target = rewriteTags(row.body, numbers);
    const made = createdTags.has(row.tag);
    const live = made ? row.body : matched.get(row.tag).facts.body;
    const where = `issue #${entry.number}`;
    if (!made && matched.get(row.tag).candidate.state === "closed") {
      status.set(row.tag, "closed");
      holds.push({ where, text: live });
    } else if (norm(live) === norm(target)) {
      entry.body = target;
      status.set(row.tag, made ? "created" : "matched");
      holds.push({ where, text: target });
    } else if ((entry.body !== null && norm(live) === norm(entry.body)) || norm(live) === norm(row.body)) {
      ghWrite(writeArgs(`issues/${entry.number}`, "PATCH"), { body: target }, row.tag);
      entry.body = target;
      persist();
      status.set(row.tag, made ? "created" : "matched");
      holds.push({ where, text: target });
    } else {
      status.set(row.tag, "kept");
      holds.push({ where, text: live });
    }
  }

  const description = targetDescription(plan.waves, numbers, liveDescription);
  if (norm(description) !== norm(liveDescription))
    ghWrite(writeArgs(`milestones/${milestoneNumber}`, "PATCH"), { description }, "description patch");
  holds.push({ where: "the milestone description", text: description });
  if (comment !== null) ghWrite(writeArgs(`issues/${comment.n}/comments`, "POST"), { body: comment.body }, `comment on #${comment.n}`);

  const remaining = holds.flatMap((h) => findTags(h.text, planTags).map((f) => `deploy: plan tag ${f.tag} is left in ${h.where}, line ${f.line}\n`));
  persist(remaining.length === 0);
  const cell = (i) =>
    parked.has(i.tag) ? "\tparked" : skipped.has(i.tag) ? "\tskipped" : `${entries.get(i.tag).number}\t${status.get(i.tag)}`;
  const printed = redLines.map((l) => `${l}\n`).join("") + plan.issues.map((i) => `${i.tag}\t${cell(i)}\n`).join("");
  const err = warnings.join("") + remaining.join("");
  return remaining.length > 0
    ? { code: 4, out: printed, err, adoptable: [], ids }
    : { code: 0, out: `${printed}clean\n`, err, adoptable: [], ids };
}

// ---- read-body

function runReadBody(args) {
  const { flags, positionals } = parseFlags(args, { "--comments": { test: nonEmpty } });
  const commentsFile = flags.get("--comments");
  if (positionals.length !== 2 || !POSITIVE_INT.test(positionals[0]) || positionals[1] === "") throw new DeployError(2, USAGE);
  const n = Number(positionals[0]);
  const permissions = Object.create(null);
  const { facts, outside } = readExamined(n, permissions);
  if (outside) throw new DeployError(6, `deploy: #${n} holds text from an account without write access`);
  try {
    fs.writeFileSync(positionals[1], facts.body, "utf8");
  } catch {
    throw new DeployError(2, `deploy: cannot write ${fold(positionals[1])}`);
  }
  if (commentsFile !== undefined) {
    // The same read that judged the issue: `permissions` holds one answer for every comment author, and a deleted account has no login.
    const kept = facts.comments
      .filter((c) => c.author !== null && hasWriteAccess(permissions[c.author]))
      .map((c) => ({ login: c.author, createdAt: c.createdAt, body: c.body }))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    try {
      fs.writeFileSync(commentsFile, `${JSON.stringify(kept, null, 2)}\n`, "utf8");
    } catch {
      // Neither file stands on a nonzero exit.
      for (const file of [positionals[1], commentsFile]) {
        try {
          fs.unlinkSync(file);
        } catch {
          // The file was never created.
        }
      }
      throw new DeployError(2, `deploy: cannot write ${fold(commentsFile)}`);
    }
  }
  process.stdout.write(`${sha256(facts.body)}\n`);
  return 0;
}

// ---- apply-body

const HEX64 = /^[0-9a-fA-F]{64}$/;

function parseApplyArgs(args) {
  const { flags, positionals } = parseFlags(args, { "--expect": { test: (v) => HEX64.test(v) } });
  const [n, file] = positionals;
  const expect = flags.get("--expect");
  // gh reads a body file named "-" as standard input.
  if (positionals.length !== 2 || !POSITIVE_INT.test(n) || file === "" || file === "-" || expect === undefined)
    throw new DeployError(2, USAGE);
  return { n: Number(n), file, expect: expect.toLowerCase() };
}

function runApplyBody(args) {
  const { n, file, expect } = parseApplyArgs(args);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new DeployError(2, `deploy: cannot read ${fold(file)}`);
  }
  if (text.trim() === "") throw new DeployError(2, `deploy: ${fold(file)} holds no text`);
  const seen = atIssue(n, () => readExamined(n, Object.create(null)));
  // The outside check comes first: reading the issue again and retrying cannot release an outside issue.
  if (seen.outside) throw new DeployError(6, `deploy: #${n} holds text from an account without write access`);
  const live = sha256(seen.facts.body);
  if (live !== expect) throw new DeployError(5, `deploy: #${n} changed since the read; read it again`, `${live}\n`);
  if (norm(text) === norm(seen.facts.body)) {
    process.stdout.write(`${n}\tunchanged\n`);
    return 0;
  }
  const r = spawnTool("gh", ["issue", "edit", String(n), "--body-file", file]);
  if (!r.ok) throw new DeployError(4, `deploy: gh issue edit: ${oneLine(r.problem)} (issue #${n})`);
  process.stdout.write(`${n}\tedited\n`);
  return 0;
}

// ---- pending

// A plan file is undeployed when parse rejects it, its record is absent or unreadable or not clean, or a row that is neither parked, dropped nor dependent on one has no issue number.
function isUndeployed(dir, name, slug) {
  let plan;
  try {
    plan = parsePlanFile(path.join(dir, name));
  } catch (err) {
    if (err instanceof DeployError) return true;
    throw err;
  }
  let record;
  try {
    record = readRecord(recordPath(slug));
  } catch (err) {
    if (err instanceof DeployError) return true;
    throw err;
  }
  return record === null || record.clean !== true || sortRows(plan).rows.some((r) => !Object.hasOwn(record.issues, r.tag));
}

function runPending(args) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length !== 0) throw new DeployError(2, USAGE);
  const dir = path.join(process.cwd(), FEEDER_DIR);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return 0;
    throw new DeployError(2, `deploy: cannot read ${FEEDER_DIR}`);
  }
  const names = entries.filter((e) => e.isFile() && PLAN_NAME.test(e.name)).map((e) => e.name).sort();
  const roadmaps = pendingRoadmaps(dir, entries);
  const open = names.filter((name) => !roadmaps.named.has(name) && isUndeployed(dir, name, PLAN_NAME.exec(name)[1]));
  process.stdout.write([...open, ...roadmaps.open].sort().map((name) => `${FEEDER_DIR}/${name}\n`).join(""));
  return 0;
}

// ---- backlink

function runBacklink(args) {
  if (args.length < 1 || args.length > 2 || args[0].startsWith("--")) throw new DeployError(2, USAGE);
  const [file, url] = args;
  if (url !== undefined && !CARD_URL.test(url)) throw new DeployError(2, `deploy: not a Trello card URL: ${oneLine(url)}`);
  const record = readRecord(recordPath(planSlug(file)));
  if (record === null || record.milestone === null)
    throw new DeployError(2, `deploy: no milestone number in the deploy record of ${fold(file)}`);
  const live = gh(["api", `${API}milestones/${record.milestone}`], { check: validMilestone });
  const description = norm(live.description ?? "");
  const found = backLinkPattern().exec(description.split("\n").at(-1));
  if (url === undefined) {
    if (found !== null) process.stdout.write(`${found[1]}\n`);
    return 0;
  }
  if (found !== null) return 0;
  const line = backLinkTemplate().replace("<card-url>", () => url);
  ghWrite(
    writeArgs(`milestones/${record.milestone}`, "PATCH"),
    { description: description === "" ? line : `${description}\n\n${line}` },
    "back-link write",
  );
  return 0;
}

// ---- file

const FILE_FLAGS = ["--body", "--title-file", "--milestone"];
const FILE_ISSUE = "#file";

function parseFileArgs(args) {
  const spec = Object.fromEntries(FILE_FLAGS.map((flag) => [flag, { test: nonEmpty }]));
  spec["--label"] = {
    many: true,
    test: (value) => {
      if (value !== "" && !APPLIED.includes(value))
        throw new DeployError(2, `deploy: --label must be one of ${APPLIED.join(", ")}: ${oneLine(value)}`);
      return value !== "";
    },
  };
  const { flags, positionals } = parseFlags(args, spec);
  if (positionals.length !== 0 || !FILE_FLAGS.every((flag) => flags.has(flag)) || !POSITIVE_INT.test(flags.get("--milestone")))
    throw new DeployError(2, USAGE);
  return {
    body: flags.get("--body"),
    titleFile: flags.get("--title-file"),
    milestone: Number(flags.get("--milestone")),
    labels: [...new Set(flags.get("--label") ?? [])],
  };
}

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

// Every read finishes before the first write, and a match writes nothing: `closed` is listed and never reopened.
function runFile(args) {
  const { body, titleFile, milestone, labels } = parseFileArgs(args);
  const text = readTextFile(body);
  if (text.trim() === "") throw new DeployError(2, `deploy: the body file ${fold(body)} is empty`);
  const title = readTitle(titleFile);

  const candidates = readIssues(milestone);
  const permissions = Object.create(null);
  const found = matchRows([{ tag: FILE_ISSUE, title }], {}, candidates, examiner(permissions));
  if (found.has(FILE_ISSUE)) {
    const { candidate } = found.get(FILE_ISSUE);
    process.stdout.write(`${candidate.number}\t${candidate.state === "closed" ? "closed" : "matched"}\n`);
    return 0;
  }
  const wanted = [BUG_LABEL.name, ...labels];
  ensureLabels(missingLabels(wanted));
  const created = createIssue({ title, body: text, labels: wanted, milestone }, "issue create");
  process.stdout.write(`${created.number}\tcreated\n`);
  return 0;
}

// ---- roadmap deploy

const { parseManifest, renderManifest, normalize } = require("./roadmap.js");
const epicOrder = require("../contracts/md-epic-order.js");

const ROADMAP_NAME = /^roadmap-.+\.md$/;
const PLAN_PATH = /^\.milestone-feeder\/(plan-[a-z0-9]+(?:-[a-z0-9]+)*\.md)$/;
// The sub-issues endpoint refuses a parent's hundred-and-first link.
const LINK_CAP = 100;

// The manifest is read through roadmap.js only; a rejection prints what `roadmap.js parse` prints.
function readManifest(file) {
  let text;
  try {
    text = readText(file);
  } catch {
    throw new DeployError(2, `roadmap: cannot read manifest ${fold(file)}`);
  }
  try {
    return parseManifest(text, file);
  } catch (err) {
    if (err && err.name === "RoadmapError") throw new DeployError(2, `roadmap: ${err.message}`);
    throw err;
  }
}

// One entry per milestone in build order, each with its plan file path checked before the first deploy.
function roadmapEntries(manifest) {
  return [...manifest.milestones]
    .sort((a, b) => a.position - b.position)
    .map((m) => {
      const where = `deploy: build-order position ${m.position}`;
      if (m.planFile === "pending") throw new DeployError(4, `${where} has no plan file`);
      const found = PLAN_PATH.exec(m.planFile);
      if (found === null)
        throw new DeployError(2, `${where}: the plan file must be .milestone-feeder/plan-<slug>.md: ${oneLine(m.planFile)}`);
      if (!fs.existsSync(m.planFile)) throw new DeployError(4, `${where} has no plan file: ${m.planFile}`);
      return { position: m.position, planFile: m.planFile, slug: PLAN_NAME.exec(found[1])[1] };
    });
}

// Each milestone is deployed by the single-plan deploy, so its rows and exit code come back whole and a complete record writes nothing. A failure keeps its exit code and each of its lines, prefixed with the position.
function deployEntry(entry, context) {
  const where = `deploy: build-order position ${entry.position}`;
  let r;
  try {
    r = deployPlan(entry.planFile, undefined, context);
  } catch (err) {
    if (!(err instanceof DeployError)) throw new DeployError(4, `${where}: ${oneLine(err.message)}`);
    r = { code: err.code, out: err.out, err: `${err.warnings}${err.message === "" ? "" : `${err.message}\n`}`, adoptable: err.adoptable };
  }
  if (r.code === 0) return { rows: r.out.split("\n").filter((l) => l !== "" && l !== "clean"), ids: r.ids, warnings: r.err };
  const lines =
    r.code === 3 && r.adoptable.length > 0
      ? r.adoptable.map(
          (m) => `${where}: milestone #${m.number} (${m.state}) has the plan's exact title. Run first: deploy.js deploy ${entry.planFile} --adopt-milestone ${m.number}`,
        )
      : `${r.out}${r.err}`
          .split("\n")
          .filter((l) => l.trim() !== "")
          .map((line) => `${where}: ${oneLine(line.replace(/^deploy: /, ""))}`);
  throw new DeployError(r.code, lines.length > 0 ? lines.join("\n") : `${where}: the deploy failed`);
}

// The issues of the record in its own order, so the first of every milestone can come first.
function recordedMilestone(entry) {
  const record = readRecord(recordPath(entry.slug));
  if (record === null || record.milestone === null)
    throw new DeployError(4, `deploy: build-order position ${entry.position}: the deploy record of ${entry.planFile} holds no milestone number`);
  return { number: record.milestone, issues: Object.values(record.issues).map((e) => e.number) };
}

// The first issue of every milestone in manifest order, then the rest milestone by milestone.
function orderChildren(lists) {
  const ordered = [...lists.map((l) => l[0]).filter((n) => n !== undefined), ...lists.flatMap((l) => l.slice(1))];
  return [...new Set(ordered)];
}

// The receipt issue and each `md-epic` issue with the exact title are read by `examine`, and an outside one is never matched.
function findParent(manifest) {
  const listed = ghPages("issues?labels=md-epic&state=all", validIssue, "gh api issues md-epic").filter((i) => i.pull_request === undefined);
  const receipt = manifest.parentIssue;
  let candidates = listed;
  if (receipt !== undefined && !listed.some((i) => i.number === receipt)) {
    const item = readIssue(receipt);
    if (item.pull_request === undefined) candidates = [...listed, item];
  }
  const row = { tag: "parent", title: manifest.parentTitle };
  const found = matchRows([row], receipt === undefined ? {} : { parent: { number: receipt } }, candidates, examiner(Object.create(null))).get("parent");
  return found === undefined ? null : { number: found.candidate.number, state: found.candidate.state, body: found.facts.body };
}

// A 404 answers that the issue has no parent; any other failure is not an answer.
function parentOf(n) {
  const value = atIssue(n, () => gh(["api", `${API}issues/${n}/parent`], { check: hasNumber, what: `gh api issues/${n}/parent`, notFound: true }));
  return value === null ? null : value.number;
}

// Links the children up to the cap and returns how many were left out. The parent's own links are read once and count toward the cap. `ids` holds the id of each child's issue, as the deploys read or created it.
function linkChildren(parent, ordered, fetchExisting, ids) {
  if (ordered.length === 0) return 0;
  const existing = new Set(
    fetchExisting ? ghPages(`issues/${parent}/sub_issues`, hasNumber, `gh api issues/${parent}/sub_issues`).map((i) => i.number) : [],
  );
  let count = existing.size;
  let left = 0;
  for (const child of ordered) {
    if (existing.has(child)) continue;
    if (count >= LINK_CAP) {
      left++;
      continue;
    }
    const other = parentOf(child);
    if (other === parent) {
      count++;
      continue;
    }
    if (other !== null) {
      process.stderr.write(`deploy: #${child} already has parent #${other}, so it is not linked to parent #${parent}\n`);
      continue;
    }
    const id = ids.get(child);
    if (!Number.isSafeInteger(id) || id <= 0) throw new DeployError(4, `deploy: #${child} has no issue id to link`);
    ghWrite(["api", `${API}issues/${parent}/sub_issues`, "--method", "POST", "-F", `sub_issue_id=${id}`], {}, `link #${child} to parent #${parent}`);
    count++;
  }
  return left;
}

// Written last, from a fresh read of the manifest, so a manifest with a receipt always has a finished parent.
function writeReceipt(file, parent) {
  const fresh = readManifest(file);
  if (fresh.parentIssue === parent) return;
  const text = renderManifest(normalize({ ...fresh, parentIssue: parent }));
  writeText(file, text);
}

function runRoadmapDeploy(file, adopt) {
  if (adopt !== undefined) throw new DeployError(2, "deploy: --adopt-milestone names one milestone, so it cannot be used with a manifest");
  const manifest = readManifest(file);
  for (const [key, label] of [["parentTitle", "Parent title:"], ["parentIntro", "Parent intro:"]])
    if (manifest[key] === undefined) throw new DeployError(2, `deploy: the manifest has no ${label} value`);
  // The driver reads the parent's block, so an intro that hides it (an open fence or comment) is refused before any write.
  let probe;
  try {
    probe = epicOrder.parse(`${manifest.parentIntro}\n\n${epicOrder.render([1])}`);
  } catch {
    probe = null;
  }
  if (probe === null || probe.length !== 1 || probe[0] !== 1)
    throw new DeployError(2, "deploy: Parent intro: hides the md-epic-order block, which the driver cannot read");
  checkConfig();
  const entries = roadmapEntries(manifest);

  const lists = [];
  const numbers = [];
  const ids = new Map();
  const context = { checked: true };
  for (const entry of entries) {
    const done = deployEntry(entry, context);
    process.stdout.write(`milestone\t${entry.position}\t${entry.planFile}\n${done.rows.map((l) => `${l}\n`).join("")}`);
    process.stderr.write(done.warnings);
    for (const [number, id] of done.ids) ids.set(number, id);
    const recorded = recordedMilestone(entry);
    numbers.push(recorded.number);
    lists.push(recorded.issues);
  }

  let block;
  try {
    block = epicOrder.render(numbers);
  } catch (err) {
    throw new DeployError(4, `deploy: cannot render the md-epic-order block: ${oneLine(err.message)}`);
  }
  const body = `${manifest.parentIntro}\n\n${block}`;
  const found = findParent(manifest);
  if (found !== null && found.state === "closed") {
    process.stdout.write(`parent\t${found.number}\tclosed\n`);
    throw new DeployError(4, `deploy: parent #${found.number} is closed; it is not reopened and gets no write`);
  }
  let parent;
  let status;
  if (found === null) {
    ensureLabels(missingLabels(["md-epic"]));
    parent = createIssue({ title: manifest.parentTitle, body, labels: ["md-epic"] }, "parent create").number;
    status = "created";
  } else {
    parent = found.number;
    status = "matched";
    if (norm(found.body) !== norm(body)) ghWrite(writeArgs(`issues/${parent}`, "PATCH"), { body }, `parent body (issue #${parent})`);
  }
  const left = linkChildren(parent, orderChildren(lists), found !== null, ids);
  writeReceipt(file, parent);
  if (left > 0) process.stdout.write(`${left} left out\n`);
  process.stdout.write(`parent\t${parent}\t${status}\nclean\n`);
  return 0;
}

// A manifest is undeployed when it has no receipt, a plan file it names is undeployed, or parse rejects it; every plan file it names is hidden from the list.
function pendingRoadmaps(dir, entries) {
  const open = [];
  const named = new Set();
  for (const name of entries.filter((e) => e.isFile() && ROADMAP_NAME.test(e.name)).map((e) => e.name)) {
    let manifest;
    try {
      manifest = readManifest(path.join(dir, name));
    } catch (err) {
      if (!(err instanceof DeployError)) throw err;
      open.push(name);
      continue;
    }
    let undeployed = manifest.parentIssue === undefined;
    for (const m of manifest.milestones) {
      const found = PLAN_PATH.exec(m.planFile);
      if (found === null) {
        undeployed = true;
        continue;
      }
      named.add(found[1]);
      if (!undeployed && isUndeployed(dir, found[1], PLAN_NAME.exec(found[1])[1])) undeployed = true;
    }
    if (undeployed) open.push(name);
  }
  return { open, named };
}

// ---- reconcile

const { runtimeDir } = require("../contracts/runtime-dir.js");

const RECONCILE_RED = "🔴";
const withNewline = (text) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);
const sameBody = (a, b) => norm(a) === norm(b);
const labelNames = (issue) =>
  (Array.isArray(issue.labels) ? issue.labels : []).map((l) => (typeof l === "string" ? l : isObject(l) ? l.name : undefined));

// The one place reconcile starts git. The merge and the diff read files of the run folder only.
const startGit = (args, cwd) => spawnTool("git", args, { cwd });

// <run> is a UTC stamp, as in the plan skill; a run folder that is a link is never written through.
function makeRunFolder() {
  try {
    const stamp = new Date().toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");
    const dir = path.join(runtimeDir("feeder", process.cwd()), stamp);
    try {
      fs.mkdirSync(dir);
    } catch (err) {
      if (err.code !== "EEXIST" || !fs.lstatSync(dir).isDirectory()) throw err;
    }
    return dir;
  } catch (err) {
    throw new DeployError(4, `deploy: cannot make the run folder: ${oneLine(err.message)}`);
  }
}

// Each call writes its bodies into the one run folder, made on the first call, with the BOM removed, CRLF changed to LF and trailing newlines replaced by one LF.
function bodyWriter() {
  let dir = null;
  return (files) => {
    if (dir === null) dir = makeRunFolder();
    try {
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), `${norm(text)}\n`);
    } catch {
      throw new DeployError(4, `deploy: cannot write ${fold(dir)}`);
    }
    return dir;
  };
}

// The files differ when git diff --no-index exits 1; any other exit stops the run before the write it belongs to.
function diffOf(dir) {
  const r = startGit(
    ["-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "--no-index", "--no-color", "--no-ext-diff", "--", "live.md", "plan.md"],
    dir,
  );
  if (r.status !== 1) throw new DeployError(4, `deploy: git diff exited ${r.status}`);
  return withNewline(r.stdout.replace(/\r/g, ""));
}

// Only exit 0 is a clean merge; a conflict count, a git error and a signal all keep the live body.
function mergeOf(dir) {
  const r = startGit(["merge-file", "-p", "-L", "live", "-L", "base", "-L", "plan", "live.md", "base.md", "plan.md"], dir);
  return r.status === 0 ? r.stdout : null;
}

function runReconcile(args) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length !== 1 || positionals[0] === "") throw new DeployError(2, USAGE);
  const file = positionals[0];
  const { plan, recordFile, prior, priorEntry, parked, skipped, rows, planTags } = loadPlan(file);

  // Every read finishes before the first write.
  const milestones = readMilestones();
  // A null title matches no milestone, so only the recorded number and the plan's number can resolve: update never adopts by title.
  const resolved = resolveMilestone({ ...plan, milestoneTitle: null }, prior, milestones, undefined);
  if (resolved.milestone === null)
    throw new DeployError(
      3,
      "",
      `${RECONCILE_RED} No milestone resolves for ${oneLine(fold(file))}, and update never creates one. Run /milestone-feeder:create "${oneLine(fold(file))}" first.\n`,
    );
  const milestoneNumber = resolved.milestone.number;
  const candidates = readIssues(milestoneNumber);
  const inspect = examiner(Object.create(null));
  const matched = matchRows(rows, prior?.issues ?? {}, candidates, inspect);
  const toCreate = rows.filter((r) => !matched.has(r.tag));
  const missing = missingLabels(labelsOf(toCreate));

  // A row the plan marks parked or dropped keeps its issue, so that number is held; an open issue no row holds is reported, except a filed bug.
  const held = new Set([...matched.values()].map((m) => m.candidate.number));
  for (const i of plan.issues) {
    const entry = priorEntry(i.tag);
    if ((parked.has(i.tag) || skipped.has(i.tag)) && entry !== undefined) held.add(entry.number);
  }
  const strays = candidates
    .filter((c) => c.state === "open" && !held.has(c.number) && !labelNames(c).includes("bug"))
    .map((c) => {
      const seen = inspect(c);
      return `${RECONCILE_RED} Issue #${c.number}${seen.outside ? "" : ` ${oneLine(seen.facts.title)}`}: open in the milestone, and the plan no longer holds it.`;
    });

  const entries = new Map(Object.entries(prior?.issues ?? {}).map(([tag, e]) => [tag, { number: e.number, body: e.body }]));
  for (const [tag, { candidate }] of matched) {
    const recorded = priorEntry(tag);
    entries.set(tag, { number: candidate.number, body: recorded?.number === candidate.number ? recorded.body : null });
  }
  // The record file is written only when its content changes, so a run with nothing to do leaves it as it was.
  let wrote = false;
  let last = prior === null ? null : JSON.stringify(prior);
  const persist = (clean) => {
    const next = { milestone: milestoneNumber, clean, issues: Object.fromEntries(entries) };
    const text = JSON.stringify(next);
    if (text === last) return;
    writeRecord(recordFile, next);
    last = text;
  };
  const midRun = () => persist(wrote ? false : (prior?.clean ?? false));

  // Writes. Every missing row is created first, so each tag rewrite sees every issue number.
  if (missing.length > 0) {
    ensureLabels(missing);
    wrote = true;
  }
  const createdTags = new Set();
  for (const row of toCreate) {
    const created = createIssue({ title: row.title, body: row.body, labels: appliedLabels(row), milestone: milestoneNumber }, row.tag);
    entries.set(row.tag, { number: created.number, body: row.body });
    createdTags.add(row.tag);
    wrote = true;
    midRun();
  }

  const numbers = new Map(rows.map((r) => [r.tag, entries.get(r.tag).number]));
  const bodies = bodyWriter();
  const report = new Map();
  const holds = [];
  const conflicts = [];
  for (const row of rows) {
    const entry = entries.get(row.tag);
    const target = rewriteTags(row.body, numbers);
    const where = `issue #${entry.number}`;
    const done = (status, text, extra = "") => {
      report.set(row.tag, `${row.tag}\t${entry.number}\t${status}\n${extra}`);
      holds.push({ where, text });
    };
    const patch = (body) => {
      ghWrite(writeArgs(`issues/${entry.number}`, "PATCH"), { body }, row.tag);
      wrote = true;
    };
    if (createdTags.has(row.tag)) {
      if (!sameBody(row.body, target)) patch(target);
      entry.body = target;
      midRun();
      done("created", target);
      continue;
    }
    const { candidate, facts } = matched.get(row.tag);
    const live = facts.body;
    if (candidate.state === "closed") {
      done("closed", live);
      continue;
    }
    const planPatch = () => {
      const diff = diffOf(bodies({ "live.md": live, "plan.md": target }));
      patch(target);
      entry.body = target;
      midRun();
      done("patched", target, diff);
    };
    const base = entry.body;
    if (sameBody(live, target)) {
      entry.body = target;
      midRun();
      done("matched", target);
    } else if (base === null) {
      // A live body equal to the plan body before the rewrite is what create left when a kill came before its edit pass; any other is kept and the record starts from the plan.
      if (sameBody(live, row.body)) {
        planPatch();
      } else {
        entry.body = target;
        midRun();
        done("kept", live);
      }
    } else if (sameBody(live, base)) {
      planPatch();
    } else if (sameBody(target, base)) {
      done("kept", live);
    } else {
      const dir = bodies({ "live.md": live, "base.md": base, "plan.md": target });
      const merged = mergeOf(dir);
      if (merged === null) {
        conflicts.push(`${RECONCILE_RED} ${row.tag} (${where}): the same line changed on GitHub and in the plan, so the live body is unchanged. Make the two agree.`);
        done("conflict", live, diffOf(dir));
      } else {
        if (!sameBody(merged, live)) patch(merged);
        entry.body = target;
        midRun();
        done("merged", merged, withNewline(merged));
      }
    }
  }

  const remaining = holds.flatMap((h) => findTags(h.text, planTags).map((f) => `reconcile: plan tag ${f.tag} is left in ${h.where}, line ${f.line}\n`));
  persist(remaining.length === 0);
  const listed = plan.issues.map((i) => {
    if (!parked.has(i.tag) && !skipped.has(i.tag)) return report.get(i.tag);
    const entry = priorEntry(i.tag);
    return `${i.tag}\t${entry === undefined ? "" : entry.number}\t${parked.has(i.tag) ? "parked" : "skipped"}\n`;
  });
  process.stdout.write(listed.join("") + [...conflicts, ...strays].map((l) => `${l}\n`).join(""));
  process.stderr.write(remaining.join(""));
  return 0;
}

// One line per subcommand; later subcommands add theirs here.
const SUBCOMMANDS = {
  deploy: runDeploy,
  pending: runPending,
  backlink: runBacklink,
  "read-body": runReadBody,
  "apply-body": runApplyBody,
  file: runFile,
  reconcile: runReconcile,
};

function main(argv) {
  const [sub, ...rest] = argv;
  try {
    if (typeof sub !== "string" || !Object.hasOwn(SUBCOMMANDS, sub)) throw new DeployError(2, USAGE);
    return SUBCOMMANDS[sub](rest);
  } catch (err) {
    if (!(err instanceof DeployError)) throw err;
    if (err.out !== "") process.stdout.write(err.out);
    process.stderr.write(err.warnings);
    if (err.message !== "") process.stderr.write(`${err.message}\n`);
    return err.code;
  }
}

module.exports = {
  main,
  SUBCOMMANDS,
  QUERY,
  matchRows,
  createIssue,
  createMilestone,
  rewriteTags,
  findTags,
  dependencyText,
  deployEntry,
  readRecord,
  writeRecord,
  loadFacts,
  examine,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
