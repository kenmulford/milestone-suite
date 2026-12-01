"use strict";

// Applies the branch protection floor where the driver.json answer is `floor`, and never overwrites protection or a ruleset it did not write.

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { readText, refFormatProblem, start } = require("./consumer.js");

const USAGE =
  "usage: node provision-protection.js [--repo <dir>] | node provision-protection.js --probe --branch <name> [--repo <dir>]";
const ANSWERS = ["floor", "none", "external"];
// Protected first: the integration branch is cut from its head.
const SLOTS = [
  { key: "protectedBranchProtection", branchKey: "protectedBranch", kind: "protected" },
  { key: "integrationBranchProtection", branchKey: "integrationBranch", kind: "integration" },
];
// Check names the generated ci.yml registers: renaming either breaks every consumer.
const REQUIRED_CHECKS = ["unit-tests", "preflight"];
// A ruleset with one of these rules already governs the branch, so a protection PUT would stack a second policy on it.
const BLOCKING_RULES = new Set(["pull_request", "required_status_checks", "update"]);
// Dropped because the PUT does not take them; required_signatures has its own endpoint.
const DROPPED = new Set(["name", "enabled", "enforcement_level", "required_signatures"]);

class Failure extends Error {}

const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isUrlKey = (key) => key.endsWith("url");
const out = (text) => process.stdout.write(`${text}\n`);

// ---- the pure mapping: GET body in, PUT body or a Failure naming the field out ----

function bad(where) {
  return new Failure(
    `protection field ${where} is not one the PUT can carry, so nothing was written`,
  );
}

function allow(value, names, where) {
  for (const key of Object.keys(value)) {
    if (!names.includes(key) && !isUrlKey(key)) throw bad(`${where}.${key}`);
  }
}

function listOf(value, where) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(where);
  return value;
}

function namesOf(value, field, where) {
  return listOf(value, where).map((entry) => {
    if (!isPlain(entry) || typeof entry[field] !== "string" || entry[field] === "")
      throw bad(where);
    return entry[field];
  });
}

function mapAllow(value, where) {
  if (!isPlain(value)) throw bad(where);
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
  if (!isPlain(value)) throw bad(where);
  allow(value, ["strict", "contexts", "checks"], where);
  const strict = value.strict === undefined ? false : value.strict;
  if (typeof strict !== "boolean") throw bad(`${where}.strict`);
  const checks = listOf(value.checks, `${where}.checks`).map((entry) => {
    if (!isPlain(entry) || typeof entry.context !== "string" || entry.context === "")
      throw bad(`${where}.checks.context`);
    const appId = entry.app_id === null || entry.app_id === undefined ? -1 : entry.app_id;
    if (!Number.isInteger(appId)) throw bad(`${where}.checks.app_id`);
    return { context: entry.context, app_id: appId };
  });
  for (const context of listOf(value.contexts, `${where}.contexts`)) {
    if (typeof context !== "string" || context === "") throw bad(`${where}.contexts`);
    if (!checks.some((c) => c.context === context)) checks.push({ context, app_id: -1 });
  }
  return { strict, checks };
}

function mapReviews(value) {
  const where = "required_pull_request_reviews";
  if (!isPlain(value)) throw bad(where);
  const lists = ["dismissal_restrictions", "bypass_pull_request_allowances"];
  const flags = ["dismiss_stale_reviews", "require_code_owner_reviews", "require_last_push_approval"];
  allow(value, ["required_approving_review_count", ...flags, ...lists], where);
  const count =
    value.required_approving_review_count === undefined ? 0 : value.required_approving_review_count;
  if (!Number.isInteger(count) || count < 0)
    throw bad(`${where}.required_approving_review_count`);
  const mapped = { required_approving_review_count: count };
  for (const flag of flags) {
    const v = value[flag] === undefined ? false : value[flag];
    if (typeof v !== "boolean") throw bad(`${where}.${flag}`);
    mapped[flag] = v;
  }
  for (const list of lists) {
    if (value[list] !== undefined && value[list] !== null)
      mapped[list] = mapAllow(value[list], `${where}.${list}`);
  }
  return mapped;
}

function unwrap(key, value) {
  if (
    isPlain(value) &&
    typeof value.enabled === "boolean" &&
    Object.keys(value).every((k) => k === "enabled" || isUrlKey(k))
  )
    return value.enabled;
  throw bad(key);
}

