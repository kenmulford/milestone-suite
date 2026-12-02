"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  Failure,
  foldText,
  oneLine,
  printed,
  readDriver,
  readText,
  resolveInside,
  start,
  writeFileAtomic,
} = require("./consumer.js");

// Required-status-check contexts that branch protection registers: renaming either breaks every consumer.
const UNIT_TESTS = "unit-tests";
const PREFLIGHT = "preflight";
// An older generator wrote this substring too, and provision-protection's --check run reads it.
const MARKER_TEXT = "Emitted by milestone-bootstrapper";
const MARKER_LINE = `# CI gate for PRs into the integration and protected branches. ${MARKER_TEXT}`;
const USAGE =
  "usage: node emit-ci-workflow.js [--repo <dir>] [--check --branch <name>]";
// A single-quoted scalar folds a line break, and the C1 and Unicode separators are line breaks in YAML 1.1.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const SENTINEL = "github-ci";
const SETUP_STACKS = ["node", "python", "dotnet", "maui"];

function yamlSquote(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

// GitHub reads each branches entry as a glob, so a name holding one of these is written with a backslash before it, and read back without it.
const GLOB_CHARS = /[*+?![\]]/g;
const GLOB_ESCAPED = /\\([*+?![\]])/g;
const UNESCAPED_PLUS = /(?:^|[^\\])\+/;
const escapeGlob = (name) => name.replace(GLOB_CHARS, "\\$&");
const unescapeGlob = (name) => name.replace(GLOB_ESCAPED, "$1");

// Filters under pull_request that can keep the check from running on a PR into the branch.
const PR_FILTERS = ["paths", "paths-ignore", "branches-ignore", "types"];

function parseArgs(argv) {
  const opts = { repo: ".", check: false, branch: undefined };
  const seen = new Set();
  const value = (i) => {
    const v = argv[i];
    return v === undefined || v === "" || v.startsWith("--") ? null : v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (["--check", "--repo", "--branch"].includes(arg)) {
      if (seen.has(arg)) return { error: USAGE };
      seen.add(arg);
    }
    if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--repo" || arg === "--branch") {
      const v = value(i + 1);
      if (v === null) return { error: USAGE };
      opts[arg.slice(2)] = v;
      i++;
    } else {
      return { error: USAGE };
    }
  }
  if (opts.check !== (opts.branch !== undefined)) return { error: USAGE };
  return opts;
}

// ---- Reading a workflow: a line scanner keyed on indentation, no YAML parser ----

// A quote opens only at the start of a token, so an apostrophe inside a plain word is not one.
function stripComment(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") {
      if (c === "'") {
        if (s[i + 1] === "'") i++;
        else quote = null;
      }
      continue;
    }
    if (quote === '"') {
      if (c === "\\") i++;
      else if (c === '"') quote = null;
      continue;
    }
    const prev = i === 0 ? " " : s[i - 1];
    if ((c === "'" || c === '"') && /[\s[,{]/.test(prev)) quote = c;
    else if (c === "#" && /\s/.test(prev)) return s.slice(0, i);
  }
  return s;
}

const BLOCK_HEADER = /[:-][ \t]+[|>][-+0-9]{0,2}$/;

// Entries are the non-blank, non-comment lines outside block scalars; comments are whole-line comments outside them.
function significant(text) {
  const entries = [];
  const comments = [];
  let blockIndent = -1;
  for (const raw of foldText(text).split("\n")) {
    const indent = /^ */.exec(raw)[0].length;
    const body = raw.slice(indent).trimEnd();
    if (blockIndent >= 0) {
      if (body === "" || indent > blockIndent) continue;
      blockIndent = -1;
    }
    if (body === "") continue;
    if (body.startsWith("#")) {
      comments.push(body);
      continue;
    }
    const entry = { indent, text: stripComment(body).trimEnd() };
    entries.push(entry);
    if (BLOCK_HEADER.test(entry.text)) {
      const dashes = /^(?:-[ \t]+)+/.exec(entry.text);
      blockIndent = indent + (dashes ? dashes[0].length : 0);
    }
  }
  return { entries, comments };
}

// Returns the text after `name:` when the entry is that key, else null. The key may be quoted.
function matchKey(entry, name) {
  const re = new RegExp(`^(["']?)${name}\\1[ \\t]*:(?:[ \\t]|$)`);
  const m = re.exec(entry.text);
  return m ? entry.text.slice(m[0].length).trim() : null;
}

