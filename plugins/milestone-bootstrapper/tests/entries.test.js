"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readText: read } = require("../scripts/consumer.js");
const { scan } = require("../scripts/write-project-docs.js");

const PLUGIN = path.join(__dirname, "..");
const PLAN_DIR = path.join(PLUGIN, "skills", "plan");
const PLAN_REFS = path.join(PLAN_DIR, "references");
const FIXTURES = path.join(__dirname, "fixtures", "live-check");

function readJson(name) {
  return JSON.parse(read(path.join(PLUGIN, "contracts", name)));
}

const CONFIG_FILES = ["driver.json", "feeder.json", "designer.json"];
const SCHEMAS = Object.fromEntries(
  CONFIG_FILES.map((file) => {
    const schema = readJson(file.replace(".json", ".schema.json"));
    return [
      file,
      {
        keys: Object.keys(schema.keys),
        retired: Object.keys(schema.retired),
      },
    ];
  }),
);
const DOCS = readJson("standing-docs.json");
const SETUP_ENTRIES = [
  "labels",
  "branches",
  "ci",
  "claude-md-pointer",
  ".worktreeinclude",
];

const CONTRACT = { schemas: SCHEMAS, docs: DOCS, setup: SETUP_ENTRIES };

// ---- entries.md ----

const FIRST_CELL_CODE = /^`([^`]+)`$/;

function splitRow(line) {
  const cells = [];
  let cur = "";
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (body[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += body[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

// The id of a row is its group plus its first cell, so a key shared by two schemas needs two rows.
function entryIds(contract) {
  const ids = new Map();
  for (const [file, { keys, retired }] of Object.entries(contract.schemas)) {
    for (const key of keys) ids.set(`${file}:${key}`, "live");
    for (const key of retired) {
      if (!ids.has(`${file}:${key}`)) ids.set(`${file}:${key}`, "retired");
    }
  }
  for (const [doc, headings] of Object.entries(contract.docs)) {
    for (const heading of headings) ids.set(`${doc}#${heading}`, "live");
  }
  for (const name of contract.setup) ids.set(`setup:${name}`, "live");
  return ids;
}

function groupId(title, contract) {
  if (Object.hasOwn(contract.schemas, title)) return { kind: "config", title };
  if (Object.hasOwn(contract.docs, title)) return { kind: "doc", title };
  return { kind: "setup", title };
}

// Returns the list of problems; an empty list means entries.md is complete and has no stray row.
function checkEntries(text, contract) {
  const problems = [];
  const known = entryIds(contract);
  const seen = new Map();
  let group = null;
  let header = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const h2 = /^## (.+)$/.exec(line);
    if (h2) {
      group = groupId(h2[1].trim(), contract);
      header = null;
      continue;
    }
    if (!line.startsWith("|") || group === null) continue;
    const cells = splitRow(line);
    if (header === null) {
      header = cells;
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const code = FIRST_CELL_CODE.exec(cells[0]);
    if (!code) {
      problems.push(`first cell is not a code span: ${cells[0]}`);
      continue;
    }
    const name = code[1];
    let id;
    if (group.kind === "config") id = `${group.title}:${name}`;
    else if (group.kind === "doc") id = `${group.title}#${name}`;
    else id = `setup:${name}`;
    if (cells.length !== header.length)
      problems.push(
        `row ${id} has ${cells.length} cells, the header has ${header.length}`,
      );
    seen.set(id, (seen.get(id) || 0) + 1);
  }
  for (const [id, count] of seen) {
    const state = known.get(id);
    if (state === undefined)
      problems.push(`row names ${id}, which is not a key or heading`);
    else if (state === "retired") problems.push(`row names retired key ${id}`);
    else if (count > 1) problems.push(`${count} rows for ${id}`);
  }
  for (const [id, state] of known) {
    if (state === "live" && !seen.has(id)) problems.push(`no row for ${id}`);
  }
  return problems;
}

const ENTRIES = read(path.join(PLAN_REFS, "entries.md"));

test("every heading of the six standing docs is unique across the docs", () => {
  const all = Object.values(DOCS).flat();
  assert.equal(all.length, 36);
  assert.equal(new Set(all).size, 36);
});

test("entries.md holds exactly one row for every key, heading and setup entry", () => {
  assert.deepEqual(checkEntries(ENTRIES, CONTRACT), []);
});

test("entries.md has rows for the entries the issue names", () => {
  const ids = new Set(
    ENTRIES.split("\n")
      .filter((l) => l.startsWith("| `"))
      .map((l) => FIRST_CELL_CODE.exec(splitRow(l)[0])[1]),
  );
  for (const name of [
    "labels",
    "branches",
    "ci",
    "protectedBranchProtection",
    "integrationBranchProtection",
    "claude-md-pointer",
    "permissionRules",
    ".worktreeinclude",
  ]) {
    assert.ok(ids.has(name), `no row for ${name}`);
  }
});

test("the labels and permission rules rows point at the plugin contract files", () => {
  assert.match(ENTRIES, /\$\{CLAUDE_PLUGIN_ROOT\}\/contracts\/labels\.json/);
  assert.match(
    ENTRIES,
    /\$\{CLAUDE_PLUGIN_ROOT\}\/contracts\/permission-rules\.json/,
  );
});

test("a retired key has no row, and a key live in one schema is retired in another", () => {
  assert.ok(SCHEMAS["driver.json"].keys.includes("sourceGlobs"));
  assert.ok(SCHEMAS["feeder.json"].retired.includes("sourceGlobs"));
  assert.ok(!/^\| `integrationProtection` \|/m.test(ENTRIES));
  const withRetired = `${ENTRIES}\n## driver.json\n\n| Entry | Ask | Evidence | Proposal |\n| --- | --- | --- | --- |\n| \`integrationProtection\` | always | x | y |\n`;
  assert.ok(
    checkEntries(withRetired, CONTRACT).some((p) =>
      p.includes("retired key driver.json:integrationProtection"),
    ),
  );
});

test("the checker fails on a removed row, a duplicated row and an added row", () => {
  const lines = ENTRIES.split("\n");
  const at = lines.findIndex((l) => l.startsWith("| `unitTestCmd` |"));
  assert.ok(at > 0);

  const removed = lines.filter((_, i) => i !== at).join("\n");
  assert.deepEqual(checkEntries(removed, CONTRACT), [
    "no row for driver.json:unitTestCmd",
  ]);

  const duplicated = [
    ...lines.slice(0, at + 1),
    lines[at],
    ...lines.slice(at + 1),
  ].join("\n");
  assert.deepEqual(checkEntries(duplicated, CONTRACT), [
    "2 rows for driver.json:unitTestCmd",
  ]);

  const added = [
    ...lines.slice(0, at + 1),
    "| `notAKey` | always | x | y |",
    ...lines.slice(at + 1),
  ].join("\n");
  assert.deepEqual(checkEntries(added, CONTRACT), [
    "row names driver.json:notAKey, which is not a key or heading",
  ]);

  const headingAt = lines.findIndex((l) => l.startsWith("| `Naming` |"));
  assert.ok(headingAt > 0);
  const noHeading = lines.filter((_, i) => i !== headingAt).join("\n");
  assert.deepEqual(checkEntries(noHeading, CONTRACT), [
    "no row for conventions.md#Naming",
  ]);
});

test("a key shared by two schemas needs a row in each", () => {
  const lines = ENTRIES.split("\n");
  const at = lines.findIndex((l) => l.startsWith("| `versioning` |"));
  assert.ok(at > 0);
  const removed = lines.filter((_, i) => i !== at).join("\n");
  assert.deepEqual(checkEntries(removed, CONTRACT), [
    "no row for driver.json:versioning",
  ]);
});

