"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("../read-config.js");
const { hasWriteAccess, isOutside } = require("../../contracts/outside.js");
const { flat: fold, oneLine, isObject } = require("../shared/text.js");
const { lstatOrNull } = require("../shared/files.js");
const { folderName, ensureRunFolder } = require("../shared/run-folder.js");
const { ProbeError, API, LOGIN, RESTATED, LISTED, git, branchRef, ghJson, ghPages, resolveTarget, loadIssues, issuesOf, readRunLog, readRunFile, RUN_BRANCH } = require("./state.js");

const RUN_TARGET = /^(?:milestone-([1-9]\d*)|issue\/([1-9]\d*))(?:-[a-z0-9-]+)?$/;
const QUERY = "query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){issue(number:$number){title body lastEditedAt editor{__typename login}}}}";
const BODIES = "bodies.json";
const MILESTONE_ISSUES = "milestone-issues.json";

const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const byNumber = (a, b) => a - b;

// What a `Depends on` line names, outside a fenced code block: after white space and a list marker, `Depends on`, then `#<n>` or `<owner>/<name>#<n>` up to the first other word. `numbers` are the same-repo issues and `foreign` the issues of another repo, so `edges` never holds a number that is not this repo's. The owner and name patterns are the ones GitHub allows, with `.` and `..` refused because the name goes into an API path.
function parseEdges(number, body) {
  const found = new Set();
  const other = new Map();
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
      if (n !== null) {
        if (Number(n[1]) !== number) found.add(Number(n[1]));
        rest = rest.slice(n[0].length);
        continue;
      }
      const x = /^(?:[ \t,;:]|and\b|&)*([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)#([1-9]\d*)(?!\w)/.exec(rest);
      if (x === null || x[2] === "." || x[2] === "..") break;
      // An issue of another repo keeps its own number even when it equals this issue's: it is not a reference to itself.
      other.set(`${x[1]}/${x[2]}#${x[3]}`, { repo: `${x[1]}/${x[2]}`, number: Number(x[3]) });
      rest = rest.slice(x[0].length);
    }
  }
  const foreign = [...other.values()].sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : a.number - b.number));
  return { numbers: [...found].sort(byNumber), foreign };
}

