"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { repoPool, commitFile } = require("../../../tests/helpers/repo.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { fold } = require("../../../tests/helpers/skill-lines.js");
const { SCRIPT, RUNTIME, write, stagingPath, cli, refused, tree } = require("./helpers/design-set.js");
const { commands, run, spawnTool } = require(SCRIPT);

const temp = tempPool();
const repoOf = repoPool();
const stubOf = stubPool();

const BOM = String.fromCharCode(0xfeff);
const RULE_LINE = /^[a-z]+(-[a-z]+)+: /;
const VAR = "NoDefaultCurrentDirectoryInExePath";
const USAGE = "usage: design-set.js <start|check|review|approve|discard>";
const GATE = "No filled section in .project/design-system.md. Run /milestone-bootstrapper:plan.";
const KEYS = ["slug", "staging", "design", "briefRef", "briefPath", "domainSkills", "uiSurfaceGlobs", "designDocs"];

const FILLED = `# Design system

## Design tokens
Brand primary is for actions only.

## Component inventory
| Component | Location | Use for |
|---|---|---|
| Button | src/ui/Button.tsx | actions |
`;

const TEMPLATE = `# Design system

<!--
Absent or all-[TBD] means no grounding.
-->

## Design tokens
Canonical scales.
> [TBD], e.g. "Brand primary".

## Component inventory
| Component | Location | Use for |
|---|---|---|
| [TBD] | [TBD path] | [TBD] |

## Required states
- **Empty:** [TBD]
- **Loading:** [TBD]
`;

const NONE = `# Design system

## Design tokens
None

## Component inventory
> None.

## Required states
- None
**None**
| None | none needed |
`;

function ready(doc = FILLED) {
  const repo = repoOf();
  if (doc !== null) write(repo.root, ".project/design-system.md", doc);
  return repo;
}

// In process unless the case needs a gh stub first on PATH or a working folder other than the root.
function start(repo, args, { cwd, gh } = {}) {
  if (gh) {
    const out = gh.run(process.execPath, [SCRIPT, "start", ...args], { cwd: cwd ?? repo.root, env: gh.env(repo.env) });
    return { status: out.status, stdout: out.stdout, stderr: out.stderr };
  }
  return cwd ? cli(repo, "start", args, { cwd }) : run(["start", ...args], repo.root);
}

const printed = (out) => {
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.equal(out.stdout.split("\n").length, 2, out.stdout);
  return JSON.parse(out.stdout);
};

// Every file and folder outside .git, so a refusal can be shown to write nothing.
const snapshot = (root) => tree(root, { skip: (rel) => rel === ".git" });

const issueRow = (n, title) => ({ match: ["issue", "view", String(n), "--json", "title"], stdout: JSON.stringify({ title }) });
const readStaged = (repo, name, file) => fs.readFileSync(path.join(stagingPath(repo, name), file));
const stagedExists = (repo, name, file) => fs.existsSync(path.join(stagingPath(repo, name), file));
const designStatus = (repo, dir = "docs/designs") => repo.git(["status", "--porcelain", "--", dir]);

function writeSet(repo, name, brief, extra = "") {
  const head = brief === null ? "" : `Brief: ${brief}\n`;
  write(repo.root, `docs/designs/${name}/spec.md`, `Status: approved 2026-12-01\n${head}\n## Flows\n${extra}`);
}

test("commands holds start, and an absent or unknown subcommand prints the usage and exits 1", () => {
  assert.equal(typeof commands.start, "function");
  for (const args of [[], ["bogus"], ["constructor"], ["--help"]]) {
    const out = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    assert.equal(refused(out, 1), USAGE);
  }
});

