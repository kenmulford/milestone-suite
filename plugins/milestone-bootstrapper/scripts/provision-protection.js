"use strict";

// Applies the branch protection floor where the driver.json answer is `floor`, and never overwrites protection or a ruleset it did not write.

const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const {
  Failure,
  authLine,
  checkBranchName,
  gh,
  ghApi,
  ghReady,
  hostFromUrl,
  isFolder,
  isPlainObject,
  oneLine,
  printed,
  readDriver,
  start,
} = require("./consumer.js");

const USAGE =
  "usage: node provision-protection.js [--only <protected|integration>] [--repo <dir>] | node provision-protection.js --probe --branch <name> [--repo <dir>]";
const ANSWERS = ["floor", "none", "external"];
// Protected first: the integration branch is cut from its head.
const SLOTS = [
  {
    key: "protectedBranchProtection",
    branchKey: "protectedBranch",
    kind: "protected",
  },
  {
    key: "integrationBranchProtection",
    branchKey: "integrationBranch",
    kind: "integration",
  },
];
// Check names the generated ci.yml registers: renaming either breaks every consumer.
const REQUIRED_CHECKS = ["unit-tests", "preflight"];
// A ruleset with one of these rules already governs the branch, so a protection PUT would stack a second policy on it.
const BLOCKING_RULES = new Set([
  "pull_request",
  "required_status_checks",
  "update",
]);
// Dropped because the PUT does not take them; required_signatures has its own endpoint.
const DROPPED = new Set([
  "name",
  "enabled",
  "enforcement_level",
  "required_signatures",
]);

const isUrlKey = (key) => key.endsWith("url");
const out = (text) => process.stdout.write(printed(text));

// ---- the pure mapping: GET body in, PUT body or a Failure naming the field out ----

function bad(where) {
  return new Failure(`protection field ${where} is not one the PUT can carry`);
}

function allow(value, names, where) {
  for (const key of Object.keys(value)) {
    if (!names.includes(key) && !isUrlKey(key)) throw bad(`${where}.${key}`);
  }
}

function listOf(value, where) {
  const list = value ?? [];
  if (!Array.isArray(list)) throw bad(where);
  return list;
}

function namesOf(value, field, where) {
  return listOf(value, where).map((entry) => {
    if (
      !isPlainObject(entry) ||
      typeof entry[field] !== "string" ||
      entry[field] === ""
    )
      throw bad(where);
    return entry[field];
  });
}

function mapAllow(value, where) {
  if (!isPlainObject(value)) throw bad(where);
  allow(value, ["users", "teams", "apps"], where);
  return {
    users: namesOf(value.users, "login", `${where}.users`),
    teams: namesOf(value.teams, "slug", `${where}.teams`),
    apps: namesOf(value.apps, "slug", `${where}.apps`),
  };
}

// A check whose app_id is null or a name only in contexts becomes app_id -1, which both mean any app.
function mapChecks(value) {
  const where = "required_status_checks";
  if (!isPlainObject(value)) throw bad(where);
  // enforcement_level is read from the answer and never sent, so it is accepted here and left out of the result.
  allow(value, ["strict", "contexts", "checks", "enforcement_level"], where);
  const strict = value.strict === undefined ? false : value.strict;
  if (typeof strict !== "boolean") throw bad(`${where}.strict`);
  const checks = listOf(value.checks, `${where}.checks`).map((entry) => {
    if (
      !isPlainObject(entry) ||
      typeof entry.context !== "string" ||
      entry.context === ""
    )
      throw bad(`${where}.checks.context`);
    const appId = entry.app_id ?? -1;
    if (!Number.isInteger(appId)) throw bad(`${where}.checks.app_id`);
    return { context: entry.context, app_id: appId };
  });
  for (const context of listOf(value.contexts, `${where}.contexts`)) {
    if (typeof context !== "string" || context === "")
      throw bad(`${where}.contexts`);
    if (!checks.some((c) => c.context === context))
      checks.push({ context, app_id: -1 });
  }
  return { strict, checks };
}

