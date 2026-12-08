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
const { execute, readTargets } = require(VERSION);
const { readConfig } = require("../scripts/read-config.js");
const { StopError } = require("../scripts/shared/cli.js");
const { runFolderOf } = require("../scripts/engine/state.js");
const POSIX = { skip: process.platform === "win32" && "needs a link" };
const RUN = "milestone-6-version";
const TITLE = "Sample v0.3.0";
const APP_TITLE = "SampleApp v1.3.0";
const MANIFEST = ".claude-plugin/plugin.json";
const NO_FILES = "no version files: set versionFiles in driver.json";
const newRepo = repoPool();

// Mixed line ends, odd spacing, a nested "version" and a string that holds `"version": "<v>"` make a wrong byte or a wrong key show.
const manifestText = (version) =>
  '{\r\n\t"name": "sample-plugin",\r\n  "metadata": {"version": "9.9.9"},\r\n  "description": "caf\u00e9 \\"version\\": \\"' +
  version +
  '\\"",\n  "version" :  "' +
  version +
  '" ,\n  "keywords": ["a", "b"]\n}\n';

function world({ change = true, versioning, versionFiles, manifest = manifestText("0.2.0"), driver = true, runFolder = true } = {}) {
  const repo = newRepo();
  const root = repo.root;
  const folder = runFolderOf(root, RUN);
  const w = { repo, root, folder, record: path.join(folder, "version.json"), manifest: path.join(root, ".claude-plugin", "plugin.json"), driver: path.join(root, ".milestone-config", "driver.json"), keys: {} };
  fs.mkdirSync(path.join(root, ".milestone-config"));
  if (runFolder) fs.mkdirSync(folder, { recursive: true });
  // Each call adds to the keys the earlier calls set, so a test changes one key and keeps the rest.
  w.profile = (over = {}) => {
    w.keys = { ...w.keys, ...over };
    const base = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"], ...w.keys };
    fs.writeFileSync(w.driver, JSON.stringify(base));
  };
  if (driver) w.profile({ ...(versioning === undefined ? {} : { versioning }), ...(versionFiles === undefined ? {} : { versionFiles }) });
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
const setLine = (to, files) => ({ status: 0, line: { ok: true, action: "set", to, files } });
const stopLine = (stop) => ({ status: 1, line: { stop } });

function put(w, rel, data) {
  const file = path.join(w.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}
const read = (w, rel) => fs.readFileSync(path.join(w.root, rel));
const recordText = (w) => (fs.existsSync(w.record) ? fs.readFileSync(w.record, "utf8") : null);
const recordOf = (to, files) => `${JSON.stringify({ to, files }, null, 2)}\n`;
const stale = (w) => fs.writeFileSync(w.record, "stale\n");

test("a set rewrites the value of version and no other byte, and a second call prints unchanged and writes nothing", () => {
  const w = world();
  const before = bytes(w);
  const r = execute(["--repo", w.root, "--run", RUN, "--title", TITLE]);
  assert.deepEqual(r, { status: 0, stdout: `{"ok":true,"action":"set","to":"0.3.0","files":["${MANIFEST}"]}\n`, stderr: "" });
  assert.equal(recordText(w), recordOf("0.3.0", [MANIFEST]));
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
  assert.deepEqual(call(w), setLine("0.3.0", [MANIFEST]));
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
      assert.deepEqual(first, setLine(expected, [MANIFEST]));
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

test("versioning false, no targets and a range with no change print skipped and change nothing", () => {
  const off = world({ versioning: false });
  assert.deepEqual(call(off), skipped());
  assert.ok(bytes(off).equals(Buffer.from(manifestText("0.2.0"))));

  const none = world({ manifest: null });
  assert.deepEqual(call(none), skipped());
  assert.equal(fs.existsSync(path.join(none.root, ".claude-plugin")), false);
  none.profile({ versioning: true });
  assert.deepEqual(call(none), skipped(NO_FILES));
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

test("a manifest with no version string is a stop, whatever the profile says", () => {
  for (const text of ['{"name":"sample-plugin"}\n', '{"name":"sample-plugin","version":3}\n', '{"name":"sample-plugin","metadata":{"version":"1.0.0"}}\n', '{"version":"1.0.0","version":null}\n']) {
    const w = world({ manifest: text });
    assert.deepEqual(call(w), stopLine(`${MANIFEST}: /version holds no string`), text);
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
    ["latest", "1.3.0", "stop"],
  ];
  for (const [from, to, action] of rows) {
    const w = world({ manifest: manifestText(from) });
    const r = call(w, { title: `Sample v${to}` });
    if (action === "skipped") {
      assert.deepEqual(r, skipped(`${to} is below ${from} in ${MANIFEST}`), `${from} -> ${to}`);
      assert.ok(bytes(w).equals(Buffer.from(manifestText(from))));
    } else if (action === "stop") {
      assert.deepEqual(r, stopLine(`${MANIFEST}: "${from}" is not a version`), `${from} -> ${to}`);
      assert.ok(bytes(w).equals(Buffer.from(manifestText(from))));
    } else {
      assert.deepEqual(r, setLine(to, [MANIFEST]), `${from} -> ${to}`);
    }
  }
});

// ---- errors

test("a missing flag, an unknown flag, a name that is no run branch and a title that is blank or has a line break are an error with exit 2", () => {
  const w = world();
  stale(w);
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
  assert.equal(recordText(w), "stale\n");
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

const FOLDER_STOP = { stop: `${MANIFEST}: its folder is a link or no folder` };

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
  stale(w);
  assert.deepEqual(call(w), stopLine(`${MANIFEST}: cannot be written`));
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
  assert.equal(recordText(w), null);
});

test("a profile error prints one line on stderr, nothing on stdout, and exits 3", () => {
  const missing = world({ driver: false });
  const a = execute(["--repo", missing.root, "--run", RUN, "--title", TITLE]);
  assert.equal(a.status, 3);
  assert.equal(a.stdout, "");
  assert.match(a.stderr, /^No \.milestone-config\/driver\.json[^\n]*\n$/);

  const w = world();
  stale(w);
  w.profile({ versioning: "yes" });
  assert.deepEqual(execute(["--repo", w.root, "--run", RUN, "--title", TITLE]), { status: 3, stdout: "", stderr: "driver.json: versioning must be a boolean\n" });
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
  assert.equal(recordText(w), "stale\n");
});

test("a script run in its own process prints the same line", () => {
  const w = world();
  const r = spawnSync(process.execPath, [VERSION, "--repo", w.root, "--run", RUN, "--title", TITLE], { encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `{"ok":true,"action":"set","to":"0.3.0","files":["${MANIFEST}"]}\n`);
  const bad = spawnSync(process.execPath, [VERSION, "--repo", w.root], { encoding: "utf8", env: process.env });
  assert.equal(bad.status, 2);
  assert.match(bad.stdout, /^\{"error":/);
});

// ---- versionFiles

const PACKAGE = (v) => `{\r\n\t"name": "sample-app",\r\n\t"version": "${v}",\r\n\t"scripts": {"version": "x"}\r\n}\r\n`;
const LOCK = (v) => `{\n  "name": "sample-app",\n  "version": "${v}",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "name": "sample-app",\n      "version": "${v}"\n    },\n    "node_modules/left-pad": {\n      "version": "1.1.0"\n    }\n  }\n}\n`;
const NPM = { "package.json": { json: ["/version"] }, "package-lock.json": { json: ["/version", "/packages//version"] } };

test("a set writes both files of a package.json and package-lock.json pair and the pointer into the empty key", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.2.0"));
  put(w, "package-lock.json", LOCK("1.2.0"));
  const r = execute(["--repo", w.root, "--run", RUN, "--title", APP_TITLE]);
  assert.deepEqual(r, { status: 0, stdout: '{"ok":true,"action":"set","to":"1.3.0","files":["package.json","package-lock.json"]}\n', stderr: "" });
  assert.equal(read(w, "package.json").toString(), PACKAGE("1.3.0"));
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.3.0"));
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json", "package-lock.json"]));
});

test("only a target whose value differs is written, and version.json still lists every target", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.3.0"));
  put(w, "package-lock.json", LOCK("1.2.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), setLine("1.3.0", ["package-lock.json"]));
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.3.0"));
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json", "package-lock.json"]));
});

test("a csproj and a Platforms/iOS/Info.plist are set with a pattern each and only the captured bytes change", () => {
  // A BOM, tabs, CRLF and a non-ASCII letter must come back as they were; the AssemblyVersion element is another value.
  const csproj = (v) => `﻿<Project Sdk="Microsoft.NET.Sdk">\r\n\t<PropertyGroup>\r\n\t\t<Version>${v}</Version>\r\n\t\t<Title>Café</Title>\r\n\t\t<AssemblyVersion>1.0.0</AssemblyVersion>\r\n\t</PropertyGroup>\r\n</Project>\r\n`;
  const plist = (v) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>${v}</string>\n\t<key>CFBundleVersion</key>\n\t<string>7</string>\n</dict>\n</plist>\n`;
  const w = world({
    manifest: null,
    versionFiles: {
      "SampleApp.csproj": { pattern: "<Version>([^<]*)</Version>" },
      "Platforms/iOS/Info.plist": { pattern: "<key>CFBundleShortVersionString</key>\\s*<string>([^<$]*)</string>" },
    },
  });
  put(w, "SampleApp.csproj", csproj("1.2.0"));
  put(w, "Platforms/iOS/Info.plist", plist("1.2.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), setLine("1.3.0", ["SampleApp.csproj", "Platforms/iOS/Info.plist"]));
  assert.ok(read(w, "SampleApp.csproj").equals(Buffer.from(csproj("1.3.0"))));
  assert.ok(read(w, "Platforms/iOS/Info.plist").equals(Buffer.from(plist("1.3.0"))));
});

test("a project.pbxproj with three MARKETING_VERSION matches sets every one that differs", () => {
  const pbx = (a, b, c) => `// !$*UTF8*$!\n{\n\tbuildSettings = {\n\t\tCURRENT_PROJECT_VERSION = 5;\n\t\tMARKETING_VERSION = ${a};\n\t};\n\tbuildSettings = {\n\t\tMARKETING_VERSION = ${b};\n\t\tPRODUCT_NAME = "SampleApp";\n\t};\n\tbuildSettings = {\n\t\tMARKETING_VERSION = ${c};\n\t};\n}\n`;
  const file = "SampleApp.xcodeproj/project.pbxproj";
  const w = world({ manifest: null, versionFiles: { [file]: { pattern: "MARKETING_VERSION = ([^;]*);" } } });
  put(w, file, pbx("1.2.0", "1.2.0", "1.2.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), setLine("1.3.0", [file]));
  assert.equal(read(w, file).toString(), pbx("1.3.0", "1.3.0", "1.3.0"));

  // One match below and the others equal is a differing target.
  put(w, file, pbx("1.3.0", "1.2.0", "1.3.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), setLine("1.3.0", [file]));
  assert.equal(read(w, file).toString(), pbx("1.3.0", "1.3.0", "1.3.0"));

  assert.deepEqual(call(w, { title: APP_TITLE }), { status: 0, line: { ok: true, action: "unchanged", version: "1.3.0" } });

  // One match above the title's version skips the whole set.
  put(w, file, pbx("1.2.0", "1.4.0", "1.2.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), skipped(`1.3.0 is below 1.4.0 in ${file}`));
  assert.equal(read(w, file).toString(), pbx("1.2.0", "1.4.0", "1.2.0"));
});

test("a pointer reads ~1 as /, ~0 as ~, an empty step as the empty key, an array step as an index and a repeated key as its last value", () => {
  const doc = (v) => `{"a/b":{"c~d":"${v}"},"":{"":"${v}"},"~1":"${v}","list":[{"v":"0.0.1"},{"v":"${v}"}],"dup":"0.0.1","dup":"${v}","x":{"y":"9.9.9"},"x":{"v":"${v}"}}`;
  const pointers = ["/a~1b/c~0d", "//", "/~01", "/list/1/v", "/dup", "/x/v"];
  const w = world({ manifest: null, versionFiles: { "doc.json": { json: pointers } } });
  put(w, "doc.json", doc("1.0.0"));
  assert.deepEqual(call(w, { title: "SampleApp v1.1.0" }), setLine("1.1.0", ["doc.json"]));
  assert.equal(read(w, "doc.json").toString(), doc("1.1.0"));
});

test("a pattern target changes the capture group of each match, wherever the same text stands earlier in the match", () => {
  const w = world({
    manifest: null,
    versionFiles: { "a.txt": { pattern: "a1\\.0\\.0-(1\\.0\\.0)" }, "app.xcconfig": { pattern: "^MARKETING_VERSION = (.*)$" } },
  });
  put(w, "a.txt", "a1.0.0-1.0.0\n");
  put(w, "app.xcconfig", "A = 1\r\nMARKETING_VERSION = 1.0.0\r\nB = 2\r\n");
  assert.deepEqual(call(w, { title: "SampleApp v1.1.0" }), setLine("1.1.0", ["a.txt", "app.xcconfig"]));
  assert.equal(read(w, "a.txt").toString(), "a1.0.0-1.1.0\n");
  assert.equal(read(w, "app.xcconfig").toString(), "A = 1\r\nMARKETING_VERSION = 1.1.0\r\nB = 2\r\n");
});

test("a versionFiles value replaces the plugin default entirely", () => {
  const w = world({ versionFiles: { "package.json": { json: ["/version"] } } });
  put(w, "package.json", PACKAGE("1.2.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), setLine("1.3.0", ["package.json"]));
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json"]));
});

test("a target above the title's version skips the whole call and leaves no target ahead of the others", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.2.0"));
  put(w, "package-lock.json", LOCK("1.4.0"));
  stale(w);
  assert.deepEqual(call(w, { title: APP_TITLE }), skipped("1.3.0 is below 1.4.0 in package-lock.json"));
  assert.equal(read(w, "package.json").toString(), PACKAGE("1.2.0"));
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.4.0"));
  assert.equal(recordText(w), null);
});

test("a file's value is its highest one: a pointer or a match above the title skips, one below does not", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version", "/also"] }, "b.txt": { pattern: "^v=(.*)$" } } });
  put(w, "a.json", '{"version":"1.2.0","also":"1.4.0"}');
  put(w, "b.txt", "v=1.1.0\n");
  assert.deepEqual(call(w, { title: APP_TITLE }), skipped("1.3.0 is below 1.4.0 in a.json"));
  put(w, "a.json", '{"version":"1.2.0","also":"1.3.0"}');
  put(w, "b.txt", "v=1.4.0\nv=1.1.0\n");
  assert.deepEqual(call(w, { title: APP_TITLE }), skipped("1.3.0 is below 1.4.0 in b.txt"));
});

test("every target holding only the title's version is unchanged and nothing is written", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.3.0"));
  put(w, "package-lock.json", LOCK("1.3.0"));
  const old = new Date(2020, 0, 1);
  for (const f of ["package.json", "package-lock.json"]) fs.utimesSync(path.join(w.root, f), old, old);
  const r = execute(["--repo", w.root, "--run", RUN, "--title", APP_TITLE]);
  assert.deepEqual(r, { status: 0, stdout: '{"ok":true,"action":"unchanged","version":"1.3.0"}\n', stderr: "" });
  for (const f of ["package.json", "package-lock.json"]) assert.equal(fs.statSync(path.join(w.root, f)).mtimeMs, old.getTime());
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json", "package-lock.json"]));
});

test("version.json is written on set and unchanged and deleted on every other result, and a usage or profile error leaves it", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "b.txt": { pattern: "^v=(.*)$" } } });
  const reset = () => {
    put(w, "a.json", '{"version":"1.2.0"}');
    put(w, "b.txt", "v=1.2.0\n");
  };
  reset();
  stale(w);
  assert.deepEqual(call(w, { title: APP_TITLE }), setLine("1.3.0", ["a.json", "b.txt"]));
  assert.equal(recordText(w), recordOf("1.3.0", ["a.json", "b.txt"]));
  stale(w);
  assert.deepEqual(call(w, { title: APP_TITLE }), { status: 0, line: { ok: true, action: "unchanged", version: "1.3.0" } });
  assert.equal(recordText(w), recordOf("1.3.0", ["a.json", "b.txt"]));

  const results = [
    ["below", () => call(w, { title: "SampleApp v1.0.0" }), skipped("1.0.0 is below 1.3.0 in a.json")],
    ["no version in the title", () => call(w, { title: "nothing" }), skipped()],
    ["two versions", () => call(w, { title: "v1.0.0 and v1.1.0" }), skipped("two versions in the title: 1.0.0, 1.1.0")],
    ["an empty range", () => call(w, { title: APP_TITLE }, { spawn: recorder((c, args) => (args[0] === "diff" ? { status: 0, stdout: "", stderr: "" } : null)).spawn }), skipped()],
    ["versioning false", () => (w.profile({ versioning: false }), call(w, { title: APP_TITLE })), skipped()],
    ["a read stop", () => (w.profile({ versioning: undefined }), fs.rmSync(path.join(w.root, "b.txt")), call(w, { title: "SampleApp v1.4.0" })), stopLine("b.txt: no such file")],
  ];
  for (const [name, run, expected] of results) {
    stale(w);
    assert.deepEqual(run(), expected, name);
    assert.equal(recordText(w), null, name);
  }

  stale(w);
  assert.equal(call(w, { run: "main" }).status, 2);
  assert.equal(recordText(w), "stale\n");
});

function stopCases() {
  const bin = (...b) => Buffer.from(b);
  return [
    ["no such file", { "a.json": { json: ["/version"] } }, {}, "a.json: no such file"],
    ["is not valid JSON", { "a.json": { json: ["/version"] } }, { "a.json": "{nope" }, "a.json: is not valid JSON"],
    ["is not a JSON object", { "a.json": { json: ["/version"] } }, { "a.json": "[]\n" }, "a.json: is not a JSON object"],
    ["is not valid UTF-8", { "a.txt": { pattern: "^v=(.*)$" } }, { "a.txt": bin(0x76, 0x3d, 0xff, 0xfe) }, "a.txt: is not valid UTF-8"],
    ["a pointer into a missing key", { "a.json": { json: ["/version"] } }, { "a.json": "{}" }, "a.json: /version holds no string"],
    ["a pointer at a number", { "a.json": { json: ["/version"] } }, { "a.json": '{"version":3}' }, "a.json: /version holds no string"],
    ["a later pointer at null", { "a.json": { json: ["/version", "/also"] } }, { "a.json": '{"version":"1.0.0","also":null}' }, "a.json: /also holds no string"],
    ["the pattern matches nothing", { "a.txt": { pattern: "^v=(.*)$" } }, { "a.txt": "x=1.0.0\n" }, "a.txt: the pattern matches nothing"],
    ["a pointer value that is no version", { "a.json": { json: ["/version"] } }, { "a.json": '{"version":"latest"}' }, 'a.json: "latest" is not a version'],
    ["a match that is no version", { "a.txt": { pattern: "^v=(.*)$" } }, { "a.txt": "v=1.0.0\nv=$(VERSION)\n" }, 'a.txt: "$(VERSION)" is not a version'],
    ["an empty match", { "a.txt": { pattern: "^v=(.*)$" } }, { "a.txt": "v=\n" }, 'a.txt: "" is not a version'],
    ["no folder", { "sub/a.json": { json: ["/version"] } }, {}, "sub/a.json: its folder is a link or no folder"],
  ];
}

for (const [name, versionFiles, files, stop] of stopCases()) {
  test(`a target that cannot be read is a stop that writes nothing: ${name}`, () => {
    // The first target is the one that fails and the second is fine, so a write of the second would show.
    const w = world({ manifest: null, versionFiles: { ...versionFiles, "ok.txt": { pattern: "^v=(.*)$" } } });
    for (const [rel, data] of Object.entries(files)) put(w, rel, data);
    put(w, "ok.txt", "v=1.2.0\n");
    stale(w);
    assert.deepEqual(call(w, { title: APP_TITLE }), stopLine(stop));
    assert.equal(read(w, "ok.txt").toString(), "v=1.2.0\n");
    assert.equal(recordText(w), null);
  });
}

test("a target that is a link, a folder that is a link and a target that is a folder are stops that write nothing", POSIX, () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "linked/b.json": { json: ["/version"] } } });
  put(w, "real/a.json", '{"version":"1.2.0"}');
  put(w, "real-folder/b.json", '{"version":"1.2.0"}');
  fs.symlinkSync(path.join(w.root, "real", "a.json"), path.join(w.root, "a.json"));
  assert.deepEqual(call(w, { title: APP_TITLE }), stopLine("a.json: is a link, no regular file or cannot be read"));
  fs.rmSync(path.join(w.root, "a.json"));
  fs.mkdirSync(path.join(w.root, "a.json"));
  assert.deepEqual(call(w, { title: APP_TITLE }), stopLine("a.json: is a link, no regular file or cannot be read"));
  fs.rmSync(path.join(w.root, "a.json"), { recursive: true });
  put(w, "a.json", '{"version":"1.2.0"}');
  fs.symlinkSync(path.join(w.root, "real-folder"), path.join(w.root, "linked"));
  assert.deepEqual(call(w, { title: APP_TITLE }), stopLine("linked/b.json: its folder is a link or no folder"));
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}');
  assert.equal(read(w, "real-folder/b.json").toString(), '{"version":"1.2.0"}');
});

test("a write that fails puts back the targets already written and leaves version.json deleted", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "b.json": { json: ["/version"] } } });
  put(w, "a.json", '{"version":"1.2.0"}\n');
  put(w, "b.json", '{"version":"1.2.0"}\n');
  fs.mkdirSync(`${path.join(w.root, "b.json")}.${process.pid}.tmp`);
  stale(w);
  assert.deepEqual(call(w, { title: APP_TITLE }), stopLine("b.json: cannot be written"));
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(read(w, "b.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(recordText(w), null);
});

test("a version.json that cannot be written puts back every target", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] } } });
  put(w, "a.json", '{"version":"1.2.0"}\n');
  fs.mkdirSync(`${w.record}.${process.pid}.tmp`);
  const r = call(w, { title: APP_TITLE });
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /^\.milestone-config[\\/].*version\.json: cannot be written$/);
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(recordText(w), null);
});

