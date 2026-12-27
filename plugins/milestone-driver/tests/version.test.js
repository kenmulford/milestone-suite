"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool } = require("../../../tests/helpers/repo.js");
const { stubPool } = require("../../../tests/helpers/gh.js");
const { readRows } = require("./rows.js");

// In-process calls start git from this process, so it holds no GIT_ variable of the session that runs the tests and reads no global config.
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const VERSION = path.resolve(__dirname, "..", "scripts", "version.js");
const CHANGELOG = path.resolve(__dirname, "..", "scripts", "changelog.js");
const CASES = path.join(__dirname, "data", "version-title.cases.tsv");
const { execute, readTargets, versionSet, retitle, versionsOf, setTargets, readHeld, replan } = require(VERSION);
const { readConfig } = require("../scripts/read-config.js");
const { StopError } = require("../scripts/shared/cli.js");
const { runFolderOf } = require("../scripts/engine/state.js");
const POSIX = { skip: process.platform === "win32" && "needs a link" };
const POSIX_GH = { skip: process.platform === "win32" && "the gh stub is a POSIX executable" };
const RUN = "milestone-6-version";
const TITLE = "Sample v0.3.0";
const APP_TITLE = "SampleApp v1.3.0";
const MANIFEST = ".claude-plugin/plugin.json";
const NO_FILES = "no version files: set versionFiles in driver.json";
const newRepo = repoPool();

// The merged pull requests come from gh, so a stub heads PATH for every in-process call of this file and answers the list that `merged` set, none by default.
const ghStub = stubPool()([]);
process.env.PATH = [ghStub.dir, process.env.PATH].join(path.delimiter);
const merged = (...heads) => {
  const rows = heads.map((head, i) => ({ number: i + 1, headRefName: head, isCrossRepository: false, mergedAt: "2026-01-01T00:00:00Z", body: null }));
  fs.writeFileSync(path.join(ghStub.dir, "table.json"), JSON.stringify([{ match: ["pr", "list", "--state", "merged"], stdout: JSON.stringify(rows) }]));
};
merged();

// Mixed line ends, odd spacing, a nested "version" and a string that holds `"version": "<v>"` make a wrong byte or a wrong key show.
const manifestText = (version) =>
  '{\r\n\t"name": "sample-plugin",\r\n  "metadata": {"version": "9.9.9"},\r\n  "description": "caf\u00e9 \\"version\\": \\"' +
  version +
  '\\"",\n  "version" :  "' +
  version +
  '" ,\n  "keywords": ["a", "b"]\n}\n';

// `main` puts files on origin/main before the run branch starts: a string is the file's text and { link } a symbolic link. The files stay on the run branch, so a test changes the branch's own value by writing over it.
function world({ change = true, versioning, versionFiles, manifest = manifestText("0.2.0"), driver = true, runFolder = true, main = {} } = {}) {
  merged();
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
  const onMain = Object.entries(main);
  if (onMain.length > 0) {
    for (const [rel, data] of onMain) {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (typeof data === "string") fs.writeFileSync(file, data);
      else fs.symlinkSync(data.link, file);
      repo.git(["add", "--", rel]);
    }
    repo.git(["commit", "-m", "version files of main"]);
    repo.git(["push", "origin", "main"]);
  }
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
const resolved = (to, files, title = TITLE) => ({ status: 0, line: { ok: true, action: "resolved", to, title, files } });
const stopLine = (stop) => ({ status: 1, line: { stop } });

function put(w, rel, data) {
  const file = path.join(w.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}
const read = (w, rel) => fs.readFileSync(path.join(w.root, rel));
const recordText = (w) => (fs.existsSync(w.record) ? fs.readFileSync(w.record, "utf8") : null);
const recordOf = (to, files, title = TITLE) => `${JSON.stringify({ to, title, files }, null, 2)}\n`;
const stale = (w) => fs.writeFileSync(w.record, "stale\n");
const set = (w, to) => setTargets(w.root, readConfig(w.root), to);

test("a resolve records {to, title, files} and writes no target, and a second call records the same", () => {
  const w = world();
  const before = bytes(w);
  const r = execute(["--repo", w.root, "--run", RUN, "--title", TITLE]);
  assert.deepEqual(r, { status: 0, stdout: `{"ok":true,"action":"resolved","to":"0.3.0","title":"${TITLE}","files":["${MANIFEST}"]}\n`, stderr: "" });
  assert.equal(recordText(w), recordOf("0.3.0", [MANIFEST]));
  assert.ok(bytes(w).equals(before));
  assert.deepEqual(execute(["--repo", w.root, "--run", RUN, "--title", TITLE]), r);
  assert.equal(recordText(w), recordOf("0.3.0", [MANIFEST]));
  assert.ok(bytes(w).equals(before));
  assert.deepEqual(fs.readdirSync(path.dirname(w.manifest)), ["plugin.json"]);
  assert.equal(w.repo.git(["status", "--porcelain"]).trim().split("\n").filter((l) => !l.startsWith("??")).length, 0);
});

test("a set rewrites the value of version and no other byte, and a second set writes nothing", () => {
  const w = world();
  const before = bytes(w);
  assert.deepEqual(set(w, "0.3.0"), [MANIFEST]);
  assert.equal(bytes(w).toString("utf8"), manifestText("0.2.0").replace('"version" :  "0.2.0" ,', '"version" :  "0.3.0" ,'));
  // The nested version and the text of the description hold the old value still.
  assert.match(bytes(w).toString("utf8"), /"metadata": \{"version": "9\.9\.9"\}/);
  assert.match(bytes(w).toString("utf8"), /\\"version\\": \\"0\.2\.0\\"/);
  const once = bytes(w);
  assert.notDeepEqual(once, before);
  assert.deepEqual(set(w, "0.3.0"), []);
  assert.ok(once.equals(bytes(w)));
  assert.deepEqual(fs.readdirSync(path.dirname(w.manifest)), ["plugin.json"]);
});

test("a BOM, an escaped key and a repeated key are handled: the last version of the top level is the one that is read and rewritten", () => {
  const bom = Buffer.from("\ufeff", "utf8");
  const w = world({ manifest: null });
  fs.mkdirSync(path.dirname(w.manifest));
  fs.writeFileSync(w.manifest, Buffer.concat([bom, Buffer.from('{"name":"sample-plugin","version":"0.1.0","vers\\u0069on":"0.2.0"}')]));
  assert.deepEqual(call(w), resolved("0.3.0", [MANIFEST]));
  assert.deepEqual(set(w, "0.3.0"), [MANIFEST]);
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
      // No target of the profile is on origin/main, so the title's version is the one set and the title is recorded as it was given.
      assert.deepEqual(first, resolved(expected, [MANIFEST], title));
      assert.ok(bytes(w).equals(Buffer.from(manifestText("0.0.1"))));
      assert.deepEqual(call(w, { title }), first);
    }
  });
}

