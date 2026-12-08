"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { hasWriteAccess } = require("../contracts/outside.js");
const { runRoadmapDeploy, deployEntry: deployRoadmapEntry, pendingRoadmaps } = require("./deploy-roadmap.js");
const { runReconcile } = require("./deploy-reconcile.js");
const {
  DeployError,
  USAGE,
  FEEDER_DIR,
  API,
  PLAN_NAME,
  APPLIED,
  POSITIVE_INT,
  REPO_PATTERN,
  QUERY,
  BUG_LABEL,
  CROSS_REPO_LABEL,
  sha256,
  parseFlags,
  nonEmpty,
  withRepo,
  gh,
  ghWrite,
  ghPages,
  atIssue,
  writeArgs,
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
  priorEntryFor,
  rewriteTags,
  findTags,
  closedWarning,
  backLinkTemplate,
  backLinkPattern,
  dependencyText,
  cutHandChecks,
  postHandChecks,
  readRecord,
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
  checkRepoGroups,
  loadPlan,
  resolveMilestone,
  isUndeployed,
} = require("./lib/deploy-core.js");
const { spawnTool } = require("./lib/spawn.js");
const { stripBom, normBody: norm, CARD_URL, CONTROL, oneLine, foldPath: fold, isObject, readText } = require("./lib/text.js");

const NO_QUESTION = "no question recorded";

// ---- parked and skipped rows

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

// ---- deploy

function parseDeployArgs(args) {
  const { flags, positionals } = parseFlags(args, { "--adopt-milestone": { test: (v) => POSITIVE_INT.test(v) } });
  if (positionals.length !== 1) throw new DeployError(2, USAGE);
  const adopt = flags.get("--adopt-milestone");
  return { file: positionals[0], adopt: adopt === undefined ? undefined : Number(adopt) };
}

function runDeploy(args) {
  const { file, adopt } = parseDeployArgs(args);
  if (path.basename(file).startsWith("roadmap-")) return runRoadmapDeploy(file, adopt, deployPlan);
  const r = deployPlan(file, adopt, { repoGroups: true });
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

const deployEntry = (entry, context) => deployRoadmapEntry(entry, context, deployPlan);

const redLinesOf = (plan, parked, slug) =>
  plan.issues.filter((i) => parked.has(i.tag)).map((i) => `🔴 ${i.tag} ${oneLine(i.title)}: ${questionFor(i.tag, slug)}`);

function deployRun(file, adopt, context, warnings) {
  const loaded = loadPlan(file, context);
  if (loaded.repos !== undefined) return deployRepos(loaded, adopt, warnings);
  const { slug, plan, recordFile, parked } = loaded;
  const redLines = redLinesOf(plan, parked, slug);
  const permissions = Object.create(null);
  const done = deployUnit(loaded, {
    adopt,
    warnings,
    permissions,
    redLines,
    cache: context,
    comment: () => planComment(plan, redLines, permissions, warnings),
    save: (entry) => writeRecord(recordFile, entry),
  });
  const err = warnings.join("") + done.remaining.join("");
  return done.remaining.length > 0
    ? { code: 4, out: done.printed, err, adoptable: [], ids: done.ids }
    : { code: 0, out: `${done.printed}clean\n`, err, adoptable: [], ids: done.ids };
}

// The lines of an exit 3, each naming the repo whose milestone it offers.
const namedLines = (text, repo) =>
  text
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => `${repo}: ${l}\n`)
    .join("");