// Every field the GET returned is kept, because a PUT that names fewer fields drops the rest.
function mapProtection(get) {
  if (!isPlain(get)) throw new Failure("the protection answer is not a JSON object");
  const body = {
    required_status_checks: null,
    enforce_admins: false,
    required_pull_request_reviews: null,
    restrictions: null,
  };
  for (const [key, value] of Object.entries(get)) {
    if (DROPPED.has(key) || isUrlKey(key)) continue;
    if (key === "required_status_checks") {
      body[key] = value === null ? null : mapChecks(value);
    } else if (key === "required_pull_request_reviews") {
      body[key] = value === null ? null : mapReviews(value);
    } else if (key === "restrictions") {
      body[key] = value === null ? null : mapAllow(value, key);
    } else {
      body[key] = unwrap(key, value);
    }
  }
  return body;
}

// A floor field never lowers a stronger value: the existing reviews object, with its count and allowlists, is kept whole.
function applyFloor(body, { enforceAdmins, addChecks }) {
  const out = body === null ? { required_status_checks: null, restrictions: null } : { ...body };
  out.allow_force_pushes = false;
  out.allow_deletions = false;
  out.enforce_admins = enforceAdmins;
  if (!out.required_pull_request_reviews)
    out.required_pull_request_reviews = { required_approving_review_count: 0 };
  if (addChecks) {
    const current = out.required_status_checks || { strict: false, checks: [] };
    const missing = REQUIRED_CHECKS.filter((name) => !current.checks.some((c) => c.context === name)).map(
      (context) => ({ context, app_id: -1 }),
    );
    out.required_status_checks = { ...current, checks: [...current.checks, ...missing] };
  }
  return out;
}

// The dotted name of the first field of the PUT target that the mapped read-back does not hold, or null. Objects are compared on the target's keys, so a field the API adds is fine; a list is compared in any order; an approval count may be higher; a check sent with app_id -1 matches any app.
function readBackDifference(got, want, where = "") {
  if (where === "required_status_checks.checks") {
    if (!Array.isArray(got)) return where;
    const missing = want.find(
      (c) => !got.some((g) => g.context === c.context && (c.app_id === -1 || g.app_id === c.app_id)),
    );
    return missing ? `${where}[${missing.context}]` : null;
  }
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length) return where;
    const a = [...want].sort();
    const b = [...got].sort();
    return a.every((v, i) => v === b[i]) ? null : where;
  }
  if (isPlain(want)) {
    if (!isPlain(got)) return where;
    for (const [key, value] of Object.entries(want)) {
      const found = readBackDifference(got[key], value, where === "" ? key : `${where}.${key}`);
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
    if (text[i] !== "[") throw new Failure("printed something other than a JSON array");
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
    if (j >= text.length) throw new Failure("printed an unterminated JSON array");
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
  const opts = { repo: ".", probe: false, branch: undefined };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!["--repo", "--probe", "--branch"].includes(arg))
      throw new Failure(`unknown argument ${arg}; ${USAGE}`);
    if (seen.has(arg)) throw new Failure(`${arg} given twice; ${USAGE}`);
    seen.add(arg);
    if (arg === "--probe") {
      opts.probe = true;
      continue;
    }
    const value = argv[++i];
    if (typeof value !== "string" || value === "")
      throw new Failure(`${arg} needs a value; ${USAGE}`);
    opts[arg.slice(2)] = value;
  }
  if (opts.probe !== (opts.branch !== undefined)) throw new Failure(USAGE);
  return opts;
}