function mapReviews(value) {
  const where = "required_pull_request_reviews";
  if (!isPlainObject(value)) throw bad(where);
  const lists = ["dismissal_restrictions", "bypass_pull_request_allowances"];
  const flags = [
    "dismiss_stale_reviews",
    "require_code_owner_reviews",
    "require_last_push_approval",
  ];
  allow(value, ["required_approving_review_count", ...flags, ...lists], where);
  const count =
    value.required_approving_review_count === undefined
      ? 0
      : value.required_approving_review_count;
  if (!Number.isInteger(count) || count < 0)
    throw bad(`${where}.required_approving_review_count`);
  const mapped = { required_approving_review_count: count };
  for (const flag of flags) {
    const v = value[flag] === undefined ? false : value[flag];
    if (typeof v !== "boolean") throw bad(`${where}.${flag}`);
    mapped[flag] = v;
  }
  for (const list of lists) {
    if (value[list] != null)
      mapped[list] = mapAllow(value[list], `${where}.${list}`);
  }
  return mapped;
}

function unwrap(key, value) {
  if (
    isPlainObject(value) &&
    typeof value.enabled === "boolean" &&
    Object.keys(value).every((k) => k === "enabled" || isUrlKey(k))
  )
    return value.enabled;
  throw bad(key);
}

// The fields the API returns as null when unset, each with its own mapper; any other field is a boolean wrapper.
const MAPPERS = {
  required_status_checks: mapChecks,
  required_pull_request_reviews: mapReviews,
  restrictions: (value) => mapAllow(value, "restrictions"),
};

// Every field the GET returned is kept, because a PUT that names fewer fields drops the rest.
function mapProtection(get) {
  if (!isPlainObject(get))
    throw new Failure("the protection answer is not a JSON object");
  const body = {
    required_status_checks: null,
    enforce_admins: false,
    required_pull_request_reviews: null,
    restrictions: null,
  };
  for (const [key, value] of Object.entries(get)) {
    if (DROPPED.has(key) || isUrlKey(key)) continue;
    if (!Object.hasOwn(MAPPERS, key)) body[key] = unwrap(key, value);
    else body[key] = value === null ? null : MAPPERS[key](value);
  }
  return body;
}

// A floor field never lowers a stronger value: the existing reviews object, with its count and allowlists, is kept whole.
function applyFloor(body, { enforceAdmins, addChecks }) {
  const floor =
    body === null
      ? { required_status_checks: null, restrictions: null }
      : { ...body };
  floor.allow_force_pushes = false;
  floor.allow_deletions = false;
  floor.enforce_admins = enforceAdmins;
  if (!floor.required_pull_request_reviews)
    floor.required_pull_request_reviews = {
      required_approving_review_count: 0,
    };
  if (addChecks) {
    const current = floor.required_status_checks || {
      strict: false,
      checks: [],
    };
    const missing = REQUIRED_CHECKS.filter(
      (name) => !current.checks.some((c) => c.context === name),
    ).map((context) => ({ context, app_id: -1 }));
    floor.required_status_checks = {
      ...current,
      checks: [...current.checks, ...missing],
    };
  }
  return floor;
}

// The dotted name of the first field of the PUT target that the mapped read-back does not hold, or null. Objects are compared on the target's keys, so a field the API adds is fine; a list is compared in any order; an approval count may be higher; a check sent with app_id -1 matches any app.
function readBackDifference(got, want, where = "") {
  if (where === "required_status_checks.checks") {
    if (!Array.isArray(got)) return where;
    const missing = want.find(
      (c) =>
        !got.some(
          (g) =>
            g.context === c.context &&
            (c.app_id === -1 || g.app_id === c.app_id),
        ),
    );
    return missing ? `${where}[${missing.context}]` : null;
  }
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length) return where;
    const a = [...want].sort();
    const b = [...got].sort();
    return a.every((v, i) => v === b[i]) ? null : where;
  }
  if (isPlainObject(want)) {
    if (!isPlainObject(got)) return where;
    for (const [key, value] of Object.entries(want)) {
      const found = readBackDifference(
        got[key],
        value,
        where === "" ? key : `${where}.${key}`,
      );
      if (found !== null) return found;
    }
    return null;
  }
  if (where.endsWith("required_approving_review_count"))
    return typeof got === "number" && got >= want ? null : where;
  return got === want ? null : where;
}