test("a run folder that is missing or holds a link is a stop before any target is written, on a set and on unchanged", () => {
  const w = world({ manifest: null, runFolder: false, versionFiles: { "a.json": { json: ["/version"] } } });
  const stop = stopLine("the run folder is missing or holds a link");
  put(w, "a.json", '{"version":"1.2.0"}\n');
  assert.deepEqual(call(w, { title: APP_TITLE }), stop);
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
  put(w, "a.json", '{"version":"1.3.0"}\n');
  assert.deepEqual(call(w, { title: APP_TITLE }), stop);
  // A result that writes no version.json needs no run folder.
  assert.deepEqual(call(w, { title: "nothing" }), skipped());
  assert.equal(fs.existsSync(w.folder), false);
});

test("a run folder that is a link is never written through or deleted through", POSIX, () => {
  const w = world({ manifest: null, runFolder: false, versionFiles: { "a.json": { json: ["/version"] } } });
  const elsewhere = path.join(w.root, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "version.json"), "keep\n");
  fs.mkdirSync(path.dirname(w.folder), { recursive: true });
  fs.symlinkSync(elsewhere, w.folder);
  put(w, "a.json", '{"version":"1.2.0"}\n');
  assert.deepEqual(call(w, { title: APP_TITLE }), stopLine("the run folder is missing or holds a link"));
  assert.deepEqual(call(w, { title: "nothing" }), skipped());
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(fs.readFileSync(path.join(elsewhere, "version.json"), "utf8"), "keep\n");
});

