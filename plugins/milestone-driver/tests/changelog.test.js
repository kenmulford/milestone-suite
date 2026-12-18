"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool } = require("../../../tests/helpers/repo.js");

// In-process calls start git from this process, so it holds no GIT_ variable of the session that runs the tests and reads no global config.
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const CHANGELOG = path.resolve(__dirname, "..", "scripts", "changelog.js");
const { execute, place } = require(CHANGELOG);
const POSIX = { skip: process.platform === "win32" && "needs a link" };
const RUN = "milestone-6-changelog";
const TITLE = "Rewrite 4: Driver";
const newRepo = repoPool();

// ---- place: the text rules, without git

const added = (text, entry = ["- x"], title = "T") => place(text, title, entry);

test("a new entry goes before the first ## line with one blank line on each side, and a rerun leaves the text as it is", () => {
  const first = added("# Changelog\n\n## Old\n\n- a\n");
  assert.equal(first.action, "added");
  assert.equal(first.text, "# Changelog\n\n## T\n\n- x\n\n## Old\n\n- a\n");
  const again = added(first.text);
  assert.equal(again.action, "unchanged");
  assert.equal(again.text, first.text);
});

test("lines that are new go to the end of the existing section, before the next ## line, and only those that are not there", () => {
  const text = "# C\n\n## T\n\n- a\n\n## Old\n\n- z\n";
  const r = added(text, ["- a", "- b"]);
  assert.equal(r.action, "appended");
  assert.equal(r.text, "# C\n\n## T\n\n- a\n- b\n\n## Old\n\n- z\n");
  assert.equal(added(r.text, ["- a", "- b"]).action, "unchanged");
  assert.equal(added(text, ["- a"]).text, text);
});

test("an existing heading that is the last section, with or without a final line end, takes the lines at its end", () => {
  assert.equal(added("# C\n\n## T\n\n- a\n", ["- b"]).text, "# C\n\n## T\n\n- a\n- b\n");
  assert.equal(added("# C\n\n## T\n\n- a", ["- b"]).text, "# C\n\n## T\n\n- a\n- b");
  assert.equal(added("# C\n\n## T\n", ["- b"]).text, "# C\n\n## T\n\n- b\n");
});

test("a fence of three backticks or tildes after at most three spaces hides the ## lines inside it", () => {
  assert.equal(added("```\n## Fake\n```\n## Real\n").text, "```\n## Fake\n```\n\n## T\n\n- x\n\n## Real\n");
  assert.equal(added("# C\n\n   ```\n## Fake\n   ```\n## Real\n").text, "# C\n\n   ```\n## Fake\n   ```\n\n## T\n\n- x\n\n## Real\n");
  assert.equal(added("~~~\n## Fake\n~~~\n## Real\n").text, "~~~\n## Fake\n~~~\n\n## T\n\n- x\n\n## Real\n");
  // Four spaces make a code block, not a fence, so the heading after it is the first one.
  assert.equal(added("# C\n    ```\n## Real\n").text, "# C\n    ```\n\n## T\n\n- x\n\n## Real\n");
});

test("a tilde fence inside a backtick fence does not close it, and a fence that never closes holds the rest of the file", () => {
  assert.equal(added("```\n~~~\n## Fake\n```\n## Real\n").text, "```\n~~~\n## Fake\n```\n\n## T\n\n- x\n\n## Real\n");
  assert.equal(added("# C\n```\n## Fake\n").text, "# C\n```\n## Fake\n\n## T\n\n- x\n");
});

test("a file with no ## line gets the entry at its end, and an empty file gets it alone", () => {
  assert.equal(added("# C\n").text, "# C\n\n## T\n\n- x\n");
  assert.equal(added("# C").text, "# C\n\n## T\n\n- x\n");
  assert.equal(added("").text, "## T\n\n- x\n");
});

test("a heading matches on the whole trimmed line with the carriage return stripped, and never inside a fence", () => {
  assert.equal(added("# C\r\n\r\n## T \r\n\r\n- a\r\n", ["- b"]).action, "appended");
  assert.equal(added("# C\n\n## T extra\n\n- a\n").action, "added");
  assert.equal(added("# C\n\n## Tx\n").action, "added");
  assert.equal(added("```\n## T\n```\n## Old\n").action, "added");
});

