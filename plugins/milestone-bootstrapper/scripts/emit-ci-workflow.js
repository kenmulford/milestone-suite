"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Required-status-check contexts that branch protection registers: renaming either breaks every consumer.
const UNIT_TESTS = "unit-tests";
const PREFLIGHT = "preflight";
// An older generator wrote this substring too, and provision-protection greps for it.
const MARKER_TEXT = "Emitted by milestone-bootstrapper";
const MARKER_LINE = `# CI gate for PRs into the integration and protected branches. ${MARKER_TEXT}`;
const USAGE =
  "usage: node emit-ci-workflow.js [--repo <dir>] [--check --branch <name>]";
// A single-quoted scalar folds a line break, and the C1 and Unicode separators are line breaks in YAML 1.1.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const SENTINEL = "github-ci";
const SETUP_STACKS = ["node", "python", "dotnet", "maui"];

// A consumer read strips one leading BOM and folds CRLF.
function normalize(text) {
  return text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
}

function yamlSquote(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function parseArgs(argv) {
  const opts = { repo: ".", check: false, branch: undefined };
  const value = (i) => {
    const v = argv[i];
    return v === undefined || v === "" || v.startsWith("--") ? null : v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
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
  for (const raw of normalize(text).split("\n")) {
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
      if (s[j + 1] !== "'") return { value: out, end: j + 1 };
      out += "'";
      j++;
    } else out += s[j];
  }
  return { value: out, end: s.length };
}

function readDouble(s, i) {
  let out = "";
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '"') return { value: out, end: j + 1 };
    if (s[j] === "\\" && j + 1 < s.length) {
      j++;
      out += s[j] === '"' || s[j] === "\\" ? s[j] : `\\${s[j]}`;
    } else out += s[j];
  }
  return { value: out, end: s.length };
}

function parseScalar(v) {
  if (v[0] === "'") return readSingle(v, 0).value;
  if (v[0] === '"') return readDouble(v, 0).value;
  return v;
}

// Reads flow-list items up to the closing bracket; closed is false when the text ends first.
function readFlow(s) {
  const items = [];
  let i = 0;
  const skipSpace = () => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };
  for (;;) {
    skipSpace();
    if (i >= s.length) return { items, closed: false };
    if (s[i] === "]") return { items, closed: true };
    if (s[i] === "'" || s[i] === '"') {
      const r = s[i] === "'" ? readSingle(s, i) : readDouble(s, i);
      items.push(r.value);
      i = r.end;
    } else {
      let j = i;
      while (j < s.length && s[j] !== "," && s[j] !== "]") j++;
      const v = s.slice(i, j).trim();
      if (v !== "") items.push(v);
      i = j;
    }
    skipSpace();
    if (s[i] === "]") return { items, closed: true };
    while (i < s.length && s[i] !== "," && s[i] !== "]") i++;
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
  const found = entries.slice(i + 1, end);
  return { first: i + 1, list: found, indent: found.length ? found[0].indent : -1 };
}

function pullRequestBranches(entries) {
  const on = topLevel(entries, "on");
  if (on < 0) return [];
  const onKids = children(entries, on);
  const pr = onKids.list.findIndex(
    (e) => e.indent === onKids.indent && matchKey(e, "pull_request") === ""
  );
  if (pr < 0) return [];
  const prAt = onKids.first + pr;
  const prKids = children(entries, prAt);
  const b = prKids.list.findIndex(
    (e) => e.indent === prKids.indent && matchKey(e, "branches") !== null
  );
  if (b < 0) return [];
  const at = prKids.first + b;
  const rest = matchKey(entries[at], "branches");
  if (rest.startsWith("[")) {
    let s = rest.slice(1);
    let k = at + 1;
    let r = readFlow(s);
    while (!r.closed && k < entries.length) {
      s += ` ${entries[k++].text}`;
      r = readFlow(s);
    }
    return r.closed ? r.items : [];
  }
  if (rest !== "") return [];
  const items = [];
  for (let k = at + 1; k < entries.length; k++) {
    const e = entries[k];
    if (e.indent < entries[at].indent) break;
    const m = /^-(?:[ \t]+(.*))?$/.exec(e.text);
    if (!m) break;
    const v = (m[1] || "").trim();
    if (v !== "") items.push(parseScalar(v));
  }
  return items;
}

function jobKeys(entries) {
  const jobs = topLevel(entries, "jobs");
  if (jobs < 0) return [];
  const kids = children(entries, jobs);
  const found = [];
  for (const e of kids.list) {
    if (e.indent !== kids.indent) continue;
    for (const name of [UNIT_TESTS, PREFLIGHT]) {
      if (matchKey(e, name) !== null) found.push(name);
    }
  }
  return found;
}