test("the title is trimmed, so a bare version at its start or end counts through the blanks around it", () => {
  const w = world({ manifest: manifestText("0.0.1") });
  assert.deepEqual(call(w, { title: "  Release 1.2.3\t" }), resolved("1.2.3", [MANIFEST], "Release 1.2.3"));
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
  // The targets of origin/<integrationBranch> are read from its tree and blobs, and no call changes the repo.
  for (const c of rec.calls) assert.ok(c.command === "git" && ["rev-parse", "diff", "ls-tree", "cat-file"].includes(c.args[0]), c.args.join(" "));
});

test("a manifest with no version string is a stop, whatever the profile says", () => {
  for (const text of ['{"name":"sample-plugin"}\n', '{"name":"sample-plugin","version":3}\n', '{"name":"sample-plugin","metadata":{"version":"1.0.0"}}\n', '{"version":"1.0.0","version":null}\n']) {
    const w = world({ manifest: text });
    assert.deepEqual(call(w), stopLine(`${MANIFEST}: /version holds no string`), text);
    assert.equal(bytes(w).toString("utf8"), text);
  }
});

test("a title whose version is no plain X.Y.Z is skipped when a target of the branch holds a higher one, because a version never goes back, and every other pair is resolved", () => {
  const rows = [
    ["1.3.0", "1.3.0-rc.1", "skipped"],
    ["1.3.0-rc.2", "1.3.0-rc.1", "resolved"],
    ["1.3.0.2", "1.3.0.1", "skipped"],
    ["1.3.0", "1.3.0.1", "resolved"],
    ["1.3.0-rc.1", "1.3.0-rc.2", "resolved"],
    ["1.3.0", "1.3.0+b2", "resolved"],
    ["1.3.0+b1", "1.3.0+b2", "resolved"],
    // A plain version names a bump of what origin/<integrationBranch> holds, and the value of the branch never enters.
    ["1.3.0", "1.2.0", "resolved"],
    ["1.3.0-rc.1", "1.3.0", "resolved"],
    ["1.10.0", "1.9.0", "resolved"],
    ["1.3.0.1", "1.3.0", "resolved"],
    ["1.3", "1.3.0", "resolved"],
    ["latest", "1.3.0", "stop"],
  ];
  for (const [from, to, action] of rows) {
    const w = world({ manifest: manifestText(from) });
    const r = call(w, { title: `Sample v${to}` });
    if (action === "skipped") {
      assert.deepEqual(r, skipped(`${to} is below ${from} in ${MANIFEST}`), `${from} -> ${to}`);
      assert.equal(recordText(w), null);
    } else if (action === "stop") {
      assert.deepEqual(r, stopLine(`${MANIFEST}: "${from}" is not a version`), `${from} -> ${to}`);
    } else {
      assert.deepEqual(r, resolved(to, [MANIFEST], `Sample v${to}`), `${from} -> ${to}`);
    }
    assert.ok(bytes(w).equals(Buffer.from(manifestText(from))));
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

test("a write of a target that fails is a stop and leaves the file as it was", () => {
  const w = world();
  fs.mkdirSync(`${w.manifest}.${process.pid}.tmp`);
  assert.throws(
    () => set(w, "0.3.0"),
    (err) => err instanceof StopError && err.message === `${MANIFEST}: cannot be written`,
  );
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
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
  assert.equal(r.stdout, `{"ok":true,"action":"resolved","to":"0.3.0","title":"${TITLE}","files":["${MANIFEST}"]}\n`);
  const bad = spawnSync(process.execPath, [VERSION, "--repo", w.root], { encoding: "utf8", env: process.env });
  assert.equal(bad.status, 2);
  assert.match(bad.stdout, /^\{"error":/);
});

// ---- versionFiles

const PACKAGE = (v) => `{\r\n\t"name": "sample-app",\r\n\t"version": "${v}",\r\n\t"scripts": {"version": "x"}\r\n}\r\n`;
const LOCK = (v) => `{\n  "name": "sample-app",\n  "version": "${v}",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "name": "sample-app",\n      "version": "${v}"\n    },\n    "node_modules/left-pad": {\n      "version": "1.1.0"\n    }\n  }\n}\n`;
const NPM = { "package.json": { json: ["/version"] }, "package-lock.json": { json: ["/version", "/packages//version"] } };

test("a resolve lists every target in version.json and changes none, and a set writes both files of a package.json and package-lock.json pair and the pointer into the empty key", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.2.0"));
  put(w, "package-lock.json", LOCK("1.2.0"));
  const r = execute(["--repo", w.root, "--run", RUN, "--title", APP_TITLE]);
  assert.deepEqual(r, { status: 0, stdout: `{"ok":true,"action":"resolved","to":"1.3.0","title":"${APP_TITLE}","files":["package.json","package-lock.json"]}\n`, stderr: "" });
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json", "package-lock.json"], APP_TITLE));
  assert.equal(read(w, "package.json").toString(), PACKAGE("1.2.0"));
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.2.0"));
  assert.deepEqual(set(w, "1.3.0"), ["package.json", "package-lock.json"]);
  assert.equal(read(w, "package.json").toString(), PACKAGE("1.3.0"));
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.3.0"));
});

test("only a target whose value differs is written", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.3.0"));
  put(w, "package-lock.json", LOCK("1.2.0"));
  assert.deepEqual(set(w, "1.3.0"), ["package-lock.json"]);
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.3.0"));
  assert.equal(read(w, "package.json").toString(), PACKAGE("1.3.0"));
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
  assert.deepEqual(set(w, "1.3.0"), ["SampleApp.csproj", "Platforms/iOS/Info.plist"]);
  assert.ok(read(w, "SampleApp.csproj").equals(Buffer.from(csproj("1.3.0"))));
  assert.ok(read(w, "Platforms/iOS/Info.plist").equals(Buffer.from(plist("1.3.0"))));
});

test("a project.pbxproj with three MARKETING_VERSION matches sets every one that differs", () => {
  const pbx = (a, b, c) => `// !$*UTF8*$!\n{\n\tbuildSettings = {\n\t\tCURRENT_PROJECT_VERSION = 5;\n\t\tMARKETING_VERSION = ${a};\n\t};\n\tbuildSettings = {\n\t\tMARKETING_VERSION = ${b};\n\t\tPRODUCT_NAME = "SampleApp";\n\t};\n\tbuildSettings = {\n\t\tMARKETING_VERSION = ${c};\n\t};\n}\n`;
  const file = "SampleApp.xcodeproj/project.pbxproj";
  const w = world({ manifest: null, versionFiles: { [file]: { pattern: "MARKETING_VERSION = ([^;]*);" } } });
  put(w, file, pbx("1.2.0", "1.2.0", "1.2.0"));
  assert.deepEqual(set(w, "1.3.0"), [file]);
  assert.equal(read(w, file).toString(), pbx("1.3.0", "1.3.0", "1.3.0"));

  // One match below and the others equal is a differing target.
  put(w, file, pbx("1.3.0", "1.2.0", "1.3.0"));
  assert.deepEqual(set(w, "1.3.0"), [file]);
  assert.equal(read(w, file).toString(), pbx("1.3.0", "1.3.0", "1.3.0"));

  assert.deepEqual(set(w, "1.3.0"), []);

  // A match above the version set is put at it too, because the value of the branch never enters.
  put(w, file, pbx("1.2.0", "1.4.0", "1.2.0"));
  assert.deepEqual(set(w, "1.3.0"), [file]);
  assert.equal(read(w, file).toString(), pbx("1.3.0", "1.3.0", "1.3.0"));
});

test("a pointer reads ~1 as /, ~0 as ~, an empty step as the empty key, an array step as an index and a repeated key as its last value", () => {
  const doc = (v) => `{"a/b":{"c~d":"${v}"},"":{"":"${v}"},"~1":"${v}","list":[{"v":"0.0.1"},{"v":"${v}"}],"dup":"0.0.1","dup":"${v}","x":{"y":"9.9.9"},"x":{"v":"${v}"}}`;
  const pointers = ["/a~1b/c~0d", "//", "/~01", "/list/1/v", "/dup", "/x/v"];
  const w = world({ manifest: null, versionFiles: { "doc.json": { json: pointers } } });
  put(w, "doc.json", doc("1.0.0"));
  assert.deepEqual(set(w, "1.1.0"), ["doc.json"]);
  assert.equal(read(w, "doc.json").toString(), doc("1.1.0"));
});

test("a pattern target changes the capture group of each match, wherever the same text stands earlier in the match", () => {
  const w = world({
    manifest: null,
    versionFiles: { "a.txt": { pattern: "a1\\.0\\.0-(1\\.0\\.0)" }, "app.xcconfig": { pattern: "^MARKETING_VERSION = (.*)$" } },
  });
  put(w, "a.txt", "a1.0.0-1.0.0\n");
  put(w, "app.xcconfig", "A = 1\r\nMARKETING_VERSION = 1.0.0\r\nB = 2\r\n");
  assert.deepEqual(set(w, "1.1.0"), ["a.txt", "app.xcconfig"]);
  assert.equal(read(w, "a.txt").toString(), "a1.0.0-1.1.0\n");
  assert.equal(read(w, "app.xcconfig").toString(), "A = 1\r\nMARKETING_VERSION = 1.1.0\r\nB = 2\r\n");
});

test("a versionFiles value replaces the plugin default entirely", () => {
  const w = world({ versionFiles: { "package.json": { json: ["/version"] } } });
  put(w, "package.json", PACKAGE("1.2.0"));
  assert.deepEqual(call(w, { title: APP_TITLE }), resolved("1.3.0", ["package.json"], APP_TITLE));
  assert.ok(bytes(w).equals(Buffer.from(manifestText("0.2.0"))));
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json"], APP_TITLE));
});

test("a title whose version is no plain X.Y.Z skips the whole call when a target holds a higher one, and a plain one never reads the value of the branch", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.2.0"));
  put(w, "package-lock.json", LOCK("1.4.0"));
  stale(w);
  assert.deepEqual(call(w, { title: "SampleApp v1.3.0-rc.1" }), skipped("1.3.0-rc.1 is below 1.4.0 in package-lock.json"));
  assert.equal(read(w, "package.json").toString(), PACKAGE("1.2.0"));
  assert.equal(read(w, "package-lock.json").toString(), LOCK("1.4.0"));
  assert.equal(recordText(w), null);
  assert.deepEqual(call(w, { title: APP_TITLE }), resolved("1.3.0", ["package.json", "package-lock.json"], APP_TITLE));
});

test("a file's value is its highest one: a pointer or a match above a non-plain title skips, one below does not", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version", "/also"] }, "b.txt": { pattern: "^v=(.*)$" } } });
  const rc = "SampleApp v1.3.0-rc.1";
  put(w, "a.json", '{"version":"1.2.0","also":"1.4.0"}');
  put(w, "b.txt", "v=1.1.0\n");
  assert.deepEqual(call(w, { title: rc }), skipped("1.3.0-rc.1 is below 1.4.0 in a.json"));
  put(w, "a.json", '{"version":"1.2.0","also":"1.3.0-beta.1"}');
  put(w, "b.txt", "v=1.4.0\nv=1.1.0\n");
  assert.deepEqual(call(w, { title: rc }), skipped("1.3.0-rc.1 is below 1.4.0 in b.txt"));
  put(w, "b.txt", "v=1.1.0\nv=1.2.0\n");
  assert.deepEqual(call(w, { title: rc }), resolved("1.3.0-rc.1", ["a.json", "b.txt"], rc));
});

