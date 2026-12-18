"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("./helpers/temp.js");

const REPO_ROOT = path.resolve(__dirname, "..");
const makeDir = tempPool();
const emptyBin = makeDir("cut-over-bin-");
const PREFLIGHT = path.join(REPO_ROOT, "scripts", "preflight.js");

// Each description is the plugin's `Job it keeps` cell of the rewrite brief with its first letter capitalized and a final period.
const DESCRIPTIONS = {
  "milestone-bootstrapper":
    "Writes standing docs, config, labels, branches, CI and protection.",
  "milestone-designer": "Turns a brief into screens, flows and wireframes.",
  "milestone-feeder": "Turns a brief into a milestone and its issues.",
  "milestone-driver": "Triages, builds, reviews and merges a milestone.",
  "milestone-coherence-reviewer": "Checks that a built change fits the app.",
};
const PLUGINS = Object.keys(DESCRIPTIONS);

// The release of the shipping-link, scope-destination and version-bump patch in driver 2.8.3 and feeder 2.4.1; the next release moves these values.
const VERSIONS = {
  "milestone-bootstrapper": "1.4.1",
  "milestone-designer": "1.0.6",
  "milestone-feeder": "2.4.1",
  "milestone-driver": "2.8.3",
  "milestone-coherence-reviewer": "1.1.3",
};

function readJson(...parts) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ...parts), "utf8"));
}

function headings(changelog) {
  return changelog
    .split(/\r?\n/)
    .filter((l) => l.startsWith("## "))
    .map((l) => l.slice(3).trim());
}

const versionHeadingMissing = (changelog, version) =>
  !headings(changelog).includes(version);

// One problem string per way the catalog differs from the five plugins it must list.
function catalogProblems(catalog) {
  const problems = [];
  if (catalog.name !== "milestone-suite")
    problems.push(`catalog name is ${catalog.name}, not milestone-suite`);
  const entries = Array.isArray(catalog.plugins) ? catalog.plugins : [];
  for (const name of PLUGINS) {
    const entry = entries.find((e) => e && e.name === name);
    if (!entry) {
      problems.push(`${name} has no catalog entry`);
      continue;
    }
    if (entry.source !== `./plugins/${name}`)
      problems.push(`${name} has source ${JSON.stringify(entry.source)}`);
    if (entry.description !== DESCRIPTIONS[name])
      problems.push(`${name} has description ${JSON.stringify(entry.description)}`);
  }
  if (entries.length !== PLUGINS.length)
    problems.push(`catalog lists ${entries.length} entries, not ${PLUGINS.length}`);
  return problems;
}

const wholeCatalog = () =>
  PLUGINS.map((name) => ({
    name,
    source: `./plugins/${name}`,
    description: DESCRIPTIONS[name],
  }));

for (const name of PLUGINS) {
  test(`${name} CHANGELOG.md has a heading for its plugin.json version`, () => {
    const { version } = readJson(
      "plugins",
      name,
      ".claude-plugin",
      "plugin.json",
    );
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const changelog = fs.readFileSync(
      path.join(REPO_ROOT, "plugins", name, "CHANGELOG.md"),
      "utf8",
    );
    assert.equal(
      versionHeadingMissing(changelog, version),
      false,
      `${name} CHANGELOG.md has no "## ${version}" heading`,
    );
  });
}

// Older clients reject a manifest that holds an engines key.
const holdsEngines = (manifest) => Object.hasOwn(manifest, "engines");

for (const name of PLUGINS) {
  test(`${name} plugin.json holds version ${VERSIONS[name]}`, () => {
    const manifest = readJson("plugins", name, ".claude-plugin", "plugin.json");
    assert.equal(manifest.version, VERSIONS[name]);
  });

  test(`${name} plugin.json holds no engines key`, () => {
    const manifest = readJson("plugins", name, ".claude-plugin", "plugin.json");
    assert.equal(holdsEngines(manifest), false, `${name} plugin.json holds an engines key`);
  });
}

test("a plugin.json that holds an engines key is reported", () => {
  assert.equal(holdsEngines({ name: "x", version: "1.0.0", engines: { node: ">=22" } }), true);
  assert.equal(holdsEngines({ name: "x", version: "1.0.0", engines: {} }), true);
  assert.equal(holdsEngines({ name: "x", version: "1.0.0" }), false);
});

