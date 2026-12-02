"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { repoPool } = require("../../../tests/helpers/repo.js");
const { fold } = require("../../../tests/helpers/skill-lines.js");
const { SCRIPT, RUNTIME, write, stagingPath, stage, cli, refused, commitSet } = require("./helpers/design-set.js");

const PLUGIN = path.resolve(__dirname, "..");
const RUNTIME_DIR = path.join(PLUGIN, "contracts", "runtime-dir.js");
const { commands, run } = require(SCRIPT);

const temp = tempPool();
const repoOf = repoPool();

const FILLED = "# Design system\n\n## Design tokens\nBrand primary is for actions only.\n";
const SCREEN = '<!doctype html><html><head><style>body{margin:0}</style></head><body><button>Go</button></body></html>\n';
const NO_LINKS = { skip: process.platform === "win32" && "a symlink needs a privilege on Windows" };

function body(screens = ["login"]) {
  const listed = screens.map((s) => `### ${s}\nx\n`).join("\n");
  return `## Flows
x

## Per-screen layout
${listed}
## Required states
x

## Affordances
| Control |
|---|
| \`Button\` |

## Pattern to mirror
x

## Gap resolutions
x
`;
}

const specOf = (head, screens) => `${head}\n${body(screens)}`;
const BRIEF = "docs/designs/login-flow/brief.md";
const SPEC = specOf(`Brief: ${BRIEF}\n`);

// Every file below dir as a path to its content, so a refusal or a swap can be compared whole. A missing folder is empty.
function filesOf(dir) {
  const files = {};
  const walk = (cur) => {
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isSymbolicLink()) files[fold(path.relative(dir, full))] = `link to ${fold(fs.readlinkSync(full))}`;
      else files[fold(path.relative(dir, full))] = fs.readFileSync(full, "utf8");
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return files;
}

// Folders too, so an empty folder or a left-over .<slug>.new shows.
function entries(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

const designOf = (repo, name) => path.join(repo.root, "docs", "designs", name);
const today = () => new Date().toISOString().slice(0, 10);
const designStatus = (repo) => repo.git(["status", "--porcelain", "--", "docs/designs"]);

function ready() {
  const repo = repoOf();
  write(repo.root, ".project/design-system.md", FILLED);
  return repo;
}

// In process; the cases that read the bytes of a real run's stdout and stderr, or its exit code, use cli().
const cmd = (repo, name, args) => run([name, ...args], repo.root);

function started(repo, brief) {
  const out = cmd(repo, "start", [brief]);
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

// Everything a refused run must leave alone: the design folder's files and names, and the staged set.
function snapshot(repo) {
  const designs = path.join(repo.root, "docs", "designs");
  return { files: filesOf(path.join(repo.root, "docs")), names: entries(designs), staged: filesOf(path.join(repo.root, ...RUNTIME.split("/"))) };
}

// Folders a design directory may hold that are not design sets: each has files a delete would lose.
const FOREIGN = {
  "no spec.md": { "notes.txt": "mine\n", "keep/more.txt": "mine\n" },
  "no Brief value": { "spec.md": "Brief:\n\n## Flows\nx\n", "notes.txt": "mine\n" },
  "Brief below a heading": { "spec.md": "## Flows\nBrief: #1\n", "notes.txt": "mine\n" },
  "spec.md is a folder": { "spec.md/inner.txt": "mine\n", "notes.txt": "mine\n" },
  // find-design-set.js splits the raw text, so a BOM keeps the first line from starting with Brief: and it finds no value, which makes this folder no set to it.
  "BOM before the header": { "spec.md": `${String.fromCharCode(0xfeff)}Brief: other.md\n\n## Flows\nx\n`, "notes.txt": "mine\n" },
};

// The same set whatever day it was approved on.
const sameDay = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(/^Status: approved \d{4}-\d{2}-\d{2}/m, "Status: approved DAY")]));

function statusLines(text) {
  return text.split(/\r?\n/).filter((l) => l.startsWith("Status:"));
}

function assertStamped(line, days) {
  const m = /^Status: approved (\d{4}-\d{2}-\d{2})$/.exec(line);
  assert.ok(m !== null && days.includes(m[1]), line);
}

