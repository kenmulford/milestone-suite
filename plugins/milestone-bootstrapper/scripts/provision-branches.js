"use strict";

const {
  Failure,
  authLine,
  checkBranchName,
  gh,
  ghApi,
  ghReady,
  hostFromUrl,
  isPlainObject,
  oneLine,
  printed,
  readDriver,
} = require("./consumer.js");

const USAGE = "usage: node provision-branches.js [--repo <dir>]";
// Protected first: the integration branch is cut from its head.
const BRANCH_KEYS = ["protectedBranch", "integrationBranch"];

function parseArgs(argv) {
  let repo = ".";
  let seen = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--repo")
      throw new Failure(`unknown argument ${argv[i]}; ${USAGE}`);
    if (seen) throw new Failure(`--repo given twice; ${USAGE}`);
    seen = true;
    const value = argv[++i];
    if (typeof value !== "string" || value === "" || value.startsWith("--"))
      throw new Failure(`--repo needs a folder; ${USAGE}`);
    repo = value;
  }
  return repo;
}

// A branch name is never guessed: a key that is not a non-empty string is absent.
function readBranches(repo) {
  const { file, driver } = readDriver(repo);
  const bad = BRANCH_KEYS.filter(
    (key) => typeof driver[key] !== "string" || driver[key].trim() === "",
  );
  if (bad.length > 0)
    throw new Failure(
      `${file} needs a non-empty string for ${bad.join(" and ")}`,
    );
  for (const key of BRANCH_KEYS)
    checkBranchName(driver[key], `${file}: ${key}`);
  return [...new Set(BRANCH_KEYS.map((key) => driver[key]))];
}

function viewRepo(cwd) {
  const r = gh(
    ["repo", "view", "--json", "nameWithOwner,url,defaultBranchRef"],
    cwd,
  );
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
  const host = hostFromUrl(view.url, "gh repo view");
  const name = view.defaultBranchRef && view.defaultBranchRef.name;
  return {
    slug: view.nameWithOwner,
    host,
    defaultName: typeof name === "string" && name !== "" ? name : null,
  };
}

// 404 means the branch is absent and 409 means a repo with no commit; any other failure throws.
function readRef(cwd, { slug, host }, branch) {
  // Each part is encoded alone, so a # or % in a name never changes the endpoint while the / stays.
  const segments = branch.split("/").map(encodeURIComponent).join("/");
  const r = ghApi([`repos/${slug}/git/ref/heads/${segments}`], host, cwd);
  const error = `ref read of ${branch} failed: ${oneLine(r.stderr)}`;
  if (r.status === 0) {
    let body;
    try {
      body = JSON.parse(r.stdout);
    } catch {
      body = undefined;
    }
    // A name holding .. or a trailing component could read another endpoint, so only the exact ref counts as present.
    if (isPlainObject(body) && body.ref !== `refs/heads/${branch}`)
      throw new Failure(
        `ref read of ${branch} answered with ref ${JSON.stringify(body.ref)}, not refs/heads/${branch}`,
      );
    const sha = body?.object?.sha;
    if (typeof sha !== "string" || sha === "")
      throw new Failure(`ref read of ${branch} printed no object sha`);
    return { kind: "found", sha };
  }
  if (/\(HTTP 404\)/.test(r.stderr)) return { kind: "absent", error };
  if (/\(HTTP 409\)/.test(r.stderr)) return { kind: "conflict", error };
  throw new Failure(error);
}

const out = (text) => process.stdout.write(printed(text));

function main(argv) {
  try {
    const repo = parseArgs(argv);
    const names = readBranches(repo);
    if (!ghReady(repo)) {
      out(authLine("branches"));
      return;
    }
    const target = viewRepo(repo);
    const { slug, host, defaultName } = target;
    const emptyRepo = new Failure(
      `${slug} has no commit: push an initial commit to its default branch, then run this step again`,
    );
    if (defaultName === null) throw emptyRepo;

    // Every read comes before the first write, so a failed read writes nothing.
    const shas = new Map();
    for (const name of names) {
      const ref = readRef(repo, target, name);
      if (ref.kind === "conflict") {
        throw name === defaultName ? emptyRepo : new Failure(ref.error);
      }
      shas.set(name, ref.kind === "found" ? ref.sha : null);
    }
    const missing = names.filter((name) => shas.get(name) === null);
    let base = shas.get(names[0]);
    if (missing.length > 0 && base === null) {
      base = shas.get(defaultName) ?? null;
      if (base === null) {
        const head = readRef(repo, target, defaultName);
        if (head.kind === "conflict") throw emptyRepo;
        if (head.kind === "absent") throw new Failure(head.error);
        base = head.sha;
      }
    }

    const created = [];
    for (const name of missing) {
      const r = ghApi(
        [
          `repos/${slug}/git/refs`,
          "-f",
          `ref=refs/heads/${name}`,
          "-f",
          `sha=${base}`,
        ],
        host,
        repo,
      );
      if (r.status !== 0)
        throw new Failure(
          `branch ${name} not created (${oneLine(r.stderr)}); created this run: ${created.join(", ") || "none"}`,
        );
      created.push(name);
      out(`created branch ${name}`);
    }
    out(
      `branches: ${created.length} created, ${names.length - created.length} present`,
    );
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    process.stderr.write(printed(`🔴 ${err.message}`));
    process.exitCode = 1;
  }
}

module.exports = { parseArgs, readBranches };

if (require.main === module) main(process.argv.slice(2));
