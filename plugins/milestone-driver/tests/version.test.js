"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool } = require("../../../tests/helpers/repo.js");
const { readRows } = require("./rows.js");

// In-process calls start git from this process, so it holds no GIT_ variable of the session that runs the tests and reads no global config.
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const VERSION = path.resolve(__dirname, "..", "scripts", "version.js");
const CHANGELOG = path.resolve(__dirname, "..", "scripts", "changelog.js");
const CASES = path.join(__dirname, "data", "version-title.cases.tsv");
const { execute } = require(VERSION);
const POSIX = { skip: process.platform === "win32" && "needs a link" };
const RUN = "milestone-6-version";
const TITLE = "Sample v0.3.0";
const newRepo = repoPool();

// Mixed line ends, odd spacing, a nested "version" and a string that holds `"version": "<v>"` make a wrong byte or a wrong key show.
const manifestText = (version) =>
  '{\r\n\t"name": "sample-plugin",\r\n  "metadata": {"version": "9.9.9"},\r\n  "description": "caf\u00e9 \\"version\\": \\"' +
  version +
  '\\"",\n  "version" :  "' +
  version +
  '" ,\n  "keywords": ["a", "b"]\n}\n';

function world({ change = true, versioning, manifest = manifestText("0.2.0"), driver = true } = {}) {
  const repo = newRepo();
  const root = repo.root;
  const w = { repo, root, manifest: path.join(root, ".claude-plugin", "plugin.json"), driver: path.join(root, ".milestone-config", "driver.json") };
  fs.mkdirSync(path.join(root, ".milestone-config"));
  w.profile = (over = {}) => {
    const base = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"], ...over };
    fs.writeFileSync(w.driver, JSON.stringify(base));
  };
  if (driver) w.profile(versioning === undefined ? {} : { versioning });
  repo.git(["switch", "-c", RUN]);
  if (change) {
    fs.writeFileSync(path.join(root, "f.txt"), "x\n");
    repo.git(["add", "f.txt"]);
    repo.git(["commit", "-m", "change"]);
  }
  if (manifest !== null) {
    fs.mkdirSync(path.dirname(w.manifest));
    fs.writeFileSync(w.manifest, manifest);
  }
  return w;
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
  const flags = { repo: w.root, run: RUN, title: TITLE, ...over };
  const argv = [];
  for (const [k, v] of Object.entries(flags)) if (v !== undefined) argv.push(`--${k}`, v);
  const r = execute(argv, options);
  assert.equal(r.stderr, "");
  assert.equal(r.stdout.split("\n").filter(Boolean).length, 1, r.stdout);
  return { status: r.status, line: JSON.parse(r.stdout) };
}

const skipped = (note) => ({ status: 0, line: note === undefined ? { ok: true, action: "skipped" } : { ok: true, action: "skipped", note } });
const bytes = (w) => fs.readFileSync(w.manifest);

test("a set rewrites the value of version and no other byte, and a second call prints unchanged and writes nothing", () => {
  const w = world();
  const before = bytes(w);
  const r = execute(["--repo", w.root, "--run", RUN, "--title", TITLE]);
  assert.deepEqual(r, { status: 0, stdout: '{"ok":true,"action":"set","from":"0.2.0","to":"0.3.0"}\n', stderr: "" });
  assert.equal(bytes(w).toString("utf8"), manifestText("0.2.0").replace('"version" :  "0.2.0" ,', '"version" :  "0.3.0" ,'));
  // The nested version and the text of the description hold the old value still.
  assert.match(bytes(w).toString("utf8"), /"metadata": \{"version": "9\.9\.9"\}/);
  assert.match(bytes(w).toString("utf8"), /\\"version\\": \\"0\.2\.0\\"/);
  const once = bytes(w);
  assert.notDeepEqual(once, before);
  assert.deepEqual(execute(["--repo", w.root, "--run", RUN, "--title", TITLE]), { status: 0, stdout: '{"ok":true,"action":"unchanged","version":"0.3.0"}\n', stderr: "" });
  assert.ok(once.equals(bytes(w)));
  assert.deepEqual(fs.readdirSync(path.dirname(w.manifest)), ["plugin.json"]);
  assert.equal(w.repo.git(["status", "--porcelain"]).trim().split("\n").filter((l) => !l.startsWith("??")).length, 0);
});