test("commands holds approve and discard", () => {
  assert.equal(typeof commands.approve, "function");
  assert.equal(typeof commands.discard, "function");
});

test("start leaves the design folder clean, and approve writes Status above Brief, keeps review.html out, deletes staging and prints the plan command", () => {
  const repo = ready();
  const json = started(repo, "Login flow");
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN, "review.html": "<p>review</p>\n" }, { repo, name: "login-flow" });
  assert.equal(designStatus(repo), "");
  assert.equal(json.design, "docs/designs/login-flow");

  const before = today();
  const out = cli(repo, "approve", ["login-flow"]);
  const days = [before, today()];
  assert.deepEqual([out.status, out.stdout, out.stderr], [0, `/milestone-feeder:plan ${BRIEF}\n`, ""]);

  const set = filesOf(designOf(repo, "login-flow"));
  assert.deepEqual(Object.keys(set).sort(), ["brief.md", "screens/login.html", "spec.md"]);
  assert.equal(set["brief.md"], "Login flow");
  assert.equal(set["screens/login.html"], SCREEN);
  const [first, second, ...rest] = set["spec.md"].split("\n");
  assertStamped(first, days);
  assert.equal(second, `Brief: ${BRIEF}`);
  assert.equal(rest.join("\n"), `\n${body()}`);
  assert.equal(fs.existsSync(stagingPath(repo, "login-flow")), false);
});

test("start seeds staging with every file of a committed set once, and approve then removes what staging lost and leaves one Status line", () => {
  const repo = ready();
  const files = {
    "spec.md": specOf(`Status: approved 2020-01-01\nBrief: ${BRIEF}\n`, ["login", "old"]),
    "brief.md": "Login flow",
    "screens/login.html": SCREEN,
    "screens/old.html": SCREEN,
    "notes/extra.txt": "extra\n",
  };
  commitSet(repo, "login-flow", files);
  const committed = filesOf(designOf(repo, "login-flow"));

  started(repo, "Login flow");
  assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), files);
  assert.deepEqual(filesOf(designOf(repo, "login-flow")), committed);
  assert.equal(designStatus(repo), "");

  stage({ "spec.md": specOf(`Status: approved 2020-01-01\nBrief: ${BRIEF}\n`, ["login"]), "notes/mine.txt": "edited\n" }, { repo, name: "login-flow" });
  const waiting = filesOf(stagingPath(repo, "login-flow"));
  started(repo, "Login flow");
  assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), waiting);

  fs.rmSync(path.join(stagingPath(repo, "login-flow"), "screens", "old.html"));
  fs.rmSync(path.join(stagingPath(repo, "login-flow"), "notes", "extra.txt"));
  const before = today();
  const out = cmd(repo, "approve", ["login-flow"]);
  const days = [before, today()];
  assert.equal(out.status, 0, out.stderr);

  const set = filesOf(designOf(repo, "login-flow"));
  assert.deepEqual(Object.keys(set).sort(), ["brief.md", "notes/mine.txt", "screens/login.html", "spec.md"]);
  assert.equal(statusLines(set["spec.md"]).length, 1);
  assertStamped(statusLines(set["spec.md"])[0], days);
});

test("start leaves staging that already exists unchanged, and exits 4 with both briefs when its spec or brief.md names another brief", () => {
  const repo = ready();
  stage({ "spec.md": SPEC, "brief.md": "Login flow" }, { repo, name: "login-flow" });
  const waiting = filesOf(stagingPath(repo, "login-flow"));
  started(repo, "Login flow");
  assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), waiting);

  stage({ "spec.md": "Status: approved 2026-12-01\nBrief: briefs/other.md\n\n## Flows\n" }, { repo, name: "login-flow" });
  const other = filesOf(stagingPath(repo, "login-flow"));
  const line = refused(cmd(repo, "start", ["Login flow"]), 4);
  assert.ok(line.includes(`${RUNTIME}/login-flow`) && line.includes("briefs/other.md") && line.includes(BRIEF), line);
  assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), other);

  const differ = ready();
  stage({ "brief.md": "Login flow\nolder text\n" }, { repo: differ, name: "login-flow" });
  const older = filesOf(stagingPath(differ, "login-flow"));
  const second = refused(cmd(differ, "start", ["Login flow\nnewer text\n"]), 4);
  assert.ok(second.includes(`${RUNTIME}/login-flow/brief.md`), second);
  assert.deepEqual(filesOf(stagingPath(differ, "login-flow")), older);
});