// Each repo of a plan with repo groups is deployed by `deployUnit` under its own scope, in `## Repos` order, and the run stops at the first repo that ends in anything but clean, so no later repo is touched and a rerun resumes there. What the stopped repo printed before it ended stays on stdout, after the repo lines and rows before it.
function deployRepos(loaded, adopt, warnings) {
  const { slug, plan, recordFile, record, repos } = loaded;
  const red = new Map(repos.map((u) => [u.repo, redLinesOf(u.plan, u.parked, slug)]));
  const permissions = new Map(repos.map((u) => [u.repo, Object.create(null)]));
  // The epic is read once, in the home repo, before any repo's first write, and its comment holds the red lines of every repo.
  const posting = withRepo(plan.home, () => planComment(plan, [...red.values()].flat(), permissions.get(plan.home), warnings));
  // One milestone number cannot name a milestone in each repo, so the flag names one of the first repo that has none, else of the first.
  const target = (repos.find((u) => u.prior === null || u.prior.milestone === null) ?? repos[0]).repo;
  let out = "";
  for (const [at, u] of repos.entries()) {
    const head = `repo\t${u.repo}\n`;
    let done;
    try {
      done = withRepo(u.repo, () =>
        deployUnit(u, {
          cross: crossRefs(plan, repos.slice(0, at), record, u),
          adopt: u.repo === target ? adopt : undefined,
          warnings,
          permissions: permissions.get(u.repo),
          redLines: red.get(u.repo),
          // A milestone list read from one repo says nothing of another.
          cache: {},
          comment: () => (u.repo === plan.home ? posting : null),
          save: (entry) => {
            record.repos[u.repo] = { ...record.repos[u.repo], ...entry };
            writeRecord(recordFile, record);
          },
        }),
      );
    } catch (err) {
      if (err instanceof DeployError) err.out = `${out}${head}${err.code === 3 ? namedLines(err.out, u.repo) : err.out}`;
      throw err;
    }
    out += head + done.printed;
    if (done.remaining.length > 0) return { code: 4, out, err: warnings.join("") + done.remaining.join(""), adoptable: [], ids: new Map() };
  }
  return { code: 0, out: `${out}clean\n`, err: warnings.join(""), adoptable: [], ids: new Map() };
}

// The cross-repo references `<owner>/<name>#<tag>` of one repo's rows: `keys` holds one for every built row of another repo, so a reference left in a text is found, and `numbers` the number the record of each earlier repo holds for its row, so a reference to a later repo or to a row with no number is left as written. Read after the earlier repos are saved, because the record is that repo's own entry.
function crossRefs(plan, earlier, record, unit) {
  const keys = plan.issues
    .filter((i) => i.repo !== unit.repo && !unit.parked.has(i.tag) && !unit.skipped.has(i.tag))
    .map((i) => `${i.repo}${i.tag}`);
  const numbers = new Map();
  for (const e of earlier) {
    const issues = Object.hasOwn(record.repos, e.repo) ? record.repos[e.repo].issues : {};
    for (const row of e.rows) if (Object.hasOwn(issues, row.tag)) numbers.set(`${e.repo}${row.tag}`, issues[row.tag].number);
  }
  return { keys, numbers };
}