test("a title with regular-expression characters, $& or $1 is written and matched literally", () => {
  const title = "Rewrite (v1.0) [x] $& $1 a+b";
  const r = place("# C\n\n## Old\n", title, ["- cost $& $1 (a+b)"]);
  assert.equal(r.text, "# C\n\n## Rewrite (v1.0) [x] $& $1 a+b\n\n- cost $& $1 (a+b)\n\n## Old\n");
  assert.equal(place(r.text, title, ["- cost $& $1 (a+b)"]).action, "unchanged");
  assert.equal(place(r.text, "Rewrite (v1.0) [x] $& $1 a+b2", ["- q"]).action, "added");
});

test("the line ending and a BOM of the file are kept", () => {
  const bom = "ï»¿";
  const crlf = added(`${bom}# C\r\n\r\n## Old\r\n`, ["- a", "- b"]);
  assert.ok(crlf.text.startsWith(`${bom}# C\r\n`));
  assert.equal(crlf.text, `${bom}# C\r\n\r\n## T\r\n\r\n- a\r\n- b\r\n\r\n## Old\r\n`);
  assert.ok(!/(?<!\r)\n/.test(crlf.text));
  const lf = added("# C\n\n## Old\n", ["- a"]);
  assert.ok(!lf.text.includes("\r"));
  assert.equal(added(crlf.text, ["- a", "- b"]).action, "unchanged");
});

test("bytes of a multi-byte character are not trimmed as white space", () => {
  // In latin1 the byte A0 ends the UTF-8 form of a with grave; it is no blank.
  const heading = "## TÃ ";
  const r = place(`# C\n\n${heading}\n\n- a\n`, "TÃ ", ["- b"]);
  assert.equal(r.action, "appended");
});

// ---- the script

function world({ change = true } = {}) {
  const repo = newRepo();
  const root = repo.root;
  fs.mkdirSync(path.join(root, ".milestone-config"));
  fs.writeFileSync(path.join(root, ".milestone-config", "driver.json"), JSON.stringify({ integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"] }));
  repo.git(["switch", "-c", RUN]);
  if (change) {
    fs.writeFileSync(path.join(root, "f.txt"), "x\n");
    repo.git(["add", "f.txt"]);
    repo.git(["commit", "-m", "change"]);
  }
  const entry = path.join(root, "entry.md");
  fs.writeFileSync(entry, "- Added x\n- Fixed y\n");
  return { repo, root, entry, log: path.join(root, "CHANGELOG.md") };
}

function recorder(hook) {
  const calls = [];
  const spawn = (command, args, opts) => {
    calls.push({ command, args });
    return (hook && hook(command, args)) || spawnSync(command, args, opts);
  };
  return { spawn, calls };
}

function call(w, over = {}, options = {}) {
  const flags = { repo: w.root, run: RUN, title: TITLE, "entry-file": w.entry, ...over };
  const argv = [];
  for (const [k, v] of Object.entries(flags)) if (v !== undefined) argv.push(`--${k}`, v);
  const r = execute(argv, options);
  assert.equal(r.stderr, "");
  assert.equal(r.stdout.split("\n").filter(Boolean).length, 1, r.stdout);
  return { status: r.status, line: JSON.parse(r.stdout) };
}

test("with no CHANGELOG.md it prints one line, writes nothing and exits 0", () => {
  const w = world();
  const r = execute(["--repo", w.root, "--run", RUN, "--title", TITLE, "--entry-file", w.entry]);
  assert.deepEqual(r, { status: 0, stdout: '{"ok":true,"action":"skipped","note":"no CHANGELOG.md"}\n', stderr: "" });
  assert.equal(fs.existsSync(w.log), false);
});

test("a range that holds no change writes nothing and returns skipped", () => {
  const w = world({ change: false });
  fs.writeFileSync(w.log, "# C\n\n## Old\n");
  const r = call(w);
  assert.deepEqual(r, { status: 0, line: { ok: true, action: "skipped" } });
  assert.equal(fs.readFileSync(w.log, "utf8"), "# C\n\n## Old\n");
});

test("a range that holds a change adds the entry, and a rerun leaves the file byte for byte the same with no temp file left", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n\n## Old\n\n- a\n");
  const rec = recorder();
  assert.deepEqual(call(w, {}, { spawn: rec.spawn }), { status: 0, line: { ok: true, action: "added" } });
  const once = fs.readFileSync(w.log);
  assert.equal(once.toString(), `# C\n\n## ${TITLE}\n\n- Added x\n- Fixed y\n\n## Old\n\n- a\n`);
  assert.deepEqual(call(w), { status: 0, line: { ok: true, action: "unchanged" } });
  assert.ok(once.equals(fs.readFileSync(w.log)));
  fs.writeFileSync(w.entry, "- Added x\n- New z\n");
  assert.deepEqual(call(w), { status: 0, line: { ok: true, action: "appended" } });
  assert.match(fs.readFileSync(w.log, "utf8"), /- Fixed y\n- New z\n\n## Old/);
  assert.deepEqual(fs.readdirSync(w.root).filter((n) => n.endsWith(".tmp")), []);
  // git is started for the range only, with the flags that a person's settings cannot change.
  const diff = rec.calls.filter((c) => c.args[0] === "diff");
  assert.equal(diff.length, 1);
  assert.deepEqual(diff[0].args, ["diff", "--quiet", "--no-ext-diff", "--ignore-submodules=none", `refs/remotes/origin/main...refs/heads/${RUN}`, "--"]);
  for (const c of rec.calls) assert.ok(c.command === "git" && ["rev-parse", "diff"].includes(c.args[0]), c.args.join(" "));
});

test("a diff exit other than 0 or 1, or a ref that cannot be read, is a stop", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n");
  const odd = recorder((command, args) => (args[0] === "diff" ? { status: 2, stdout: "", stderr: "fatal: odd\n" } : null));
  const r = call(w, {}, { spawn: odd.spawn });
  assert.equal(r.status, 1);
  assert.deepEqual(Object.keys(r.line), ["stop"]);
  assert.match(r.line.stop, /git diff/);
  const missing = call(w, { run: "milestone-9-missing" });
  assert.equal(missing.status, 1);
  assert.match(missing.line.stop, /milestone-9-missing/);
  assert.equal(fs.readFileSync(w.log, "utf8"), "# C\n");
});

test("a CHANGELOG.md that is a link or no regular file is a stop", POSIX, () => {
  const w = world();
  const real = path.join(w.root, "real.md");
  fs.writeFileSync(real, "# C\n");
  fs.symlinkSync(real, w.log);
  const r = call(w);
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /CHANGELOG\.md/);
  assert.equal(fs.readFileSync(real, "utf8"), "# C\n");
  fs.rmSync(w.log);
  fs.mkdirSync(w.log);
  assert.equal(call(w).status, 1);
});

test("a write that fails is a stop and leaves the file as it was", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n");
  fs.mkdirSync(`${w.log}.${process.pid}.tmp`);
  const r = call(w);
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /CHANGELOG\.md/);
  assert.equal(fs.readFileSync(w.log, "utf8"), "# C\n");
});