// Every answer and every branch name is checked before the first gh call, so a bad key writes nothing.
function readPlan(repo) {
  const file = path.join(repo, ".milestone-config", "driver.json");
  let driver;
  try {
    driver = JSON.parse(readText(file));
  } catch (err) {
    throw new Failure(`${file} could not be read: ${oneLine(err.message)}`);
  }
  if (!isPlain(driver)) throw new Failure(`${file} must hold a JSON object`);
  const same = typeof driver.protectedBranch === "string" && driver.protectedBranch !== "" && driver.protectedBranch === driver.integrationBranch;
  const slots = same ? [SLOTS[1]] : SLOTS;
  for (const slot of slots) {
    const answer = driver[slot.key];
    if (answer !== undefined && !ANSWERS.includes(answer))
      throw new Failure(
        `${file}: ${slot.key} must be floor, none or external, got ${JSON.stringify(answer)}`,
      );
  }
  return slots.map((slot) => {
    const answer = driver[slot.key];
    const name = driver[slot.branchKey];
    if (answer !== "floor") {
      const label = typeof name === "string" && name !== "" ? name : slot.key;
      return { ...slot, answer, label };
    }
    if (typeof name !== "string" || name.trim() === "")
      throw new Failure(`${file} needs a non-empty string for ${slot.branchKey}, because ${slot.key} is floor`);
    const problem = refFormatProblem(name);
    if (problem !== null)
      throw new Failure(
        `${file}: ${slot.branchKey} ${JSON.stringify(name)} is not a valid branch name, it ${problem}`,
      );
    return { ...slot, answer, branch: name, label: name };
  });
}

// ---- gh ----

// ENOENT from the spawn is a missing gh; any other spawn error is a failure.
function gh(args, cwd, input) {
  const r = start("gh", args, { cwd, input });
  if (r.error) {
    if (r.error.code === "ENOENT")
      return { missing: true, status: null, stdout: "", stderr: "gh is missing" };
    throw new Failure(`gh ${args.slice(0, 2).join(" ")} could not start: ${oneLine(r.error.message)}`);
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const ghAvailable = (cwd) => gh(["auth", "status"], cwd).status === 0;
const authLine = (what) =>
  `🔴 ${what} skipped: gh is missing or signed out; run gh auth login, then run this step again`;
const httpCode = (stderr) => {
  const m = /\(HTTP (\d{3})\)/.exec(stderr);
  return m ? Number(m[1]) : null;
};

// found, plan (a 403 holding "Upgrade to GitHub"), none (a 404 holding "Branch not protected"), missing (any other 404) or failed. A rate limit's or SSO block's 403 is failed, so it never reads as the plan tier.
function classifyProtectionRead(r) {
  if (r.status === 0) return "found";
  const code = httpCode(r.stderr);
  if (code === 403 && r.stderr.includes("Upgrade to GitHub")) return "plan";
  if (code === 404) return r.stderr.includes("Branch not protected") ? "none" : "missing";
  return "failed";
}

function parseObject(text, what) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Failure(`${what} printed invalid JSON`);
  }
  if (!isPlain(value)) throw new Failure(`${what} is not a JSON object`);
  return value;
}

function openSession(repo) {
  const view = gh(["repo", "view", "--json", "nameWithOwner"], repo);
  if (view.status !== 0) throw new Failure(`gh repo view failed: ${oneLine(view.stderr)}`);
  const slug = parseObject(view.stdout, "gh repo view").nameWithOwner;
  if (typeof slug !== "string" || slug === "")
    throw new Failure("gh repo view did not print nameWithOwner");
  const info = gh(["api", `repos/${slug}`], repo);
  if (info.status !== 0) throw new Failure(`read of ${slug} failed: ${oneLine(info.stderr)}`);
  const permissions = parseObject(info.stdout, `read of ${slug}`).permissions;
  return { slug, admin: isPlain(permissions) && permissions.admin === true };
}

function emitCheckStatus(repo, branch) {
  const emit = path.join(__dirname, "emit-ci-workflow.js");
  const args = [emit, "--check", "--branch", branch, "--repo", path.resolve(repo)];
  return start(process.execPath, args, { cwd: repo }).status;
}

function readRules(repo, slug, branch) {
  const r = gh(["api", `repos/${slug}/rules/branches/${encodeURIComponent(branch)}`, "--paginate"], repo);
  if (r.status !== 0)
    throw new Failure(`rules read of ${branch} failed: ${oneLine(r.stderr)}`);
  let rules;
  try {
    rules = parsePages(r.stdout);
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    throw new Failure(`rules read of ${branch} ${err.message}`);
  }
  if (rules.some((rule) => !isPlain(rule)))
    throw new Failure(`rules read of ${branch} holds an entry that is not an object`);
  return rules;
}