test("a resolve writes no target and touches no file of the branch, even when every target holds the title's version", () => {
  const w = world({ manifest: null, versionFiles: NPM });
  put(w, "package.json", PACKAGE("1.3.0"));
  put(w, "package-lock.json", LOCK("1.3.0"));
  const old = new Date(2020, 0, 1);
  for (const f of ["package.json", "package-lock.json"]) fs.utimesSync(path.join(w.root, f), old, old);
  const r = execute(["--repo", w.root, "--run", RUN, "--title", APP_TITLE]);
  assert.equal(JSON.parse(r.stdout).action, "resolved");
  for (const f of ["package.json", "package-lock.json"]) assert.equal(fs.statSync(path.join(w.root, f)).mtimeMs, old.getTime());
  assert.equal(recordText(w), recordOf("1.3.0", ["package.json", "package-lock.json"], APP_TITLE));
  for (const f of ["package.json", "package-lock.json"]) fs.utimesSync(path.join(w.root, f), old, old);
  assert.deepEqual(set(w, "1.3.0"), []);
  for (const f of ["package.json", "package-lock.json"]) assert.equal(fs.statSync(path.join(w.root, f)).mtimeMs, old.getTime());
});

test("version.json is written on a resolve and deleted on every other result, and a usage or profile error leaves it", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "b.txt": { pattern: "^v=(.*)$" } } });
  const reset = () => {
    put(w, "a.json", '{"version":"1.2.0"}');
    put(w, "b.txt", "v=1.2.0\n");
  };
  reset();
  stale(w);
  assert.deepEqual(call(w, { title: APP_TITLE }), resolved("1.3.0", ["a.json", "b.txt"], APP_TITLE));
  assert.equal(recordText(w), recordOf("1.3.0", ["a.json", "b.txt"], APP_TITLE));
  stale(w);
  assert.deepEqual(call(w, { title: APP_TITLE }), resolved("1.3.0", ["a.json", "b.txt"], APP_TITLE));
  assert.equal(recordText(w), recordOf("1.3.0", ["a.json", "b.txt"], APP_TITLE));

  const results = [
    ["below", () => call(w, { title: "SampleApp v1.0.0-rc.1" }), skipped("1.0.0-rc.1 is below 1.2.0 in a.json")],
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

test("a write that fails puts back the targets already written", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "b.json": { json: ["/version"] } } });
  put(w, "a.json", '{"version":"1.2.0"}\n');
  put(w, "b.json", '{"version":"1.2.0"}\n');
  fs.mkdirSync(`${path.join(w.root, "b.json")}.${process.pid}.tmp`);
  assert.throws(
    () => set(w, "1.3.0"),
    (err) => err instanceof StopError && err.message === "b.json: cannot be written" && err.kept.length === 0,
  );
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(read(w, "b.json").toString(), '{"version":"1.2.0"}\n');
});

