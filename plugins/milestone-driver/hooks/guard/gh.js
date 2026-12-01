"use strict";

const { spawnSync } = require("node:child_process");
const { readProfile, isDenied, denyText, runGit, showBranch } = require("./profile.js");

const CANARY = "--milestone-guard";
const UNKNOWN_BASE = "unknown base";
const UNKNOWN_BRANCH = "unknown branch";
const FROM_FILE = "running a GraphQL query from a file";
const PR_ACTIONS = new Set(["opening a PR", "retargeting a PR", "merging a PR"]);
const unknownFor = (action) => (PR_ACTIONS.has(action) ? UNKNOWN_BASE : UNKNOWN_BRANCH);

// [name, action, branch]: a pull request action cannot name its base from argv, any other cannot name its branch.
const MUTATIONS = [
  ["mergePullRequest", "merging a PR", UNKNOWN_BASE],
  ["createPullRequest", "opening a PR", UNKNOWN_BASE],
  ["updatePullRequest", "retargeting a PR", UNKNOWN_BASE],
  ["enablePullRequestAutoMerge", "merging a PR", UNKNOWN_BASE],
  ["enqueuePullRequest", "merging a PR", UNKNOWN_BASE],
  ["mergeBranch", "merging a branch", UNKNOWN_BRANCH],
  ["createCommitOnBranch", "pushing", UNKNOWN_BRANCH],
  ["createRef", "pushing", UNKNOWN_BRANCH],
  ["updateRef", "pushing", UNKNOWN_BRANCH],
  ["deleteRef", "pushing", UNKNOWN_BRANCH],
];

// The value-taking flags of each gated command, from `gh <command> --help` of gh 2.95. A flag that is not listed takes no value, so a value that looks like a flag is read only after a flag that takes one.
const spec = (value, short) => ({ value: new Set(value), short });
const SPECS = {
  group: spec(["repo"], { R: "repo" }),
  create: spec(
    ["assignee", "base", "body", "body-file", "head", "label", "milestone", "project", "recover", "reviewer", "template", "title", "repo"],
    { a: "assignee", B: "base", b: "body", F: "body-file", H: "head", l: "label", m: "milestone", p: "project", r: "reviewer", T: "template", t: "title", R: "repo" },
  ),
  edit: spec(
    ["add-assignee", "add-label", "add-project", "add-reviewer", "base", "body", "body-file", "milestone", "remove-assignee", "remove-label", "remove-project", "remove-reviewer", "title", "repo"],
    { B: "base", b: "body", F: "body-file", m: "milestone", t: "title", R: "repo" },
  ),
  merge: spec(
    ["author-email", "body", "body-file", "match-head-commit", "subject", "repo"],
    { A: "author-email", b: "body", F: "body-file", t: "subject", R: "repo" },
  ),
  api: spec(
    ["cache", "field", "header", "hostname", "input", "jq", "method", "preview", "raw-field", "template"],
    { F: "field", H: "header", q: "jq", X: "method", p: "preview", f: "raw-field", t: "template" },
  ),
};
const PR_KINDS = { create: "create", new: "create", edit: "edit", merge: "merge" };
const PR_ACTION = { create: "opening a PR", edit: "retargeting a PR", merge: "merging a PR" };

class Refusal {
  constructor(action, branch) {
    this.action = action;
    this.branch = branch;
  }
}

// pflag's reading of an argv: `--name=value`, `--name value`, a short cluster (`-dB x`, `-Bx`, `-B=x`), `--` ending the flags. The value of a value-taking flag is the next word whatever it looks like. Every flag is kept in order, and the last of a name wins in `flags`.
function parseWords(words, flagSpec) {
  const flags = new Map();
  const seq = [];
  const pos = [];
  const take = (name, value) => {
    flags.set(name, value);
    seq.push({ name, value });
  };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === "--") {
      pos.push(...words.slice(i + 1));
      break;
    }
    if (word.startsWith("--")) {
      const eq = word.indexOf("=");
      const name = eq < 0 ? word.slice(2) : word.slice(2, eq);
      if (eq >= 0) take(name, word.slice(eq + 1));
      else if (flagSpec.value.has(name)) take(name, i + 1 < words.length ? words[++i] : "");
      else take(name, true);
      continue;
    }
    if (word.length > 1 && word[0] === "-") {
      let rest = word.slice(1);
      while (rest !== "") {
        const name = flagSpec.short[rest[0]] || rest[0];
        const tail = rest.slice(1);
        if (!flagSpec.value.has(name)) {
          take(name, true);
          rest = tail;
          continue;
        }
        if (tail.length > 1 && tail[0] === "=") take(name, tail.slice(1));
        else if (tail !== "") take(name, tail);
        else take(name, i + 1 < words.length ? words[++i] : "");
        break;
      }
      continue;
    }
    pos.push(word);
  }
  return { flags, seq, pos };
}