test("start refuses a committed set that holds a link or is not a folder, and leaves no staging behind", NO_LINKS, () => {
  const linked = ready();
  commitSet(linked, "login-flow", { "spec.md": SPEC, "brief.md": "Login flow" });
  const target = path.join(temp("seed-target-"), "secret.txt");
  fs.writeFileSync(target, "outside\n");
  fs.symlinkSync(target, path.join(designOf(linked, "login-flow"), "link.txt"));
  const line = refused(cmd(linked, "start", ["Login flow"]), 1);
  assert.match(fold(line), /link\.txt must be a regular file or folder/);
  assert.equal(fs.existsSync(stagingPath(linked, "login-flow")), false);

  const file = ready();
  write(file.root, "docs/designs/login-flow", "not a folder\n");
  assert.match(refused(cmd(file, "start", ["Login flow"]), 1), /docs\/designs\/login-flow must be a real folder/);
  assert.equal(fs.existsSync(stagingPath(file, "login-flow")), false);
});

test("approve writes the Status line into the header, one only, and keeps a body line that reads Status:", () => {
  const cases = [
    ["a Status line before Brief", `Status: approved 2020-01-01\nBrief: #12\n`, `Status: approved DAY\nBrief: #12\n`],
    ["a Status line after Brief", `Brief: #12\nStatus: approved 2020-01-01\n`, `Brief: #12\nStatus: approved DAY\n`],
    ["a second header Status line", `Status: approved 2020-01-01\nBrief: #12\nStatus: stale\n`, `Status: approved DAY\nBrief: #12\n`],
    ["no Status line", `Brief: #12\n`, `Status: approved DAY\nBrief: #12\n`],
  ];
  for (const [label, head, expected] of cases) {
    for (const eol of ["\n", "\r\n"]) {
      const { repo, name } = stage({ "spec.md": specOf(head).replaceAll("\n", eol), "screens/login.html": SCREEN });
      const before = today();
      const out = cmd(repo, "approve", [name]);
      const days = [before, today()];
      assert.deepEqual([out.status, out.stdout, out.stderr], [0, "/milestone-feeder:plan #12\n", ""], label);
      const spec = filesOf(designOf(repo, name))["spec.md"];
      assert.deepEqual(statusLines(spec).map((l) => assertStamped(l, days)), [undefined], label);
      assert.equal(sameDay({ spec }).spec, `${expected}\n${body()}`.replaceAll("\n", eol), `${label} ${JSON.stringify(eol)}`);
    }
  }

  const bodyStatus = specOf("Brief: #12\n").replace("## Flows\nx", "## Flows\nStatus: approved 1999-01-01");
  const { repo, name } = stage({ "spec.md": bodyStatus, "screens/login.html": SCREEN });
  assert.equal(cmd(repo, "approve", [name]).status, 0);
  const spec = filesOf(designOf(repo, name))["spec.md"];
  assert.equal(statusLines(spec).length, 2);
  assert.ok(spec.includes("## Flows\nStatus: approved 1999-01-01\n"), spec);
  assert.ok(spec.startsWith("Status: approved 2") && !spec.startsWith("Status: approved 1999"), spec);
});

test("approve and discard with no slug, a bad slug or a second argument exit 2 with one line and touch no file", () => {
  const repo = ready();
  commitSet(repo, "login-flow", { "spec.md": SPEC });
  stage({ "spec.md": SPEC }, { repo, name: "login-flow" });
  const before = [filesOf(repo.root + "/docs"), filesOf(repo.root + "/.milestone-config"), entries(repo.root)];
  for (const name of ["approve", "discard"]) {
    for (const args of [[], [""], ["../login-flow"], ["A"], ["-a"], ["a/b"], ["a b"], ["a\nb"], ["login-flow", "extra"]]) {
      const line = refused(cli(repo, name, args), 2);
      assert.match(line, /^usage: design-set\.js (approve|discard) <slug>/, `${name} ${JSON.stringify(args)}`);
    }
  }
  assert.deepEqual([filesOf(repo.root + "/docs"), filesOf(repo.root + "/.milestone-config"), entries(repo.root)], before);
});