test("a put-back that fails too leaves the error naming the first failed write and carrying the path that kept its new value", (t) => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "b.json": { json: ["/version"] } } });
  put(w, "a.json", '{"version":"1.2.0"}\n');
  put(w, "b.json", '{"version":"1.2.0"}\n');
  const rename = fs.renameSync;
  let onA = 0;
  // The second rename onto a.json is its put-back.
  t.mock.method(fs, "renameSync", (from, to) => {
    if (path.basename(to) === "b.json" || (path.basename(to) === "a.json" && ++onA > 1)) throw new Error("refused");
    return rename(from, to);
  });
  assert.throws(
    () => set(w, "1.3.0"),
    (err) => {
      assert.ok(err instanceof StopError);
      assert.equal(err.message, "b.json: cannot be written");
      assert.deepEqual(err.kept, ["a.json"]);
      return true;
    },
  );
  assert.equal(read(w, "a.json").toString(), '{"version":"1.3.0"}\n');
  assert.equal(read(w, "b.json").toString(), '{"version":"1.2.0"}\n');
});

test("a target that cannot be read stops the set before any file is written", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] }, "b.json": { json: ["/version"] } } });
  put(w, "a.json", '{"version":"1.2.0"}\n');
  put(w, "b.json", "{nope");
  assert.throws(
    () => set(w, "1.3.0"),
    (err) => err instanceof StopError && err.message === "b.json: is not valid JSON",
  );
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
});