// ---- the versionFiles row ----

function versionFilesRow(text = ENTRIES) {
  const rows = text
    .split("\n")
    .filter((l) => l.startsWith("| `versionFiles` |"));
  assert.equal(rows.length, 1, "entries.md holds one versionFiles row");
  return splitRow(rows[0]);
}

// RFC 6901: the empty pointer is the whole document, `~1` is `/` and `~0` is `~`, in that order.
function resolvePointer(doc, pointer) {
  if (pointer === "") return { found: true, value: doc };
  assert.ok(pointer.startsWith("/"), `pointer ${pointer} does not start with /`);
  let cur = doc;
  for (const raw of pointer.slice(1).split("/")) {
    const token = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cur)) {
      if (!/^(?:0|[1-9]\d*)$/.test(token) || Number(token) >= cur.length)
        return { found: false };
      cur = cur[Number(token)];
    } else if (cur !== null && typeof cur === "object" && Object.hasOwn(cur, token)) {
      cur = cur[token];
    } else {
      return { found: false };
    }
  }
  return { found: true, value: cur };
}

// A source with one capturing group makes the empty-string match of `<source>|` hold two entries.
const groupCount = (source) => new RegExp(`${source}|`).exec("").length - 1;
const capturesOf = (source, text) =>
  Array.from(text.matchAll(new RegExp(source, "gm")), (m) => m[1]);

const PYPROJECT_STATIC = String.raw`^\[project\][^\n]*\n(?:(?!\[)[^\n]*\n)*?version = "([^"]*)"`;
const PYTHON_ATTR = String.raw`^__version__ = "([^"]*)"`;
const DOTNET_VERSION = String.raw`<PropertyGroup(?:\s[^>]*)?>(?:(?!</PropertyGroup>)[\s\S])*?<Version>([^<]*)</Version>`;
const MAUI_DISPLAY =
  "<ApplicationDisplayVersion>([^<]*)</ApplicationDisplayVersion>";
const MAUI_PLIST = String.raw`<key>CFBundleShortVersionString</key>\s*<string>([^<$]*)</string>`;
const XCCONFIG = String.raw`^MARKETING_VERSION = ([0-9][^\s/;]*)`;
const PBXPROJ = String.raw`MARKETING_VERSION = "?([0-9][^";\s]*)"?;`;
const GEM = String.raw`^\s*VERSION = "([^"]*)"`;

const lockfile = (extra) =>
  JSON.stringify({ name: "sample-app", version: "1.4.2", ...extra });

// Each case is one table row of the brief: the files the repo shows and the targets the row proposes.
const VERSION_CASES = [
  {
    name: "package.json with a lockfile under an app root",
    files: {
      "web/package.json": JSON.stringify({
        name: "sample-app",
        version: "1.4.2",
        config: { version: "9.9.9" },
      }),
      "web/package-lock.json": lockfile({
        lockfileVersion: 3,
        packages: { "": { name: "sample-app", version: "1.4.2" } },
      }),
    },
    targets: {
      "web/package.json": { json: ["/version"] },
      "web/package-lock.json": { json: ["/version", "/packages//version"] },
    },
  },
  {
    name: "pyproject.toml with a static version",
    files: {
      "pyproject.toml": [
        "[build-system]",
        'requires = ["setuptools"]',
        "",
        "[tool.poetry]",
        'version = "9.9.9"',
        "",
        "[project]",
        'name = "sample-app"',
        'version = "1.4.2"',
        "dependencies = []",
        "",
        "[tool.other]",
        'version = "7.7.7"',
        "",
      ].join("\n"),
    },
    targets: {
      "pyproject.toml": { pattern: PYPROJECT_STATIC, captures: ["1.4.2"] },
    },
  },
  {
    name: "pyproject.toml with a setuptools attr",
    files: {
      "pyproject.toml": [
        "[project]",
        'name = "sample-app"',
        'dynamic = ["version"]',
        "",
        "[tool.setuptools.dynamic]",
        'version = { attr = "sample_app.__version__" }',
        "",
      ].join("\n"),
      "src/sample_app/__init__.py": [
        '"""Sample."""',
        "",
        '__version__ = "1.4.2"',
        "",
        "def show():",
        '    __version__ = "0.0.1"',
        "",
      ].join("\n"),
    },
    targets: {
      "src/sample_app/__init__.py": { pattern: PYTHON_ATTR, captures: ["1.4.2"] },
    },
  },
  {
    name: ".NET props and csproj",
    files: {
      "Directory.Build.props": [
        "<Project>",
        "  <PropertyGroup>",
        "    <Version>1.4.2</Version>",
        "    <AssemblyVersion>1.4.0.0</AssemblyVersion>",
        "    <VersionPrefix>1.4</VersionPrefix>",
        "  </PropertyGroup>",
        "</Project>",
        "",
      ].join("\n"),
      "src/SampleApp/SampleApp.csproj": [
        '<Project Sdk="Microsoft.NET.Sdk">',
        "  <PropertyGroup>",
        "    <TargetFramework>net10.0</TargetFramework>",
        "    <Version>1.4.2</Version>",
        "    <AssemblyVersion>1.4.0.0</AssemblyVersion>",
        "  </PropertyGroup>",
        "  <ItemGroup>",
        '    <PackageReference Include="Sample.Lib" Version="9.9.9" />',
        '    <PackageReference Include="Sample.Other">',
        "      <Version>9.9.9</Version>",
        "    </PackageReference>",
        "  </ItemGroup>",
        "</Project>",
        "",
      ].join("\n"),
    },
    targets: {
      "Directory.Build.props": { pattern: DOTNET_VERSION, captures: ["1.4.2"] },
      "src/SampleApp/SampleApp.csproj": {
        pattern: DOTNET_VERSION,
        captures: ["1.4.2"],
      },
    },
  },
  {
    name: "MAUI csproj and Info.plist",
    files: {
      "SampleApp/SampleApp.csproj": [
        "<Project>",
        "  <PropertyGroup>",
        "    <ApplicationDisplayVersion>1.4.2</ApplicationDisplayVersion>",
        "    <ApplicationVersion>7</ApplicationVersion>",
        "  </PropertyGroup>",
        "</Project>",
        "",
      ].join("\n"),
      "SampleApp/Platforms/iOS/Info.plist": [
        '<plist version="1.0">',
        "<dict>",
        "  <key>CFBundleShortVersionString</key>",
        "  <string>1.4.2</string>",
        "  <key>CFBundleVersion</key>",
        "  <string>7</string>",
        "</dict>",
        "</plist>",
        "",
      ].join("\n"),
    },
    targets: {
      "SampleApp/SampleApp.csproj": { pattern: MAUI_DISPLAY, captures: ["1.4.2"] },
      "SampleApp/Platforms/iOS/Info.plist": {
        pattern: MAUI_PLIST,
        captures: ["1.4.2"],
      },
    },
  },
  {
    name: "xcconfig",
    files: {
      "Config/Shared.xcconfig": [
        "// Shared",
        "MARKETING_VERSION = 1.4.2  // marketing   ",
        "CURRENT_PROJECT_VERSION = 42",
        "PRODUCT_NAME = SampleApp",
        "",
      ].join("\n"),
    },
    targets: {
      "Config/Shared.xcconfig": { pattern: XCCONFIG, captures: ["1.4.2"] },
    },
  },
  {
    name: "pbxproj with three MARKETING_VERSION settings",
    files: {
      "SampleApp.xcodeproj/project.pbxproj": [
        "buildSettings = {",
        "\tCURRENT_PROJECT_VERSION = 42;",
        "\tMARKETING_VERSION = 1.4.2;",
        "};",
        "buildSettings = {",
        "\tCURRENT_PROJECT_VERSION = 42;",
        "\tMARKETING_VERSION = 1.4.1;",
        "};",
        "buildSettings = {",
        "\tCURRENT_PROJECT_VERSION = 42;",
        '\tMARKETING_VERSION = "1.4.2";',
        "};",
        "",
      ].join("\n"),
    },
    targets: {
      "SampleApp.xcodeproj/project.pbxproj": {
        pattern: PBXPROJ,
        captures: ["1.4.2", "1.4.1", "1.4.2"],
      },
    },
  },
  {
    name: "gem version.rb",
    files: {
      "lib/sample_app/version.rb": [
        "module SampleApp",
        '  RUBY_VERSION = "3.0"',
        '  VERSION = "1.4.2"',
        "end",
        "",
      ].join("\n"),
    },
    targets: {
      "lib/sample_app/version.rb": { pattern: GEM, captures: ["1.4.2"] },
    },
  },
  {
    name: "a plugin manifest beside another entry",
    files: {
      ".claude-plugin/plugin.json": JSON.stringify({
        name: "sample-plugin",
        version: "1.4.2",
      }),
      "package.json": JSON.stringify({ name: "sample-app", version: "1.4.2" }),
    },
    targets: {
      ".claude-plugin/plugin.json": { json: ["/version"] },
      "package.json": { json: ["/version"] },
    },
  },
];

