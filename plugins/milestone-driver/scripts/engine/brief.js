"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { runtimeDir } = require("../../contracts/runtime-dir.js");
const { hasWriteAccess, isOutside } = require("../../contracts/outside.js");
const { ProbeError, git, branchRef, ghJson, ghPages, resolveTarget, loadIssues, trailerIssues, readRunLog, readRunFile, RUN_BRANCH } = require("./state.js");
const { oneLine, lstatOrNull } = require("./save.js");

const API = "repos/{owner}/{repo}/";
// GitHub's login form: letters, digits and hyphens, with the `[bot]` ending of an app. Nothing else enters an API path.
const LOGIN = /^[A-Za-z0-9-]+(?:\[bot\])?$/;
const RUN_TARGET = /^(?:milestone-([1-9]\d*)|issue\/([1-9]\d*))(?:-[a-z0-9-]+)?$/;
const QUERY = "query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){issue(number:$number){title body lastEditedAt editor{__typename login}}}}";
const BODIES = "bodies.json";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
// A title, label or login is one line: every control character, including a line break, becomes a space.
const fold = (text) => String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim();
const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const byNumber = (a, b) => a - b;

// The numbers a `Depends on` line names, outside a fenced code block: after white space and a list marker, `Depends on`, then `#<n>` up to the first other word.
function parseEdges(number, body) {
  const found = new Set();
  let fence = null;
  for (const line of String(body ?? "").split(/\r?\n/)) {
    const f = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (f !== null && f[1][0] === fence[0] && f[1].length >= fence.length && /^[ \t]*$/.test(f[2])) fence = null;
      continue;
    }
    if (f !== null) {
      fence = f[1];
      continue;
    }
    const m = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?Depends on(?=[ \t:]|$)(.*)$/.exec(line);
    if (m === null) continue;
    let rest = m[1];
    for (;;) {
      const n = /^(?:[ \t,;:]|and\b|&)*#([1-9]\d*)(?!\w)/.exec(rest);
      if (n === null) break;
      if (Number(n[1]) !== number) found.add(Number(n[1]));
      rest = rest.slice(n[0].length);
    }
  }
  return [...found].sort(byNumber);
}

function usageProblem(args) {
  for (const key of Object.keys(args)) if (!["_", "repo", "run", "milestone", "issue"].includes(key)) return `unknown flag --${key}`;
  if (Array.isArray(args._) && args._.length > 0) return `unexpected argument ${oneLine(args._[0])}`;
  const given = ["run", "milestone", "issue"].filter((k) => args[k] !== undefined);
  if (given.length !== 1) return "brief takes exactly one of --run <branch>, --milestone <number or exact title> or --issue <n>";
  if (given[0] === "run" && (typeof args.run !== "string" || !RUN_BRANCH.test(args.run))) return "--run needs a run branch: milestone-<number>[-slug] or issue/<n>[-slug]";
  if (given[0] === "milestone" && (typeof args.milestone !== "string" || args.milestone === "")) return "--milestone needs a number or an exact title";
  if (given[0] === "issue" && !/^[1-9]\d*$/.test(String(args.issue))) return "--issue needs an issue number";
  return null;
}

const validComment = (c) =>
  isObject(c) &&
  typeof c.created_at === "string" &&
  (c.body === null || c.body === undefined || typeof c.body === "string") &&
  (c.user === null || (isObject(c.user) && typeof c.user.login === "string"));

const validEdit = (v) => {
  const issue = isObject(v) && isObject(v.data) && isObject(v.data.repository) ? v.data.repository.issue : undefined;
  return isObject(issue) && typeof issue.title === "string" && typeof issue.body === "string" && (issue.lastEditedAt === null || typeof issue.lastEditedAt === "string") && (issue.editor === null || (isObject(issue.editor) && typeof issue.editor.__typename === "string" && typeof issue.editor.login === "string"));
};

// A User is its login, a Bot is its login with [bot], any other editor is null: a bot's GraphQL login can be a person's.
function editorLogin(editor) {
  if (editor === null) return null;
  if (editor.__typename === "User") return editor.login;
  if (editor.__typename === "Bot") return `${editor.login}[bot]`;
  return null;
}