// gh --paginate prints one array per page back to back, so the pages are read one balanced array at a time.
function parsePages(text) {
  const pages = [];
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    if (text[i] !== "[")
      throw new Failure("printed something other than a JSON array");
    let depth = 0;
    let inString = false;
    let j = i;
    for (; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (c === "\\") j++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "[") depth++;
      else if (c === "]" && --depth === 0) break;
    }
    if (j >= text.length)
      throw new Failure("printed an unterminated JSON array");
    try {
      pages.push(JSON.parse(text.slice(i, j + 1)));
    } catch {
      throw new Failure("printed invalid JSON");
    }
    i = j + 1;
  }
  if (pages.length === 0) throw new Failure("printed no JSON");
  return pages.flat();
}

// ---- arguments and driver.json ----

function parseArgs(argv) {
  const opts = { repo: ".", probe: false, branch: undefined, only: undefined };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!["--repo", "--probe", "--branch", "--only"].includes(arg))
      throw new Failure(`unknown argument ${arg}; ${USAGE}`);
    if (seen.has(arg)) throw new Failure(`${arg} given twice; ${USAGE}`);
    seen.add(arg);
    if (arg === "--probe") {
      opts.probe = true;
      continue;
    }
    const value = argv[++i];
    if (typeof value !== "string" || value === "" || value.startsWith("--"))
      throw new Failure(`${arg} needs a value; ${USAGE}`);
    opts[arg.slice(2)] = value;
  }
  if (
    opts.only !== undefined &&
    !["protected", "integration"].includes(opts.only)
  )
    throw new Failure(`--only must be protected or integration; ${USAGE}`);
  if (opts.probe && opts.only !== undefined)
    throw new Failure(`--only does not go with --probe; ${USAGE}`);
  if (opts.probe !== (opts.branch !== undefined)) throw new Failure(USAGE);
  return opts;
}

// Every answer and every branch name is checked before the first gh call, so a bad key writes nothing. With equal names both answers are checked, and the integration answer governs. Returns the entries to apply and the lines to print before them; `only` leaves the other slot out.
function readPlan(repo, only) {
  const { file, driver } = readDriver(repo);
  const same =
    typeof driver.protectedBranch === "string" &&
    driver.protectedBranch !== "" &&
    driver.protectedBranch === driver.integrationBranch;
  const slots = SLOTS.filter(
    (slot) => only === undefined || slot.kind === only,
  );
  for (const slot of same ? SLOTS : slots) {
    const answer = driver[slot.key];
    if (answer !== undefined && !ANSWERS.includes(answer))
      throw new Failure(
        `${file}: ${slot.key} must be floor, none or external, got ${JSON.stringify(answer)}`,
      );
  }
  const entryOf = (slot) => {
    const answer = driver[slot.key];
    const name = driver[slot.branchKey];
    if (answer !== "floor") {
      const folded = typeof name === "string" ? oneLine(name) : "";
      return { ...slot, answer, name: folded !== "" ? folded : slot.key };
    }
    if (typeof name !== "string" || name.trim() === "")
      throw new Failure(
        `${file} needs a non-empty string for ${slot.branchKey}, because ${slot.key} is floor`,
      );
    checkBranchName(name, `${file}: ${slot.branchKey}`);
    return { ...slot, answer, name };
  };
  if (!same) return { entries: slots.map(entryOf), notes: [] };
  const entry = entryOf(SLOTS[1]);
  if (only === "protected")
    return {
      entries: [],
      notes: [
        `protection ${entry.name}: the integration answer governs the shared branch, nothing written`,
      ],
    };
  const unused = driver.protectedBranchProtection !== undefined;
  return {
    entries: [entry],
    notes: unused
      ? [
          `protection ${entry.name}: the protected answer is unused, because both names are ${entry.name}`,
        ]
      : [],
  };
}

// ---- gh ----

const httpCode = (stderr) => {
  const m = /\(HTTP (\d{3})\)/.exec(stderr);
  return m ? Number(m[1]) : null;
};

// found, plan (a 403 holding "Upgrade to GitHub"), none (a 404 holding "Branch not protected"), missing (any other 404) or failed. A rate limit's or SSO block's 403 is failed, so it never reads as the plan tier.
function classifyProtectionRead(r) {
  if (r.status === 0) return "found";
  const code = httpCode(r.stderr);
  if (code === 403 && r.stderr.includes("Upgrade to GitHub")) return "plan";
  if (code === 404)
    return r.stderr.includes("Branch not protected") ? "none" : "missing";
  return "failed";
}