test("a version.json that cannot be written is a stop and no target changes", () => {
  const w = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] } } });
  put(w, "a.json", '{"version":"1.2.0"}\n');
  fs.mkdirSync(`${w.record}.${process.pid}.tmp`);
  const r = call(w, { title: APP_TITLE });
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /^\.milestone-config[\\/].*version\.json: cannot be written$/);
  assert.equal(read(w, "a.json").toString(), '{"version":"1.2.0"}\n');
  assert.equal(recordText(w), null);
});

test("a run folder that is missing or holds a link is a stop, whatever the targets hold", () => {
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

// ---- the version set

// The title's version, what origin/<integrationBranch> holds, the version set.
const ROWS = [
  ["1.3.1", "1.3.0", "1.3.1"],
  ["1.3.1", "1.3.1", "1.3.2"],
  ["1.4.0", "1.3.1", "1.4.0"],
  ["1.4.0", "1.4.0", "1.5.0"],
  ["2.0.0", "1.5.0", "2.0.0"],
  ["1.4.0", "1.2.0", "1.4.0"],
];

test("versionSet applies the bump of the title to the version the integration branch holds, and the title's version when it is higher", () => {
  for (const [title, held, to] of ROWS) assert.equal(versionSet(title, held), to, `${title} over ${held}`);
  const more = [
    ["2.0.0", "2.0.0", "3.0.0"],
    ["1.0.0", "0.9.0", "1.0.0"],
    ["1.3.1", "1.3.1+b2", "1.3.2"],
    ["1.3.1", "1.3.1-rc.1", "1.3.1"],
    ["1.3.1", "1.3", "1.3.1"],
    ["1.3.1", "1.3.9", "1.3.10"],
    ["1.4.0", "1.4.0.1", "1.5.0"],
  ];
  for (const [title, held, to] of more) assert.equal(versionSet(title, held), to, `${title} over ${held}`);
  assert.equal(versionSet("1.3.1", null), "1.3.1");
});

test("versionSet keeps a title version with a prerelease part, a build part or other than three numeric parts, whatever the integration branch holds", () => {
  for (const title of ["1.4.0-rc.1", "1.4.0+b1", "1.4.0.1", "1.4", "2024.6.19x"]) {
    assert.equal(versionSet(title, "1.4.0"), title);
    assert.equal(versionSet(title, null), title);
  }
});

test("retitle writes the version set in place of the title's and keeps every other byte, a v marker and the text around it", () => {
  assert.equal(retitle("Sample v1.4.0", "1.5.0"), "Sample v1.5.0");
  assert.equal(retitle("Sample V1.4.0 patch", "1.5.0"), "Sample V1.5.0 patch");
  assert.equal(retitle("v1.4.0", "1.5.0"), "v1.5.0");
  assert.equal(retitle("1.4.0 hardening", "1.5.0"), "1.5.0 hardening");
  assert.equal(retitle("Release 1.4.0", "1.5.0"), "Release 1.5.0");
  assert.equal(retitle("  Sample  v1.4.0  -  caf\u00e9  ", "1.5.0"), "  Sample  v1.5.0  -  caf\u00e9  ");
  assert.equal(retitle("1.4", "1.5.0"), "1.5.0");
  assert.equal(retitle("feeder v1.2.3 and v1.2.3", "1.2.4"), "feeder v1.2.4 and v1.2.4");
  assert.equal(retitle("section 1.2.3 rewrite", "1.2.4"), "section 1.2.3 rewrite");
  assert.equal(retitle("nothing", "1.2.4"), "nothing");
});

test("a title with two versions or none names no version to set, so it has none to rename", () => {
  assert.deepEqual(versionsOf("v1.4.0 / v1.5.0 combo"), ["1.4.0", "1.5.0"]);
  assert.deepEqual(versionsOf("section 1.2.3 rewrite"), []);
  const w = world({ manifest: null, versioning: true, versionFiles: { "a.json": { json: ["/version"] } }, main: { "a.json": '{"version":"1.4.0"}\n' } });
  assert.deepEqual(call(w, { title: "v1.4.0 / v1.5.0 combo" }), skipped("two versions in the title: 1.4.0, 1.5.0"));
  assert.deepEqual(call(w, { title: "section 1.2.3 rewrite" }), skipped("no version in the title"));
  assert.equal(recordText(w), null);
});

const DEVELOP = { "package.json": { json: ["/version"] }, "VERSION.txt": { pattern: "^v=(.*)$" } };
const developWorld = (held, extra = {}) =>
  world({ manifest: null, versionFiles: DEVELOP, main: { "package.json": PACKAGE(held), "VERSION.txt": `v=${held}\n` }, ...extra });

for (const [title, held, to] of ROWS) {
  test(`title ${title} with ${held} on origin/main records ${to}, whatever the branch holds, and a rerun records the same`, () => {
    const w = developWorld(held);
    // The branch holds a value of its own and a rerun finds the one it left, so neither may enter.
    put(w, "package.json", PACKAGE("0.0.1"));
    put(w, "VERSION.txt", "v=9.9.9\n");
    const given = `Sample v${title}`;
    const first = call(w, { title: given });
    assert.deepEqual(first, resolved(to, ["package.json", "VERSION.txt"], `Sample v${to}`));
    assert.equal(recordText(w), recordOf(to, ["package.json", "VERSION.txt"], `Sample v${to}`));
    put(w, "package.json", PACKAGE(to));
    put(w, "VERSION.txt", `v=${to}\n`);
    assert.deepEqual(call(w, { title: given }), first);
    assert.equal(read(w, "package.json").toString(), PACKAGE(to));
  });
}

test("a title that is a bare version, a bare two-part version or has text around it is renamed with every other byte kept", () => {
  const w = developWorld("1.4.0");
  for (const [title, renamed] of [
    ["1.4.0", "1.5.0"],
    ["1.4", "1.5.0"],
    ["v1.4.0", "v1.5.0"],
    ["Sample V1.4.0 patch", "Sample V1.5.0 patch"],
    ["1.4.0 hardening", "1.5.0 hardening"],
  ]) {
    assert.deepEqual(call(w, { title }), resolved("1.5.0", ["package.json", "VERSION.txt"], renamed), title);
  }
});

const FILES = ["package.json", "VERSION.txt"];
const SHIPPED_TITLE = "Sample v1.5.0";
const jsonOf = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

// The first run merged, so origin/main holds `held`, and a second run of the milestone starts above it in a run folder of its own.
function secondRun(w, held, run = "milestone-6-version-2") {
  w.repo.git(["switch", "main"]);
  put(w, "package.json", PACKAGE(held));
  put(w, "VERSION.txt", `v=${held}\n`);
  w.repo.git(["add", "--", "package.json", "VERSION.txt"]);
  w.repo.git(["commit", "--allow-empty", "-m", "the first run merged"]);
  w.repo.git(["push", "origin", "main"]);
  w.repo.git(["switch", "-c", run]);
  put(w, "g.txt", "y\n");
  w.repo.git(["add", "g.txt"]);
  w.repo.git(["commit", "-m", "change of the second run"]);
  fs.mkdirSync(runFolderOf(w.root, run), { recursive: true });
  return run;
}

test("a milestone that ships in two runs is bumped once: the second run finds on origin/main the version the first run set and holds it", POSIX_GH, () => {
  const w = developWorld("1.4.0");
  assert.deepEqual(call(w, { title: "Sample v1.4.0" }), resolved("1.5.0", FILES, SHIPPED_TITLE));
  const run = secondRun(w, "1.5.0");
  merged(RUN);
  const line = { ok: true, action: "resolved", to: "1.5.0", title: SHIPPED_TITLE, files: FILES, shipped: "1.5.0" };
  const second = call(w, { run, title: SHIPPED_TITLE });
  assert.deepEqual(second, { status: 0, line });
  assert.deepEqual(jsonOf(path.join(runFolderOf(w.root, run), "version.json")), { to: "1.5.0", title: SHIPPED_TITLE, files: FILES, shipped: "1.5.0" });
  assert.equal(recordText(w), recordOf("1.5.0", FILES, SHIPPED_TITLE), "the record of the first run stays as it was");
  assert.deepEqual(call(w, { run, title: SHIPPED_TITLE }), second);
});

test("a second run keeps the version that another milestone set above the first run's, and does not rename the milestone to it", POSIX_GH, () => {
  const w = developWorld("1.4.0");
  call(w, { title: "Sample v1.4.0" });
  const run = secondRun(w, "1.7.0");
  merged(RUN);
  assert.deepEqual(call(w, { run, title: SHIPPED_TITLE }), {
    status: 0,
    line: { ok: true, action: "resolved", to: "1.7.0", title: SHIPPED_TITLE, files: FILES, shipped: "1.5.0" },
  });
});

test("a record that is no earlier ship leaves the bump as for a first run: a run that never merged, another milestone's folder, a number that only starts the same and a record that is no version", POSIX_GH, () => {
  const never = developWorld("1.4.0");
  call(never, { title: "Sample v1.4.0" });
  const run = secondRun(never, "1.4.0");
  assert.deepEqual(call(never, { run, title: "Sample v1.4.0" }), resolved("1.5.0", FILES, SHIPPED_TITLE), "origin/main is below the version the earlier run recorded");

  const w = developWorld("1.5.0");
  const record = (name, text) => {
    const folder = runFolderOf(w.root, name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "version.json"), text);
  };
  record("milestone-60-other", recordOf("1.5.0", FILES, SHIPPED_TITLE));
  record("milestone-66-version", recordOf("1.5.0", FILES, SHIPPED_TITLE));
  record("issue-6-version", recordOf("1.5.0", FILES, SHIPPED_TITLE));
  record("milestone-6-junk", "stale\n");
  record("milestone-6-nover", JSON.stringify({ to: "latest", files: FILES }));
  assert.deepEqual(call(w, { title: SHIPPED_TITLE }), resolved("1.6.0", FILES, "Sample v1.6.0"));
  assert.equal(JSON.parse(recordText(w)).shipped, undefined);
});

test("a record counts as an earlier ship only when its run merged, so a milestone renamed after a run that never merged is still bumped", POSIX_GH, () => {
  const w = developWorld("1.5.0");
  const folder = runFolderOf(w.root, "milestone-6-old-name");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "version.json"), recordOf("1.5.0", FILES, SHIPPED_TITLE));
  // Another milestone brought origin/main to the version that the unmerged run recorded.
  merged("milestone-9-other");
  assert.deepEqual(call(w, { title: SHIPPED_TITLE }), resolved("1.6.0", FILES, "Sample v1.6.0"));
  assert.equal(JSON.parse(recordText(w)).shipped, undefined);

  merged("milestone-6-old-name");
  assert.deepEqual(call(w, { title: SHIPPED_TITLE }), { status: 0, line: { ok: true, action: "resolved", to: "1.5.0", title: SHIPPED_TITLE, files: FILES, shipped: "1.5.0" } });

  // A merged pull request of another milestone or from a fork vouches for no folder of this one.
  merged("milestone-66-old-name", "issue/6-old-name");
  assert.deepEqual(call(w, { title: SHIPPED_TITLE }), resolved("1.6.0", FILES, "Sample v1.6.0"));
});