test("a missing flag, an unknown flag, an unreadable or blank entry file and a title with a line break are an error with exit 2", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n");
  const bad = [];
  for (const flag of ["run", "title", "entry-file"]) bad.push(call(w, { [flag]: undefined }));
  bad.push(call(w, { bogus: "1" }));
  bad.push(call(w, { "entry-file": path.join(w.root, "none.md") }));
  fs.writeFileSync(w.entry, "\n  \n");
  bad.push(call(w));
  fs.writeFileSync(w.entry, "- ok\n");
  bad.push(call(w, { title: "two\nlines" }));
  bad.push(call(w, { title: "  " }));
  fs.writeFileSync(w.entry, "- ok\n## heading\n");
  bad.push(call(w));
  fs.writeFileSync(w.entry, "- ok\n```\n");
  bad.push(call(w));
  for (const r of bad) {
    assert.equal(r.status, 2, JSON.stringify(r));
    assert.deepEqual(Object.keys(r.line), ["error"]);
    assert.ok(!/[\r\n]/.test(r.line.error));
  }
  assert.equal(fs.readFileSync(w.log, "utf8"), "# C\n");
});

test("an entry file that is a link is an error", POSIX, () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n");
  const real = path.join(w.root, "real-entry.md");
  fs.writeFileSync(real, "- x\n");
  fs.rmSync(w.entry);
  fs.symlinkSync(real, w.entry);
  assert.equal(call(w).status, 2);
});

test("a script run in its own process prints the same line", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n");
  const r = spawnSync(process.execPath, [CHANGELOG, "--repo", w.root, "--run", RUN, "--title", TITLE, "--entry-file", w.entry], { encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{"ok":true,"action":"added"}\n');
});

// ---- the heading names the title of version.json

const { runFolderOf } = require("../scripts/engine/state.js");
const { renameHeading, retitleHeading } = require(CHANGELOG);

function record(w, value) {
  const folder = runFolderOf(w.root, RUN);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "version.json"), typeof value === "string" ? value : JSON.stringify(value));
}