test("approve with no staging exits 2 with one line and writes nothing under the design folder, not even a restore", () => {
  const repo = ready();
  const none = refused(cmd(repo, "approve", ["login-flow"]), 2);
  assert.match(none, /no staged set at \.milestone-config\/\.runtime\/designer\/login-flow/);
  assert.deepEqual(entries(path.join(repo.root, "docs")), []);

  write(repo.root, "docs/designs/.login-flow.old/spec.md", SPEC);
  const before = filesOf(path.join(repo.root, "docs"));
  refused(cmd(repo, "approve", ["login-flow"]), 2);
  assert.deepEqual(filesOf(path.join(repo.root, "docs")), before);
  assert.deepEqual(entries(path.join(repo.root, "docs", "designs")), [".login-flow.old"]);
});

test("approve on a set that fails check exits 1 with check's lines and leaves the committed set and staging unchanged", () => {
  const repo = ready();
  commitSet(repo, "login-flow", { "spec.md": SPEC, "screens/login.html": SCREEN });
  stage({ "spec.md": SPEC }, { repo, name: "login-flow" });
  const checked = cmd(repo, "check", ["login-flow"]);
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /^listed-screen-no-file: /);
  const design = filesOf(designOf(repo, "login-flow"));
  const staged = filesOf(stagingPath(repo, "login-flow"));

  const out = cmd(repo, "approve", ["login-flow"]);
  assert.deepEqual([out.status, out.stdout, out.stderr], [1, "", checked.stderr]);
  assert.deepEqual(filesOf(designOf(repo, "login-flow")), design);
  assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), staged);
  assert.deepEqual(entries(path.join(repo.root, "docs", "designs")), ["login-flow"]);
});

test("a second approve after a run killed before the staging delete exits 0 and leaves the same set and no staging", () => {
  const repo = ready();
  commitSet(repo, "login-flow", { "spec.md": specOf(`Status: approved 2020-01-01\nBrief: ${BRIEF}\n`), "brief.md": "Login flow", "screens/login.html": SCREEN });
  started(repo, "Login flow");
  stage({ "review.html": "<p>review</p>\n", "screens/login.html": `${SCREEN}<!-- v2 -->\n` }, { repo, name: "login-flow" });
  const saved = temp("saved-staging-");
  fs.cpSync(stagingPath(repo, "login-flow"), saved, { recursive: true });

  assert.equal(cmd(repo, "approve", ["login-flow"]).status, 0);
  const first = sameDay(filesOf(designOf(repo, "login-flow")));
  fs.cpSync(saved, stagingPath(repo, "login-flow"), { recursive: true });

  const out = cmd(repo, "approve", ["login-flow"]);
  assert.deepEqual([out.status, out.stderr], [0, ""]);
  assert.deepEqual(sameDay(filesOf(designOf(repo, "login-flow"))), first);
  assert.equal(first["screens/login.html"], `${SCREEN}<!-- v2 -->\n`);
  assert.deepEqual(entries(path.join(repo.root, "docs", "designs")), ["login-flow"]);
  assert.equal(fs.existsSync(stagingPath(repo, "login-flow")), false);
});