test("a read of the merged pull requests that fails is a stop with the probe's text, and only a call that has an earlier record reads them", POSIX_GH, () => {
  const w = developWorld("1.5.0");
  fs.writeFileSync(path.join(ghStub.dir, "table.json"), JSON.stringify([]));
  const asked = ghStub.argv().length;
  assert.deepEqual(call(w, { title: SHIPPED_TITLE }), resolved("1.6.0", FILES, "Sample v1.6.0"));
  assert.equal(ghStub.argv().length, asked, "no earlier record, so gh was never started");
  const folder = runFolderOf(w.root, "milestone-6-old-name");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "version.json"), recordOf("1.5.0", FILES, SHIPPED_TITLE));
  const r = call(w, { title: SHIPPED_TITLE });
  assert.equal(r.status, 1);
  assert.match(r.line.stop, /^gh pr list: /);
});

test("the highest version of the targets on origin/main is the one the bump applies to, and a target that main lacks holds none", () => {
  const w = world({ manifest: null, versionFiles: DEVELOP, main: { "package.json": PACKAGE("1.3.0"), "VERSION.txt": "v=1.3.1\n" } });
  put(w, "package.json", PACKAGE("0.0.1"));
  assert.deepEqual(call(w, { title: "Sample v1.3.1" }), resolved("1.3.2", ["package.json", "VERSION.txt"], "Sample v1.3.2"));

  const half = world({ manifest: null, versionFiles: DEVELOP, main: { "VERSION.txt": "v=1.3.1\n" } });
  put(half, "package.json", PACKAGE("1.9.0"));
  assert.deepEqual(call(half, { title: "Sample v1.3.1" }), resolved("1.3.2", ["package.json", "VERSION.txt"], "Sample v1.3.2"));

  const none = world({ manifest: null, versionFiles: DEVELOP });
  put(none, "package.json", PACKAGE("1.9.0"));
  put(none, "VERSION.txt", "v=1.9.0\n");
  assert.deepEqual(call(none, { title: "Sample v1.3.1" }), resolved("1.3.1", ["package.json", "VERSION.txt"], "Sample v1.3.1"));
});