test("a CHANGELOG with no heading for the version is reported missing", () => {
  assert.equal(versionHeadingMissing("# Changelog\n\n## 2.0.0\r\n\n## 1.0.0\n", "1.0.0"), false);
  assert.equal(versionHeadingMissing("# Changelog\n\n## 2.0.0\r\n\n## 1.0.0\n", "2.0.0"), false);
  assert.equal(versionHeadingMissing("# Changelog\n\n## Unreleased\n", "1.0.0"), true);
  assert.equal(versionHeadingMissing("# Changelog\n\n## 1.0.0-rc\n", "1.0.0"), true);
});

test("the catalog lists the five plugins by name, source and description", () => {
  assert.deepEqual(catalogProblems(readJson(".claude-plugin", "marketplace.json")), []);
});

test("a catalog missing a plugin entry names the missing plugin", () => {
  for (const name of PLUGINS) {
    const plugins = wholeCatalog().filter((e) => e.name !== name);
    const problems = catalogProblems({ name: "milestone-suite", plugins });
    assert.ok(problems.includes(`${name} has no catalog entry`), problems.join("\n"));
  }
});

test("a catalog name, entry name, source or description that differs fails", () => {
  assert.equal(
    catalogProblems({ name: "other", plugins: wholeCatalog() }).length,
    1,
  );
  const wrongSource = wholeCatalog();
  wrongSource[2].source = "./plugins/milestone-driver";
  assert.deepEqual(
    catalogProblems({ name: "milestone-suite", plugins: wrongSource }),
    [`milestone-feeder has source "./plugins/milestone-driver"`],
  );
  const urlSource = wholeCatalog();
  urlSource[0].source = { source: "url", url: "https://example.test/x.git" };
  assert.equal(
    catalogProblems({ name: "milestone-suite", plugins: urlSource }).length,
    1,
  );
  const wrongName = wholeCatalog();
  wrongName[1].name = "milestone-design";
  assert.ok(
    catalogProblems({ name: "milestone-suite", plugins: wrongName }).includes(
      "milestone-designer has no catalog entry",
    ),
  );
  const noDescription = wholeCatalog();
  noDescription[3].description = "";
  assert.equal(
    catalogProblems({ name: "milestone-suite", plugins: noDescription }).length,
    1,
  );
  assert.equal(
    catalogProblems({
      name: "milestone-suite",
      plugins: [...wholeCatalog(), { name: "extra", source: "./plugins/extra" }],
    }).length,
    1,
  );
});

// Only the FAIL catalog line is read, because the unit-test legs have no `claude` command and the run adds `FAIL root: claude: not found on PATH`.
function catalogLines(root) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^path$/i.test(key)) delete env[key];
  env.PATH = emptyBin;
  const out = spawnSync(process.execPath, [PREFLIGHT, root], {
    env,
    encoding: "utf8",
  });
  return out.stdout
    .split(/\r?\n/)
    .filter((l) => l.startsWith("FAIL catalog: source: entry "));
}

const REJECTED = {
  "url-entry": { source: "url", url: "https://example.test/url-entry.git" },
  "github-entry": { source: "github", repo: "example/github-entry" },
  "git-subdir-entry": {
    source: "git-subdir",
    url: "https://example.test/git-subdir-entry.git",
    path: "plugins/git-subdir-entry",
  },
};

for (const [name, source] of Object.entries(REJECTED)) {
  test(`preflight rejects a ${source.source} source and names the entry`, () => {
    const root = makeDir("cut-over-");
    fs.mkdirSync(path.join(root, ".claude-plugin"));
    fs.writeFileSync(
      path.join(root, ".claude-plugin", "marketplace.json"),
      JSON.stringify({ name: "fixture-suite", plugins: [{ name, source }] }),
    );
    assert.deepEqual(catalogLines(root), [
      `FAIL catalog: source: entry ${name} has a source that is not ./plugins/<name>`,
    ]);
  });
}

test("the fixture catalog of the empty root fails with its plugin folder missing", () => {
  assert.deepEqual(
    catalogLines(path.join(__dirname, "fixtures", "preflight", "empty")),
    [
      "FAIL catalog: source: entry old-one has a source with no .claude-plugin/plugin.json",
    ],
  );
});