function parseObject(text, what) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Failure(`${what} printed invalid JSON`);
  }
  if (!isPlainObject(value)) throw new Failure(`${what} is not a JSON object`);
  return value;
}

function openSession(repo) {
  const view = gh(["repo", "view", "--json", "nameWithOwner,url"], repo);
  if (view.status !== 0)
    throw new Failure(`gh repo view failed: ${oneLine(view.stderr)}`);
  const printed = parseObject(view.stdout, "gh repo view");
  const slug = printed.nameWithOwner;
  if (typeof slug !== "string" || slug === "")
    throw new Failure("gh repo view did not print nameWithOwner");
  const host = hostFromUrl(printed.url, "gh repo view");
  const info = ghApi([`repos/${slug}`], host, repo);
  if (info.status !== 0)
    throw new Failure(`read of ${slug} failed: ${oneLine(info.stderr)}`);
  const permissions = parseObject(info.stdout, `read of ${slug}`).permissions;
  return {
    slug,
    host,
    admin: isPlainObject(permissions) && permissions.admin === true,
  };
}

// Exit 0 means the branch's ci.yml is the generated one, so the checks are added; 3 means it is not, so none is. Any other status is a check run that answered nothing.
function emitCheckStatus(repo, branch) {
  const emit = path.join(__dirname, "emit-ci-workflow.js");
  const args = [
    emit,
    "--check",
    "--branch",
    branch,
    "--repo",
    path.resolve(repo),
  ];
  const { status } = start(process.execPath, args, { cwd: repo });
  if (status !== 0 && status !== 3)
    throw new Failure(
      `emit-ci-workflow.js --check for ${branch} ${status === null ? "did not finish" : `exited ${status}`}, so nothing was written to ${branch}`,
    );
  return status;
}

function readRules(repo, { slug, host }, branch) {
  const r = ghApi(
    [
      `repos/${slug}/rules/branches/${encodeURIComponent(branch)}`,
      "--paginate",
    ],
    host,
    repo,
  );
  if (r.status !== 0)
    throw new Failure(`rules read of ${branch} failed: ${oneLine(r.stderr)}`);
  let rules;
  try {
    rules = parsePages(r.stdout);
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    throw new Failure(`rules read of ${branch} ${err.message}`);
  }
  if (rules.some((rule) => !isPlainObject(rule)))
    throw new Failure(
      `rules read of ${branch} holds an entry that is not an object`,
    );
  return rules;
}