test("a target of origin/main in a nested folder is read from its blob", () => {
  const w = world({ manifest: null, versionFiles: { "Apps/Sample/Info.txt": { pattern: "^v=(.*)$" } }, main: { "Apps/Sample/Info.txt": "v=1.4.0\n" } });
  put(w, "Apps/Sample/Info.txt", "v=0.0.1\n");
  assert.deepEqual(call(w, { title: "Sample v1.4.0" }), resolved("1.5.0", ["Apps/Sample/Info.txt"], "Sample v1.5.0"));
});

test("a target of origin/main that is a link, a target that cannot be parsed there and a target that is a folder there are stops", POSIX, () => {
  const link = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] } }, main: { "real.json": '{"version":"1.4.0"}\n', "a.json": { link: "real.json" } } });
  fs.rmSync(path.join(link.root, "a.json"));
  put(link, "a.json", '{"version":"1.2.0"}\n');
  assert.deepEqual(call(link, { title: "Sample v1.4.0" }), stopLine("a.json: is a link or no regular file on origin/main"));
  assert.equal(recordText(link), null);

  const bad = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] } }, main: { "a.json": '{"version":"latest"}\n' } });
  put(bad, "a.json", '{"version":"1.2.0"}\n');
  assert.deepEqual(call(bad, { title: "Sample v1.4.0" }), stopLine('a.json: "latest" is not a version'));

  const folder = world({ manifest: null, versionFiles: { "a.json": { json: ["/version"] } }, main: { "a.json/x.txt": "x\n" } });
  fs.rmSync(path.join(folder.root, "a.json"), { recursive: true });
  put(folder, "a.json", '{"version":"1.2.0"}\n');
  assert.deepEqual(call(folder, { title: "Sample v1.4.0" }), stopLine("a.json: is a link or no regular file on origin/main"));
});

