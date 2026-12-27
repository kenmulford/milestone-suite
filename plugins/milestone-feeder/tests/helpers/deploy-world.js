"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { renderPlan, parsePlan } = require("../../scripts/plan-file.js");
const { QUERY } = require("../../scripts/deploy.js");

const API = "repos/{owner}/{repo}/";
const TITLE = "v1 - Test milestone";

const sha = (text) => crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const pages = (items) => JSON.stringify([items]);
const write = (p, method) => ["api", API + p, "--method", method, "--input", "-"];
const isWrite = (argv) => argv.includes("--method") || argv[0] === "label";
const writesOf = (stub) => stub.argv().filter(isWrite);
const bodyOf = (call) => JSON.parse(call.stdin);
const callsTo = (stub, p, method) =>
  stub.calls().filter((c) => JSON.stringify(c.argv) === JSON.stringify(write(p, method)));

function planText(rows, over = {}) {
  return renderPlan({
    goal: "Test goal",
    milestoneTitle: TITLE,
    versionProvenance: "explicit",
    sourceBrief: "inline",
    originalBrief: "Brief.\n",
    waves: `- Wave 1: ${rows.map((r) => r.tag).join(", ")}\n`,
    issues: rows.map((r) => ({ labels: ["logic"], marker: "", ...r })),
    grounding: "- Degradations: none\n",
    needsHumanInput: "none\n",
    ...over,
  });
}

// A scratch consumer repo: a driver.json (unless `driver` is false), a plan file and, when given, a deploy record.
// `temp` is the test file's tempPool; `pretty` writes the record indented with a final newline.
function scratchConsumer(rows, { temp, prefix = "deploy-", record, over, name = "plan-test.md", driver = true, pretty = false } = {}) {
  const dir = temp(prefix);
  fs.mkdirSync(path.join(dir, ".milestone-feeder"));
  fs.mkdirSync(path.join(dir, ".milestone-config"));
  if (driver)
    fs.writeFileSync(
      path.join(dir, ".milestone-config", "driver.json"),
      JSON.stringify({ integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["src/**"] }),
    );
  const text = planText(rows, over);
  fs.writeFileSync(path.join(dir, ".milestone-feeder", name), text);
  const recordFile = path.join(dir, ".milestone-feeder", "deploy-test.json");
  if (record) fs.writeFileSync(recordFile, pretty ? `${JSON.stringify(record, null, 2)}\n` : JSON.stringify(record));
  return {
    dir,
    planPath: `.milestone-feeder/${name}`,
    recordFile,
    get plan() {
      return parsePlan(text);
    },
  };
}

// The rows of one issue's facts: the graphql read, its comments (API objects) and its events, and with `issueRow` the REST read of the issue.
function factsRows(issue, { body = issue.body ?? "", author = issue.author ?? "ken", comments = [], events = [], graphqlFail = false, commentsFail = false, issueRow = false } = {}) {
  const at = `${API}issues/${issue.number}`;
  const title = issue.title ?? "T";
  const graphql = ["api", "graphql", "-f", `query=${QUERY}`, "-F", "owner={owner}", "-F", "repo={repo}", "-F", `number=${issue.number}`];
  const commentsArgv = ["api", `${at}/comments?per_page=100`, "--paginate", "--slurp"];
  return [
    ...(issueRow
      ? [{ match: ["api", at], stdout: JSON.stringify({ number: issue.number, state: issue.state ?? "open", title, user: { login: author }, created_at: "2026-01-01T00:00:00Z" }) }]
      : []),
    graphqlFail
      ? { match: graphql, status: 1, stderr: "HTTP 500: graphql failed\n" }
      : { match: graphql, stdout: JSON.stringify({ data: { repository: { issue: { title, body, lastEditedAt: null, editor: null } } } }) },
    commentsFail
      ? { match: commentsArgv, status: 1, stderr: "HTTP 500: comments failed\n" }
      : { match: commentsArgv, stdout: pages(comments) },
    { match: ["api", `${at}/events?per_page=100`, "--paginate", "--slurp"], stdout: pages(events) },
  ];
}

// Single-repo stub rows, moved under one repo's path and GraphQL fields.
function scoped(repo, rows) {
  const [owner, name] = repo.split("/");
  const swap = (a) => a.replace(API, `repos/${repo}/`).replace("owner={owner}", `owner=${owner}`).replace("repo={repo}", `repo=${name}`);
  return rows.map((r) => ({ ...r, match: r.match.map(swap) }));
}

// One row per login, answering with that permission.
const permissionRows = (perms) =>
  Object.entries(perms).map(([login, permission]) => ({
    match: ["api", `${API}collaborators/${login}/permission`],
    stdout: JSON.stringify({ permission }),
  }));

module.exports = {
  API,
  TITLE,
  sha,
  pages,
  write,
  isWrite,
  writesOf,
  bodyOf,
  callsTo,
  planText,
  scratchConsumer,
  factsRows,
  permissionRows,
  scoped,
};