test("approve restores a .<slug>.old before check, removes .<slug>.new and .<slug>.old, and a passing run then replaces the set", () => {
  const old = { "spec.md": specOf(`Status: approved 2020-01-01\nBrief: ${BRIEF}\n`), "screens/login.html": SCREEN };
  const repo = ready();
  write(repo.root, "docs/designs/.login-flow.old/spec.md", specOf("Brief: #1\n"));
  write(repo.root, "docs/designs/.login-flow.new/spec.md", specOf("Brief: #1\n"));
  write(repo.root, "docs/designs/.login-flow.new/junk.txt", "half a copy\n");
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN }, { repo, name: "login-flow" });
  const out = cmd(repo, "approve", ["login-flow"]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(entries(path.join(repo.root, "docs", "designs")), ["login-flow"]);
  assert.deepEqual(Object.keys(filesOf(designOf(repo, "login-flow"))).sort(), ["screens/login.html", "spec.md"]);

  const failing = ready();
  commitSet(failing, "login-flow", old);
  fs.renameSync(designOf(failing, "login-flow"), path.join(failing.root, "docs", "designs", ".login-flow.old"));
  write(failing.root, "docs/designs/.login-flow.new/spec.md", specOf("Brief: #1\n"));
  write(failing.root, "docs/designs/.login-flow.new/junk.txt", "half a copy\n");
  stage({ "spec.md": SPEC }, { repo: failing, name: "login-flow" });
  const bad = cmd(failing, "approve", ["login-flow"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^listed-screen-no-file: /);
  assert.deepEqual(entries(path.join(failing.root, "docs", "designs")), ["login-flow"]);
  assert.deepEqual(filesOf(designOf(failing, "login-flow")), old);
  assert.deepEqual(Object.keys(filesOf(stagingPath(failing, "login-flow"))), ["spec.md"]);
});

test("a .<slug>.old left beside a present <slug> is removed by the next approve", () => {
  const repo = ready();
  commitSet(repo, "login-flow", { "spec.md": specOf("Brief: #1\n") });
  write(repo.root, "docs/designs/.login-flow.old/spec.md", specOf("Brief: #0\n"));
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN }, { repo, name: "login-flow" });
  assert.equal(cmd(repo, "approve", ["login-flow"]).status, 0);
  assert.deepEqual(entries(path.join(repo.root, "docs", "designs")), ["login-flow"]);
  assert.ok(filesOf(designOf(repo, "login-flow"))["spec.md"].includes(`Brief: ${BRIEF}`));
});

test("discard deletes staging with one line, leaves the committed set unchanged, and a second discard exits 0 with one line", () => {
  const repo = ready();
  commitSet(repo, "login-flow", { "spec.md": SPEC });
  const design = filesOf(path.join(repo.root, "docs"));
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN }, { repo, name: "login-flow" });
  stage({ "spec.md": SPEC }, { repo, name: "other" });

  const out = cmd(repo, "discard", ["login-flow"]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  assert.equal(out.stdout.split("\n").length, 2, out.stdout);
  assert.equal(fs.existsSync(stagingPath(repo, "login-flow")), false);
  assert.deepEqual(filesOf(path.join(repo.root, "docs")), design);
  assert.deepEqual(Object.keys(filesOf(stagingPath(repo, "other"))), ["spec.md"]);

  const again = cmd(repo, "discard", ["login-flow"]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stderr, "");
  assert.equal(again.stdout.split("\n").length, 2, again.stdout);
});

test("discard with <slug> absent and a .<slug>.old present deletes nothing and exits 1, and with <slug> present it deletes staging", () => {
  const repo = ready();
  write(repo.root, "docs/designs/.login-flow.old/spec.md", SPEC);
  stage({ "spec.md": SPEC }, { repo, name: "login-flow" });
  const design = filesOf(path.join(repo.root, "docs"));
  const staged = filesOf(stagingPath(repo, "login-flow"));
  const line = refused(cmd(repo, "discard", ["login-flow"]), 1);
  assert.ok(line.includes(".login-flow.old"), line);
  assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), staged);
  assert.deepEqual(filesOf(path.join(repo.root, "docs")), design);

  write(repo.root, "docs/designs/login-flow/spec.md", SPEC);
  const ok = cmd(repo, "discard", ["login-flow"]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(fs.existsSync(stagingPath(repo, "login-flow")), false);
  assert.ok(fs.existsSync(path.join(repo.root, "docs", "designs", ".login-flow.old", "spec.md")));

  fs.renameSync(designOf(repo, "login-flow"), path.join(repo.root, "docs", "designs", ".login-flow.moved"));
  assert.equal(cmd(repo, "discard", ["login-flow"]).status, 0);
});

