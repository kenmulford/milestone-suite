"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");

const NAME = "milestone-designer";
const PLUGIN = path.resolve(__dirname, "..");
const PLUGINS = path.dirname(PLUGIN);
const ASSETS = path.resolve(PLUGINS, "..", "assets");
const MANIFEST = path.join(PLUGIN, ".claude-plugin", "plugin.json");
const CONTRACT_FILES = [
  "design-set.md",
  "designer.schema.json",
  "driver.schema.json",
  "runtime-dir.js",
  "slug.js",
];

const tmp = tempPool();
const manifest = () => JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? [full, ...walk(full)] : [full];
  });
}

function validate(cwd, pluginPath) {
  return spawnSync(
    "claude",
    ["plugin", "validate", "--strict", "--profile", "directory", pluginPath],
    { cwd, encoding: "utf8" },
  );
}

const claudeFound =
  spawnSync("claude", ["--version"], { encoding: "utf8" }).error === undefined;
const needsClaude = {
  skip: !claudeFound && "the claude command is not on PATH",
};

// The copy sits in a scratch folder so the real plugin is never edited.
function scratchCopy() {
  const root = tmp("designer-skeleton-");
  const dest = path.join(root, "plugins", NAME);
  fs.cpSync(PLUGIN, dest, { recursive: true });
  return { root, dest, rel: `plugins/${NAME}` };
}

test("plugin.json names the plugin at 0.0.0, has an author and no engines or dependencies", () => {
  const m = manifest();
  assert.equal(m.name, NAME);
  assert.equal(m.version, "0.0.0");
  assert.equal(typeof m.author, "object");
  assert.equal(m.author.name, "Ken Mulford");
  assert.equal(Object.hasOwn(m, "engines"), false);
  assert.equal(Object.hasOwn(m, "dependencies"), false);
  assert.equal(m.license, "MIT");
  assert.equal(m.icon, "./.claude-plugin/icon.png");
  assert.equal(typeof m.description, "string");
  assert.ok(m.description.length > 0 && !m.description.includes("\n"));
});

test("icon.png is a byte copy of the suite icon", () => {
  assert.ok(
    fs
      .readFileSync(path.join(PLUGIN, ".claude-plugin", "icon.png"))
      .equals(fs.readFileSync(path.join(ASSETS, "milestone-suite-icon.png"))),
  );
});

test("LICENSE is the MIT text of the other plugins and CHANGELOG.md holds Unreleased and no version heading", () => {
  const license = fs.readFileSync(path.join(PLUGIN, "LICENSE"));
  assert.ok(
    license.equals(
      fs.readFileSync(path.join(PLUGINS, "milestone-bootstrapper", "LICENSE")),
    ),
  );
  assert.ok(license.toString("utf8").includes("Copyright (c) 2026 Ken Mulford"));
  const changelog = fs.readFileSync(path.join(PLUGIN, "CHANGELOG.md"), "utf8");
  assert.ok(changelog.startsWith("# Changelog"));
  const headings = changelog.split(/\r?\n/).filter((l) => l.startsWith("## "));
  assert.deepEqual(headings, ["## Unreleased"]);
});

test("README is longer than 40 words and states the requirements and the install line", () => {
  const readme = fs.readFileSync(path.join(PLUGIN, "README.md"), "utf8");
  assert.ok(wordCount(readme) > 40, `${wordCount(readme)} words`);
  assert.ok(readme.includes("Claude Code 2.1.299 or later"));
  assert.ok(readme.includes("Node 22 or later"));
  assert.ok(
    readme.includes(
      `/plugin install ${NAME} --marketplace kenmulford/milestone-suite`,
    ),
  );
});

test("contracts holds the five files its copy table names and nothing else", () => {
  assert.deepEqual(
    fs.readdirSync(path.join(PLUGIN, "contracts")).sort(),
    CONTRACT_FILES,
  );
});

test("the plugin holds no hook folder and no Codex file", () => {
  assert.equal(fs.existsSync(path.join(PLUGIN, "hooks")), false);
  const codex = walk(PLUGIN).filter((p) =>
    /codex/i.test(path.relative(PLUGIN, p)),
  );
  assert.deepEqual(codex, []);
});

test("validate --strict --profile directory exits 0 on the plugin", needsClaude, () => {
  const r = validate(path.resolve(PLUGINS, ".."), `plugins/${NAME}`);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test("validate exits non-zero when the README is under 40 words", needsClaude, () => {
  const { root, dest, rel } = scratchCopy();
  fs.writeFileSync(path.join(dest, "README.md"), `# ${NAME}\n\nToo short.\n`);
  const r = validate(root, rel);
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
});

test("validate exits non-zero when the author is missing", needsClaude, () => {
  const { root, dest, rel } = scratchCopy();
  const file = path.join(dest, ".claude-plugin", "plugin.json");
  const m = JSON.parse(fs.readFileSync(file, "utf8"));
  delete m.author;
  fs.writeFileSync(file, `${JSON.stringify(m, null, 2)}\n`);
  const r = validate(root, rel);
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
});

test("validate exits non-zero when the icon is missing", needsClaude, () => {
  const { root, dest, rel } = scratchCopy();
  fs.rmSync(path.join(dest, ".claude-plugin", "icon.png"));
  const r = validate(root, rel);
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
});