function loadFacts(repo, item) {
  const n = item.number;
  // The title, the body and the edit facts come from one read, and it runs first: a rename or an edit after it can only make the issue outside, never unseen.
  const args = ["api", "graphql", "-f", `query=${QUERY}`, "-F", "owner={owner}", "-F", "repo={repo}", "-F", `number=${n}`];
  const edit = ghJson(repo, args, validEdit, "gh api graphql").data.repository.issue;
  const comments = ghPages(repo, ["api", `${API}issues/${n}/comments?per_page=100`, "--paginate", "--slurp"], validComment);
  const events = ghPages(repo, ["api", `${API}issues/${n}/events`, "--paginate", "--slurp"], (e) => isObject(e) && typeof e.event === "string", `gh api issues/${n}/events`);
  const loginOf = (u) => (isObject(u) && typeof u.login === "string" ? u.login : null);
  return {
    author: loginOf(item.user),
    comments: comments.map((c) => ({ author: loginOf(c.user), createdAt: c.created_at, body: c.body ?? "" })),
    renames: events.filter((e) => e.event === "renamed").map((e) => ({ actor: loginOf(e.actor), createdAt: e.created_at })),
    title: edit.title,
    body: edit.body,
    lastEditedAt: edit.lastEditedAt,
    editor: editorLogin(edit.editor),
  };
}

// One issue's provenance, shared with `epic.js`: its facts, whether it is outside, and the account to name when it is. `permissions` is the caller's cache of one answer per login, and a failed permission read is no access, so it can only make an issue outside.
function examine(repo, item, permissions = Object.create(null)) {
  const writes = (login) => {
    if (login === null || !LOGIN.test(login)) return false;
    if (!(login in permissions)) {
      try {
        permissions[login] = ghJson(repo, ["api", `${API}collaborators/${login}/permission`], (v) => isObject(v) && typeof v.permission === "string").permission;
      } catch (err) {
        if (!(err instanceof ProbeError)) throw err;
        permissions[login] = "none";
      }
    }
    return hasWriteAccess(permissions[login]);
  };
  const f = loadFacts(repo, item);
  const logins = [f.author, f.editor, ...f.renames.map((r) => r.actor), ...f.comments.map((c) => c.author)];
  for (const login of logins) writes(login);
  const asked = { author: f.author, createdAt: item.created_at, lastEditedAt: f.lastEditedAt, editor: f.editor, renames: f.renames, comments: f.comments };
  const isOut = isOutside(asked, permissions);
  let login = null;
  if (isOut) {
    const stranger = !writes(f.author) ? f.author : (f.renames.find((r) => !writes(r.actor)) ?? { actor: f.author }).actor;
    login = stranger ?? "ghost";
  }
  return { f, isOut, login, writes };
}

function issueFile(item, comments) {
  const labels = item.labels.map((l) => fold(l.name)).join(", ");
  const head = `# #${item.number} ${fold(item.title)}\n`;
  const body = typeof item.body === "string" ? item.body : "";
  const notes = comments.map((c) => `\n### ${c.author} ${fold(c.createdAt)}\n${c.body}\n`).join("");
  return `${head}\nLabels:${labels === "" ? "" : ` ${labels}`}\n\n## Body\n${body}\n\n## Comments\n${notes}`;
}