function applyBranch(repo, session, entry) {
  const { slug, host } = session;
  const branch = entry.name;
  const encoded = encodeURIComponent(branch);
  if (!session.admin) {
    out(
      `protection ${branch}: skipped, the token has no admin permission on ${slug}`,
    );
    return;
  }
  const exists = ghApi([`repos/${slug}/branches/${encoded}`], host, repo);
  if (exists.status !== 0)
    throw new Failure(
      `branch ${branch} could not be read: ${oneLine(exists.stderr)}`,
    );
  // GitHub redirects a renamed branch, so the answer names the branch it is about.
  const shown = parseObject(exists.stdout, `branch read of ${branch}`);
  if (shown.name !== branch)
    throw new Failure(
      `branch read of ${branch} answered with name ${JSON.stringify(shown.name)}, not ${JSON.stringify(branch)}`,
    );

  const protectionPath = `repos/${slug}/branches/${encoded}/protection`;
  const got = ghApi([protectionPath], host, repo);
  let current = null;
  const kind = classifyProtectionRead(got);
  if (kind === "found") {
    current = parseObject(got.stdout, `protection of ${branch}`);
  } else if (kind === "plan") {
    out(
      `protection ${branch}: skipped, the plan does not offer branch protection (HTTP 403)`,
    );
    return;
  } else if (kind !== "none") {
    throw new Failure(
      `protection read of ${branch} failed: ${oneLine(got.stderr)}`,
    );
  }

  const blocking = readRules(repo, session, branch).find((rule) =>
    BLOCKING_RULES.has(rule.type),
  );
  if (blocking) {
    out(
      `protection ${branch}: skipped, a ruleset holds a ${blocking.type} rule`,
    );
    return;
  }

  let base = null;
  if (current !== null) {
    try {
      base = mapProtection(current);
    } catch (err) {
      if (!(err instanceof Failure)) throw err;
      throw new Failure(`${err.message}, so nothing was written to ${branch}`);
    }
  }
  if (
    entry.kind === "integration" &&
    base !== null &&
    base.enforce_admins === true
  )
    throw new Failure(
      `refusing to write ${branch}: it holds enforce_admins true, which deadlocks the driver on the integration branch; clear it by hand or set ${entry.key} to none, nothing was written to ${branch}`,
    );
  const addChecks = emitCheckStatus(repo, branch) === 0;
  const target = applyFloor(base, {
    enforceAdmins: entry.kind === "protected",
    addChecks,
  });
  if (base !== null && isDeepStrictEqual(target, base)) {
    out(`protection ${branch}: already meets the floor, nothing written`);
    return;
  }

  const put = ghApi(
    ["-X", "PUT", protectionPath, "--input", "-"],
    host,
    repo,
    JSON.stringify(target),
  );
  if (put.status !== 0)
    throw new Failure(
      `protection write of ${branch} failed: ${oneLine(put.stderr)}`,
    );
  const back = ghApi([protectionPath], host, repo);
  if (back.status !== 0)
    throw new Failure(`read-back of ${branch} failed: ${oneLine(back.stderr)}`);
  let mapped;
  try {
    mapped = mapProtection(parseObject(back.stdout, `read-back of ${branch}`));
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    throw new Failure(`read-back of ${branch}: ${err.message}`);
  }
  const field = readBackDifference(mapped, target);
  if (field !== null)
    throw new Failure(
      `read-back of ${branch} differs from what was written on ${field}`,
    );
  const checks = mapped.required_status_checks
    ? mapped.required_status_checks.checks.map((c) => c.context).join(", ") ||
      "none"
    : "none";
  out(
    `protection ${branch}: wrote the ${entry.kind} floor, required checks: ${checks}`,
  );
}

function apply(repo, only) {
  const { entries, notes } = readPlan(repo, only);
  for (const note of notes) out(note);
  const floors = entries.filter((e) => e.answer === "floor");
  const ready = floors.length === 0 || ghReady(repo);
  let session = null;
  for (const entry of entries) {
    if (entry.answer === undefined) {
      out(
        `protection ${entry.name}: no answer in driver.json, nothing written`,
      );
    } else if (entry.answer !== "floor") {
      out(
        `protection ${entry.name}: answer is ${entry.answer}, nothing written`,
      );
    } else if (!ready) {
      out(authLine(`protection on ${entry.name}`));
    } else {
      session = session || openSession(repo);
      applyBranch(repo, session, entry);
    }
  }
}

function probe(repo, branch) {
  checkBranchName(branch, "--branch");
  if (!isFolder(repo)) throw new Failure(`--repo ${repo} is not a folder`);
  if (!ghReady(repo)) {
    out(authLine("protection probe"));
    return;
  }
  const session = openSession(repo);
  if (!session.admin) {
    out("unavailable: not admin");
    return;
  }
  const r = ghApi(
    [`repos/${session.slug}/branches/${encodeURIComponent(branch)}/protection`],
    session.host,
    repo,
  );
  const kind = classifyProtectionRead(r);
  if (kind === "found" || kind === "none" || kind === "missing")
    out("available");
  else if (kind === "plan") out("unavailable: plan");
  else
    throw new Failure(
      `protection read of ${branch} failed: ${oneLine(r.stderr)}`,
    );
}

function main(argv) {
  try {
    const opts = parseArgs(argv);
    if (opts.probe) probe(opts.repo, opts.branch);
    else apply(opts.repo, opts.only);
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    process.stderr.write(printed(`🔴 ${err.message}`));
    process.exitCode = 1;
  }
}

module.exports = {
  parseArgs,
  readPlan,
  classifyProtectionRead,
  mapProtection,
  applyFloor,
  readBackDifference,
  parsePages,
};

if (require.main === module) main(process.argv.slice(2));