function applyBranch(repo, session, entry) {
  const { slug } = session;
  const branch = entry.branch;
  const encoded = encodeURIComponent(branch);
  if (!session.admin) {
    out(`protection ${branch}: skipped, the token has no admin permission on ${slug}`);
    return;
  }
  const exists = gh(["api", `repos/${slug}/branches/${encoded}`], repo);
  if (exists.status !== 0)
    throw new Failure(`branch ${branch} could not be read: ${oneLine(exists.stderr)}`);

  const protectionPath = `repos/${slug}/branches/${encoded}/protection`;
  const got = gh(["api", protectionPath], repo);
  let current = null;
  const kind = classifyProtectionRead(got);
  if (kind === "found") {
    current = parseObject(got.stdout, `protection of ${branch}`);
  } else if (kind === "plan") {
    out(`protection ${branch}: skipped, the plan does not offer branch protection (HTTP 403)`);
    return;
  } else if (kind !== "none") {
    throw new Failure(`protection read of ${branch} failed: ${oneLine(got.stderr)}`);
  }

  const blocking = readRules(repo, slug, branch).find((rule) => BLOCKING_RULES.has(rule.type));
  if (blocking) {
    out(`protection ${branch}: skipped, a ruleset holds a ${blocking.type} rule`);
    return;
  }

  const base = current === null ? null : mapProtection(current);
  if (entry.kind === "integration" && base !== null && base.enforce_admins === true)
    throw new Failure(
      `refusing to write ${branch}: it holds enforce_admins true, which deadlocks the driver on the integration branch; clear it by hand or set ${entry.key} to none, nothing was written`,
    );
  const addChecks = emitCheckStatus(repo, branch) === 0;
  const target = applyFloor(base, { enforceAdmins: entry.kind === "protected", addChecks });
  if (base !== null && isDeepStrictEqual(target, base)) {
    out(`protection ${branch}: already meets the floor, nothing written`);
    return;
  }

  const put = gh(["api", "-X", "PUT", protectionPath, "--input", "-"], repo, JSON.stringify(target));
  if (put.status !== 0)
    throw new Failure(`protection write of ${branch} failed: ${oneLine(put.stderr)}`);
  const back = gh(["api", protectionPath], repo);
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
    throw new Failure(`read-back of ${branch} differs from what was written on ${field}`);
  const checks = mapped.required_status_checks
    ? mapped.required_status_checks.checks.map((c) => c.context).join(", ") || "none"
    : "none";
  out(`protection ${branch}: wrote the ${entry.kind} floor, required checks: ${checks}`);
}

function apply(repo) {
  const entries = readPlan(repo);
  const floors = entries.filter((e) => e.answer === "floor");
  const ready = floors.length === 0 || ghAvailable(repo);
  let session = null;
  for (const entry of entries) {
    if (entry.answer === undefined) {
      out(`protection ${entry.label}: no answer in driver.json, nothing written`);
    } else if (entry.answer !== "floor") {
      out(`protection ${entry.label}: answer is ${entry.answer}, nothing written`);
    } else if (!ready) {
      out(authLine(`protection on ${entry.branch}`));
    } else {
      session = session || openSession(repo);
      applyBranch(repo, session, entry);
    }
  }
}

function probe(repo, branch) {
  const problem = refFormatProblem(branch);
  if (problem !== null)
    throw new Failure(`--branch ${JSON.stringify(branch)} is not a valid branch name, it ${problem}`);
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory())
    throw new Failure(`--repo ${repo} is not a folder`);
  if (!ghAvailable(repo)) {
    out(authLine("protection probe"));
    return;
  }
  const session = openSession(repo);
  if (!session.admin) {
    out("unavailable: not admin");
    return;
  }
  const r = gh(["api", `repos/${session.slug}/branches/${encodeURIComponent(branch)}/protection`], repo);
  const kind = classifyProtectionRead(r);
  if (kind === "found" || kind === "none" || kind === "missing") out("available");
  else if (kind === "plan") out("unavailable: plan");
  else throw new Failure(`protection read of ${branch} failed: ${oneLine(r.stderr)}`);
}

function main(argv) {
  try {
    const opts = parseArgs(argv);
    if (opts.probe) probe(opts.repo, opts.branch);
    else apply(opts.repo);
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    process.stderr.write(`🔴 ${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main, parseArgs, mapProtection, applyFloor, readBackDifference, parsePages };

if (require.main === module) main(process.argv.slice(2));