// A file the proposed edit type cannot read is left out, so the type must match nothing in it.
const UNREADABLE = [
  {
    name: "a [project] table with dynamic version beside a [tool.poetry] version",
    source: PYPROJECT_STATIC,
    text: [
      "[project]",
      'name = "sample-app"',
      'dynamic = ["version"]',
      "",
      "[tool.poetry]",
      'version = "9.9.9"',
      "",
    ].join("\n"),
  },
  {
    name: "an Info.plist whose CFBundleShortVersionString is a variable",
    source: MAUI_PLIST,
    text: [
      "<dict>",
      "  <key>CFBundleShortVersionString</key>",
      "  <string>$(MARKETING_VERSION)</string>",
      "  <key>CFBundleVersion</key>",
      "  <string>7</string>",
      "</dict>",
      "",
    ].join("\n"),
  },
  {
    name: "a version.rb holding only a RUBY_VERSION",
    source: GEM,
    text: ["module SampleApp", '  RUBY_VERSION = "3.0"', "end", ""].join("\n"),
  },
  {
    name: "an xcconfig whose MARKETING_VERSION is a variable",
    source: XCCONFIG,
    text: ["MARKETING_VERSION = $(inherited)", "PRODUCT_NAME = SampleApp", ""].join("\n"),
  },
];

const patternTargets = () =>
  VERSION_CASES.flatMap((c) =>
    Object.entries(c.targets)
      .filter(([, t]) => t.pattern !== undefined)
      .map(([file, t]) => ({ name: c.name, file, files: c.files, ...t })),
  );

// The Proposal cell must hold each source in a code span, so a changed cell fails the check.
function sourceProblems(cell) {
  return [...new Set(patternTargets().map((t) => t.pattern))]
    .filter((source) => !cell.includes(`\`${source}\``))
    .map((source) => `lacks ${source}`);
}

test("the versionFiles row stands directly after the driver.json versioning row", () => {
  const lines = ENTRIES.split("\n");
  const start = lines.indexOf("## driver.json");
  assert.ok(start >= 0);
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  const table = lines.slice(start, end);
  const at = table.findIndex((l) => l.startsWith("| `versioning` |"));
  assert.ok(at > 0);
  assert.ok(table[at + 1].startsWith("| `versionFiles` |"));
  const cells = versionFilesRow();
  assert.equal(cells.length, 4);
  assert.equal(cells[1], "when shown");
  assert.ok(cells[2].startsWith("An existing driver.json value"));
});

test("an existing versionFiles value is the proposal, and a value that is not an object is TBD by the top rule", () => {
  const cells = versionFilesRow();
  assert.ok(
    cells[3].startsWith(
      "An existing value is the proposal and no clause below replaces it",
    ),
  );
  const schema = JSON.parse(
    read(path.join(PLUGIN, "contracts", "driver.schema.json")),
  );
  assert.equal(schema.keys.versionFiles.type, "object");
  assert.match(
    ENTRIES,
    /An existing value its schema refuses \(type, enum or range\) is `\[TBD\]` naming what the schema accepts/,
  );
});

test("the versionFiles Evidence cell lists the files the row reads", () => {
  const evidence = versionFilesRow()[2];
  for (const name of [
    "`package.json`",
    "`package-lock.json`",
    "`pyproject.toml`",
    "`Directory.Build.props`",
    "`*.csproj`",
    "`Platforms/*/Info.plist`",
    "`*.xcconfig`",
    "`*.xcodeproj/project.pbxproj`",
    "`lib/<name>/version.rb`",
    "`.claude-plugin/plugin.json`",
    "`setuptools_scm`",
    "`hatch-vcs`",
    "`MinVer`",
    "Nerdbank.GitVersioning",
    "the Versioning section of `.project/conventions.md`",
    "human-written evidence",
    "never writes",
  ]) {
    assert.ok(evidence.includes(name), `the Evidence cell lacks ${name}`);
  }
});

test("every proposed key is a repo-relative path and the cell says how the paths and values are formed", () => {
  for (const c of VERSION_CASES) {
    for (const [key, target] of Object.entries(c.targets)) {
      assert.ok(!key.startsWith("/"), `${key} starts with /`);
      assert.ok(!key.split("/").includes(".."), `${key} holds ..`);
      assert.ok(Object.hasOwn(c.files, key), `${c.name}: no fixture file ${key}`);
      assert.deepEqual(
        Object.keys(target).filter((k) => k === "json" || k === "pattern"),
        [Object.hasOwn(target, "json") ? "json" : "pattern"],
        `${key} holds one edit type`,
      );
    }
  }
  const cell = versionFilesRow()[3];
  for (const phrase of [
    "each key a path relative to the repo root with no leading `/` and no `..`",
    "prefixed by its app root as `sourceGlobs` is",
    "each value one edit type",
    "the plan's Value holds the object as JSON with each backslash doubled",
  ]) {
    assert.ok(cell.includes(phrase), `the Proposal cell lacks ${phrase}`);
  }
});

test("a proposed pattern value survives the JSON of a plan Value with each backslash doubled", () => {
  const value = Object.fromEntries(
    patternTargets().map((t) => [t.file, { pattern: t.pattern }]),
  );
  const json = JSON.stringify(value);
  assert.ok(json.includes("\\\\[project\\\\]"));
  assert.deepEqual(JSON.parse(json), value);
});

test("every json proposal is an array of JSON Pointers that resolve in its fixture", () => {
  let checked = 0;
  for (const c of VERSION_CASES) {
    for (const [key, target] of Object.entries(c.targets)) {
      if (target.json === undefined) continue;
      assert.ok(Array.isArray(target.json) && target.json.length > 0);
      const doc = JSON.parse(c.files[key]);
      for (const pointer of target.json) {
        assert.ok(pointer.startsWith("/"), `${pointer} does not start with /`);
        assert.deepEqual(resolvePointer(doc, pointer), {
          found: true,
          value: "1.4.2",
        });
        checked++;
      }
    }
  }
  assert.equal(checked, 5);
});