function readSingle(s, i) {
  let out = "";
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === "'") {
      if (s[j + 1] !== "'") return { value: out, end: j + 1, closed: true };
      out += "'";
      j++;
    } else out += s[j];
  }
  return { value: out, end: s.length, closed: false };
}

// The reader decodes only \\ and \", so any other escape sets `bad`: the value would differ from what a YAML parser reads, and a glob character after a backslash is no YAML escape at all.
function readDouble(s, i) {
  let out = "";
  let bad = false;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '"') return { value: out, end: j + 1, closed: true, bad };
    if (s[j] === "\\" && j + 1 < s.length) {
      j++;
      if (s[j] === '"' || s[j] === "\\") out += s[j];
      else {
        bad = true;
        out += `\\${s[j]}`;
      }
    } else out += s[j];
  }
  return { value: out, end: s.length, closed: false, bad };
}

function parseScalar(v) {
  if (v[0] === "'") return readSingle(v, 0).value;
  if (v[0] === '"') return readDouble(v, 0).value;
  return v;
}

// A plain item may not start with an indicator the reader would have to interpret, hold `: ` or end in a colon.
const readPlain = (text) =>
  /^[&*{[|>%@`]/.test(text) || /:(?:[ \t]|$)/.test(text) ? null : text;

// The value of one block item's text, or null when the reader cannot read it.
function readItem(text) {
  if (text[0] !== "'" && text[0] !== '"') return readPlain(text);
  const r = text[0] === "'" ? readSingle(text, 0) : readDouble(text, 0);
  return r.closed && !r.bad && text.slice(r.end).trim() === "" ? r.value : null;
}

// Reads the items of a flow list from the text after its `[`. An item is { text, value }, value null when it cannot be read and text "" when nothing stands before a comma. closed is false when the text ends first, after is the text beyond the `]`, and malformed is set when text follows a quoted item.
function readFlow(s) {
  const items = [];
  let malformed = false;
  let i = 0;
  const skipSpace = () => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };
  for (;;) {
    skipSpace();
    if (i >= s.length) return { items, closed: false, after: "", malformed };
    if (s[i] === "]") {
      return { items, closed: true, after: s.slice(i + 1).trim(), malformed };
    }
    if (s[i] === ",") {
      items.push({ text: "", value: null });
      i++;
      continue;
    }
    if (s[i] === "'" || s[i] === '"') {
      const r = s[i] === "'" ? readSingle(s, i) : readDouble(s, i);
      items.push({
        text: s.slice(i, r.end),
        value: r.closed && !r.bad ? r.value : null,
      });
      i = r.end;
      skipSpace();
      if (i < s.length && s[i] !== "," && s[i] !== "]") malformed = true;
      while (i < s.length && s[i] !== "," && s[i] !== "]") i++;
    } else {
      let j = i;
      while (j < s.length && s[j] !== "," && s[j] !== "]") j++;
      const text = s.slice(i, j).trim();
      items.push({ text, value: readPlain(text) });
      i = j;
    }
    if (s[i] === ",") i++;
  }
}

function topLevel(entries, name) {
  return entries.findIndex((e) => e.indent === 0 && matchKey(e, name) !== null);
}

// The entries nested under entries[i], and the indent they stand at.
function children(entries, i) {
  let end = i + 1;
  while (end < entries.length && entries[end].indent > entries[i].indent) end++;
  const list = entries.slice(i + 1, end);
  return { list, indent: list.length ? list[0].indent : -1 };
}

// The index in entries of the key `name` directly under entries[i], or -1.
function childKey(entries, i, name) {
  const { list, indent } = children(entries, i);
  const at = list.findIndex(
    (e) => e.indent === indent && matchKey(e, name) !== null,
  );
  return at < 0 ? -1 : i + 1 + at;
}

const KEY_LINE = /^(["']?)[A-Za-z_][\w-]*\1[ \t]*:(?:[ \t]|$)/;
const DASH_LINE = /^-(?:[ \t]+(.*))?$/;

// The bracket depth after text, quoted spans skipped.
function flowDepth(text, depth) {
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"') {
      i = (c === "'" ? readSingle(text, i) : readDouble(text, i)).end - 1;
    } else if (c === "[" || c === "{") {
      depth++;
    } else if (c === "]" || c === "}") {
      depth = Math.max(0, depth - 1);
    }
  }
  return depth;
}

// A line that only closes: `]` or `}` then more of them, commas, white space and at most a ` #` comment.
const CLOSER_LINE = /^[\]}][\]},\s]*(?:\s#.*)?$/;

// The text of each line directly under entries[at] that no reader parses: a dedent short of the first child, a line that is no key, no `-` item of a key above it with no value and no closer line that ends the flow list or mapping the key above opened, and a line deeper than a `name` that holds a value. A deeper line under any other key is that key's own content and is read only where a reader looks; it adds bracket depth only under a key whose value starts with `[` or `{`.
function strayChildren(entries, at) {
  const { list, indent } = children(entries, at);
  const stray = [];
  let above = { open: false, scalar: false, flow: false, depth: 0 };
  for (const e of list) {
    if (e.indent < indent) {
      stray.push(e.text);
    } else if (e.indent > indent) {
      if (above.scalar) stray.push(e.text);
      else if (above.flow) above.depth = flowDepth(e.text, above.depth);
    } else if (
      above.depth > 0 &&
      CLOSER_LINE.test(e.text) &&
      flowDepth(e.text.replace(/\s#.*$/, ""), above.depth) === 0
    ) {
      above.depth = 0;
    } else {
      const key = KEY_LINE.exec(e.text);
      if (key) {
        const value = e.text.slice(key[0].length).trim();
        above = {
          open: value === "",
          scalar: value !== "" && matchKey(e, "name") !== null,
          flow: /^[[{]/.test(value),
          depth: /^[[{]/.test(value) ? flowDepth(value, 0) : 0,
        };
      } else if (!(DASH_LINE.test(e.text) && above.open)) {
        stray.push(e.text);
      }
    }
  }
  return stray;
}

// The branch items the reader can read under a block-form pull_request, and one problem per thing it cannot read. An item it cannot read names no branch.
function readPullRequest(entries) {
  const none = { items: [], problems: [] };
  const on = topLevel(entries, "on");
  if (on < 0) return none;
  const prAt = childKey(entries, on, "pull_request");
  if (prAt < 0 || matchKey(entries[prAt], "pull_request") !== "") return none;
  const items = [];
  const problems = [];
  const unreadable = (text) =>
    problems.push(`pull_request holds ${text}, which cannot be read`);
  const noText = () =>
    problems.push("pull_request has a branches entry with no text");
  for (const text of strayChildren(entries, prAt)) unreadable(text);
  const at = childKey(entries, prAt, "branches");
  if (at < 0) return { items, problems };
  const entry = entries[at];
  const rest = matchKey(entry, "branches");
  const take = (text, value) => {
    if (text === "") noText();
    else if (value === null) unreadable(text);
    else items.push(value);
  };
  if (rest.startsWith("[")) {
    let s = rest.slice(1);
    let k = at + 1;
    let r = readFlow(s);
    while (
      !r.closed &&
      k < entries.length &&
      (entries[k].indent > entry.indent ||
        (entries[k].indent === entry.indent && entries[k].text.startsWith("]")))
    ) {
      s += ` ${entries[k++].text}`;
      r = readFlow(s);
    }
    if (!r.closed || r.after !== "" || r.malformed) unreadable(entry.text);
    else for (const item of r.items) take(item.text, item.value);
  } else if (rest !== "") {
    unreadable(entry.text);
  } else {
    let itemIndent = null;
    for (let k = at + 1; k < entries.length; k++) {
      const e = entries[k];
      const dash = DASH_LINE.exec(e.text);
      if (e.indent < entry.indent || (e.indent === entry.indent && !dash))
        break;
      if (itemIndent === null && dash) itemIndent = e.indent;
      if (!dash || e.indent !== itemIndent) {
        unreadable(e.text);
        continue;
      }
      const text = (dash[1] ?? "").trim();
      take(text, text === "" ? null : readItem(text));
    }
  }
  return { items, problems };
}

function jobKeys(entries) {
  const jobs = topLevel(entries, "jobs");
  if (jobs < 0) return [];
  return [UNIT_TESTS, PREFLIGHT].filter(
    (name) => childKey(entries, jobs, name) >= 0,
  );
}

// The filter keys directly under a block-form pull_request.
function pullRequestFilters(entries) {
  const on = topLevel(entries, "on");
  if (on < 0) return [];
  const prAt = childKey(entries, on, "pull_request");
  if (prAt < 0 || matchKey(entries[prAt], "pull_request") !== "") return [];
  return PR_FILTERS.filter((key) => childKey(entries, prAt, key) >= 0);
}

// A job's own `name:` is the check name GitHub reports, so one that differs from the key is not the context protection requires. A step's name sits deeper and is never read.
function renamedJobs(entries) {
  const jobs = topLevel(entries, "jobs");
  if (jobs < 0) return [];
  const renamed = [];
  for (const job of [UNIT_TESTS, PREFLIGHT]) {
    const at = childKey(entries, jobs, job);
    if (at < 0) continue;
    const nameAt = childKey(entries, at, "name");
    if (nameAt < 0) continue;
    const name = parseScalar(matchKey(entries[nameAt], "name"));
    if (name !== job) renamed.push({ job, name });
  }
  return renamed;
}

// A required job whose own keys or key line the reader cannot judge: a strategy, uses or if key changes the name GitHub reports or skips the job, a needs key skips it when the needed job fails and a skipped job passes the required check, a continue-on-error key makes a failing job pass, and a value on the key's line hides its keys.
function jobReasons(entries) {
  const jobs = topLevel(entries, "jobs");
  if (jobs < 0) return [];
  const reasons = [];
  for (const job of [UNIT_TESTS, PREFLIGHT]) {
    const at = childKey(entries, jobs, job);
    if (at < 0) continue;
    if (matchKey(entries[at], job) !== "") {
      reasons.push(`the job ${job} has a value on its key's line`);
      continue;
    }
    for (const key of [
      "strategy",
      "uses",
      "if",
      "needs",
      "continue-on-error",
    ]) {
      const keyAt = childKey(entries, at, key);
      if (keyAt < 0) continue;
      // false is the default, so only that plain value leaves the job failing the check as it would anyway.
      if (
        key === "continue-on-error" &&
        matchKey(entries[keyAt], key) === "false"
      )
        continue;
      reasons.push(`the job ${job} has the key ${key}`);
    }
    for (const text of strayChildren(entries, at)) {
      reasons.push(`the job ${job} holds ${text}, which cannot be read`);
    }
  }
  return reasons;
}

// A key standing twice under one parent is invalid to GitHub, whatever its two values are.
function duplicateKeys(entries) {
  const reasons = [];
  const twice = (list, indent, name, where) => {
    const same = list.filter(
      (e) => e.indent === indent && matchKey(e, name) !== null,
    );
    if (same.length > 1) {
      reasons.push(`the key ${name} stands twice ${where}`);
    }
  };
  for (const name of ["on", "jobs"]) {
    twice(entries, 0, name, "at the top level");
  }
  const under = (parent, names, where) => {
    if (parent < 0) return;
    const { list, indent } = children(entries, parent);
    for (const name of names) twice(list, indent, name, `under ${where}`);
  };
  const on = topLevel(entries, "on");
  under(on, ["pull_request"], "on");
  under(
    on < 0 ? -1 : childKey(entries, on, "pull_request"),
    ["branches"],
    "pull_request",
  );
  under(topLevel(entries, "jobs"), [UNIT_TESTS, PREFLIGHT], "jobs");
  return reasons;
}

function scanWorkflow(text) {
  const { entries, comments } = significant(text);
  const { items: raw, problems } = readPullRequest(entries);
  return {
    marker: comments.some((c) => c.includes(MARKER_TEXT)),
    jobs: jobKeys(entries),
    // GitHub reads an unescaped + as a repeat of the preceding character, so such an item never matches the branch it spells.
    branches: raw
      .filter((item) => !UNESCAPED_PLUS.test(item))
      .map(unescapeGlob),
    // The ! is read on the raw item, before the backslash is undone, because an escaped ! is a literal one.
    negated: raw.some((item) => item.startsWith("!")),
    filters: pullRequestFilters(entries),
    renamed: renamedJobs(entries),
    jobReasons: jobReasons(entries),
    duplicates: duplicateKeys(entries),
    unreadable: problems,
  };
}

function checkWorkflow(text, branch) {
  const scan = scanWorkflow(text);
  const missing = [];
  if (!scan.marker) missing.push(`the marker line (${MARKER_TEXT})`);
  for (const job of [UNIT_TESTS, PREFLIGHT]) {
    if (!scan.jobs.includes(job)) missing.push(`the job key ${job}`);
  }
  if (!scan.branches.includes(branch)) {
    missing.push(`${branch} in the pull_request branches`);
  }
  const refused = [
    ...scan.renamed.map(
      (r) => `the job ${r.job} has the name "${r.name}", not ${r.job}`,
    ),
    ...scan.jobReasons,
    ...scan.duplicates,
    ...scan.filters.map((key) => `pull_request has a ${key} filter`),
    ...(scan.negated ? ["the pull_request branches hold a ! pattern"] : []),
    ...scan.unreadable,
  ];
  return {
    generated: missing.length === 0 && refused.length === 0,
    missing,
    refused,
  };
}

// ---- Writing a workflow ----

function setupSteps(stack, versionFile, hasLock) {
  const file = (key, fallback) =>
    versionFile
      ? `          ${key}-file: ${yamlSquote(versionFile)}`
      : `          ${fallback}`;
  switch (stack) {
    case "node":
      return [
        "      - name: Set up Node.js",
        "        uses: actions/setup-node@v6",
        "        with:",
        file("node-version", "node-version: 'lts/*'"),
        ...(hasLock
          ? [
              "      - name: Install dependencies (clean, from lockfile)",
              "        run: npm ci",
            ]
          : [
              "      - name: Install dependencies (no lockfile committed)",
              "        run: |",
              "          echo \"::warning::milestone-bootstrapper: no package-lock.json committed, so using 'npm install' (non-reproducible). Commit a lockfile for deterministic CI.\"",
              "          npm install",
            ]),
      ];
    case "python":
      return [
        "      - name: Set up Python",
        "        uses: actions/setup-python@v6",
        "        with:",
        file("python-version", "python-version: '3.x'"),
        "      - name: Install dependencies",
        "        run: |",
        "          python -m pip install --upgrade pip",
        "          pip install pytest",
        '          if [ -f requirements.txt ]; then pip install -r requirements.txt; else echo "::warning::milestone-bootstrapper: no requirements.txt at the repo root, so only pytest was installed. If dependencies live in pyproject.toml/poetry/uv, add an install step."; fi',
      ];
    case "dotnet":
    case "maui":
      return [
        "      - name: Set up .NET",
        "        uses: actions/setup-dotnet@v5",
        ...(versionFile ? ["        with:", file("global-json", "")] : []),
      ];
    case "rust":
      return [
        "      # Rust toolchain (rustc + cargo) is pre-installed on ubuntu-latest: no setup step needed.",
      ];
    default:
      return [];
  }
}

function buildWorkflow(c) {
  const branches = [c.integrationBranch];
  if (c.protectedBranch && c.protectedBranch !== c.integrationBranch) {
    branches.push(c.protectedBranch);
  }
  const setup = setupSteps(c.stack, c.stackVersionFile, c.hasLock);
  const job = (key, gate, cmd) => [
    `  ${key}:`,
    `    name: ${key}`,
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Check out the code under review",
    "        uses: actions/checkout@v7",
    ...setup,
    `      - name: ${gate}`,
    `        run: ${yamlSquote(cmd)}`,
  ];
  return `${[
    "name: CI",
    "",
    MARKER_LINE,
    "# from .milestone-config/driver.json. Apply and update never rewrite this file:",
    "# to change it, edit it, or delete it and run apply or update again.",
    "#",
    `# The two job names below ("${UNIT_TESTS}" and "${PREFLIGHT}") are the required-status-check`,
    "# contexts wired into branch protection. Branch protection requires these exact strings.",
    "#",
    "# Runs on pull_request only: required status checks are evaluated on PRs, so a",
    "# push-triggered run would gate nothing and only add noise on the protected",
    "# branch tip.",
    "",
    "on:",
    "  pull_request:",
    `    branches: [${branches.map((b) => yamlSquote(escapeGlob(b))).join(", ")}]`,
    "",
    "permissions:",
    "  contents: read",
    "",
    "concurrency:",
    "  group: ${{ github.workflow }}-${{ github.ref }}",
    "  cancel-in-progress: true",
    "",
    "jobs:",
    ...job(UNIT_TESTS, "Run the unit-test gate", c.unitTestCmd),
    "",
    ...job(PREFLIGHT, "Run the preflight gate", c.preflightCmd),
  ].join("\n")}\n`;
}

// ---- Files ----

// absent: nothing at the path; blocked: something there that is not a readable file, or a path leading outside the repo. file is where to read and write.
function readExisting(repo, rel) {
  if (!fs.existsSync(repo)) return { state: "absent" };
  let found;
  try {
    found = resolveInside(repo, rel);
    if (!found.exists) return { state: "absent", file: found.file };
    return { state: "file", text: readText(found.file), file: found.file };
  } catch (err) {
    return { state: "blocked", reason: oneLine(err.message) };
  }
}

function isFileSync(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// A lockfile git ignores is not committed, so CI would not have it. Exit 0 of check-ignore means ignored; a tracked file exits 1 because the check does not pass --no-index. Any other status, or no git, leaves the file on disk to decide.
function hasLock(repo) {
  if (!isFileSync(path.join(repo, "package-lock.json"))) return false;
  const r = start("git", ["check-ignore", "-q", "--", "package-lock.json"], {
    cwd: repo,
  });
  return r.error !== undefined || r.status !== 0;
}

function setString(v) {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function run(argv, cwd) {
  const result = (code, stdout = "", stderr = "") => ({
    code,
    stdout: printed(stdout),
    stderr: printed(stderr),
  });
  const opts = parseArgs(argv);
  if (opts.error) return result(1, "", `${opts.error}\n`);

  const repo = path.resolve(cwd, opts.repo);
  const ciRel = path.join(".github", "workflows", "ci.yml");
  const file = path.join(repo, ciRel);

  if (opts.check) {
    const existing = readExisting(repo, ciRel);
    if (existing.state === "absent") {
      return result(3, `${oneLine(`${file} not found.`)}\n`);
    }
    if (existing.state === "blocked") {
      return result(
        3,
        `${oneLine(`${file} is not a readable file: ${existing.reason}`)}\n`,
      );
    }
    const check = checkWorkflow(existing.text, opts.branch);
    if (check.generated) {
      return result(0, `${file} is generated and runs on ${opts.branch}.\n`);
    }
    const reasons = [
      ...(check.missing.length ? [`missing ${check.missing.join(", ")}`] : []),
      ...check.refused,
    ];
    return result(
      3,
      `${oneLine(`${file} is not generated: ${reasons.join("; ")}.`)}\n`,
    );
  }

  let driverFile;
  let d;
  try {
    ({ file: driverFile, driver: d } = readDriver(repo));
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    return result(1, "", `${err.message}\n`);
  }

  const emitsVersionFile = SETUP_STACKS.includes(d.stack);
  const textKeys = [
    "integrationBranch",
    "protectedBranch",
    "unitTestCmd",
    "preflightCmd",
    ...(emitsVersionFile ? ["stackVersionFile"] : []),
  ];
  for (const key of textKeys) {
    if (typeof d[key] === "string" && CONTROL.test(d[key])) {
      return result(
        1,
        "",
        `${driverFile}: ${key} holds a line break or another control character, which a single-quoted YAML scalar folds. Nothing was written.\n`,
      );
    }
  }

  const unset = [];
  for (const key of ["integrationBranch", "unitTestCmd", "preflightCmd"]) {
    const v = setString(d[key]);
    if (v === null) {
      unset.push(
        `\u{1F534} ${key} is unset, empty or not a string in ${driverFile}. Nothing was written.`,
      );
    } else if (key === "preflightCmd" && v.trim() === SENTINEL) {
      unset.push(
        `\u{1F534} preflightCmd is ${SENTINEL} in ${driverFile}, which defers the gate to the repo's own CI, so no preflight job can run it. Nothing was written.`,
      );
    }
  }
  if (unset.length) return result(4, "", unset);

  const content = buildWorkflow({
    integrationBranch: d.integrationBranch,
    protectedBranch: setString(d.protectedBranch),
    unitTestCmd: d.unitTestCmd,
    preflightCmd: d.preflightCmd,
    stack: d.stack,
    stackVersionFile: setString(d.stackVersionFile),
    hasLock: hasLock(repo),
  });

  const existing = readExisting(repo, ciRel);
  if (existing.state === "blocked") {
    const line = oneLine(`cannot write ${file}: ${existing.reason}`);
    return result(2, "", `${line}\n`);
  }
  if (existing.state === "file") {
    if (existing.text === content) {
      return result(
        0,
        `${file} already matches the generated workflow; not rewritten.\n`,
      );
    }
    return result(
      3,
      "",
      `${file} exists and differs from the generated workflow; kept unchanged.\n`,
    );
  }
  try {
    writeFileAtomic(existing.file, content);
  } catch (err) {
    const line = oneLine(`cannot write ${file}: ${err.message}`);
    return result(2, "", `${line}\n`);
  }
  return result(0, `Wrote ${file}\n`);
}

function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const res = run(argv, cwd);
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exitCode = res.code;
}

if (require.main === module) main();

module.exports = {
  scanWorkflow,
  checkWorkflow,
  buildWorkflow,
  yamlSquote,
  run,
};