function scanWorkflow(text) {
  const { entries, comments } = significant(text);
  return {
    marker: comments.some((c) => c.includes(MARKER_TEXT)),
    jobs: jobKeys(entries),
    branches: pullRequestBranches(entries),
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
  return { generated: missing.length === 0, missing };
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
        ...(versionFile
          ? ["        with:", file("global-json", "")]
          : []),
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
    "# from .milestone-config/driver.json. Do not hand-edit the command steps or job names here;",
    "# change them in driver.json and re-run apply/update.",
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
    `    branches: [${branches.map(yamlSquote).join(", ")}]`,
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

function readDriver(file) {
  let text;
  try {
    text = normalize(fs.readFileSync(file, "utf8"));
  } catch (err) {
    return { error: `cannot read ${file}: ${err.message}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { error: `${file} is not valid JSON: ${err.message}` };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: `${file} is not a JSON object.` };
  }
  return { driver: parsed };
}

// absent: nothing at the path; blocked: something there that is not a readable file.
function readExisting(file) {
  try {
    fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return { state: "absent" };
    return { state: "blocked", reason: err.message };
  }
  try {
    if (!fs.statSync(file).isFile()) {
      return { state: "blocked", reason: `${file} is not a file` };
    }
    return { state: "file", text: normalize(fs.readFileSync(file, "utf8")) };
  } catch (err) {
    return { state: "blocked", reason: err.message };
  }
}

// The temp file sits in the target's folder so the rename cannot cross a volume.
function writeAtomic(dir, file, content) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.ci.yml.${process.pid}.${Date.now().toString(36)}.tmp`
  );
  try {
    fs.writeFileSync(tmp, content, { flag: "wx" });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // The temp file may never have been created.
    }
    throw err;
  }
}

function isFileSync(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function setString(v) {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function run(argv, cwd) {
  const result = (code, stdout = "", stderr = "") => ({ code, stdout, stderr });
  const opts = parseArgs(argv);
  if (opts.error) return result(1, "", `${opts.error}\n`);

  const repo = path.resolve(cwd, opts.repo);
  const dir = path.join(repo, ".github", "workflows");
  const file = path.join(dir, "ci.yml");

  if (opts.check) {
    const existing = readExisting(file);
    if (existing.state === "absent") return result(3, `${file} not found.\n`);
    if (existing.state === "blocked") {
      return result(3, `${file} is not a readable file: ${existing.reason}\n`);
    }
    const check = checkWorkflow(existing.text, opts.branch);
    if (check.generated) {
      return result(0, `${file} is generated and runs on ${opts.branch}.\n`);
    }
    return result(3, `${file} is not generated: missing ${check.missing.join(", ")}.\n`);
  }

  const driverFile = path.join(repo, ".milestone-config", "driver.json");
  const read = readDriver(driverFile);
  if (read.error) return result(1, "", `${read.error}\n`);
  const d = read.driver;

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
        `${driverFile}: ${key} holds a line break or another control character, which a single-quoted YAML scalar folds. Nothing was written.\n`
      );
    }
  }

  const unset = [];
  for (const key of ["integrationBranch", "unitTestCmd", "preflightCmd"]) {
    const v = setString(d[key]);
    if (v === null) {
      unset.push(
        `\u{1F534} ${key} is unset, empty or not a string in ${driverFile}. Nothing was written.`
      );
    } else if (key === "preflightCmd" && v.trim() === SENTINEL) {
      unset.push(
        `\u{1F534} preflightCmd is ${SENTINEL} in ${driverFile}, which defers the gate to the repo's own CI, so no preflight job can run it. Nothing was written.`
      );
    }
  }
  if (unset.length) return result(4, "", `${unset.join("\n")}\n`);

  const content = buildWorkflow({
    integrationBranch: d.integrationBranch,
    protectedBranch: setString(d.protectedBranch),
    unitTestCmd: d.unitTestCmd,
    preflightCmd: d.preflightCmd,
    stack: d.stack,
    stackVersionFile: setString(d.stackVersionFile),
    hasLock: isFileSync(path.join(repo, "package-lock.json")),
  });

  const existing = readExisting(file);
  if (existing.state === "blocked") {
    return result(2, "", `cannot write ${file}: ${existing.reason}\n`);
  }
  if (existing.state === "file") {
    if (existing.text === content) {
      return result(0, `${file} already matches the generated workflow; not rewritten.\n`);
    }
    return result(
      3,
      "",
      `${file} exists and differs from the generated workflow; kept unchanged.\n`
    );
  }
  try {
    writeAtomic(dir, file, content);
  } catch (err) {
    return result(2, "", `cannot write ${file}: ${err.message}\n`);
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
  parseArgs,
  scanWorkflow,
  checkWorkflow,
  buildWorkflow,
  yamlSquote,
  run,
  main,
};