function commandOf(argv) {
  const { pos } = parseWords(argv, SPECS.group);
  return { group: pos[0], sub: pos[1] };
}

// cobra's stripFlags, which finds the command gh runs: a flag with no = takes the next word, as does a two-character short flag, -- ends the loop, and --help and --version take none. A cluster such as -dB takes none. gh runs the command this finds, so both readings are judged.
const NO_VALUE = new Set(["help", "version"]);
const takesNext = (word) =>
  !word.includes("=") &&
  ((word.startsWith("--") && !NO_VALUE.has(word.slice(2))) || (!word.startsWith("--") && word.startsWith("-") && word.length === 2));

function cobraStrip(args) {
  const commands = [];
  let rest = args;
  while (rest.length > 0) {
    const word = rest[0];
    rest = rest.slice(1);
    if (word === "--") break;
    if (takesNext(word)) {
      if (rest.length <= 1) break;
      rest = rest.slice(1);
    } else if (word !== "" && !word.startsWith("-")) commands.push(word);
  }
  return commands;
}

function cobraMinusFirst(args, word) {
  for (let i = 0; i < args.length; i++) {
    const s = args[i];
    if (s === "--") break;
    if (takesNext(s)) i++;
    else if (!s.startsWith("-") && s === word) return [...args.slice(0, i), ...args.slice(i + 1)];
  }
  return args;
}

function cobraCommandOf(argv) {
  const group = cobraStrip(argv)[0];
  if (group === undefined) return { group: undefined, sub: undefined };
  return { group, sub: cobraStrip(cobraMinusFirst(argv, group))[0] };
}

// Each reading carries the argument list its command is judged on. Cobra hands the command the argv without the command words, so a no-value flag before the command word that swallowed the next word during the lookup leaves that word as the first argument. The present reading counts the arguments after the command words, `skip` positions in.
function readings(argv) {
  const present = commandOf(argv);
  const cobra = cobraCommandOf(argv);
  const rest = cobra.group === "api" ? cobraMinusFirst(argv, cobra.group) : cobraMinusFirst(cobraMinusFirst(argv, cobra.group), cobra.sub);
  return [
    { group: present.group, sub: present.sub, args: argv, skip: present.group === "api" ? 1 : 2 },
    { group: cobra.group, sub: cobra.sub, args: rest, skip: 0 },
  ];
}

const REPO_NAME = /^[A-Za-z0-9._-]+$/;