test("spawnTool sets NoDefaultCurrentDirectoryInExePath in the child, drops every GIT_ variable and restores the parent", () => {
  const saved = { var: process.env[VAR], dir: process.env.GIT_DIR, low: process.env.git_work_tree };
  delete process.env[VAR];
  process.env.GIT_DIR = "/nowhere";
  process.env.git_work_tree = "/nowhere";
  try {
    const out = spawnTool(process.execPath, ["-p", `JSON.stringify([process.env.${VAR}, process.env.GIT_DIR ?? null, process.env.git_work_tree ?? null])`], process.cwd());
    assert.ok(out.ok, out.problem);
    const [flag, dir, low] = JSON.parse(out.stdout);
    assert.equal(flag, "1");
    assert.equal(dir, null);
    if (process.platform === "win32") assert.equal(low, null);
    assert.equal(process.env[VAR], undefined);
    process.env[VAR] = "0";
    spawnTool(process.execPath, ["-p", "1"], process.cwd());
    assert.equal(process.env[VAR], "0");
  } finally {
    for (const [key, value] of [[VAR, saved.var], ["GIT_DIR", saved.dir], ["git_work_tree", saved.low]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("start prints one JSON object with the eight keys, copies an untracked file brief and leaves the design folder clean", () => {
  const repo = ready();
  const brief = `${BOM}\r\nintro\r\n# Login flow redesign\r\n\r\nbody\r\n`;
  write(repo.root, "briefs/login.md", brief);
  const out = start(repo, ["briefs/login.md"]);
  const json = printed(out);
  assert.deepEqual(Object.keys(json), KEYS);
  assert.deepEqual(json, {
    slug: "login-flow-redesign",
    staging: `${RUNTIME}/login-flow-redesign`,
    design: "docs/designs/login-flow-redesign",
    briefRef: "docs/designs/login-flow-redesign/brief.md",
    briefPath: `${RUNTIME}/login-flow-redesign/brief.md`,
    domainSkills: [],
    uiSurfaceGlobs: [],
    designDocs: { designSystem: ".project/design-system.md", tokens: null },
  });
  assert.equal(out.stderr, "");
  assert.ok(!out.stdout.includes("\\"));
  assert.equal(readStaged(repo, "login-flow-redesign", "brief.md").toString("utf8"), brief);
  assert.equal(designStatus(repo), "");
  assert.equal(fs.existsSync(path.join(repo.root, "docs")), false);
});

test("the slug comes from the first # heading of a file, else its file name, and is cut at 80", () => {
  const rows = [
    ["a.md", `${BOM}intro\r\n# The Café Menu\r\n`, "the-caf-menu"],
    ["b.md", "## Sub\n# Main title\n# Second\n", "main-title"],
    ["Payment_Flow v2.md", "no heading here\n", "payment-flow-v2"],
    ["c.md", `# ${"a".repeat(120)}\n`, "a".repeat(80)],
  ];
  for (const [file, content, expected] of rows) {
    const repo = ready();
    write(repo.root, `briefs/${file}`, content);
    assert.equal(printed(start(repo, [`briefs/${file}`])).slug, expected, file);
  }
});

test("an inline brief takes its slug from its first line and is copied as the text given", () => {
  const repo = ready();
  const text = "Add dark mode!\nsecond line\n";
  const json = printed(start(repo, [text]));
  assert.equal(json.slug, "add-dark-mode");
  assert.equal(json.briefRef, "docs/designs/add-dark-mode/brief.md");
  assert.equal(json.briefPath, `${RUNTIME}/add-dark-mode/brief.md`);
  assert.equal(readStaged(repo, "add-dark-mode", "brief.md").toString("utf8"), text);
});

test("a directory argument is inline text, because only a regular file is a file brief", () => {
  const repo = ready();
  fs.mkdirSync(path.join(repo.root, "docs"));
  const json = printed(start(repo, ["docs"]));
  assert.equal(json.slug, "docs");
  assert.equal(readStaged(repo, "docs", "brief.md").toString("utf8"), "docs");
});

test("an issue brief takes its slug from the issue title and has no briefPath", { skip }, () => {
  const repo = ready();
  const gh = stubOf([issueRow(7, "Fix the #12 Bug!")]);
  const json = printed(start(repo, ["#7"], { gh }));
  assert.equal(json.slug, "fix-the-12-bug");
  assert.equal(json.briefRef, "#7");
  assert.equal(json.briefPath, null);
  assert.deepEqual(gh.argv(), [["issue", "view", "7", "--json", "title"]]);
  assert.equal(stagedExists(repo, "fix-the-12-bug", "brief.md"), false);
});

test("a filled design-system.md with a tokens.json prints its path, and one filled section is enough", () => {
  const repo = ready(`# Design system\n\n## Design tokens\nBrand primary.\n\n## Layout\n> [TBD]\n`);
  write(repo.root, ".project/tokens.json", "{}\n");
  assert.deepEqual(printed(start(repo, ["Tokens"])).designDocs, {
    designSystem: ".project/design-system.md",
    tokens: ".project/tokens.json",
  });
});

test("designDocsDir, domainSkills and uiSurfaceGlobs are carried from the config files", () => {
  const repo = ready();
  write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: "ui/designs/" }));
  write(repo.root, ".milestone-config/driver.json", JSON.stringify({ domainSkills: ["a:b"], uiSurfaceGlobs: ["src/**"] }));
  const json = printed(start(repo, ["Config"]));
  assert.equal(json.design, "ui/designs/config");
  assert.equal(json.briefRef, "ui/designs/config/brief.md");
  assert.deepEqual(json.domainSkills, ["a:b"]);
  assert.deepEqual(json.uiSurfaceGlobs, ["src/**"]);
});

test("the design-doc gate exits 3 with one line and writes nothing", () => {
  const cases = [
    ["the unfilled template", TEMPLATE],
    ["a file of None answers", NONE],
    ["no design-system.md", null],
    ["a file with no section", "# Design system\n\nText\n"],
  ];
  for (const [name, doc] of cases) {
    const repo = ready(doc);
    const before = snapshot(repo.root);
    assert.equal(refused(start(repo, ["Gate brief"]), 3), GATE, name);
    assert.equal(snapshot(repo.root), before, name);
  }
});

test("a set whose Brief: line names another brief exits 4 with both briefs on one line and writes nothing", () => {
  const repo = ready();
  writeSet(repo, "login-flow", "briefs/other.md");
  const before = snapshot(repo.root);
  const line = refused(start(repo, ["Login flow"]), 4);
  assert.ok(line.includes("docs/designs/login-flow"), line);
  assert.ok(line.includes("briefs/other.md"), line);
  assert.ok(line.includes('the inline brief "Login flow"'), line);
  assert.equal(snapshot(repo.root), before);
});

test("an inline brief that collides is named by its first line, beside the committed set's Brief: value", () => {
  const repo = ready();
  writeSet(repo, "login-flow", "docs/a.md");
  const before = snapshot(repo.root);
  const line = refused(start(repo, ["Login flow\nsecond line\n"]), 4);
  assert.ok(line.includes("docs/a.md") && line.includes('the inline brief "Login flow"') && !line.includes("second line"), line);
  assert.equal(snapshot(repo.root), before);
});

test("start exits 4 when staging holds a brief.md and the new brief is not copied or differs from it, and leaves staging unchanged", () => {
  const repo = ready();
  printed(start(repo, ["Login flow"]));
  commitFile(repo, "briefs/login-flow.md", "Plain text brief\n");
  const before = snapshot(repo.root);
  const line = refused(start(repo, ["briefs/login-flow.md"]), 4);
  assert.ok(line.includes(`${RUNTIME}/login-flow/brief.md`) && line.includes("briefs/login-flow.md"), line);
  assert.equal(snapshot(repo.root), before);
});

test("start exits 1 for a committed <slug> folder that approve would refuse, and makes no staging", () => {
  const repo = ready();
  write(repo.root, "docs/designs/login-flow/notes.txt", "mine\n");
  const before = snapshot(repo.root);
  assert.match(refused(start(repo, ["Login flow"]), 1), /docs\/designs\/login-flow is not a design set/);
  assert.equal(snapshot(repo.root), before);
  assert.equal(fs.existsSync(stagingPath(repo, "login-flow")), false);
});

test("a brief typed in another case than its file is reported in the case on disk", (t) => {
  const repo = ready();
  commitFile(repo, "Docs/Brief.md", "# Case brief\n");
  if (!fs.existsSync(path.join(repo.root, "docs", "brief.md"))) return t.skip("a case-sensitive volume");
  const json = printed(start(repo, ["docs/brief.md"]));
  assert.equal(json.briefRef, "Docs/Brief.md");
  assert.equal(json.briefPath, "Docs/Brief.md");
});

test("start deletes a leftover .<slug>.del of a killed staging delete", () => {
  const repo = ready();
  write(repo.root, `${RUNTIME}/.login-flow.del/spec.md`, "half a set\n");
  write(repo.root, `${RUNTIME}/.login-flow.del/screens/a.html`, "x\n");
  printed(start(repo, ["Login flow"]));
  assert.equal(fs.existsSync(path.join(repo.root, ...RUNTIME.split("/"), ".login-flow.del")), false);
});

test("a set with no Brief: line, a Brief: line after its first ## heading, or this brief's line exits 0", () => {
  const repo = ready();
  writeSet(repo, "login-flow", null);
  assert.equal(printed(start(repo, ["Login flow"])).slug, "login-flow");

  writeSet(repo, "login-flow", null, "Brief: briefs/other.md\n");
  assert.equal(printed(start(repo, ["Login flow"])).slug, "login-flow");

  // Staging holds the copy of the inline run above, which a tracked brief of another text would leave stale, so this one starts clean.
  const tracked = ready();
  commitFile(tracked, "briefs/login-flow.md", "Plain text brief\n");
  writeSet(tracked, "login-flow", "briefs/login-flow.md");
  const json = printed(start(tracked, ["briefs/login-flow.md"]));
  assert.equal(json.briefRef, "briefs/login-flow.md");
  assert.equal(json.briefPath, "briefs/login-flow.md");
});

test("a copied brief does not collide with its own set, whether it is copied again or committed since", () => {
  const repo = ready();
  const text = "# Login flow\nthe brief\n";
  write(repo.root, "briefs/login.md", text);
  writeSet(repo, "login-flow", "docs/designs/login-flow/brief.md");
  write(repo.root, "docs/designs/login-flow/brief.md", text);
  assert.equal(printed(start(repo, ["briefs/login.md"])).briefRef, "docs/designs/login-flow/brief.md");

  repo.git(["add", "--", "briefs/login.md"]);
  repo.git(["commit", "-m", "add the brief"]);
  const json = printed(start(repo, ["briefs/login.md"]));
  assert.equal(json.briefRef, "briefs/login.md");
  assert.equal(json.briefPath, "briefs/login.md");

  writeSet(repo, "login-flow", "<design>/brief.md");
  assert.equal(printed(start(repo, ["briefs/login.md"])).slug, "login-flow");

  write(repo.root, "docs/designs/login-flow/brief.md", "# Login flow\nanother brief\n");
  const before = snapshot(repo.root);
  const line = refused(start(repo, ["briefs/login.md"]), 4);
  assert.ok(line.includes("docs/designs/login-flow") && line.includes("<design>/brief.md") && line.includes("briefs/login.md"), line);
  assert.equal(snapshot(repo.root), before);
});

test("an issue brief collides with a set that names another issue", { skip }, () => {
  const repo = ready();
  writeSet(repo, "fix-it", "#8");
  const before = snapshot(repo.root);
  const gh = stubOf([issueRow(7, "Fix it")]);
  const line = refused(start(repo, ["#7"], { gh }), 4);
  assert.ok(line.includes("#8") && line.includes("#7") && line.includes("docs/designs/fix-it"), line);
  assert.equal(snapshot(repo.root), before);
});

test("a staged spec.md that names another brief exits 4 with the staged path and writes nothing", () => {
  const repo = ready();
  write(repo.root, `${RUNTIME}/login-flow/spec.md`, "Status: draft\nBrief: briefs/other.md\n\n## Flows\n");
  const before = snapshot(repo.root);
  const line = refused(start(repo, ["Login flow"]), 4);
  assert.ok(line.includes(`${RUNTIME}/login-flow`) && line.includes("briefs/other.md"), line);
  assert.equal(snapshot(repo.root), before);
});

test("a link at <design>/<slug> whose target holds a set naming another brief exits 1, not 4, and writes nothing", { skip: process.platform === "win32" && "a symlink needs a privilege on Windows" }, () => {
  const repo = ready();
  const target = temp("design-link-");
  write(target, "spec.md", "Status: approved 2026-12-01\nBrief: briefs/other.md\n\n## Flows\n");
  fs.mkdirSync(path.join(repo.root, "docs", "designs"), { recursive: true });
  fs.symlinkSync(target, path.join(repo.root, "docs", "designs", "login-flow"), "dir");
  const before = snapshot(repo.root);
  assert.match(refused(start(repo, ["Login flow"]), 1), /docs\/designs\/login-flow must be a real folder/);
  assert.equal(snapshot(repo.root), before);
});

test("a dangling spec.md link in staging exits 1 from start with one must-be-real line and writes nothing", { skip: process.platform === "win32" && "a symlink needs a privilege on Windows" }, () => {
  const repo = ready();
  const dir = stagingPath(repo, "login-flow");
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(path.join(dir, "nowhere.md"), path.join(dir, "spec.md"));
  const before = snapshot(repo.root);
  assert.match(refused(start(repo, ["Login flow"]), 1), /spec\.md must be a real path, not a link$/);
  assert.equal(snapshot(repo.root), before);
});

test("a copied brief whose bytes differ from the brief.md at the design folder or the staging folder exits 4 and writes nothing", () => {
  for (const dir of ["docs/designs/login-flow", `${RUNTIME}/login-flow`]) {
    const repo = ready();
    if (dir.startsWith("docs/")) writeSet(repo, "login-flow", "docs/designs/login-flow/brief.md");
    write(repo.root, `${dir}/brief.md`, "Login flow\nolder text\n");
    const before = snapshot(repo.root);
    const line = refused(start(repo, ["Login flow\nnewer text\n"]), 4);
    assert.ok(line.includes(`${dir}/brief.md`) && line.includes("the inline text"), line);
    assert.equal(snapshot(repo.root), before);
  }
});

test("a second identical start exits 0 with the same JSON, and a brief.md with the same bytes is no collision", () => {
  const repo = ready();
  write(repo.root, "briefs/login.md", "# Login flow\n");
  const first = start(repo, ["briefs/login.md"]);
  const second = start(repo, ["briefs/login.md"]);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(second, first);
  assert.equal(designStatus(repo), "");
});

test("a file brief outside the repo is copied", () => {
  const repo = ready();
  const file = write(temp("design-brief-"), "elsewhere.md", "# Outside brief\n");
  const json = printed(start(repo, [file]));
  assert.equal(json.slug, "outside-brief");
  assert.equal(json.briefRef, "docs/designs/outside-brief/brief.md");
  assert.equal(readStaged(repo, "outside-brief", "brief.md").toString("utf8"), "# Outside brief\n");
});

test("a tracked brief and an ignored brief are not copied and keep their repo path", () => {
  const repo = ready();
  commitFile(repo, "briefs/tracked.md", "# Tracked brief\n");
  write(repo.root, ".gitignore", "private/\n");
  write(repo.root, "private/kept.md", "# Kept brief\n");
  for (const [rel, name] of [["briefs/tracked.md", "tracked-brief"], ["private/kept.md", "kept-brief"]]) {
    const json = printed(start(repo, [rel]));
    assert.equal(json.slug, name);
    assert.equal(json.briefRef, rel);
    assert.equal(json.briefPath, rel);
    assert.equal(stagedExists(repo, name, "brief.md"), false);
  }
});

test("the brief and the root are real paths, and a subfolder run finds the root", { skip: process.platform === "win32" && "a symlink needs a privilege on Windows" }, () => {
  const repo = ready();
  commitFile(repo, "briefs/real.md", "no heading\n");
  fs.symlinkSync("real.md", path.join(repo.root, "briefs", "link.md"));
  const json = printed(start(repo, ["briefs/link.md"]));
  assert.equal(json.slug, "real");
  assert.equal(json.briefRef, "briefs/real.md");

  write(repo.root, "briefs/login.md", "# Login flow\n");
  const sub = printed(start(repo, ["login.md"], { cwd: path.join(repo.root, "briefs") }));
  assert.equal(sub.briefRef, "docs/designs/login-flow/brief.md");
  assert.equal(readStaged(repo, "login-flow", "brief.md").toString("utf8"), "# Login flow\n");
});

test("a designDocsDir outside the repo exits 0 with one stderr line and writes nothing there", () => {
  const repo = ready();
  const outside = temp("design-outside-");
  write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: fold(outside) }));
  const out = start(repo, ["Outside dir"]);
  const json = printed(out);
  assert.equal(out.stderr, `designDocsDir is outside the repo: ${fold(outside)}. Continuing.\n`);
  assert.equal(json.design, `${fold(outside)}/outside-dir`);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("a designDocsDir that names a regular file, or has one on its path, exits 1 from start with one line and writes nothing", () => {
  for (const [configured, shown] of [["designs.txt", "designs.txt"], ["designs.txt/sub", "designs.txt/sub"]]) {
    const repo = ready();
    write(repo.root, "designs.txt", "not a folder\n");
    write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: configured }));
    const before = snapshot(repo.root);
    assert.equal(refused(start(repo, ["Login flow"]), 1), `${shown} must be a real folder`);
    assert.equal(snapshot(repo.root), before, configured);
  }
});