// The state of an issue of another repo. A read that fails or prints anything but open or closed is "unknown", because the driver holds an issue whose dependency it cannot read and never builds it on a guess.
function foreignState(repo, { repo: slug, number }) {
  try {
    return ghJson(repo, ["api", `repos/${slug}/issues/${number}`, "--jq", "{state: .state}"], (v) => isObject(v) && (v.state === "open" || v.state === "closed")).state;
  } catch (err) {
    if (!(err instanceof ProbeError)) throw err;
    return "unknown";
  }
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
  const events = ghPages(repo, ["api", `${API}issues/${n}/events?per_page=100`, "--paginate", "--slurp"], (e) => isObject(e) && typeof e.event === "string", `gh api issues/${n}/events`);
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
  const everyIssue = loadIssues(repo, t).sort((a, b) => a.number - b.number);
  const open = everyIssue.filter((i) => i.state === "open");
  const milestoneNumber = t.kind === "milestone" ? t.number : isObject(t.item.milestone) ? t.item.milestone.number : null;
  let description = "";
  if (milestoneNumber !== null) {
    const m = ghJson(repo, ["api", `${API}milestones/${milestoneNumber}`], (v) => isObject(v) && (v.description === null || v.description === undefined || typeof v.description === "string"));
    description = m.description ?? "";
  }

  let folded = new Set();
  let diff = null;
  if (mode === "run") {
    const trailers = issuesOf(readRunLog(repo, config, ref));
    folded = new Set(open.filter((i) => trailers.has(i.number)).map((i) => i.number));
    const origin = `refs/remotes/origin/${config.integrationBranch}`;
    // The flags, not the user's diff settings, decide the headers #116 reads.
    diff = git(repo, ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short", "--ignore-submodules=none", "--src-prefix=a/", "--dst-prefix=b/", `${origin}...${ref}`, "--"], "git diff");
  }

  const permissions = Object.create(null);
  const facts = new Map();
  const outside = [];
  const edges = [];
  const waits = [];
  const states = new Map();
  const inMilestone = new Set(everyIssue.map((i) => i.number));
  // The owner and name come from the same placeholder path every other read of the run uses, so a transfer or a fork gives one answer with them. They are read once, on the first reference that needs them, and a failed read leaves them unknown, so no reference matches. The name goes into an API path, so a value that is no repo name counts as a failed read.
  let home;
  const homeRepo = () => {
    if (home === undefined) {
      try {
        const v = ghJson(repo, ["api", "repos/{owner}/{repo}", "--jq", "{owner: .owner.login, name: .name}"], (x) => isObject(x) && typeof x.owner === "string" && x.owner !== "" && typeof x.name === "string" && /^[A-Za-z0-9._-]+$/.test(x.name) && x.name !== "." && x.name !== "..");
        home = { owner: v.owner.toLowerCase(), slug: `${v.owner}/${v.name}` };
      } catch (err) {
        if (!(err instanceof ProbeError)) throw err;
        home = null;
      }
    }
    return home;
  };
  const sameOwner = (slug) => {
    const h = homeRepo();
    return h !== null && slug.split("/")[0].toLowerCase() === h.owner;
  };
  // GitHub names are not case sensitive, so the home repo written in another case is the same issue as the short form.
  const named = (slug) => (home && slug.toLowerCase() === home.slug.toLowerCase() ? home.slug : slug);
  const readState = (ref) => {
    const key = `${ref.repo}#${ref.number}`;
    if (!states.has(key)) states.set(key, foreignState(repo, ref));
    return states.get(key);
  };
  let omitted = 0;
  for (const item of open) {
    const { f, isOut, login, writes } = examine(repo, item, permissions);
    const shown = f.comments.filter((c) => writes(c.author));
    omitted += f.comments.length - shown.length;
    // `examine` read the editor's permission already, so this adds no gh call.
    const editorWrites = writes(f.editor);
    facts.set(item.number, { shown, isOut, title: f.title, body: f.body, editorWrites });
    if (isOut) outside.push({ number: item.number, login });
    const { numbers: dependsOn, foreign } = parseEdges(item.number, f.body);
    if (dependsOn.length > 0) edges.push({ issue: item.number, dependsOn });
    // `open` is ascending by number and an issue's entries are sorted below, so `waits` is in the documented order, and each reference is read once. The read runs with the operator's token, so only a writer's text may steer it, and only to the owner of the repo the run reads: any other reference is "unknown" and holds the issue. An unedited body has no editor, so `editorWrites` is false for it and only an edit asks for it.
    const trusted = !isOut && (f.lastEditedAt === null || editorWrites);
    const entries = new Map();
    const put = (slug, number, state) => {
      const key = `${slug}#${number}`;
      if (!entries.has(key)) entries.set(key, { issue: item.number, repo: slug, number, state });
    };
    // A short reference to an issue outside the milestone is an issue of the home repo that the run does not build, so it waits like a full one. One inside the milestone keeps the `dependsOn` order, which `edges` carries. The short references go first so the home name is known when a full reference is named.
    for (const number of dependsOn) {
      if (inMilestone.has(number)) continue;
      const h = homeRepo();
      put(h === null ? "{owner}/{repo}" : h.slug, number, trusted && h !== null ? readState({ repo: h.slug, number }) : "unknown");
    }
    for (const ref of foreign) {
      const owned = trusted && sameOwner(ref.repo);
      const slug = named(ref.repo);
      put(slug, ref.number, owned ? readState({ repo: slug, number: ref.number }) : "unknown");
    }
    const byRepo = (a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : a.number - b.number);
    waits.push(...[...entries.values()].sort(byRepo));
  }

  // Everything is computed above and read below before the first write.
  const folder = ensureRunFolder(repo, mode === "run" ? folderName(runBranch) : `triage-${t.number}`, (message) => new ProbeError("run folder", message));
  const recorded = readRunFile(repo, folder, BODIES);
  const bodies = isObject(recorded) ? { ...recorded } : {};
  const changed = [];
  // The hash above is recorded by this call, so an issue restated now would never be seen again by a later brief. It stays listed in restated.json until `finish.js update --record` answers it, which a failed record call or a killed session leaves undone.
  const pending = readRunFile(repo, folder, RESTATED, (v) => Array.isArray(v) && v.every((n) => Number.isSafeInteger(n)));
  const restated = new Set((pending ?? []).filter((n) => folded.has(n)));
  const writesList = [{ file: path.join(folder, "milestone.md"), text: description }];
  if (diff !== null) writesList.push({ file: path.join(folder, "range.diff"), text: diff });
  for (const item of open) {
    const file = path.join(folder, `issue-${item.number}.md`);
    const had = lstatOrNull(file) !== null;
    const { shown, isOut, title, body, editorWrites } = facts.get(item.number);
    const hash = sha256(body);
    if (folded.has(item.number)) {
      if (had) {
        // `isOut` is not enough: a writer's comment after an outsider's edit makes the issue not outside, yet the edited text is still the outsider's.
        if (isOut || !editorWrites || typeof bodies[item.number] !== "string" || bodies[item.number] === hash) continue;
        restated.add(item.number);
      }
      if (isOut) {
        writesList.push({ file, text: `# #${item.number} ${fold(title)}\n` });
        continue;
      }
    } else if (had && typeof bodies[item.number] === "string" && bodies[item.number] !== hash) changed.push(item.number);
    bodies[item.number] = hash;
    writesList.push({ file, text: issueFile({ ...item, title, body }, shown) });
  }
  const sorted = Object.fromEntries(Object.keys(bodies).sort(byNumber).map((k) => [k, bodies[k]]));
  const restatedList = [...restated].sort(byNumber);
  // `validIssue` does not check `state_reason`, so a value that is no string is null here and never fails the brief.
  const summary = everyIssue.map((i) => ({ number: i.number, title: fold(i.title), state: i.state, state_reason: typeof i.state_reason === "string" ? i.state_reason : null }));
  const all = [
    ...writesList,
    { file: path.join(folder, BODIES), text: `${JSON.stringify(sorted, null, 2)}\n` },
    { file: path.join(folder, LISTED), text: `${JSON.stringify(open.map((i) => i.number))}\n` },
    { file: path.join(folder, MILESTONE_ISSUES), text: `${JSON.stringify(summary, null, 2)}\n` },
  ];
  if (restatedList.length > 0) all.push({ file: path.join(folder, RESTATED), text: `${JSON.stringify(restatedList)}\n` });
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
    waits,
    changed,
    restated: restatedList,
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