test("a link in staging stops approve and discard with exit 1 and the runtime-dir copy's first line, and its target is untouched", NO_LINKS, () => {
  const repo = ready();
  const target = path.join(temp("link-target-"), "secret.html");
  fs.writeFileSync(target, "outside\n");
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN }, { repo, name: "login-flow" });
  fs.symlinkSync(target, path.join(stagingPath(repo, "login-flow"), "screens", "link.html"));
  const child = spawnSync(process.execPath, [RUNTIME_DIR, "designer"], { cwd: repo.root, env: repo.env, encoding: "utf8" });
  assert.notEqual(child.status, 0);
  const first = child.stderr.split("\n")[0];
  assert.match(first, /link\.html must not be a link/);

  for (const name of ["approve", "discard"]) {
    assert.equal(refused(cmd(repo, name, ["login-flow"]), 1), first);
  }
  assert.equal(fs.readFileSync(target, "utf8"), "outside\n");
  assert.equal(fs.existsSync(path.join(repo.root, "docs")), false);
  assert.ok(fs.existsSync(stagingPath(repo, "login-flow")));
});

test("a designDocsDir outside the repo is written by approve the same way", () => {
  const repo = ready();
  const outside = temp("design-outside-");
  write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: outside }));
  started(repo, "Login flow");
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN }, { repo, name: "login-flow" });
  const out = cmd(repo, "approve", ["login-flow"]);
  assert.deepEqual([out.status, out.stderr], [0, ""]);
  assert.deepEqual(Object.keys(filesOf(path.join(outside, "login-flow"))).sort(), ["brief.md", "screens/login.html", "spec.md"]);
  assert.deepEqual(entries(outside), ["login-flow"]);
});

test("start, check and discard write nothing under the design folder", () => {
  const repo = ready();
  commitSet(repo, "login-flow", { "spec.md": specOf(`Status: approved 2020-01-01\nBrief: ${BRIEF}\n`), "brief.md": "Login flow", "screens/login.html": SCREEN });
  const design = filesOf(path.join(repo.root, "docs"));
  started(repo, "Login flow");
  started(repo, "Login flow");
  assert.equal(cmd(repo, "check", ["login-flow"]).status, 0);
  assert.equal(cmd(repo, "discard", ["login-flow"]).status, 0);
  assert.deepEqual(filesOf(path.join(repo.root, "docs")), design);
  assert.equal(designStatus(repo), "");
});

// approve renames and deletes folders named by designDocsDir, which the repo's own designer.json sets, so it replaces only a design set.
function refusedWith(out, ...parts) {
  const line = refused(out, 1);
  for (const part of parts) assert.ok(fold(line).includes(part), line);
}

function stageLogin(repo) {
  stage({ "spec.md": SPEC, "screens/login.html": SCREEN }, { repo, name: "login-flow" });
}

test("approve refuses a <slug> folder that is not a design set with exit 1 and touches nothing", () => {
  for (const [label, files] of Object.entries(FOREIGN)) {
    const repo = ready();
    for (const [rel, content] of Object.entries(files)) write(repo.root, `docs/designs/login-flow/${rel}`, content);
    stageLogin(repo);
    const before = snapshot(repo);
    refusedWith(cmd(repo, "approve", ["login-flow"]), "docs/designs/login-flow", "not a design set");
    assert.deepEqual(snapshot(repo), before, label);
  }
});

test("approve refuses a .<slug>.old or a .<slug>.new that is not a design set, with <slug> absent or present, and touches nothing", () => {
  for (const entry of [".login-flow.old", ".login-flow.new"]) {
    for (const [label, files] of Object.entries(FOREIGN)) {
      for (const present of [false, true]) {
        const repo = ready();
        for (const [rel, content] of Object.entries(files)) write(repo.root, `docs/designs/${entry}/${rel}`, content);
        if (present) commitSet(repo, "login-flow", { "spec.md": SPEC });
        stageLogin(repo);
        const before = snapshot(repo);
        refusedWith(cmd(repo, "approve", ["login-flow"]), entry, "not a design set");
        assert.deepEqual(snapshot(repo), before, `${entry} ${label} ${present}`);
      }
    }
  }
});