test("a BOM, an escaped key and a repeated key are handled: the last version of the top level is the one that is read and rewritten", () => {
  const bom = Buffer.from("\ufeff", "utf8");
  const w = world({ manifest: null });
  fs.mkdirSync(path.dirname(w.manifest));
  fs.writeFileSync(w.manifest, Buffer.concat([bom, Buffer.from('{"name":"sample-plugin","version":"0.1.0","vers\\u0069on":"0.2.0"}')]));
  assert.deepEqual(call(w), { status: 0, line: { ok: true, action: "set", from: "0.2.0", to: "0.3.0" } });
  assert.ok(bytes(w).equals(Buffer.concat([bom, Buffer.from('{"name":"sample-plugin","version":"0.1.0","vers\\u0069on":"0.3.0"}')])));
});

// ---- the title cases

test("the cases file holds the 29 titles", () => {
  assert.equal(readRows(CASES).length, 29);
  assert.ok(fs.readFileSync(CASES, "utf8").startsWith("# name\ttitle\texpected"));
});

for (const [name, title, expected] of readRows(CASES)) {
  test(`title case ${name}: ${JSON.stringify(title)} gives ${expected}`, () => {
    const w = world({ manifest: manifestText("0.0.1") });
    const first = call(w, { title });
    if (expected === "none") {
      assert.deepEqual(first, skipped());
      assert.ok(bytes(w).equals(Buffer.from(manifestText("0.0.1"))));
      // Only a profile that asks for versions hears about a title with none.
      w.profile({ versioning: true });
      assert.deepEqual(call(w, { title }), skipped("no version in the title"));
    } else if (expected.startsWith("ambiguous:")) {
      const [a, b] = expected.slice("ambiguous:".length).split(",");
      assert.deepEqual(first, skipped(`two versions in the title: ${a}, ${b}`));
      assert.ok(bytes(w).equals(Buffer.from(manifestText("0.0.1"))));
    } else {
      assert.deepEqual(first, { status: 0, line: { ok: true, action: "set", from: "0.0.1", to: expected } });
      assert.equal(bytes(w).toString("utf8"), manifestText("0.0.1").replace('"version" :  "0.0.1" ,', `"version" :  "${expected}" ,`));
      assert.deepEqual(call(w, { title }), { status: 0, line: { ok: true, action: "unchanged", version: expected } });
    }
  });
}

test("the title is trimmed, so a bare version at its start or end counts through the blanks around it", () => {
  const w = world({ manifest: manifestText("0.0.1") });
  assert.equal(call(w, { title: "  Release 1.2.3\t" }).line.to, "1.2.3");
});

// ---- skipped

test("versioning false, no manifest and a range with no change print skipped and change nothing", () => {
  const off = world({ versioning: false });
  assert.deepEqual(call(off), skipped());
  assert.ok(bytes(off).equals(Buffer.from(manifestText("0.2.0"))));

  const none = world({ manifest: null });
  assert.deepEqual(call(none), skipped());
  assert.equal(fs.existsSync(path.join(none.root, ".claude-plugin")), false);
  none.profile({ versioning: true });
  assert.deepEqual(call(none), skipped("no .claude-plugin/plugin.json"));
  none.profile({ versioning: false });
  assert.deepEqual(call(none), skipped());

  const empty = world({ change: false });
  assert.deepEqual(call(empty), skipped());
  assert.ok(bytes(empty).equals(Buffer.from(manifestText("0.2.0"))));
  empty.profile({ versioning: true });
  assert.deepEqual(call(empty, { title: "no version here" }), skipped());
});