test("the pointer resolver follows RFC 6901 and the lockfile versions differ by lockfileVersion", () => {
  const doc = {
    foo: ["bar", "baz"],
    "": 0,
    "a/b": 1,
    "c%d": 2,
    " ": 7,
    "m~n": 8,
  };
  assert.deepEqual(resolvePointer(doc, ""), { found: true, value: doc });
  assert.deepEqual(resolvePointer(doc, "/foo/0"), { found: true, value: "bar" });
  assert.deepEqual(resolvePointer(doc, "/"), { found: true, value: 0 });
  assert.deepEqual(resolvePointer(doc, "/a~1b"), { found: true, value: 1 });
  assert.deepEqual(resolvePointer(doc, "/c%d"), { found: true, value: 2 });
  assert.deepEqual(resolvePointer(doc, "/ "), { found: true, value: 7 });
  assert.deepEqual(resolvePointer(doc, "/m~0n"), { found: true, value: 8 });
  assert.equal(resolvePointer(doc, "/foo/2").found, false);
  assert.equal(resolvePointer(doc, "/foo/01").found, false);

  const v3 = JSON.parse(
    lockfile({
      lockfileVersion: 3,
      packages: { "": { name: "sample-app", version: "1.4.2" } },
    }),
  );
  assert.equal(resolvePointer(v3, "/version").value, "1.4.2");
  assert.equal(resolvePointer(v3, "/packages//version").value, "1.4.2");

  const v1 = JSON.parse(lockfile({ lockfileVersion: 1, dependencies: {} }));
  assert.equal(resolvePointer(v1, "/version").value, "1.4.2");
  assert.equal(resolvePointer(v1, "/packages//version").found, false);

  const noVersion = JSON.parse(
    JSON.stringify({ name: "sample-app", config: { version: "9.9.9" } }),
  );
  assert.equal(resolvePointer(noVersion, "/version").found, false);

  assert.ok(
    versionFilesRow()[3].includes(
      "whichever of `/version` and `/packages//version` it holds",
    ),
  );
});

test("every pattern proposal has one capturing group and captures the intended value and nothing else", () => {
  const targets = patternTargets();
  assert.equal(targets.length, 9);
  for (const t of targets) {
    assert.equal(groupCount(t.pattern), 1, `${t.pattern} has one group`);
    assert.deepEqual(
      capturesOf(t.pattern, t.files[t.file]),
      t.captures,
      `${t.name}: ${t.file}`,
    );
  }
});

// A copy of SPLIT in version.js of the driver, because this test reads nothing of the driver.
const SPLIT = /^([0-9]+(?:\.[0-9]+)*)(?:-([^+]*))?(?:\+.*)?$/;

test("a capture stays a version in full when a comment and trailing spaces follow the value", () => {
  for (const suffix of ["  # comment  ", "  // comment  ", "  <!-- comment -->  "]) {
    for (const t of patternTargets()) {
      const text = t.files[t.file]
        .split("\n")
        .map((line) => (t.captures.some((c) => line.includes(c)) ? line + suffix : line))
        .join("\n");
      const captures = capturesOf(t.pattern, text);
      assert.deepEqual(captures, t.captures, `${t.name}: ${t.file} with ${suffix.trim()}`);
      for (const c of captures) assert.match(c, SPLIT, `${t.file}: ${c}`);
    }
  }
});

// The three sources as they stood before the anchoring, so the confounder fixtures are shown to fail against them.
const OLD_SOURCES = new Map([
  [XCCONFIG, "^MARKETING_VERSION = (.*)$"],
  [PBXPROJ, "MARKETING_VERSION = ([^;]*);"],
  [GEM, String.raw`VERSION = "([^"]*)"`],
]);

test("the confounder fixtures fail against the sources before the anchoring", () => {
  const targets = patternTargets().filter((t) => OLD_SOURCES.has(t.pattern));
  assert.equal(targets.length, OLD_SOURCES.size);
  for (const t of targets) {
    const old = capturesOf(OLD_SOURCES.get(t.pattern), t.files[t.file]);
    assert.notDeepEqual(old, t.captures, `${t.name}: the old source captured ${t.captures}`);
    assert.deepEqual(capturesOf(t.pattern, t.files[t.file]), t.captures, t.name);
  }
  const unreadable = UNREADABLE.filter((u) => OLD_SOURCES.has(u.source));
  assert.equal(unreadable.length, 2);
  for (const u of unreadable) {
    assert.notDeepEqual(capturesOf(OLD_SOURCES.get(u.source), u.text), [], u.name);
    assert.deepEqual(capturesOf(u.source, u.text), [], u.name);
  }
});

test("the decoys stay uncaptured and a file the edit type cannot read matches nothing", () => {
  const all = Object.assign({}, ...VERSION_CASES.map((c) => c.files));
  const captured = patternTargets().flatMap((t) =>
    capturesOf(t.pattern, t.files[t.file]),
  );
  for (const decoy of ["9.9.9", "7.7.7", "1.4.0.0", "0.0.1", "42", "3.0"])
    assert.ok(!captured.includes(decoy), `${decoy} was captured`);
  assert.ok(all["SampleApp/Platforms/iOS/Info.plist"].includes("CFBundleVersion"));
  assert.ok(all["Config/Shared.xcconfig"].includes("CURRENT_PROJECT_VERSION"));
  assert.ok(all["Directory.Build.props"].includes("<AssemblyVersion>"));
  assert.equal(
    capturesOf(PBXPROJ, all["SampleApp.xcodeproj/project.pbxproj"]).length,
    3,
  );
  for (const u of UNREADABLE)
    assert.deepEqual(capturesOf(u.source, u.text), [], u.name);
  const cell = versionFilesRow()[3];
  for (const phrase of [
    "never the child-element `<Version>` of a `<PackageReference>`, `<AssemblyVersion>`, `<VersionPrefix>` or an attribute `Version=\"...\"`",
    "never a `$(...)` variable or `CFBundleVersion`",
    "never `CURRENT_PROJECT_VERSION`",
    "A file whose value its edit type cannot read is left out, because `version.js` stops the run on a target that matches nothing",
    "every match set, because an extension whose version differs from the app's fails upload with ITMS-90473",
  ])
    assert.ok(cell.includes(phrase), `the Proposal cell lacks ${phrase}`);
});

test("the Proposal cell holds every proposed source in a code span, and fails when one changes", () => {
  const cell = versionFilesRow()[3];
  assert.deepEqual(sourceProblems(cell), []);
  for (const source of [PYPROJECT_STATIC, XCCONFIG, PBXPROJ, GEM, MAUI_PLIST]) {
    assert.deepEqual(sourceProblems(cell.replace(`\`${source}\``, "`x`")), [
      `lacks ${source}`,
    ]);
  }
  assert.deepEqual(sourceProblems(cell.replace(PYTHON_ATTR, "x")), [
    `lacks ${PYTHON_ATTR}`,
  ]);
});

test("the Proposal cell leaves the key absent for the default, git-tag versioning and an unlisted stack", () => {
  const cell = versionFilesRow()[3];
  for (const phrase of [
    "A root `.claude-plugin/plugin.json` alone gets no entry, because the default covers it",
    'also given as `{"json": ["/version"]}` when it holds a top-level `version` string, because a `versionFiles` value replaces the default',
    "A `package.json` with no top-level `version` gets no entry",
    "`setuptools_scm`, `hatch-vcs`, `MinVer` and a Nerdbank.GitVersioning `version.json` get no entry, because the version comes from git tags or from the tool's own file at build time",
    "A repo that shows none of these, such as a Rails app, leaves the key absent",
    "except `[TBD]` naming that no version file was found when `feeder.json` holds `versioning: semver`",
    "`versioning: none` or an absent `versioning` leaves the key absent",
  ])
    assert.ok(cell.includes(phrase), `the Proposal cell lacks ${phrase}`);
  assert.ok(!cell.includes("|"));
});