test("versioning false and no targets print skipped, and only versioning true says why", () => {
  const w = world({ manifest: null });
  assert.deepEqual(call(w), skipped());
  w.profile({ versioning: true });
  assert.deepEqual(call(w), skipped(NO_FILES));
  w.profile({ versioning: false });
  assert.deepEqual(call(w), skipped());
  const off = world({ versioning: false, versionFiles: { "a.json": { json: ["/version"] } } });
  put(off, "a.json", '{"version":"1.2.0"}\n');
  stale(off);
  assert.deepEqual(call(off, { title: APP_TITLE }), skipped());
  assert.equal(read(off, "a.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(recordText(off), null);
});

test("the checks run in order: versioning, targets, the range, the title, and the targets are read last", () => {
  // With no target the range is never asked.
  const none = world({ manifest: null, change: false, versioning: true });
  assert.deepEqual(call(none, { title: "nothing" }), skipped(NO_FILES));

  // An empty range beats the title and the unreadable target.
  const w = world({ manifest: null, change: false, versioning: true, versionFiles: { "missing.json": { json: ["/version"] } } });
  assert.deepEqual(call(w, { title: "nothing" }), skipped());
  assert.deepEqual(call(w, { title: APP_TITLE }), skipped());

  // The title beats the unreadable target.
  const t = world({ manifest: null, versioning: true, versionFiles: { "missing.json": { json: ["/version"] } } });
  assert.deepEqual(call(t, { title: "nothing" }), skipped("no version in the title"));
  assert.deepEqual(call(t, { title: "v1.0.0 and v1.1.0" }), skipped("two versions in the title: 1.0.0, 1.1.0"));
  assert.deepEqual(call(t, { title: APP_TITLE }), stopLine("missing.json: no such file"));
});

test("readTargets returns each file's highest value and every span value in target order and throws the stop of a target that cannot be read", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version", "/also"] }, "b.txt": { pattern: "^v=(.*)$" } } });
  put(w, "a.json", '{"version":"1.2.0","also":"1.4.0"}');
  put(w, "b.txt", "v=1.1.0\nv=1.3.0\n");
  assert.deepEqual(readTargets(w.root, readConfig(w.root)), [
    { path: "a.json", value: "1.4.0", values: ["1.2.0", "1.4.0"] },
    { path: "b.txt", value: "1.3.0", values: ["1.1.0", "1.3.0"] },
  ]);
  fs.rmSync(path.join(w.root, "b.txt"));
  assert.throws(
    () => readTargets(w.root, readConfig(w.root)),
    (err) => err instanceof StopError && err.message === "b.txt: no such file",
  );

  const plugin = world();
  assert.deepEqual(readTargets(plugin.root, readConfig(plugin.root)), [{ path: MANIFEST, value: "0.2.0", values: ["0.2.0"] }]);
  const empty = world({ manifest: null });
  assert.deepEqual(readTargets(empty.root, readConfig(empty.root)), []);
});

test("version.js requires Node built-ins and the plugin's own scripts only", () => {
  const text = fs.readFileSync(VERSION, "utf8");
  for (const [, id] of text.matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || id.startsWith("./"), id);
});
