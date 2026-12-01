"use strict";

const path = require("node:path");
const { readText, start } = require("./consumer.js");

const USAGE = "usage: node provision-branches.js [--repo <dir>]";
// Protected first: the integration branch is cut from its head.
const BRANCH_KEYS = ["protectedBranch", "integrationBranch"];

class Failure extends Error {}

function oneLine(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

function parseArgs(argv) {
  let repo = ".";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--repo")
      throw new Failure(`unknown argument ${argv[i]}; ${USAGE}`);
    const value = argv[++i];
    if (typeof value !== "string" || value === "")
      throw new Failure(`--repo needs a folder; ${USAGE}`);
    repo = value;
  }
  return repo;
}

// The rules of git check-ref-format for a branch, so a name such as a..b never reaches a gh endpoint path.
function refFormatProblem(name) {
  if (name === "@") return "is @";
  if (name.startsWith("-")) return "starts with -";
  if (name.startsWith("/") || name.endsWith("/")) return "starts or ends with /";
  if (name.endsWith(".")) return "ends with .";
  if (name.includes("..")) return "holds ..";
  if (name.includes("@{")) return "holds @{";
  if (/[\u0000- \u007f~^:?*[\\]/.test(name)) {
    return "holds a space, a control character or one of ~^:?*[\\";
  }
  for (const part of name.split("/")) {
    if (part === "") return "holds an empty component";
    if (part.startsWith(".")) return "holds a component starting with .";
    if (part.endsWith(".lock")) return "holds a component ending in .lock";
  }
  return null;
}

// A branch name is never guessed: a key that is not a non-empty string is absent.
function readBranches(repo) {
  const file = path.join(repo, ".milestone-config", "driver.json");
  let driver;
  try {
    driver = JSON.parse(readText(file));
  } catch (err) {
    throw new Failure(`${file} could not be read: ${oneLine(err.message)}`);
  }
  if (driver === null || typeof driver !== "object" || Array.isArray(driver))
    throw new Failure(`${file} must hold a JSON object`);
  const bad = BRANCH_KEYS.filter(
    (key) => typeof driver[key] !== "string" || driver[key].trim() === "",
  );
  if (bad.length > 0)
    throw new Failure(
      `${file} needs a non-empty string for ${bad.join(" and ")}`,
    );
  for (const key of BRANCH_KEYS) {
    const problem = refFormatProblem(driver[key]);
    if (problem !== null)
      throw new Failure(
        `${file}: ${key} ${JSON.stringify(driver[key])} is not a valid branch name, it ${problem}`,
      );
  }
  return [...new Set(BRANCH_KEYS.map((key) => driver[key]))];
}

// ENOENT from the spawn is a missing gh; any other spawn error is a failure.
function gh(args, cwd) {
  const r = start("gh", args, { cwd });
  if (r.error) {
    if (r.error.code === "ENOENT") return { missing: true };
    throw new Failure(
      `gh ${args.slice(0, 2).join(" ")} could not start: ${oneLine(r.error.message)}`,
    );
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function ghReady(cwd) {
  const r = gh(["auth", "status"], cwd);
  if (!r.missing && r.status === 0) return true;
  process.stdout.write(
    "🔴 branches skipped: gh is missing or signed out; run gh auth login, then run this step again\n",
  );
  return false;
}

function viewRepo(cwd) {
  const r = gh(["repo", "view", "--json", "nameWithOwner,defaultBranchRef"], cwd);
  if (r.status !== 0)
    throw new Failure(`gh repo view failed: ${oneLine(r.stderr)}`);
  let view;
  try {
    view = JSON.parse(r.stdout);
  } catch {
    throw new Failure("gh repo view printed invalid JSON");
  }
  if (
    view === null ||
    typeof view !== "object" ||
    typeof view.nameWithOwner !== "string" ||
    view.nameWithOwner === ""
  )
    throw new Failure("gh repo view did not print nameWithOwner");
  const name = view.defaultBranchRef && view.defaultBranchRef.name;
  return {
    slug: view.nameWithOwner,
    defaultName: typeof name === "string" && name !== "" ? name : null,
  };
}

// 404 means the branch is absent and 409 means a repo with no commit; any other failure throws.
function readRef(cwd, slug, branch) {
  const segments = branch.split("/").map(encodeURIComponent).join("/");
  const r = gh(["api", `repos/${slug}/git/ref/heads/${segments}`], cwd);
  const error = `ref read of ${branch} failed: ${oneLine(r.stderr)}`;
  if (r.status === 0) {
    let body;
    let sha;
    try {
      body = JSON.parse(r.stdout);
      sha = body.object.sha;
    } catch {
      sha = undefined;
    }
    // A name holding .. or a trailing component could read another endpoint, so only the exact ref counts as present.
    if (body !== null && typeof body === "object" && body.ref !== `refs/heads/${branch}`)
      throw new Failure(
        `ref read of ${branch} answered with ref ${JSON.stringify(body.ref)}, not refs/heads/${branch}`,
      );
    if (typeof sha !== "string" || sha === "")
      throw new Failure(`ref read of ${branch} printed no object sha`);
    return { kind: "found", sha };
  }
  if (/\(HTTP 404\)/.test(r.stderr)) return { kind: "absent", error };
  if (/\(HTTP 409\)/.test(r.stderr)) return { kind: "conflict", error };
  throw new Failure(error);
}

function main(argv) {
  try {
    const repo = parseArgs(argv);
    const names = readBranches(repo);
    if (!ghReady(repo)) return;
    const { slug, defaultName } = viewRepo(repo);
    const emptyRepo = new Failure(
      `${slug} has no commit: push an initial commit to its default branch, then run this step again`,
    );
    if (defaultName === null) throw emptyRepo;

    // Every read comes before the first write, so a failed read writes nothing.
    const shas = new Map();
    for (const name of names) {
      const ref = readRef(repo, slug, name);
      if (ref.kind === "conflict") {
        throw name === defaultName ? emptyRepo : new Failure(ref.error);
      }
      shas.set(name, ref.kind === "found" ? ref.sha : null);
    }
    const missing = names.filter((name) => shas.get(name) === null);
    let base = shas.get(names[0]);
    if (missing.length > 0 && base === null) {
      const head = readRef(repo, slug, defaultName);
      if (head.kind === "conflict") throw emptyRepo;
      if (head.kind === "absent") throw new Failure(head.error);
      base = head.sha;
    }

    const created = [];
    for (const name of missing) {
      const r = gh(
        [
          "api",
          `repos/${slug}/git/refs`,
          "-f",
          `ref=refs/heads/${name}`,
          "-f",
          `sha=${base}`,
        ],
        repo,
      );
      if (r.status !== 0)
        throw new Failure(
          `branch ${name} not created (${oneLine(r.stderr)}); created this run: ${created.join(", ") || "none"}`,
        );
      created.push(name);
      process.stdout.write(`created branch ${name}\n`);
    }
    process.stdout.write(
      `branches: ${created.length} created, ${names.length - created.length} present\n`,
    );
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    process.stderr.write(`🔴 ${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main, parseArgs, readBranches };

if (require.main === module) main(process.argv.slice(2));