test("readHeld returns the highest version of each target that origin/main holds, in target order, and nothing for a target it lacks", () => {
  const files = { "a.json": { json: ["/version", "/also"] }, "b.txt": { pattern: "^v=(.*)$" }, "c.txt": { pattern: "^v=(.*)$" } };
  const w = world({ manifest: null, versionFiles: files, main: { "a.json": '{"version":"1.2.0","also":"1.4.0"}\n', "c.txt": "v=1.1.0\nv=1.3.0\n" } });
  assert.deepEqual(readHeld((...args) => spawnSync(...args), w.root, readConfig(w.root), "main"), [
    { name: "a.json", value: "1.4.0" },
    { name: "c.txt", value: "1.3.0" },
  ]);
  const plugin = world();
  assert.deepEqual(readHeld((...args) => spawnSync(...args), plugin.root, readConfig(plugin.root), "main"), []);
});

test("replan applies the bump of the record's own title to what the integration branch holds now, and the same input gives the same answer", () => {
  const files = [MANIFEST];
  const record = { to: "1.3.1", title: "Sample v1.3.1", files };
  const held = (v) => [{ name: MANIFEST, value: v }];
  assert.deepEqual(replan(record, held("1.3.0")), { to: "1.3.1", title: "Sample v1.3.1" });
  assert.deepEqual(replan(record, held("1.3.1")), { to: "1.3.2", title: "Sample v1.3.2" });
  assert.deepEqual(replan(record, []), { to: "1.3.1", title: "Sample v1.3.1" });
  // A rerun after the record moved up reads the same bump: patch stays patch and minor stays minor.
  assert.deepEqual(replan({ to: "1.3.2", title: "Sample v1.3.2", files }, held("1.3.1")), { to: "1.3.2", title: "Sample v1.3.2" });
  assert.deepEqual(replan({ to: "1.5.0", title: "Sample v1.5.0", files }, held("1.4.0")), { to: "1.5.0", title: "Sample v1.5.0" });
  assert.deepEqual(replan({ to: "1.5.0", title: "Sample v1.5.0", files }, held("1.5.0")), { to: "1.6.0", title: "Sample v1.6.0" });
  assert.deepEqual(replan({ to: "1.4.0", title: "1.4", files }, held("1.4.0")), { to: "1.5.0", title: "1.5.0" });
});

test("replan holds a record that names an earlier ship at what the integration branch holds, and plans from the title again when the branch no longer holds that ship", () => {
  const files = [MANIFEST];
  const held = (v) => [{ name: MANIFEST, value: v }];
  const record = { to: "1.5.0", title: "Sample v1.5.0", files, shipped: "1.5.0" };
  assert.deepEqual(replan(record, held("1.5.0")), { to: "1.5.0", title: "Sample v1.5.0" });
  assert.deepEqual(replan(record, held("1.6.0")), { to: "1.6.0", title: "Sample v1.5.0" });
  assert.deepEqual(replan(record, held("1.4.0")), { to: "1.5.0", title: "Sample v1.5.0" });
  assert.deepEqual(replan(record, []), { to: "1.5.0", title: "Sample v1.5.0" });
  assert.deepEqual(replan({ ...record, shipped: "latest" }, held("1.5.0")), { to: "1.6.0", title: "Sample v1.6.0" });
});

test("replan sets a record with no plain title version as it stands and stops when the integration branch holds a higher one", () => {
  const files = [MANIFEST];
  const held = (v) => [{ name: MANIFEST, value: v }];
  assert.deepEqual(replan({ to: "1.3.0", files }, held("1.2.0")), { to: "1.3.0", title: undefined });
  assert.deepEqual(replan({ to: "1.3.0", files }, held("1.3.0")), { to: "1.3.0", title: undefined });
  assert.throws(
    () => replan({ to: "1.3.0", files }, held("1.4.0")),
    (err) => err instanceof StopError && err.message === `${MANIFEST} holds 1.4.0, the title names 1.3.0`,
  );
  const rc = { to: "1.4.0-rc.1", title: "Sample v1.4.0-rc.1", files };
  assert.deepEqual(replan(rc, held("1.3.0")), { to: "1.4.0-rc.1", title: "Sample v1.4.0-rc.1" });
  assert.throws(
    () => replan(rc, held("1.4.0")),
    (err) => err instanceof StopError && err.message === `${MANIFEST} holds 1.4.0, the title names 1.4.0-rc.1`,
  );
});

test("version.js requires Node built-ins and the plugin's own scripts only", () => {
  const text = fs.readFileSync(VERSION, "utf8");
  for (const [, id] of text.matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || id.startsWith("./"), id);
});