// One plan, or one repo of a plan, from its reads to its record entry. `save` writes the entry `{ milestone, clean, issues }`, `comment` answers the epic comment to post and `cache` holds the milestone list of the repo. `cross` holds the cross-repo references of a plan with repo groups.
function deployUnit(unit, { adopt, warnings, permissions, redLines, cache, comment: getComment, save, cross = { keys: [], numbers: new Map() } }) {
  const { plan, prior, priorBody, parked, skipped, rows, planTags } = unit;
  const tags = new Set([...planTags, ...cross.keys]);

  // Every read finishes before the first write.
  cache.milestones ??= readMilestones();
  const resolved = resolveMilestone(plan, prior, cache.milestones, adopt);
  const candidates = resolved.milestone === null ? [] : (resolved.issues ?? readIssues(resolved.milestone.number));
  const matched = matchRows(rows, prior?.issues ?? {}, candidates, examiner(permissions));
  const toCreate = rows.filter((r) => !matched.has(r.tag));
  const missing = missingLabels(labelsOf(toCreate));
  const comment = getComment();

  const entries = new Map();
  const ids = new Map();
  const titleOf = new Map(rows.map((r) => [r.tag, r.title]));
  for (const [tag, { candidate }] of matched) {
    entries.set(tag, { number: candidate.number, body: priorBody(tag, candidate.number), title: titleOf.get(tag) });
    ids.set(candidate.number, candidate.id);
  }
  // A parked or skipped row keeps the entry of its issue, as reconcile keeps it, so the issue stays held; a number a matched row holds this run is that row's alone.
  const taken = new Set([...entries.values()].map((e) => e.number));
  for (const row of plan.issues.filter((i) => parked.has(i.tag) || skipped.has(i.tag))) {
    const recorded = priorEntryFor(row, prior?.issues ?? {});
    if (recorded !== undefined && !taken.has(recorded.number)) entries.set(row.tag, { number: recorded.number, body: recorded.body, title: recorded.title });
  }
  let milestoneNumber = resolved.milestone === null ? null : resolved.milestone.number;
  const persist = (clean = false) =>
    save({
      milestone: milestoneNumber,
      clean,
      issues: Object.fromEntries(plan.issues.filter((i) => entries.has(i.tag)).map((i) => [i.tag, entries.get(i.tag)])),
    });

  // Writes.
  persist();
  let liveDescription;
  if (milestoneNumber === null) {
    milestoneNumber = createMilestone(plan);
    cache.milestones.push({ number: milestoneNumber, title: plan.milestoneTitle, state: "open", description: plan.waves });
    liveDescription = plan.waves;
    persist();
  } else {
    liveDescription = resolved.milestone.description ?? "";
  }
  ensureLabels(missing);
  const createdTags = new Set();
  for (const row of toCreate) {
    const created = createIssue({ title: row.title, body: row.body, labels: appliedLabels(row), milestone: milestoneNumber }, row.tag);
    entries.set(row.tag, { number: created.number, body: row.body, title: row.title });
    ids.set(created.number, created.id);
    createdTags.add(row.tag);
    persist();
  }

  const numbers = new Map([...rows.map((r) => [r.tag, entries.get(r.tag).number]), ...cross.numbers]);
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
      warnings.push(closedWarning(entry.number, live, tags));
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
  // A matched issue's comments were read with its facts before the first write, and a created one has none. A closed issue is never written. The text is rewritten like a body and held for the clean check, because a plan tag left in it links nothing or links an unrelated issue.
  for (const row of rows) {
    if (row.handChecks === "" || status.get(row.tag) === "closed") continue;
    const comments = createdTags.has(row.tag) ? [] : matched.get(row.tag).facts.comments;
    const number = entries.get(row.tag).number;
    const text = rewriteTags(row.handChecks, numbers);
    postHandChecks(number, text, comments, permissions);
    holds.push({ where: `the hand checks comment of issue #${number}`, text });
  }

  const remaining = holds.flatMap((h) => findTags(h.text, tags).map((f) => `deploy: plan tag ${f.tag} is left in ${h.where}, line ${f.line}\n`));
  persist(remaining.length === 0);
  const cell = (i) =>
    parked.has(i.tag) ? "\tparked" : skipped.has(i.tag) ? "\tskipped" : `${entries.get(i.tag).number}\t${status.get(i.tag)}`;
  const printed = redLines.map((l) => `${l}\n`).join("") + plan.issues.map((i) => `${i.tag}\t${cell(i)}\n`).join("");
  return { printed, remaining, ids };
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
    // `update` hands over <outDir>/brief.md before anything has made <outDir>.
    fs.mkdirSync(path.dirname(positionals[1]), { recursive: true });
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

// The milestone number of the record the back-link is read from and written to: the record's own, or with `--repo` the one of that repo's entry. A record of a plan with repo groups has no milestone of its own, so it needs the flag, and a plain record has no entry to name.
function backlinkMilestone(record, file, repo) {
  const grouped = record !== null && Object.hasOwn(record, "repos");
  if (grouped && repo === undefined)
    throw new DeployError(2, `deploy: the deploy record of ${fold(file)} holds repos, so --repo <owner>/<name> names one`);
  const entry = grouped ? (Object.hasOwn(record.repos, repo) ? record.repos[repo] : undefined) : record;
  if (repo !== undefined && (!grouped || entry === undefined))
    throw new DeployError(2, `deploy: --repo ${repo} names no entry of the deploy record of ${fold(file)}`);
  if (entry === null || entry.milestone === null)
    throw new DeployError(2, `deploy: no milestone number in the deploy record of ${fold(file)}${repo === undefined ? "" : ` for ${repo}`}`);
  return entry.milestone;
}

function runBacklink(args) {
  const { flags, positionals } = parseFlags(args, { "--repo": { test: (v) => REPO_PATTERN.test(v) } });
  if (positionals.length < 1 || positionals.length > 2) throw new DeployError(2, USAGE);
  const [file, url] = positionals;
  const repo = flags.get("--repo");
  if (url !== undefined && !CARD_URL.test(url)) throw new DeployError(2, `deploy: not a Trello card URL: ${oneLine(url)}`);
  const milestone = backlinkMilestone(readRecord(recordPath(planSlug(file))), file, repo);
  const run = () => {
    const live = gh(["api", `${API}milestones/${milestone}`], { check: validMilestone });
    const description = norm(live.description ?? "");
    const found = backLinkPattern().exec(description.split("\n").at(-1));
    if (url === undefined) {
      if (found !== null) process.stdout.write(`${found[1]}\n`);
      return 0;
    }
    if (found !== null) return 0;
    const line = backLinkTemplate().replace("<card-url>", () => url);
    ghWrite(
      writeArgs(`milestones/${milestone}`, "PATCH"),
      { description: description === "" ? line : `${description}\n\n${line}` },
      "back-link write",
    );
    return 0;
  };
  return repo === undefined ? run() : withRepo(repo, run);
}

// ---- parent

// The sub-issues endpoint refuses a parent's hundred-and-first link.
const PARENT_LINK_CAP = 100;

const issueUrl = (repo, n) => `https://github.com/${repo}/issues/${n}`;

// The goal, then the repos in `## Repos` order.
const parentBody = (plan) => `${plan.goal}\n\n## Repos\n\n${plan.repos.map((r) => `- ${r.repo}`).join("\n")}`;

// The computed body, then one blank line and the live final line when that is a Trello back-link, else the line of the card URL when one is given, so a body write never drops a back-link.
function parentTarget(body, live, card) {
  const last = norm(live).split("\n").at(-1);
  if (backLinkPattern().test(last)) return `${body}\n\n${last}`;
  return card === undefined ? body : `${body}\n\n${backLinkTemplate().replace("<card-url>", () => card)}`;
}

// The URL of each deployed issue, repos in `## Repos` order and each repo's issues in record order. A parked or skipped row keeps its record entry to stay held, and is no child.
function parentLinks(plan, record) {
  const built = new Set(sortRows(plan).rows.map((r) => `${r.repo}${r.tag}`));
  const urls = plan.repos.flatMap(({ repo }) => {
    const issues = Object.hasOwn(record.repos, repo) ? record.repos[repo].issues : {};
    return Object.entries(issues)
      .filter(([tag]) => built.has(`${repo}${tag}`))
      .map(([, e]) => issueUrl(repo, e.number));
  });
  return [...new Set(urls)];
}

// The issue the record's `parent` names, else the one with the label and the exact title. The record can lose the key when a run rebuilds it, and the label and title find the same parent then. An issue an account without write access wrote is never matched, and a 404 on the number is a deleted parent.
function findCrossParent(receipt, title) {
  const listed = ghPages(`issues?labels=${CROSS_REPO_LABEL.name}&state=all`, validIssue, `gh api issues ${CROSS_REPO_LABEL.name}`).filter(
    (i) => i.pull_request === undefined,
  );
  let candidates = listed;
  if (receipt !== undefined && !listed.some((i) => i.number === receipt)) {
    const item = readIssue(receipt, true);
    if (item !== null && item.pull_request === undefined) candidates = [...listed, item];
  }
  const recorded = receipt === undefined ? {} : { parent: { number: receipt, receipt: true } };
  const found = matchRows([{ tag: "parent", title }], recorded, candidates, examiner(Object.create(null))).get("parent");
  return found === undefined ? null : { number: found.candidate.number, state: found.candidate.state, body: found.facts.body };
}

// `html_url` is the form the issue URLs of the plan are written in.
const linkedUrls = (n) =>
  new Set(ghPages(`issues/${n}/sub_issues`, (i) => isObject(i) && typeof i.html_url === "string", `gh api issues/${n}/sub_issues`).map((i) => i.html_url));

function addSubIssue(parent, url, home) {
  const r = spawnTool("gh", ["issue", "edit", String(parent), "--repo", home, "--add-sub-issue", url]);
  if (!r.ok) throw new DeployError(4, `deploy: link ${url} to parent #${parent}: ${oneLine(r.problem)}`);
}

// Every read finishes before the first write. The record keeps `parent` as soon as the issue exists, so a failed link leaves a rerun that adds only the links it lacks, and a closed parent is never reopened or written.
function runParent(args) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length < 1 || positionals.length > 2 || positionals[0] === "") throw new DeployError(2, USAGE);
  const [file, card] = positionals;
  if (card !== undefined && !CARD_URL.test(card)) throw new DeployError(2, `deploy: not a Trello card URL: ${oneLine(card)}`);
  const recordFile = recordPath(planSlug(file));
  const plan = parsePlanFile(file);
  if (plan.repos === undefined) throw new DeployError(2, `deploy: ${fold(file)} has no repo groups`);
  checkRepoGroups(file, plan, { repoGroups: true });
  const record = readRecord(recordFile);
  if (record === null || !Object.hasOwn(record, "repos") || Object.keys(record.repos).length === 0)
    throw new DeployError(2, `deploy: no deployed repos in the deploy record of ${fold(file)}`);
  const links = parentLinks(plan, record);
  const body = parentBody(plan);

  return withRepo(plan.home, () => {
    const found = findCrossParent(record.parent, plan.milestoneTitle);
    if (found !== null && found.state === "closed") {
      process.stdout.write(`parent\t${found.number}\tclosed\n`);
      throw new DeployError(4, `deploy: parent #${found.number} is closed; it is not reopened and gets no write`);
    }
    const listed = found === null ? new Set() : linkedUrls(found.number);
    const missing = found === null ? missingLabels([CROSS_REPO_LABEL.name]) : [];

    let parent;
    let status;
    if (found === null) {
      ensureLabels(missing);
      const fields = { title: plan.milestoneTitle, body: parentTarget(body, "", card), labels: [CROSS_REPO_LABEL.name] };
      parent = createIssue(fields, "parent create").number;
      status = "created";
    } else {
      parent = found.number;
      status = "matched";
      const target = parentTarget(body, found.body, card);
      if (norm(found.body) !== norm(target)) ghWrite(writeArgs(`issues/${parent}`, "PATCH"), { body: target }, `parent body (issue #${parent})`);
    }
    if (record.parent !== parent) {
      record.parent = parent;
      writeRecord(recordFile, record);
    }

    let count = listed.size;
    let left = 0;
    for (const url of links) {
      if (listed.has(url)) continue;
      if (count >= PARENT_LINK_CAP) {
        left++;
        continue;
      }
      addSubIssue(parent, url, plan.home);
      count++;
    }
    process.stdout.write(`${left > 0 ? `${left} left out\n` : ""}parent\t${parent}\t${status}\nclean\n`);
    return 0;
  });
}