test("approve refuses a <slug>, .<slug>.old or .<slug>.new whose spec.md is a link, and its target is untouched", NO_LINKS, () => {
  for (const entry of ["login-flow", ".login-flow.old", ".login-flow.new"]) {
    const repo = ready();
    const target = path.join(temp("spec-target-"), "spec.md");
    fs.writeFileSync(target, SPEC);
    write(repo.root, `docs/designs/${entry}/notes.txt`, "mine\n");
    fs.symlinkSync(target, path.join(repo.root, "docs", "designs", entry, "spec.md"));
    stageLogin(repo);
    const before = snapshot(repo);
    refusedWith(cmd(repo, "approve", ["login-flow"]), entry, "not a design set");
    assert.deepEqual(snapshot(repo), before, entry);
    assert.equal(fs.readFileSync(target, "utf8"), SPEC);
  }
});

test("approve refuses a <slug>, .<slug>.old or .<slug>.new that is a link to a design set, and the target is untouched", NO_LINKS, () => {
  for (const entry of ["login-flow", ".login-flow.old", ".login-flow.new"]) {
    const repo = ready();
    const target = temp("set-target-");
    write(target, "spec.md", SPEC);
    write(target, "notes.txt", "mine\n");
    fs.mkdirSync(path.join(repo.root, "docs", "designs"), { recursive: true });
    fs.symlinkSync(target, path.join(repo.root, "docs", "designs", entry), "dir");
    stageLogin(repo);
    const before = snapshot(repo);
    const kept = filesOf(target);
    refusedWith(cmd(repo, "approve", ["login-flow"]), entry);
    assert.deepEqual(snapshot(repo), before, entry);
    assert.deepEqual(filesOf(target), kept);
  }
});

test("approve refuses a designDocsDir that names a regular file, or has one on its path, with exit 1 and one line, and touches nothing", () => {
  for (const configured of ["designs.txt", "designs.txt/sub"]) {
    const repo = ready();
    write(repo.root, "designs.txt", "not a folder\n");
    write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: configured }));
    stageLogin(repo);
    const before = snapshot(repo);
    assert.equal(refused(cmd(repo, "approve", ["login-flow"]), 1), `${configured} must be a real folder`);
    assert.deepEqual(snapshot(repo), before, configured);
    assert.equal(fs.readFileSync(path.join(repo.root, "designs.txt"), "utf8"), "not a folder\n");
  }
});

test("approve refuses a design directory with a link anywhere on its path, and the design set behind the link is untouched", NO_LINKS, () => {
  for (const configured of ["docs-link", "docs-link/designs"]) {
    const repo = ready();
    const elsewhere = temp("elsewhere-");
    write(elsewhere, "designs/login-flow/spec.md", SPEC);
    write(elsewhere, "designs/login-flow/notes.txt", "mine\n");
    fs.symlinkSync(configured === "docs-link" ? path.join(elsewhere, "designs") : elsewhere, path.join(repo.root, "docs-link"), "dir");
    write(repo.root, ".milestone-config/designer.json", JSON.stringify({ designDocsDir: configured }));
    stageLogin(repo);
    const kept = filesOf(elsewhere);
    const staged = filesOf(stagingPath(repo, "login-flow"));
    refusedWith(cmd(repo, "approve", ["login-flow"]), "docs-link");
    assert.deepEqual(filesOf(elsewhere), kept, configured);
    assert.deepEqual(entries(path.join(elsewhere, "designs")), ["login-flow"], configured);
    assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), staged, configured);
  }
});

test("start does not seed from a <slug> folder that is not a design set: exit 0, staging holds only the copied brief and the folder is untouched", () => {
  for (const [label, files] of Object.entries(FOREIGN)) {
    if (label === "no Brief value") continue;
    const repo = ready();
    for (const [rel, content] of Object.entries(files)) write(repo.root, `docs/designs/login-flow/${rel}`, content);
    const before = snapshot(repo);
    started(repo, "Login flow");
    const after = snapshot(repo);
    assert.deepEqual([after.files, after.names], [before.files, before.names], label);
    assert.deepEqual(filesOf(stagingPath(repo, "login-flow")), { "brief.md": "Login flow" }, label);
  }
});