test("an empty range is the one changelog.js calls empty: both read the same diff", () => {
  assert.equal(typeof require(CHANGELOG).rangeHoldsChange, "function");
  assert.match(fs.readFileSync(VERSION, "utf8"), /require\("\.\/changelog\.js"\)/);
  const w = world();
  const rec = recorder();
  call(w, {}, { spawn: rec.spawn });
  const diff = rec.calls.filter((c) => c.args[0] === "diff");
  assert.equal(diff.length, 1);
  assert.deepEqual(diff[0].args, ["diff", "--quiet", "--no-ext-diff", "--ignore-submodules=none", `refs/remotes/origin/main...refs/heads/${RUN}`, "--"]);
  for (const c of rec.calls) assert.ok(c.command === "git" && ["rev-parse", "diff"].includes(c.args[0]), c.args.join(" "));
});

test("a manifest with no version string prints skipped with its note, whatever the profile says", () => {
  for (const text of ['{"name":"sample-plugin"}\n', '{"name":"sample-plugin","version":3}\n', '{"name":"sample-plugin","metadata":{"version":"1.0.0"}}\n', '{"version":"1.0.0","version":null}\n']) {
    const w = world({ manifest: text });
    assert.deepEqual(call(w), skipped(".claude-plugin/plugin.json has no version"), text);
    assert.equal(bytes(w).toString("utf8"), text);
  }
});

test("a target below the current version is skipped, because a version never goes back, and every other pair of different strings is a set", () => {
  const rows = [
    ["1.3.0", "1.2.0", "skipped"],
    ["1.3.0", "1.3.0-rc.1", "skipped"],
    ["1.3.0-rc.1", "1.3.0", "set"],
    ["1.9.0", "1.10.0", "set"],
    ["1.10.0", "1.9.0", "skipped"],
    ["1.3.0", "1.3.0.1", "set"],
    ["1.3.0.1", "1.3.0", "skipped"],
    ["1.3", "1.3.0", "set"],
    ["1.3.0", "1.3.0+b2", "set"],
    ["1.3.0+b1", "1.3.0+b2", "set"],
    ["1.3.0-rc.1", "1.3.0-rc.2", "set"],
    ["1.3.0-rc.2", "1.3.0-rc.1", "set"],
    ["latest", "1.3.0", "set"],
  ];
  for (const [from, to, action] of rows) {
    const w = world({ manifest: manifestText(from) });
    const r = call(w, { title: `Sample v${to}` });
    if (action === "skipped") {
      assert.deepEqual(r, skipped(`${to} is below ${from}`), `${from} -> ${to}`);
      assert.ok(bytes(w).equals(Buffer.from(manifestText(from))));
    } else {
      assert.deepEqual(r, { status: 0, line: { ok: true, action: "set", from, to } }, `${from} -> ${to}`);
    }
  }
});

// ---- errors

test("a missing flag, an unknown flag, a name that is no run branch and a title that is blank or has a line break are an error with exit 2", () => {
  const w = world();
  const bad = [];
  for (const flag of ["repo", "run", "title"]) bad.push(call(w, { [flag]: undefined }));
  bad.push(call(w, { bogus: "1" }));
  bad.push(call(w, { run: "main" }));
  bad.push(call(w, { title: "two\nlines" }));
  bad.push(call(w, { title: "  " }));
  bad.push(call(w, { repo: path.join(w.root, "nowhere") }));
  for (const r of bad) {
    assert.equal(r.status, 2, JSON.stringify(r));
    assert.deepEqual(Object.keys(r.line), ["error"]);
    assert.ok(!/[\r\n]/.test(r.line.error));
  }
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
});

test("a ref that cannot be read and a manifest that is no JSON object are a stop with exit 1", () => {
  const w = world();
  const missing = call(w, { run: "milestone-9-missing" });
  assert.equal(missing.status, 1);
  assert.deepEqual(Object.keys(missing.line), ["stop"]);
  assert.match(missing.line.stop, /milestone-9-missing/);

  const odd = recorder((command, args) => (args[0] === "diff" ? { status: 2, stdout: "", stderr: "fatal: odd\n" } : null));
  const r = call(w, {}, { spawn: odd.spawn });
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /git diff/);

  for (const text of ["[]\n", '"1.0.0"\n', "null\n", "{not json", ""]) {
    fs.writeFileSync(w.manifest, text);
    const bad = call(w);
    assert.equal(bad.status, 1, text);
    assert.deepEqual(Object.keys(bad.line), ["stop"]);
    assert.match(bad.line.stop, /plugin\.json/);
    assert.equal(fs.readFileSync(w.manifest, "utf8"), text);
  }
});