// ---- parent-card

// A cell ends at a bare pipe.
const cell = (text) => text.replaceAll("|", "\\|");

// Owner and name in GitHub's form, and never a dot name, because the repo enters an API path and `..` would climb out of it.
function isRepoName(repo) {
  if (typeof repo !== "string" || !REPO_PATTERN.test(repo)) return false;
  return ![".", ".."].includes(repo.split("/")[1]);
}

// The card URL of a milestone, which is the final line of its description when that line is the Trello back-link.
function milestoneCard(repo, n) {
  const live = withRepo(repo, () => gh(["api", `${API}milestones/${n}`], { check: validMilestone }));
  const found = backLinkPattern().exec(norm(live.description ?? "").split("\n").at(-1));
  return found === null ? "" : found[1];
}

// Prints the Trello description of the parent card from the record and the milestones as they now are, and writes nothing. Every read finishes before the first line is printed, so a failed read prints nothing.
function runParentCard(args) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length !== 1) throw new DeployError(2, USAGE);
  const [file] = positionals;
  const recordFile = recordPath(planSlug(file));
  const plan = parsePlanFile(file);
  if (plan.repos === undefined) throw new DeployError(2, `deploy: no repo groups in ${fold(file)}`);
  const bad = plan.repos.find((r) => !isRepoName(r.repo));
  if (bad !== undefined) throw new DeployError(2, `deploy: not a repo name: ${oneLine(bad.repo)}`);
  const record = readRecord(recordFile);
  if (record === null || record.parent === undefined) throw new DeployError(2, `deploy: no parent issue number in the deploy record of ${fold(file)}`);
  const milestones = plan.repos.map(({ repo }) => {
    const entry = Object.hasOwn(record, "repos") && Object.hasOwn(record.repos, repo) ? record.repos[repo] : undefined;
    if (entry === undefined || entry.milestone === null)
      throw new DeployError(2, `deploy: no milestone number in the deploy record of ${fold(file)} for ${repo}`);
    return entry.milestone;
  });

  const rows = plan.repos.map(({ repo, role }, i) => {
    const card = milestoneCard(repo, milestones[i]);
    return `| ${repo} | ${cell(role)} | ${cell(card)} | https://github.com/${repo}/milestone/${milestones[i]} |`;
  });
  const links = [`Parent issue: ${issueUrl(plan.home, record.parent)}`];
  if (plan.planningCard !== undefined) links.push(`Planning card: ${plan.planningCard}`);
  const table = ["| Repo | Role | Milestone card | Milestone |", "| --- | --- | --- | --- |", ...rows];
  process.stdout.write(`${[links.join("\n"), `Summary: ${plan.goal}`, table.join("\n")].join("\n\n")}\n`);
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
  const { body: issueBody, handChecks } = cutHandChecks(text);

  const candidates = readIssues(milestone);
  const permissions = Object.create(null);
  const found = matchRows([{ tag: FILE_ISSUE, title }], {}, candidates, examiner(permissions));
  if (found.has(FILE_ISSUE)) {
    const { candidate, facts } = found.get(FILE_ISSUE);
    if (handChecks !== "" && candidate.state === "open") postHandChecks(candidate.number, handChecks, facts.comments, permissions);
    process.stdout.write(`${candidate.number}\t${candidate.state === "closed" ? "closed" : "matched"}\n`);
    return 0;
  }
  const wanted = [BUG_LABEL.name, ...labels];
  ensureLabels(missingLabels(wanted));
  const created = createIssue({ title, body: issueBody, labels: wanted, milestone }, "issue create");
  if (handChecks !== "") postHandChecks(created.number, handChecks, [], permissions);
  process.stdout.write(`${created.number}\tcreated\n`);
  return 0;
}

// One line per subcommand; later subcommands add theirs here.
const SUBCOMMANDS = {
  deploy: runDeploy,
  pending: runPending,
  backlink: runBacklink,
  parent: runParent,
  "parent-card": runParentCard,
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