// Windows reports ENOENT, not ENOTDIR, for lstat of a path below a regular file. The test gives lstatSync that answer for the one run, so macOS and Linux take the Windows branch.
test("a designDocsDir below a regular file exits 1 from start when lstat reports ENOENT for it, as Windows does", () => {
  const repo = ready();
  write(repo.root, "designs.txt", "not a folder\n");
  write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: "designs.txt/sub" }));
  const before = snapshot(repo.root);
  const real = fs.lstatSync;
  fs.lstatSync = (...args) => {
    try {
      return real(...args);
    } catch (err) {
      if (err.code === "ENOTDIR") err.code = "ENOENT";
      throw err;
    }
  };
  let out;
  try {
    out = start(repo, ["Login flow"]);
  } finally {
    fs.lstatSync = real;
  }
  assert.equal(refused(out, 1), "designs.txt/sub must be a real folder");
  assert.equal(snapshot(repo.root), before);
});

test("a usage, config, gh or slug error exits 1 with one line and writes nothing", () => {
  const cases = [
    ["a missing brief", [], () => {}, /^usage: design-set\.js start <brief>$/],
    ["a designer.json that is not JSON", ["x"], (r) => write(r.root, ".milestone-config/designer.json", "{"), /designer\.json: invalid JSON/],
    ["a driver.json that is not JSON", ["x"], (r) => write(r.root, ".milestone-config/driver.json", "nope"), /driver\.json: invalid JSON/],
    ["an empty designDocsDir", ["x"], (r) => write(r.root, ".milestone-config/designer.json", '{"designDocsDir":""}'), /designDocsDir/],
    ["a numeric designDocsDir", ["x"], (r) => write(r.root, ".milestone-config/designer.json", '{"designDocsDir":5}'), /designDocsDir/],
    ["the repo root as designDocsDir", ["x"], (r) => write(r.root, ".milestone-config/designer.json", '{"designDocsDir":"."}'), /designDocsDir/],
    ["a designDocsDir inside .git", ["x"], (r) => write(r.root, ".milestone-config/designer.json", '{"designDocsDir":".git/designs"}'), /designDocsDir/],
    ["a uiSurfaceGlobs that is a string", ["x"], (r) => write(r.root, ".milestone-config/driver.json", '{"uiSurfaceGlobs":"src"}'), /uiSurfaceGlobs/],
    ["a domainSkills with a number", ["x"], (r) => write(r.root, ".milestone-config/driver.json", '{"domainSkills":[1]}'), /domainSkills/],
    ["a domainSkills with an empty string", ["x"], (r) => write(r.root, ".milestone-config/driver.json", '{"domainSkills":[""]}'), /domainSkills must hold no empty string/],
    ["a uiSurfaceGlobs with an empty string", ["x"], (r) => write(r.root, ".milestone-config/driver.json", '{"uiSurfaceGlobs":["src/**",""]}'), /uiSurfaceGlobs must hold no empty string/],
    ["a designDocsDir under the runtime folder", ["x"], (r) => write(r.root, ".milestone-config/designer.json", '{"designDocsDir":".milestone-config/.runtime/x"}'), /designDocsDir must not be under \.milestone-config\/\.runtime/],
    ["the runtime folder itself as designDocsDir", ["x"], (r) => write(r.root, ".milestone-config/designer.json", '{"designDocsDir":".milestone-config/.runtime"}'), /designDocsDir must not be under \.milestone-config\/\.runtime/],
    ["a designDocsDir with a backslash", ["x"], (r) => write(r.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: "docs\\design" })), /designDocsDir must use \/ as its separator/],
    ["an empty inline brief", [""], () => {}, /slug/],
    ["an inline brief with no letter or digit", ["!!! ???"], () => {}, /slug/],
    ["an inline brief whose first line is empty", ["\nAdd a thing"], () => {}, /slug/],
    ["a file brief with an empty heading", ["briefs/empty.md"], (r) => write(r.root, "briefs/empty.md", "# \n"), /slug/],
  ];
  for (const [name, args, setup, pattern] of cases) {
    const repo = ready();
    setup(repo);
    const before = snapshot(repo.root);
    const line = refused(start(repo, args), 1);
    assert.match(line, pattern, name);
    assert.equal(snapshot(repo.root), before, name);
  }
});