// The last two path parts with the scheme, the host or `user@host:` prefix, a .git ending and a trailing slash removed.
function repoParts(raw) {
  if (typeof raw !== "string") return null;
  let text = raw.trim().replace(/\\/g, "/").replace(/[?#].*$/, "");
  // `host:o/r` is an ssh alias in the scp form; a `host:` that starts `//` is a scheme and is left alone. A Windows drive letter goes the same way.
  text = text.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, "").replace(/^[^/@:]+@[^/:]+:/, "").replace(/^[^/@:]+:(?!\/\/)/, "");
  text = text.replace(/\/+$/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const parts = text.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[parts.length - 2];
  const name = parts[parts.length - 1];
  // A name with a % or any other character GitHub does not allow cannot be compared with the origin.
  if (!REPO_NAME.test(owner) || !REPO_NAME.test(name)) return null;
  return { owner, name };
}

function repoKey(raw) {
  const parts = repoParts(raw);
  return parts === null ? null : `${parts.owner}/${parts.name}`.toLowerCase();
}

// The path a server would route: scheme and host, query, fragment and doubled slashes gone, percent-encoding decoded once, and an api/v3/ prefix dropped. The server decodes once, so null is an endpoint the guard cannot route: one that cannot be decoded, still changes on a second decoding, or holds a . or .. segment after the first.
function decodeEndpoint(raw) {
  let text = raw;
  const origin = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/.exec(text);
  if (origin !== null) {
    try {
      new URL(origin[0]);
    } catch {
      return null;
    }
    text = text.slice(origin[0].length);
  } else if (text.includes("://")) return null;
  text = text.replace(/[?#][\s\S]*$/, "");
  let once;
  try {
    once = decodeURIComponent(text);
    if (decodeURIComponent(once) !== once) return null;
  } catch {
    return null;
  }
  const segs = [];
  for (const seg of once.split("/")) {
    if (seg === "") continue;
    if (seg === "." || seg === "..") return null;
    segs.push(seg);
  }
  const low = segs.map((s) => s.toLowerCase());
  if (low[0] === "api" && low[1] === "v3") return segs.slice(2);
  if (low.length === 2 && low[0] === "api" && low[1] === "graphql") return ["graphql"];
  return segs;
}

// The value with a refs/heads/ or heads/ prefix removed, and each form on the way: GitHub reads all of them as the branch.
function branchForms(value) {
  const forms = [value];
  let current = value;
  for (;;) {
    const next = current.replace(/^(?:refs\/)?heads\//, "");
    if (next === current) return forms;
    forms.push(next);
    current = next;
  }
}

// The one place the plugin starts gh. Windows would otherwise run a gh.exe that the checkout holds.
function startGh(real, args) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  return spawnSync(real, args, {
    encoding: "utf8",
    input: "",
    env: process.env,
    maxBuffer: Infinity,
    windowsHide: true,
  });
}

// The value a lookup prints, or null when gh failed, printed nothing or printed more than one word.
function lookup(ctx, args) {
  const r = startGh(ctx.real, args);
  if (r.error || r.status !== 0 || typeof r.stdout !== "string") return null;
  const m = /^([^\s\x00-\x1f\x7f]+)\r?\n?$/.exec(r.stdout);
  return m === null ? null : m[1];
}

const oneLine = (text) => text.replace(/\r?\n$/, "");
const ghRepoEnv = (ctx) => (ctx.env.GH_REPO ? ctx.env.GH_REPO : null);

function originParts(ctx) {
  if (ctx.origin === undefined) {
    const r = runGit(ctx.cwd, ["remote", "get-url", "origin"]);
    ctx.origin = !r.error && r.status === 0 ? repoParts(oneLine(r.stdout)) : null;
  }
  return ctx.origin;
}

function currentBranch(ctx) {
  if (ctx.branch === undefined) {
    const r = runGit(ctx.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const name = !r.error && r.status === 0 ? oneLine(r.stdout) : "";
    ctx.branch = name === "" || name === "HEAD" ? null : name;
  }
  return ctx.branch;
}

// gh fills {owner}, {repo}, {branch} and the :owner, :repo, :branch forms from GH_REPO, else origin, else the checkout.
function fill(ctx, text) {
  if (!/[{:]/.test(text)) return text;
  return text.replace(/\{([a-z]+)\}|:([a-z]+)/g, (match, a, b) => {
    const name = a || b;
    let value = null;
    if (name === "branch") value = currentBranch(ctx);
    else if (name === "owner" || name === "repo") {
      const parts = ghRepoEnv(ctx) !== null ? repoParts(ghRepoEnv(ctx)) : originParts(ctx);
      if (parts !== null) value = name === "owner" ? parts.owner : parts.name;
    }
    return value === null ? match : value;
  });
}

function loadProfile(ctx) {
  ctx.profile = readProfile(ctx.cwd);
  return ctx.profile;
}

// True when the call acts on the checkout's repo, so its profile applies. A repo named by a flag or a pull request URL beats GH_REPO, and a name that cannot be compared refuses.
function actsOnOrigin(ctx, named, action) {
  const names = named.length > 0 ? named : ghRepoEnv(ctx) !== null ? [ghRepoEnv(ctx)] : [];
  if (names.length === 0) return true;
  const origin = originParts(ctx);
  const keys = names.map(repoKey);
  if (origin === null || keys.includes(null)) throw new Refusal(action, unknownFor(action));
  return keys.includes(`${origin.owner}/${origin.name}`.toLowerCase());
}

function integrationOnly(ctx, action, value) {
  const forms = branchForms(value);
  const branch = forms[forms.length - 1];
  if (branch !== ctx.profile.integrationBranch)
    throw new Refusal(action, branch === "" ? unknownFor(action) : branch);
}

function pushable(ctx, action, value) {
  if (/\{branch\}|:branch(?![a-z])/.test(value)) throw new Refusal(action, UNKNOWN_BRANCH);
  const forms = branchForms(value);
  if (forms[forms.length - 1] === "") throw new Refusal(action, UNKNOWN_BRANCH);
  for (const form of forms) if (isDenied(form, ctx.profile)) throw new Refusal(action, form);
}

// A lookup argument that starts with - would be read as a flag.
function safeArg(action, value) {
  if (typeof value !== "string" || value === "" || value.startsWith("-")) throw new Refusal(action, unknownFor(action));
  return value;
}

function prBase(ctx, action, pr, repo) {
  const args = ["pr", "view"];
  if (pr !== undefined) args.push(safeArg(action, pr));
  if (repo !== null) args.push("-R", safeArg(action, repo));
  args.push("--json", "baseRefName", "--jq", ".baseRefName");
  const base = lookup(ctx, args);
  if (base === null) throw new Refusal(action, unknownFor(action));
  return base;
}

// gh takes branch.<head>.gh-merge-base as the base of a pull request opened without --base. Exit 1 is "not set"; any other failure cannot be judged. The head is the part of --head after owner:, else the checked-out branch.
function mergeBase(ctx, action, call) {
  const given = call.flags.get("head");
  const head = typeof given === "string" && given !== "" ? given.slice(given.indexOf(":") + 1) : currentBranch(ctx);
  if (head === null || head === "") return null;
  const r = runGit(ctx.cwd, ["config", "--get", `branch.${head}.gh-merge-base`]);
  if (!r.error && r.status === 1) return null;
  if (r.error || r.status !== 0) throw new Refusal(action, UNKNOWN_BASE);
  return oneLine(r.stdout);
}

const PR_URL = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+/i;

function judgePr(ctx, call, kind, pr) {
  if (kind === "edit" && !call.flags.has("base")) return;
  if (loadProfile(ctx) === null) return;
  const action = PR_ACTION[kind];
  const flagRepo = call.flags.has("repo") ? call.flags.get("repo") : null;
  const url = typeof pr === "string" ? PR_URL.exec(pr) : null;
  // A URL argument that is not a pull request URL names a repo the guard cannot read.
  if (typeof pr === "string" && /^https?:\/\//i.test(pr) && url === null) throw new Refusal(action, UNKNOWN_BASE);
  const named = [];
  if (flagRepo !== null) named.push(flagRepo);
  if (url !== null) named.push(url[1]);
  if (!actsOnOrigin(ctx, named, action)) return;
  const repo = flagRepo !== null ? flagRepo : ghRepoEnv(ctx);
  if (kind === "merge") return integrationOnly(ctx, action, prBase(ctx, action, pr, repo));
  const base = call.flags.get("base");
  if (kind === "edit") return integrationOnly(ctx, action, base);
  if (typeof base === "string" && base !== "") return integrationOnly(ctx, action, base);
  const configured = mergeBase(ctx, action, call);
  if (configured !== null) return integrationOnly(ctx, action, configured);
  const args = ["repo", "view"];
  if (repo !== null) args.push(safeArg(action, repo));
  args.push("--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name");
  const fallback = lookup(ctx, args);
  if (fallback === null) throw new Refusal(action, UNKNOWN_BASE);
  integrationOnly(ctx, action, fallback);
}

// The gated routes of `gh api`, read from the decoded path. The method is not part of the route: a POST with a method-override header is a write on the same route.
function apiRoute(segs) {
  const low = segs.map((s) => s.toLowerCase());
  const n = segs.length;
  if (low[0] !== "repos" || n < 4) return null;
  const kind = low[3];
  if (kind === "pulls") {
    if (n === 4) return { type: "pr-create", action: "opening a PR" };
    if (n === 5) return { type: "pr-update", action: "retargeting a PR", pr: segs[4] };
    if (n === 6 && low[5] === "merge") return { type: "pr-merge", action: "merging a PR", pr: segs[4] };
    return null;
  }
  if (kind === "merges") return { type: "push", action: "merging a branch", field: "base" };
  if (kind === "merge-upstream" || kind === "contents") return { type: "push", action: "pushing", field: "branch" };
  if (kind === "branches" && n >= 6 && low[n - 1] === "rename")
    return { type: "rename", action: "pushing", branch: segs.slice(4, n - 1).join("/") };
  if (kind === "git" && (low[4] === "refs" || low[4] === "ref")) {
    if (n === 5 && low[4] === "refs") return { type: "ref-create", action: "pushing" };
    const rest = segs.slice(5).join("/").replace(/^(?:refs\/)+/i, "");
    if (/^heads\//i.test(rest)) return { type: "ref-update", action: "pushing", branch: rest.slice("heads/".length) };
    return null;
  }
  return null;
}

function judgeGraphql(ctx, argv, call) {
  // gh fills the placeholders of a -F value, so the filled text is judged as well as the raw text.
  const filled = call.seq.filter((e) => e.name === "field").map((e) => fill(ctx, e.value));
  for (const word of [...argv, ...filled])
    for (const [name, action, branch] of MUTATIONS) if (word.includes(name)) throw new Refusal(action, branch);
  const fields = call.seq.filter((e) => e.name === "field" || e.name === "raw-field");
  const fromFile =
    call.flags.has("input") ||
    fields.some((e) => e.value.startsWith("query=@"));
  if (fromFile) throw new Refusal(FROM_FILE, UNKNOWN_BRANCH);
}

// The keys that name a branch. gh sends a -F value of null, true, false or an integer as JSON of that type, reads every -f before any -F, and GitHub reads the query string too, so the guard cannot tell which value lands.
const BRANCH_KEYS = new Set(["base", "branch", "ref", "new_name"]);
const JSON_TYPED = /^(?:null|true|false|[+-]?\d+)$/;

function readFields(ctx, call) {
  const map = new Map();
  const given = new Set();
  let unread = call.flags.has("input");
  let ambiguous = false;
  for (const { name, value } of call.seq) {
    if (name !== "field" && name !== "raw-field") continue;
    const eq = value.indexOf("=");
    const key = eq < 0 ? value : value.slice(0, eq);
    const text = eq < 0 ? "" : value.slice(eq + 1);
    const typed = name === "field";
    if (typed && text.startsWith("@")) unread = true;
    // A key with [ or ] is nested under its root, and a branch key with white space around it is another key to the guard and the same one to the server.
    const bracket = key.search(/[[\]]/);
    const root = (bracket < 0 ? key : key.slice(0, bracket)).trim();
    if (bracket < 0 ? root !== key && BRANCH_KEYS.has(root) : root === "" || BRANCH_KEYS.has(root)) ambiguous = true;
    if (BRANCH_KEYS.has(key)) {
      if (given.has(key) || (typed && (JSON_TYPED.test(text) || JSON_TYPED.test(fill(ctx, text))))) ambiguous = true;
      given.add(key);
    }
    map.set(key, typed ? fill(ctx, text) : text);
  }
  return { map, unread, ambiguous };
}

const QUERY_KEY = /^[A-Za-z0-9_-]+$/;

// True when a key of the endpoint's query string is a branch key or is not plain: GitHub's parser may read brackets, white space or a ; as another key. A key that cannot be decoded counts as one, and an empty pair counts as none.
function queryKeysAmbiguous(text) {
  const m = /^[^?#]*\?([^#]*)/.exec(text);
  if (m === null) return false;
  for (const pair of m[1].split(/[&;]/)) {
    if (pair === "") continue;
    try {
      const key = decodeURIComponent(pair.split("=")[0].replace(/\+/g, " "));
      if (!QUERY_KEY.test(key) || BRANCH_KEYS.has(key)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function judgeApi(ctx, argv, call, raw) {
  if (raw === undefined) return;
  const method = call.flags.get("method");
  const hasFields = call.seq.some((e) => e.name === "field" || e.name === "raw-field");
  const override = call.seq.some((e) => e.name === "header" && /^\s*x-(http-)?method(-override)?\s*:/i.test(e.value));
  const named = typeof method === "string" && method !== "";
  const write = override || (named ? method.toUpperCase() !== "GET" : hasFields || call.flags.has("input"));
  const first = decodeEndpoint(raw);
  const graphql = first !== null && first.length === 1 && first[0].toLowerCase() === "graphql";
  if (!write && !graphql) return;
  if (loadProfile(ctx) === null) return;
  // A GraphQL mutation names no repo, so GH_REPO cannot move it out of the gate.
  if (graphql) return judgeGraphql(ctx, argv, call);
  const segs = decodeEndpoint(fill(ctx, raw));
  if (segs === null) throw new Refusal("pushing", UNKNOWN_BRANCH);
  // repositories/<id>/... is repos/<o>/<r>/... by id, and an id cannot be compared with the origin repo.
  const byId = (segs[0] || "").toLowerCase() === "repositories" ? apiRoute(["repos", "-", "-", ...segs.slice(2)]) : null;
  if (byId !== null) throw new Refusal(byId.action, unknownFor(byId.action));
  const route = apiRoute(segs);
  if (route === null) return;
  const [owner, repo] = [segs[1], segs[2]];
  const unknown = unknownFor(route.action);
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) throw new Refusal(route.action, unknown);
  if (!actsOnOrigin(ctx, [`${owner}/${repo}`], route.action)) return;
  const { map, unread, ambiguous } = readFields(ctx, call);
  if (unread || ambiguous || queryKeysAmbiguous(fill(ctx, raw))) throw new Refusal(route.action, unknown);
  const host = typeof call.flags.get("hostname") === "string" ? call.flags.get("hostname") : "";
  const selection = host === "" ? `${owner}/${repo}` : `${host}/${owner}/${repo}`;
  const defaultBranch = () => {
    const args = ["api", `repos/${owner}/${repo}`, "--jq", ".default_branch"];
    if (host !== "") args.push("--hostname", host);
    const branch = lookup(ctx, args);
    if (branch === null) throw new Refusal(route.action, UNKNOWN_BRANCH);
    return branch;
  };
  const numbered = () => {
    if (!/^\d+$/.test(route.pr)) throw new Refusal(route.action, UNKNOWN_BASE);
    return route.pr;
  };
  switch (route.type) {
    case "pr-create":
      if (!map.has("base")) throw new Refusal(route.action, UNKNOWN_BASE);
      return integrationOnly(ctx, route.action, map.get("base"));
    case "pr-update":
      if (map.has("base")) return integrationOnly(ctx, route.action, map.get("base"));
      return integrationOnly(ctx, route.action, prBase(ctx, route.action, numbered(), selection));
    case "pr-merge":
      return integrationOnly(ctx, route.action, prBase(ctx, route.action, numbered(), selection));
    case "push":
      return pushable(ctx, route.action, map.has(route.field) ? map.get(route.field) : defaultBranch());
    case "rename":
      pushable(ctx, route.action, route.branch);
      if (map.has("new_name")) pushable(ctx, route.action, map.get("new_name"));
      return undefined;
    case "ref-create":
      if (!map.has("ref")) throw new Refusal(route.action, UNKNOWN_BRANCH);
      return pushable(ctx, route.action, map.get("ref"));
    default:
      return pushable(ctx, route.action, route.branch);
  }
}

function judge(ctx, argv) {
  ctx.cwd = process.cwd();
  const seen = new Set();
  for (const { group, sub, args, skip } of readings(argv)) {
    const kind = group === "pr" ? PR_KINDS[sub] : group === "api" ? "api" : undefined;
    if (kind === undefined) continue;
    const call = parseWords(args, SPECS[kind]);
    const target = call.pos.slice(skip);
    // Two readings of one command that reach the same argument are judged once, so a plain call makes one lookup.
    const key = JSON.stringify([group, kind, call.seq, target]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (group === "pr") judgePr(ctx, call, kind, target[0]);
    else judgeApi(ctx, argv, call, target[0]);
  }
}

// A throw anywhere refuses once a profile exists, and an unreadable profile counts as one that exists.
function refuse(ctx, err) {
  if (err instanceof Refusal) {
    process.stderr.write(`${denyText(err.action, err.branch, ctx.profile)}\n`);
    return 1;
  }
  let profile = ctx.profile;
  if (profile === undefined) {
    try {
      profile = readProfile(ctx.cwd || process.cwd());
    } catch {
      profile = false;
    }
  }
  if (profile === null) return 0;
  const tail = profile ? ` Agents stop at the integration branch '${showBranch(profile.integrationBranch)}'; anything past it is a human step.` : "";
  process.stderr.write(`milestone-driver: the gh call is blocked because it could not be judged.${tail}\n`);
  return 1;
}

function canary() {
  try {
    if (readProfile(process.cwd()) === null) return 0;
    process.stdout.write("milestone-guard ok\n");
    return 0;
  } catch {
    process.stderr.write("milestone-driver: the gh guard could not read the profile.\n");
    return 1;
  }
}

// args are `<real gh> <gh argv...>`, or `--milestone-guard`. 0 lets the call run, and 1 refuses it with the deny text on stderr.
function main(args) {
  if (args[0] === CANARY) return canary();
  const ctx = { real: args[0], env: process.env, profile: undefined };
  try {
    judge(ctx, args.slice(1));
    return 0;
  } catch (err) {
    return refuse(ctx, err);
  }
}

module.exports = { main, refuse, parseWords, commandOf, cobraCommandOf, repoKey, decodeEndpoint, branchForms, startGh, SPECS, MUTATIONS };