test("the heading is the title of version.json, and a rerun or a later title that equals it adds no second heading or entry", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n\n## Old\n\n- a\n");
  record(w, { to: "1.5.0", title: "Sample v1.5.0", files: ["a.json"] });
  assert.deepEqual(call(w, { title: "Sample v1.4.0" }), { status: 0, line: { ok: true, action: "added" } });
  const once = fs.readFileSync(w.log, "utf8");
  assert.equal(once, "# C\n\n## Sample v1.5.0\n\n- Added x\n- Fixed y\n\n## Old\n\n- a\n");
  assert.deepEqual(call(w, { title: "Sample v1.4.0" }), { status: 0, line: { ok: true, action: "unchanged" } });
  assert.deepEqual(call(w, { title: "Sample v1.5.0" }), { status: 0, line: { ok: true, action: "unchanged" } });
  assert.equal(fs.readFileSync(w.log, "utf8"), once);
});

test("a version.json with no title, a blank title, a title of two lines or no JSON leaves the heading to --title", () => {
  const values = [{ to: "1.5.0", files: [] }, { to: "1.5.0", title: "  ", files: [] }, { to: "1.5.0", title: "a\nb", files: [] }, { to: "1.5.0", title: 5, files: [] }, "{nope", "[]"];
  for (const value of values) {
    const w = world();
    fs.writeFileSync(w.log, "# C\n");
    record(w, value);
    assert.deepEqual(call(w), { status: 0, line: { ok: true, action: "added" } });
    assert.equal(fs.readFileSync(w.log, "utf8"), `# C\n\n## ${TITLE}\n\n- Added x\n- Fixed y\n`, JSON.stringify(value));
  }
});

test("the heading that ready renamed holds the entry, so the changelog commit after it adds no second heading", () => {
  const w = world();
  fs.writeFileSync(w.log, "# C\n\n## Sample v1.4.0\n\n- Added x\n- Fixed y\n\n## Old\n");
  record(w, { to: "1.5.0", title: "Sample v1.5.0", files: [] });
  assert.equal(renameHeading(w.root, "Sample v1.4.0", "Sample v1.5.0"), true);
  assert.equal(fs.readFileSync(w.log, "utf8"), "# C\n\n## Sample v1.5.0\n\n- Added x\n- Fixed y\n\n## Old\n");
  assert.deepEqual(call(w, { title: "Sample v1.4.0" }), { status: 0, line: { ok: true, action: "unchanged" } });
  assert.equal(renameHeading(w.root, "Sample v1.4.0", "Sample v1.5.0"), false);
});

test("retitleHeading renames the first heading outside a fence and keeps the line end, a BOM and every other byte", () => {
  const text = "# C\n\n```\n## A\n```\n\n## A\n\n- a\n\n## A\n";
  assert.deepEqual(retitleHeading(text, "A", "B"), { changed: true, text: "# C\n\n```\n## A\n```\n\n## B\n\n- a\n\n## A\n" });
  assert.deepEqual(retitleHeading("\u00ef\u00bb\u00bf# C\r\n## A \r\n", "A", "B"), { changed: true, text: "\u00ef\u00bb\u00bf# C\r\n## B\r\n" });
  assert.deepEqual(retitleHeading("# C\n\n## Other\n", "A", "B"), { changed: false, text: "# C\n\n## Other\n" });
  assert.deepEqual(retitleHeading("```\n## A\n", "A", "B"), { changed: false, text: "```\n## A\n" });
  assert.equal(retitleHeading("# C\n\n## A extra\n## AA\n", "A", "B").changed, false);
});

test("renameHeading leaves a missing CHANGELOG.md and a file without the line as they are, and a link is a stop", POSIX, () => {
  const w = world();
  assert.equal(renameHeading(w.root, "A", "B"), false);
  assert.equal(fs.existsSync(w.log), false);
  fs.writeFileSync(w.log, "# C\n\n## Other\n");
  assert.equal(renameHeading(w.root, "A", "B"), false);
  assert.equal(fs.readFileSync(w.log, "utf8"), "# C\n\n## Other\n");
  const real = path.join(w.root, "real.md");
  fs.writeFileSync(real, "## A\n");
  fs.renameSync(w.log, path.join(w.root, "moved.md"));
  fs.symlinkSync(real, w.log);
  assert.throws(() => renameHeading(w.root, "A", "B"));
  assert.equal(fs.readFileSync(real, "utf8"), "## A\n");
});