test("a #<n> whose gh read fails exits 1 with one line and writes nothing", { skip }, () => {
  for (const row of [
    { match: ["issue", "view", "9", "--json", "title"], status: 1, stderr: "no such issue\n" },
    { match: ["issue", "view", "9", "--json", "title"], stdout: "not json" },
    { match: ["issue", "view", "9", "--json", "title"], stdout: "{}" },
  ]) {
    const repo = ready();
    const before = snapshot(repo.root);
    const line = refused(start(repo, ["#9"], { gh: stubOf([row]) }), 1);
    assert.match(line, /gh issue view 9/);
    assert.equal(snapshot(repo.root), before);
  }
});

// Every command reaches the runtime folder through one guard, so one table holds its three cases: a tracked file, a run from a folder below the root, and no repository around the run.
// The last column is the exit code of that last case: start stops at the design-doc gate, check, review and approve at the absent staged set, and discard of an absent set is a no-op.
const GUARDED = [
  ["start", ["Tracked runtime"], 3],
  ["check", ["tracked"], 2],
  ["review", ["tracked"], 2],
  ["approve", ["tracked"], 2],
  ["discard", ["tracked"], 0],
];

test("every command stops on a tracked file in the runtime folder with exit 1 and the copy's first line, from the root and from a folder below it, and stops with no repository around the run", () => {
  for (const [sub, args, bareStatus] of GUARDED) {
    const repo = ready();
    write(repo.root, `${RUNTIME}/tracked/spec.md`, "x\n");
    write(repo.root, ".milestone-config/.runtime/leftover.txt", "x\n");
    repo.git(["add", "-f", "--", ".milestone-config/.runtime"]);
    const nested = path.join(repo.root, "nested");
    fs.mkdirSync(nested);
    for (const out of [run([sub, ...args], repo.root), cli(repo, sub, args, { cwd: nested })]) {
      const line = refused(out, 1);
      assert.match(line, /is tracked by git/, sub);
      assert.doesNotMatch(line, RULE_LINE, sub);
      assert.equal(line.startsWith("error: "), sub === "check" || sub === "approve", sub);
    }
    assert.equal(fs.existsSync(path.join(stagingPath(repo, "tracked"), "review.html")), false, sub);

    const bare = cli(null, sub, args, { cwd: temp("guard-nogit-"), env: process.env });
    assert.equal(bare.status, bareStatus, bare.stderr + bare.stdout);
    assert.equal(bare.stdout === "", bareStatus !== 0, sub);
    assert.doesNotMatch(bare.stderr, RULE_LINE, sub);
  }
});