test("a manifest that is a link or no regular file is a stop", POSIX, () => {
  const w = world({ manifest: null });
  const real = path.join(w.root, "real.json");
  fs.writeFileSync(real, manifestText("0.2.0"));
  fs.mkdirSync(path.dirname(w.manifest));
  fs.symlinkSync(real, w.manifest);
  const r = call(w);
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /plugin\.json/);
  assert.equal(fs.readFileSync(real, "utf8"), manifestText("0.2.0"));
  fs.rmSync(w.manifest);
  fs.mkdirSync(w.manifest);
  assert.equal(call(w).status, 1);
});

const FOLDER_STOP = { stop: ".claude-plugin is not a folder or is a link" };

test("a .claude-plugin that is a link is a stop and the file it points at is not written", POSIX, () => {
  const w = world({ manifest: null });
  const target = path.join(w.root, "elsewhere");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "plugin.json"), manifestText("0.2.0"));
  fs.symlinkSync(target, path.dirname(w.manifest));
  assert.deepEqual(call(w), { status: 1, line: FOLDER_STOP });
  assert.equal(fs.readFileSync(path.join(target, "plugin.json"), "utf8"), manifestText("0.2.0"));
  assert.deepEqual(fs.readdirSync(target), ["plugin.json"]);
  w.profile({ versioning: true });
  assert.deepEqual(call(w), { status: 1, line: FOLDER_STOP });
  fs.rmSync(path.dirname(w.manifest));
  fs.symlinkSync(path.join(w.root, "nowhere"), path.dirname(w.manifest));
  assert.deepEqual(call(w), { status: 1, line: FOLDER_STOP });
  w.profile({ versioning: false });
  assert.deepEqual(call(w), skipped());
});

test("a .claude-plugin that is a regular file is a stop", POSIX, () => {
  const w = world({ manifest: null });
  fs.writeFileSync(path.dirname(w.manifest), manifestText("0.2.0"));
  assert.deepEqual(call(w), { status: 1, line: FOLDER_STOP });
  assert.equal(fs.readFileSync(path.dirname(w.manifest), "utf8"), manifestText("0.2.0"));
});

test("a write that fails is a stop and leaves the file as it was", () => {
  const w = world();
  fs.mkdirSync(`${w.manifest}.${process.pid}.tmp`);
  const r = call(w);
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /plugin\.json/);
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
});

test("a profile error prints one line on stderr, nothing on stdout, and exits 3", () => {
  const missing = world({ driver: false });
  const a = execute(["--repo", missing.root, "--run", RUN, "--title", TITLE]);
  assert.equal(a.status, 3);
  assert.equal(a.stdout, "");
  assert.match(a.stderr, /^No \.milestone-config\/driver\.json[^\n]*\n$/);

  const w = world();
  w.profile({ versioning: "yes" });
  assert.deepEqual(execute(["--repo", w.root, "--run", RUN, "--title", TITLE]), { status: 3, stdout: "", stderr: "driver.json: versioning must be a boolean\n" });
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
});

test("a script run in its own process prints the same line", () => {
  const w = world();
  const r = spawnSync(process.execPath, [VERSION, "--repo", w.root, "--run", RUN, "--title", TITLE], { encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{"ok":true,"action":"set","from":"0.2.0","to":"0.3.0"}\n');
  const bad = spawnSync(process.execPath, [VERSION, "--repo", w.root], { encoding: "utf8", env: process.env });
  assert.equal(bad.status, 2);
  assert.match(bad.stdout, /^\{"error":/);
});