test("entries.test.js requires built-ins and the plugin's own scripts and reads nothing of the driver", () => {
  const self = read(__filename);
  const specifiers = Array.from(
    self.matchAll(/require\(\s*"([^"]+)"/g),
    (m) => m[1],
  );
  assert.ok(specifiers.length >= 5);
  for (const s of specifiers)
    assert.ok(
      s.startsWith("node:") || s.startsWith("../scripts/"),
      `${s} is no built-in`,
    );
  assert.ok(!self.includes(["plugins", "milestone-driver"].join("/")));
});

test("a row with a first cell that is not a code span is reported", () => {
  const bad = ENTRIES.replace("| `stack` |", "| stack |");
  assert.ok(
    checkEntries(bad, CONTRACT).some((p) =>
      p.startsWith("first cell is not a code span"),
    ),
  );
});

test("the checker reads CRLF text", () => {
  assert.deepEqual(checkEntries(ENTRIES.replace(/\n/g, "\r\n"), CONTRACT), []);
});

// ---- SKILL.md ----

const SKILL = read(path.join(PLAN_DIR, "SKILL.md"));

test("SKILL.md is under 500 lines and links both files one level deep", () => {
  assert.ok(SKILL.split("\n").length < 500);
  assert.ok(
    SKILL.includes(
      "[entries.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/entries.md)",
    ),
  );
  assert.ok(
    SKILL.includes(
      "[plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md)",
    ),
  );
});

test("plan holds only SKILL.md and references/, and no file names the old paths", () => {
  assert.deepEqual(fs.readdirSync(PLAN_DIR).sort(), [
    "SKILL.md",
    "references",
  ]);
  assert.deepEqual(fs.readdirSync(PLAN_REFS).sort(), [
    "entries.md",
    "plan-template.md",
  ]);
  const old = [
    ["skills/plan", "entries.md"].join("/"),
    ["skills/plan", "plan-template.md"].join("/"),
  ];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === "tests" ? [] : walk(file);
      return [file];
    });
  for (const file of walk(PLUGIN)) {
    if (!/\.(md|js|json)$/.test(file)) continue;
    const text = read(file);
    for (const needle of old)
      assert.ok(!text.includes(needle), `${file} names ${needle}`);
  }
});

test("SKILL.md frontmatter names the skill, stays model-invocable and carries the trigger phrases", () => {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(SKILL);
  assert.ok(match, "no frontmatter");
  const front = match[1];
  assert.match(front, /^name: plan$/m);
  assert.ok(!SKILL.includes("disable-model-invocation"));
  assert.match(front, /^argument-hint: "\[plan path\]"$/m);
  const description = /^description: (.+)$/m.exec(front);
  assert.ok(description, "no description");
  assert.ok(
    description[1].startsWith(
      "This skill should be used when the user asks to",
    ),
    "description is not in the third person",
  );
  for (const phrase of [
    "set this repo up for the milestone suite",
    "bootstrap this repo",
    "plan the bootstrap",
    "create the bootstrap plan",
  ]) {
    assert.ok(
      description[1].includes(`"${phrase}"`),
      `description lacks "${phrase}"`,
    );
  }
  assert.ok(
    description[1].includes("when .milestone-config/driver.json is missing"),
    "description lacks the missing-driver.json trigger",
  );
  assert.ok(!/milestone-bootstrapper:(?:apply|update)/.test(front));
});