function brief(repo, config, args) {
  let mode;
  let runBranch = null;
  let target;
  if (args.run !== undefined) {
    const m = RUN_TARGET.exec(args.run);
    mode = "run";
    runBranch = args.run;
    target = m[1] !== undefined ? { milestone: m[1] } : { issue: m[2] };
  } else if (args.milestone !== undefined) {
    mode = "milestone";
    target = { milestone: args.milestone };
  } else {
    mode = "issue";
    target = { issue: args.issue };
  }
  let ref = null;
  if (mode === "run") {
    ref = branchRef(repo, runBranch);
    if (ref === null) return { stop: `the run branch ${oneLine(runBranch)} does not exist` };
  }

  const t = resolveTarget(repo, target);
  const open = loadIssues(repo, t).filter((i) => i.state === "open").sort((a, b) => a.number - b.number);
  const milestoneNumber = t.kind === "milestone" ? t.number : isObject(t.item.milestone) ? t.item.milestone.number : null;
  let description = "";
  if (milestoneNumber !== null) {
    const m = ghJson(repo, ["api", `${API}milestones/${milestoneNumber}`], (v) => isObject(v) && (v.description === null || v.description === undefined || typeof v.description === "string"));
    description = m.description ?? "";
  }

  let folded = new Set();
  let diff = null;
  if (mode === "run") {
    const trailers = new Set();
    for (const message of readRunLog(repo, config, ref)) for (const n of trailerIssues(message)) trailers.add(n);
    folded = new Set(open.filter((i) => trailers.has(i.number)).map((i) => i.number));
    const origin = `refs/remotes/origin/${config.integrationBranch}`;
    // The flags, not the user's diff settings, decide the headers #116 reads.
    diff = git(repo, ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short", "--ignore-submodules=none", "--src-prefix=a/", "--dst-prefix=b/", `${origin}...${ref}`, "--"], "git diff");
  }

  const permissions = Object.create(null);
  const facts = new Map();
  const outside = [];
  const edges = [];
  let omitted = 0;
  for (const item of open) {
    const { f, isOut, login, writes } = examine(repo, item, permissions);
    const shown = f.comments.filter((c) => writes(c.author));
    omitted += f.comments.length - shown.length;
    facts.set(item.number, { shown, isOut, title: f.title, body: f.body });
    if (isOut) outside.push({ number: item.number, login });
    for (const dependsOn of parseEdges(item.number, f.body)) edges.push({ issue: item.number, dependsOn });
  }
  edges.sort((a, b) => a.issue - b.issue || a.dependsOn - b.dependsOn);

  // Everything is computed above and read below before the first write.
  let driver;
  try {
    driver = runtimeDir("driver", repo);
  } catch (err) {
    throw new ProbeError("run folder", err.message);
  }
  const folder = path.join(driver, mode === "run" ? runBranch.replaceAll("/", "-") : `triage-${t.number}`);
  const st = lstatOrNull(folder);
  if (st === null) fs.mkdirSync(folder);
  else if (st.isSymbolicLink() || !st.isDirectory()) throw new ProbeError("run folder", `${oneLine(folder)} is not a plain folder`);
  const recorded = readRunFile(repo, folder, BODIES);
  const bodies = isObject(recorded) ? { ...recorded } : {};
  const changed = [];
  const writesList = [{ file: path.join(folder, "milestone.md"), text: description }];
  if (diff !== null) writesList.push({ file: path.join(folder, "range.diff"), text: diff });
  for (const item of open) {
    const file = path.join(folder, `issue-${item.number}.md`);
    const had = lstatOrNull(file) !== null;
    const { shown, isOut, title, body } = facts.get(item.number);
    const hash = sha256(body);
    if (folded.has(item.number)) {
      if (had) continue;
      if (isOut) {
        writesList.push({ file, text: `# #${item.number} ${fold(title)}\n` });
        continue;
      }
    } else if (had && typeof bodies[item.number] === "string" && bodies[item.number] !== hash) changed.push(item.number);
    bodies[item.number] = hash;
    writesList.push({ file, text: issueFile({ ...item, title, body }, shown) });
  }
  const sorted = Object.fromEntries(Object.keys(bodies).sort(byNumber).map((k) => [k, bodies[k]]));
  const all = [...writesList, { file: path.join(folder, BODIES), text: `${JSON.stringify(sorted, null, 2)}\n` }];
  for (const { file } of all) {
    const s = lstatOrNull(file);
    if (s !== null && (s.isSymbolicLink() || !s.isFile())) return { stop: `${oneLine(file)} is a link or not a regular file, so no file was written` };
  }
  for (const { file, text } of all) {
    const beside = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(beside, text, { flag: "wx" });
      fs.renameSync(beside, file);
    } catch (err) {
      fs.rmSync(beside, { force: true });
      throw new ProbeError("run folder", `${oneLine(file)} cannot be written (${err.code || "error"})`);
    }
  }

  return {
    runFolder: folder,
    mode,
    files: writesList.map((w) => w.file),
    issues: open.map((i) => ({ number: i.number, labels: i.labels.map((l) => l.name) })),
    folded: [...folded].sort(byNumber),
    edges,
    changed,
    outside,
    omitted,
  };
}

function run(args) {
  const problem = usageProblem(args);
  if (problem !== null) return { error: problem };
  const config = readConfig(args.repo);
  try {
    return brief(args.repo, config, args);
  } catch (err) {
    if (err instanceof ProbeError) return { stop: err.message };
    throw err;
  }
}

module.exports = { run, parseEdges, QUERY, examine };