test("SKILL.md names its commands with the plugin root in double quotes", () => {
  assert.match(
    SKILL,
    /"\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/provision-protection\.js" --probe --branch/,
  );
  assert.ok(!/(^|[\s`])scripts\/[\w-]+\.js/.test(SKILL));
});

test("permissionRules is never asked and never offers a declined value", () => {
  const row = ENTRIES.split("\n").find((l) =>
    l.startsWith("| `permissionRules` |"),
  );
  assert.ok(row);
  assert.ok(
    !/captured[^.]*"declined"/.test(row),
    "the row offers captured with a declined value",
  );
  const askStep = SKILL.split("\n").find((l) => l.startsWith("5. **Ask.**"));
  assert.ok(askStep);
  assert.ok(
    !askStep.includes("permissionRules"),
    "step 5 asks about permissionRules",
  );
  assert.ok(
    !TEMPLATE.includes('"declined"'),
    "the template shows a declined value",
  );
});

test("SKILL.md puts no unsafe name in a command and refuses a path that leaves the repo", () => {
  assert.ok(
    SKILL.includes("lists under Allowed characters"),
    "the safe-character stop rule is missing",
  );
  const firstRule = SKILL.split("\n").find((l) =>
    l.startsWith("- A plan path outside the repo"),
  );
  assert.ok(firstRule);
  assert.ok(
    firstRule.includes("a `..` part"),
    "the first stop rule does not refuse a `..` part",
  );
  assert.match(SKILL, /link/i);
  assert.match(SKILL, /every command runs from the root/i);
  assert.match(SKILL, /git -C "<root>"/);
});

test("the ignored-file listing prints an ignored folder as one line", () => {
  const command =
    "git ls-files --others --ignored --exclude-standard --directory";
  assert.ok(SKILL.includes(command));
  assert.ok(ENTRIES.includes(command));
});

test("SKILL.md reads the old plan layout and the moved file as prior answers", () => {
  assert.match(SKILL, /## A\. Project docs/);
  assert.match(SKILL, /## B\. Suite-readiness/);
  assert.match(SKILL, /whole-doc row/);
  assert.match(SKILL, /dropped and asked again/);
});

test("step 6 prints the gh line and step 7 reads no labels", () => {
  const derive = SKILL.split("\n").find((l) => l.startsWith("7. **Derive"));
  assert.ok(derive);
  assert.ok(!/protection probe skipped/.test(derive));
  const probe = SKILL.slice(
    SKILL.indexOf("6. **Probe"),
    SKILL.indexOf("7. **Derive"),
  );
  assert.ok(
    probe.includes(
      "🔴 protection probe skipped: gh is missing or signed out; run gh auth login, then run this step again",
    ),
  );
});

test("the no-manifests rule and the when-shown rule are one rule", () => {
  assert.ok(!SKILL.includes("## Rules"));
  assert.ok(
    !/A repo with no manifests[^\n]*\[TBD\] for every entry it does not show/.test(
      SKILL,
    ),
  );
  assert.match(ENTRIES, /`when shown`[^\n]*the key stays absent/);
  assert.match(
    SKILL,
    /nobody answered is `\[TBD\]`[^\n]*written on a repo that shows nothing, as on any other/,
  );
});

// ---- plan-template.md and the plan format ----

const SECTIONS = [
  "docs",
  "configs",
  "labels",
  "branches",
  "CI",
  "protection",
  "CLAUDE.md pointer",
  "permission rules",
  ".worktreeinclude",
];
const STATES = ["captured", "none", "[TBD]"];
const COLUMNS = ["Entry", "State", "Value", "Evidence"];
const CONFIG_COLUMNS = ["File", ...COLUMNS];
const BLOCK_IDS = new Set(
  Object.entries(DOCS).flatMap(([doc, headings]) =>
    headings.map((h) => `${doc}#${h}`),
  ),
);
const SECTION_ENTRIES = {
  labels: ["labels"],
  branches: ["branches"],
  CI: ["ci"],
  protection: ["protectedBranchProtection", "integrationBranchProtection"],
  "CLAUDE.md pointer": ["claude-md-pointer"],
  "permission rules": ["permissionRules"],
  ".worktreeinclude": [".worktreeinclude"],
};
// The step is the whole value of these rows, so a captured one has an empty Value cell.
const STEP_ROWS = new Set([
  "labels",
  "branches",
  "ci",
  "claude-md-pointer",
  "permissionRules",
]);
const OWN_SECTION_KEYS = new Set([
  "protectedBranchProtection",
  "integrationBranchProtection",
  "permissionRules",
]);

// Returns the list of problems. `complete` demands every block and every row; a sample may hold fewer.
function checkPlan(text, { complete }) {
  const problems = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "# Bootstrap plan")
    problems.push("first line is not the title # Bootstrap plan");

  const { headings } = scan(lines);
  const sections = headings.map((h) => ({
    title: h.text,
    lines: lines.slice(h.idx + 1, h.end),
  }));
  for (const line of lines.slice(
    1,
    headings.length ? headings[0].idx : undefined,
  ))
    if (line !== "") problems.push(`text before the first section: ${line}`);
  const titles = sections.map((s) => s.title);
  const wanted = complete
    ? SECTIONS
    : SECTIONS.filter((s) => titles.includes(s));
  if (
    titles.join("\n") !== wanted.join("\n") ||
    (complete && titles.length !== SECTIONS.length)
  )
    problems.push(
      `sections are ${JSON.stringify(titles)}, not ${JSON.stringify(wanted)} in that order`,
    );

  for (const section of sections) {
    if (section.title === "docs") checkDocs(section.lines, complete, problems);
    else if (section.title === "configs")
      checkTable(section, CONFIG_COLUMNS, complete, problems);
    else if (Object.hasOwn(SECTION_ENTRIES, section.title))
      checkTable(section, COLUMNS, complete, problems);
    else problems.push(`unknown section ${section.title}`);
  }
  return problems;
}

// Names the construct a block's text leaves open, `fence` or `comment`, else null.
function openConstruct(lines) {
  const { unclosedFence, unclosedComment } = scan(lines);
  if (unclosedFence) return "fence";
  return unclosedComment ? "comment" : null;
}

function checkDocs(lines, complete, problems) {
  const blocks = [];
  const { marks } = scan(lines);
  for (const [i, line] of lines.entries()) {
    if (marks[i].hidden && /^ {0,3}##(?:[ \t\r]|$)/.test(line))
      problems.push(`docs hold the line "${line}" inside a fence or comment`);
    const h3 = /^### (.+)$/.exec(line);
    if (h3 && BLOCK_IDS.has(h3[1]) && !marks[i].hidden)
      blocks.push({ id: h3[1], lines: [] });
    else if (blocks.length === 0) {
      if (line !== "")
        problems.push(`docs text before the first block: ${line}`);
    } else blocks[blocks.length - 1].lines.push(line);
  }
  const seen = new Set();
  for (const block of blocks) {
    if (seen.has(block.id)) problems.push(`block ${block.id} appears twice`);
    seen.add(block.id);
    const body = [...block.lines];
    while (body.length && body[body.length - 1] === "") body.pop();
    const state = /^State: (.+)$/.exec(body[0] || "");
    if (!state || !STATES.includes(state[1])) {
      problems.push(
        `block ${block.id} has no State line with one of the three states`,
      );
      continue;
    }
    if (!/^Evidence: \S/.test(body[1] || ""))
      problems.push(`block ${block.id} has no Evidence line`);
    if (body.length > 2 && body[2] !== "")
      problems.push(`block ${block.id} has no blank line after Evidence`);
    const textLines = body.slice(3);
    const hasText = textLines.some((l) => l.trim() !== "");
    if (state[1] === "captured" && !hasText)
      problems.push(`block ${block.id} is captured with no text`);
    if (state[1] === "[TBD]" && hasText)
      problems.push(`block ${block.id} is [TBD] and holds text`);
    const open = openConstruct(textLines);
    if (open) problems.push(`block ${block.id} leaves a ${open} open`);
  }
  if (complete) {
    for (const id of BLOCK_IDS)
      if (!seen.has(id)) problems.push(`no block for ${id}`);
  }
}

function checkTable(section, columns, complete, problems) {
  const rows = section.lines.filter((l) => l !== "");
  const where = section.title;
  for (const line of rows)
    if (!line.startsWith("|"))
      problems.push(`${where}: text outside the table: ${line}`);
  const table = rows.filter((l) => l.startsWith("|"));
  if (table.length === 0) {
    if (complete) problems.push(`${where}: no table`);
    return;
  }
  const header = splitRow(table[0]);
  if (header.join("|") !== columns.join("|"))
    problems.push(`${where}: columns are ${header.join(", ")}`);
  if (!table[1] || !splitRow(table[1]).every((c) => /^-+$/.test(c)))
    problems.push(`${where}: no separator row`);
  const seen = new Set();
  const withFile = columns.length === CONFIG_COLUMNS.length;
  for (const line of table.slice(2)) {
    const cells = splitRow(line);
    if (cells.length !== columns.length) {
      problems.push(
        `${where}: row has ${cells.length} cells, expected ${columns.length}: ${line}`,
      );
      continue;
    }
    const [file, entry, state, value] = withFile ? cells : ["", ...cells];
    const id = withFile ? `${file}:${entry}` : entry;
    if (seen.has(id)) problems.push(`${where}: ${id} appears twice`);
    seen.add(id);
    if ([entry, file].some((c) => c.includes("`")))
      problems.push(`${where}: ${id} has a code span in a name cell`);
    if (withFile) {
      if (!Object.hasOwn(SCHEMAS, file) || !SCHEMAS[file].keys.includes(entry))
        problems.push(`configs: ${id} is not a key of a schema`);
      if (OWN_SECTION_KEYS.has(entry))
        problems.push(`configs: ${id} belongs to its own section`);
    } else if (!SECTION_ENTRIES[where].includes(entry)) {
      problems.push(`${where}: ${entry} is not an entry of this section`);
    }
    if (!STATES.includes(state)) {
      problems.push(`${where}: ${id} has state ${state}`);
      continue;
    }
    if (state !== "captured" && value !== "")
      problems.push(`${where}: ${id} is ${state} with a Value`);
    if (state === "captured" && STEP_ROWS.has(entry)) {
      if (value !== "")
        problems.push(`${where}: ${id} is a step row and holds a Value`);
    } else if (state === "captured" && value === "") {
      problems.push(`${where}: ${id} is captured with an empty Value`);
    } else if (state === "captured") {
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch {
        problems.push(`${where}: ${id} Value is not JSON: ${value}`);
        continue;
      }
      if (
        entry === ".worktreeinclude" &&
        !(Array.isArray(parsed) && parsed.every((s) => typeof s === "string"))
      )
        problems.push(
          `${where}: .worktreeinclude Value is not an array of file names`,
        );
    }
    if (cells[cells.length - 1] === "")
      problems.push(`${where}: ${id} has an empty Evidence cell`);
  }
  if (complete && !withFile) {
    for (const entry of SECTION_ENTRIES[where]) {
      if (!seen.has(entry)) problems.push(`${where}: no row for ${entry}`);
    }
  }
}

const TEMPLATE = read(path.join(PLAN_REFS, "plan-template.md"));

function templateSample() {
  const fence = /```markdown\n([\s\S]*?)\n```/.exec(TEMPLATE);
  assert.ok(fence, "plan-template.md holds no ```markdown sample");
  return fence[1];
}

test("the nine section names appear in plan-template.md in order", () => {
  let from = 0;
  for (const name of SECTIONS) {
    const at = TEMPLATE.indexOf(`\n## ${name}\n`, from);
    assert.ok(at >= 0, `## ${name} is missing or out of order`);
    from = at + 1;
  }
  assert.match(TEMPLATE, /^# Bootstrap plan$/m);
});

test("the sample in plan-template.md parses by the format it defines", () => {
  assert.deepEqual(checkPlan(templateSample(), { complete: false }), []);
});

test("the template sample holds one row of each form", () => {
  const sample = templateSample();
  assert.match(sample, /^\| \S.* \| captured \| \S/m);
  assert.match(sample, /^\| \S.* \| none \| {2}\| \S/m);
  assert.match(sample, /^\| \S.* \| \[TBD\] \| {2}\| \S/m);
  assert.match(sample, /\\\|/);
  assert.match(sample, /^State: none\nEvidence: \S.*\n\nNone\./m);
  assert.match(sample, /^State: none\nEvidence: \S.*\n\n###/m);
});

test("the sample plans of the live-check fixtures parse by the format", () => {
  const found = [];
  for (const dir of fs.readdirSync(FIXTURES, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = path.join(
      FIXTURES,
      dir.name,
      "project",
      ".milestone-config",
      "bootstrap-plan.md",
    );
    if (fs.existsSync(file)) found.push(file);
  }
  assert.ok(found.length >= 3, `found ${found.length} sample plans`);
  for (const file of found) {
    assert.deepEqual(checkPlan(read(file), { complete: true }), [], file);
  }
});

test("the plan checker fails on a wrong title, section order, state, column and block", () => {
  const good = read(
    path.join(
      FIXTURES,
      "fresh-repo-apply",
      "project",
      ".milestone-config",
      "bootstrap-plan.md",
    ),
  );
  assert.deepEqual(checkPlan(good, { complete: true }), []);
  const some = (text, needle) =>
    assert.ok(
      checkPlan(text, { complete: true }).some((p) => p.includes(needle)),
      needle,
    );

  some(good.replace("# Bootstrap plan", "# Plan"), "title");
  some(good.replace("## labels", "## branch labels"), "unknown section");
  some(
    good
      .replace("## labels", "## XX")
      .replace("## branches", "## labels")
      .replace("## XX", "## branches"),
    "sections are",
  );
  some(
    good.replace(
      "| driver.json | integrationBranch | captured |",
      "| driver.json | integrationBranch | maybe |",
    ),
    "state maybe",
  );
  some(good.replace("| File | Entry |", "| Entry | File |"), "columns are");
  some(
    good.replace("### conventions.md#Naming\n", ""),
    "no block for conventions.md#Naming",
  );
  some(good.replace("State: [TBD]\n", "State: pending\n"), "no State line");
  some(good.replace('| "develop" |', "| develop |"), "not JSON");
  some(
    good.replace("| driver.json | sourceGlobs", "| driver.json | notAKey"),
    "not a key of a schema",
  );
  some(
    good.replace("| labels | none |  |", "| labels | none | x |"),
    "none with a Value",
  );
  some(
    good.replace(
      "| permissionRules | none |  | not used here |",
      '| permissionRules | captured | "declined" | x |',
    ),
    "step row and holds a Value",
  );
  assert.ok(
    checkPlan(
      good.replace(
        "## configs\n",
        "### conventions.md#Naming\nState: none\nEvidence: x\n\n## configs\n",
      ),
      { complete: true },
    ).some((p) => p.includes("appears twice")),
  );
});

test("a ### line that is not one of the 36 is part of the block text", () => {
  const plan = [
    "# Bootstrap plan",
    "",
    "## docs",
    "",
    "### conventions.md#Naming",
    "State: captured",
    "Evidence: src/index.js",
    "",
    "Every identifier is camelCase.",
    "",
    "### Notes",
    "Kept in the text.",
    "",
  ].join("\n");
  assert.deepEqual(checkPlan(plan, { complete: false }), []);
});

test("an escaped pipe in a cell reads back as a pipe", () => {
  assert.deepEqual(splitRow("| a \\| b | c |"), ["a | b", "c"]);
  assert.deepEqual(splitRow("| a |  | c |"), ["a", "", "c"]);
});

// ---- the rules the review added to SKILL.md and plan-template.md ----

// The plugin root sentence stands before the stop rules, so before the first command.
const PLAN_SKILL_RULES = [
  "The plugin root is `${CLAUDE_PLUGIN_ROOT}`",
  "as the variable CLAUDE_PLUGIN_ROOT, which the shell does not hold",
  "only a SKILL.md is substituted",
  "in every command and every read",
  "Exit 128 with `fatal: not a git repository` on stderr means the working directory is the root",
  "Any other exit ends the run with its stderr line",
  "Read [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) before step 1, because the allowed character set and every line of the plan are defined there",
  "and [entries.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/entries.md) before step 2, because it lists every entry with the evidence to look for",
  "a character outside the set that [plan-template.md](${CLAUDE_PLUGIN_ROOT}/skills/plan/references/plan-template.md) lists under Allowed characters",
  "A plan path under `.git/` ends the run with `refused: <path> is under .git/`",
  "Before anything is created or any question is asked, read the file at the plan path when it exists",
  "its first line (a BOM stripped) is not `# Bootstrap plan` and it holds no `## A. Project docs` heading",
  "`refused: <path> is not a bootstrap plan`",
  "(`test -L` exits 0 and `test -e` exits 1) is refused the same way",
  'when that real path is not inside `realpath "<root>"`',
  '`realpath ".milestone-config"` must print a path inside `realpath "<root>"`',
  "`refused: .milestone-config resolves outside the repo`",
  "counts as an answer only for an entry that a human answers",
  "its Ask in entries.md is not `never` and it is no setup row",
  "The setup rows, `permissionRules` and the headings a doc already fills are derived again on every run",
  "any other exit means it is untracked",
  "`git symbolic-ref -q --short refs/remotes/origin/HEAD`",
  "exit 1 means no default is set",
  "`driver.json#integrationProtection` is matched to `integrationBranchProtection`",
  "a no records nothing and leaves an existing value",
  '--probe --branch "<branch>" --repo "<root>"',
  "When no probe runs, run `gh auth status`, and on a non-zero exit `gh repo view --json nameWithOwner`",
  "only when both fail or `gh` is missing",
  "A setup row whose evidence is `answered` or `declined` counts as an answer, because the next run would ask again",
  "A `none` block with no text never counts, because it only says what the doc held then",
  "except the `gh` line of step 6 and the probe's `🔴 <reason>` line",
];
const PLAN_SKILL_FORBIDDEN = [
  "gh label list",
  "not shown yet",
  "steps 6 and 7",
  "a letter, a digit",
  "the remote has no default set",
  "so `branches` is `[TBD]`",
  "A setup row that is `none` with the evidence `declined` counts as an answer too",
  "](entries.md)",
  "](plan-template.md)",
  "${CLAUDE_PLUGIN_ROOT}/" + ["skills/plan", "entries.md"].join("/"),
  "${CLAUDE_PLUGIN_ROOT}/" + ["skills/plan", "plan-template.md"].join("/"),
];
const ENTRIES_RULES = [
  "- Ask `always`: the human answers it; the stop rules",
  "A Repo setup row the owner answered holds the evidence `answered`.",
  "An existing value its schema refuses (type, enum or range) is `[TBD]` naming what the schema accepts, because one refused `--set` writes none of the file's keys.",
  "| `labels` | never | The ten labels of `${CLAUDE_PLUGIN_ROOT}/contracts/labels.json` |",
  "| `branches` | never | The two answered branches |",
  "`captured` with an empty Value, or `none` with the evidence `declined` when the owner declines, because the step creates the missing ones and reads the live labels itself",
  "`captured` with an empty Value, or `none` with the evidence `declined` when the owner declines, because the step creates the missing ones; `[TBD]`",
  "`none` with the evidence `declined` when the owner declines.",
  "`[TBD]` naming the key when a branch answer is open",
  "`git symbolic-ref -q --short refs/remotes/origin/HEAD`",
  "A no records nothing and leaves an existing value as it is.",
];
const ENTRIES_FORBIDDEN = [
  "on every run",
  "gh label list",
  "| `labels` | if not shown |",
  "| `branches` | if not shown |",
  "a letter, a digit",
];
const TEMPLATE_RULES = [
  "A `none` block with text is written into its heading",
  "a `none` block with no text is not written",
  "\n## Allowed characters\n",
  "A branch name, an old-plan name and a plan path hold only a letter, a digit, `.`, `_`, `/`, `-`, `+`, `#` or `@`",
  "Block text holds no line that is `##` or starts with `## ` after at most three spaces, in a fence or comment too",
  "Outside a fence and a comment it holds no `# ` line, no line of only `=` or `-` directly below a text line, and no such line first, because the writer reads a lead-in line above the text",
  "A fence below an HTML line starts after a blank line and a comment starts its line, because the writer reads the lines of any other one as plain text.",
  "The writer refuses each, because a replace would delete that section",
  "It closes every fence and comment it opens",
  "A heading quoted in block text is written `###`, in a fence too",
  "`declined` when the owner declined the entry",
  "| labels | captured |  | the step creates the missing labels |",
  "| branches | captured |  | the step creates the missing branches |",
  '| .worktreeinclude | captured | [".env", ".env.local"] | answered |',
];
const TEMPLATE_FORBIDDEN = [
  "2 of the 9 labels exist",
  "develop and main both exist",
];

function ruleProblems(text, must, forbid = []) {
  return [
    ...must.filter((n) => !text.includes(n)).map((n) => `lacks ${n}`),
    ...forbid.filter((n) => text.includes(n)).map((n) => `holds ${n}`),
  ];
}

const dropRule = (text, needle) => {
  assert.equal(text.split(needle).length, 2, `${needle} is not unique`);
  return text.replace(needle, "x");
};

const RULE_SETS = [
  ["SKILL.md", SKILL, PLAN_SKILL_RULES, PLAN_SKILL_FORBIDDEN],
  ["entries.md", ENTRIES, ENTRIES_RULES, ENTRIES_FORBIDDEN],
  ["plan-template.md", TEMPLATE, TEMPLATE_RULES, TEMPLATE_FORBIDDEN],
];

test("SKILL.md names the plugin root before the stop rules, so before the first command", () => {
  assert.ok(
    SKILL.indexOf(PLAN_SKILL_RULES[0]) < SKILL.indexOf("## Stop rules"),
    "the plugin root sentence stands after the stop rules",
  );
});

test("the allowed character set stands once, in plan-template.md", () => {
  const set = "a letter, a digit, `.`, `_`, `/`, `-`, `+`, `#` or `@`";
  assert.ok(TEMPLATE.includes(set));
  for (const file of [
    path.join(PLAN_DIR, "SKILL.md"),
    path.join(PLAN_REFS, "entries.md"),
    path.join(PLUGIN, "skills", "apply", "SKILL.md"),
    path.join(PLUGIN, "skills", "apply", "references", "steps.md"),
    path.join(PLUGIN, "skills", "update", "SKILL.md"),
  ])
    assert.ok(!read(file).includes(set), `${file} restates the set`);
});

for (const [name, text, must, forbid] of RULE_SETS) {
  test(`${name} meets its rules`, () => {
    assert.deepEqual(ruleProblems(text, must, forbid), []);
  });
  for (const needle of must) {
    test(`the ${name} rule check fails when it loses ${needle}`, () => {
      assert.ok(
        ruleProblems(dropRule(text, needle), must, forbid).includes(
          `lacks ${needle}`,
        ),
      );
    });
  }
  for (const needle of forbid) {
    test(`the ${name} rule check fails when it holds ${needle}`, () => {
      assert.ok(
        ruleProblems(`${text}\n${needle}\n`, must, forbid).includes(
          `holds ${needle}`,
        ),
      );
    });
  }
}

test("a docs block holds no ## line, in a fence or comment too, and closes every fence and comment", () => {
  const plan = (text) =>
    [
      "# Bootstrap plan",
      "",
      "## docs",
      "",
      "### conventions.md#Naming",
      "State: captured",
      "Evidence: src/index.js",
      "",
      ...text,
      "",
    ].join("\n");
  const problems = (text) => checkPlan(plan(text), { complete: false });
  assert.deepEqual(problems(["Every identifier is camelCase."]), []);
  const inside = (text) =>
    problems(text).filter((p) => p.includes("inside a fence or comment"));
  assert.deepEqual(inside(["```", "## Quoted", "```"]), [
    'docs hold the line "## Quoted" inside a fence or comment',
  ]);
  assert.equal(inside(["<!--", "   ##", "-->"]).length, 1);
  assert.equal(inside(["```", "    ## Quoted", "```"]).length, 0);
  assert.deepEqual(problems(["### Quoted"]), []);
  assert.deepEqual(problems(["<!-- note -->", "text"]), []);
  assert.deepEqual(problems(["```", "### Quoted", "```"]), []);
  assert.equal(inside(["```", "### Quoted", "## Quoted", "```"]).length, 1);
  assert.deepEqual(problems(["Write `<!--` to open a comment.", "text"]), []);
  assert.deepEqual(
    problems([
      "<!--",
      "### conventions.md#Test patterns",
      "State: captured",
      "-->",
    ]),
    [],
  );
  assert.ok(
    problems(["## Quoted"]).some((p) => p.includes("unknown section Quoted")),
  );
  assert.ok(
    problems(["```", "code"]).some((p) => p.includes("leaves a fence open")),
  );
  assert.ok(
    problems(["<!-- note", "text"]).some((p) =>
      p.includes("leaves a comment open"),
    ),
  );
});

test("plan-template.md and apply's steps.md agree on a none docs block", () => {
  const steps = read(
    path.join(PLUGIN, "skills", "apply", "references", "steps.md"),
  );
  assert.ok(steps.includes("A `none` block with no text is not written"));
  assert.ok(steps.includes("a `none` block that holds text is written"));
});

// ---- README, CHANGELOG and the manifest ----

const README = read(path.join(PLUGIN, "README.md"));
const CHANGELOG = read(path.join(PLUGIN, "CHANGELOG.md"));
const README_RULES = [
  "whether the tests share one database or device",
  "`parallel: false`",
  "whether to write a `.worktreeinclude`",
  "still asks both protection answers. In a repo with no git remote, `apply` and `update` print one line saying so for each remote step that has work and make no `gh` call.",
];
const CHANGELOG_RULES = [
  "the shared-database question and the `.worktreeinclude` offer",
];

for (const [name, text, must] of [
  ["README.md", README, README_RULES],
  ["CHANGELOG.md", CHANGELOG, CHANGELOG_RULES],
]) {
  test(`${name} meets its rules`, () => {
    assert.deepEqual(ruleProblems(text, must), []);
  });
  for (const needle of must) {
    test(`the ${name} rule check fails when it loses ${needle}`, () => {
      assert.ok(
        ruleProblems(dropRule(text, needle), must).includes(`lacks ${needle}`),
      );
    });
  }
}

test("README.md keeps one table of skills and one section on questions", () => {
  assert.equal(README.split("| Skill | Started by |").length, 2);
  assert.equal(README.split("\n## The plan\n").length, 2);
});

test("plugin.json names the directory icon", () => {
  const manifest = JSON.parse(
    read(path.join(PLUGIN, ".claude-plugin", "plugin.json")),
  );
  assert.equal(manifest.icon, "./.claude-plugin/icon.png");
  assert.ok(fs.existsSync(path.join(PLUGIN, ".claude-plugin", "icon.png")));
});
