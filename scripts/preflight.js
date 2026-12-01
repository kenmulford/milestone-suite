#!/usr/bin/env node
"use strict";

// node scripts/preflight.js [root]: validates the catalog and every plugin under root.
// Every check runs before exit; each failure is one `FAIL <subject>: <check>: <detail>` line.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { compileWorkflow } = require("./workflow.js");
const { parseFrontmatter } = require("./frontmatter.js");

const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const failures = [];

function fail(subject, check, detail) {
  failures.push(
    `FAIL ${subject}: ${check}: ${String(detail)
      .replace(/\s*\n\s*/g, " ")
      .trim()}`,
  );
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function listDir(dir, filter) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(filter)
    .map((e) => e.name)
    .sort();
}

const claudeMissing = { value: false };

function validate(subject, args) {
  if (claudeMissing.value) return;
  const out = spawnSync("claude", ["plugin", "validate", "--strict", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (out.error) {
    if (out.error.code === "ENOENT") {
      claudeMissing.value = true;
      fail("root", "claude", "not found on PATH");
    } else {
      fail(subject, "validate", out.error.message);
    }
    return;
  }
  if (out.status !== 0) {
    const lines = `${out.stdout || ""}\n${out.stderr || ""}`
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    // The validator prints a banner first, so the cause starts at its first error or warning marker.
    const marker = lines.findIndex((l) =>
      /^[✘✖✗⚠]|\b(?:error|warning)s?\b/i.test(l),
    );
    const detail =
      marker === -1 ? lines.slice(-1) : lines.slice(marker, marker + 10);
    fail(subject, "validate", detail.join("\n") || `exit ${out.status}`);
  }
}

function checkCatalog() {
  const rel = ".claude-plugin/marketplace.json";
  const file = path.join(root, rel);
  if (!fs.existsSync(file))
    return fail("catalog", "marketplace", `${rel} not found`);
  let catalog;
  try {
    catalog = readJson(file);
  } catch (err) {
    return fail(
      "catalog",
      "marketplace",
      `${rel} is not valid JSON: ${err.message}`,
    );
  }
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
    return fail("catalog", "marketplace", `${rel} is not a JSON object`);
  }
  if (!Array.isArray(catalog.plugins) || catalog.plugins.length === 0) {
    return fail(
      "catalog",
      "plugins",
      `${rel} has no plugins array or an empty one`,
    );
  }
  for (const [i, entry] of catalog.plugins.entries()) {
    const hasName =
      entry && typeof entry.name === "string" && entry.name !== "";
    if (!hasName) fail("catalog", "name", `entry #${i} has no name`);
    const name = hasName ? entry.name : `#${i}`;
    const src = entry && entry.source;
    const isUrl =
      src &&
      typeof src === "object" &&
      src.source === "url" &&
      typeof src.url === "string" &&
      src.url.startsWith("https://");
    const isPath =
      typeof src === "string" && /^\.\/plugins\/(?!\.\.?$)[^/]+$/.test(src);
    if (!isPath && !isUrl) {
      fail(
        "catalog",
        "source",
        `entry ${name} has a source that is not ./plugins/<name> or a url entry`,
      );
    }
    if (isPath) {
      const manifest = path.join(root, src, ".claude-plugin", "plugin.json");
      if (!fs.existsSync(manifest)) {
        fail(
          "catalog",
          "source",
          `entry ${name} has a source with no .claude-plugin/plugin.json`,
        );
      } else if (hasName) {
        let json;
        try {
          json = readJson(manifest);
        } catch {
          json = null;
        }
        if (!json || json.name !== entry.name) {
          fail(
            "catalog",
            "source",
            `entry ${name} has a source whose plugin.json does not hold that name`,
          );
        }
      }
    }
    if (entry && typeof entry === "object" && "dependencies" in entry) {
      fail("catalog", "dependencies", `entry ${name} has a dependencies key`);
    }
  }
}

// A path word loses a query or anchor, leading ./ and trailing :<line>, :<line>-<line>, . and :.
// A final . or .. segment stays, so a parent path is never read as a sentence end.
function stripWord(word) {
  let w = word.replace(/[#?].*$/, "").replace(/^(?:\.\/)+/, "");
  for (let prev; prev !== w; ) {
    prev = w;
    w = w
      .replace(/\*+$/, "")
      .replace(/:\d+(?:-\d+)?$/, "")
      .replace(/:+$/, "");
    if (!/(?:^|\/)\.{1,2}$/.test(w)) w = w.replace(/\.+$/, "");
  }
  return w;
}

// Every word of the body with a / is a path candidate, prose included, because a path in a sentence breaks the same way.
// Returns word -> ownOnly: a word whose only slash is its leading ./ names a file beside this one, so the plugin root never resolves it.
function pathWords(body) {
  const words = new Map();
  for (const raw of body.split(/[\s"'`[\]()<>|=,;]+/)) {
    const starred = raw.replace(/^\*+|\*+$/g, "");
    if (
      starred.includes("${CLAUDE_PLUGIN_ROOT}") ||
      starred.includes("$CLAUDE_PLUGIN_ROOT")
    )
      continue;
    // A slash in a query or anchor is not a path separator, so it is cut first. A leading ./ still makes ./run.js a path word.
    const word = starred.replace(/[#?].*$/, "");
    if (!word.includes("/")) continue;
    const clean = stripWord(word);
    if (clean.split("/").every((s) => s === "" || s === "." || s === ".."))
      continue;
    const ownOnly = /^(?:\.\/)+[^/]+$/.test(word);
    words.set(clean, ownOnly && (words.get(clean) ?? true));
  }
  return words;
}

function inPlugin(pluginDir, target) {
  const within = path.relative(pluginDir, target);
  return (
    within !== "" &&
    within !== ".." &&
    !within.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(within)
  );
}

// A word fails only when it names a file or folder that exists inside this plugin, so a consumer path that shares a first folder name passes.
function insidePlugin(pluginDir, fileDir, word, ownOnly = false) {
  // These two also exist in every consumer repo.
  if (
    word === ".claude-plugin/plugin.json" ||
    word === ".claude-plugin/marketplace.json"
  )
    return false;
  // A bare top-level folder name such as tests/ also exists in a consumer repo, so only the file's own folder can fail it.
  const bare = /^[^/]+\/$/.test(word);
  return (bare || ownOnly ? [fileDir] : [pluginDir, fileDir]).some((base) => {
    const target = path.resolve(base, word);
    return inPlugin(pluginDir, target) && fs.existsSync(target);
  });
}

// Every ${CLAUDE_PLUGIN_ROOT}/ must lead to something inside the plugin, and the unbraced variable is never substituted.
function rootProblems(body, pluginDir) {
  const found = new Set();
  const cut = /[\s"'`[\]()|=,;]/;
  for (const m of body.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}["']?\//g)) {
    let tail = "";
    for (let i = m.index + m[0].length; i < body.length; i++) {
      if (cut.test(body[i]) || (body[i] === ">" && !tail.includes("<"))) break;
      tail += body[i];
    }
    // Emphasis stars around the path, and dots after a file name, are prose; a star before the variable marks them as emphasis, not a glob.
    if (body[m.index - 1] === "*") tail = tail.replace(/\*+[.:]*$/, "");
    tail = tail.replace(/(^|\/)([^/]*[^/.]\.[\w-]+)(?:…|\.{2,})$/, "$1$2");
    const segments = tail.split("/");
    const mark = segments.findIndex((s) => /[<*{]|\.\.\.|…/.test(s));
    // Only the segments before the first marked one are read, and they must stay inside the plugin and exist.
    const bare =
      mark === -1 ? stripWord(tail) : segments.slice(0, mark).join("/");
    if (bare === "") continue;
    const target = path.resolve(pluginDir, bare);
    if (!inPlugin(pluginDir, target) || !fs.existsSync(target))
      found.add(
        `\${CLAUDE_PLUGIN_ROOT}/${bare} names nothing inside the plugin`,
      );
  }
  if (/\$CLAUDE_PLUGIN_ROOT(?!\w)/.test(body))
    found.add(
      "$CLAUDE_PLUGIN_ROOT is not substituted, write ${CLAUDE_PLUGIN_ROOT}",
    );
  return [...found];
}

// Every string value of the parsed frontmatter, nested lists and maps included; keys are not read.
function frontmatterStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value))
    for (const v of value) frontmatterStrings(v, out);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) frontmatterStrings(v, out);
  return out;
}

function checkMarkdown(name, pluginDir, rel, { frontmatter = true } = {}) {
  const text = fs.readFileSync(path.join(pluginDir, rel), "utf8");
  let body = text;
  const texts = [];
  if (frontmatter) {
    const fm = parseFrontmatter(text);
    for (const e of fm.errors) fail(name, "frontmatter", `${rel}: ${e}`);
    body = fm.body;
    // A skill's paths key holds consumer globs for when the skill loads, not plugin paths.
    const data =
      fm.data && path.basename(rel) === "SKILL.md"
        ? Object.fromEntries(
            Object.entries(fm.data).filter(([key]) => key !== "paths"),
          )
        : fm.data;
    texts.push(...frontmatterStrings(data));
  }
  texts.push(body);
  const fileDir = path.dirname(path.join(pluginDir, rel));
  // A path named in both frontmatter and body is one failure.
  const lines = new Set();
  for (const t of texts) {
    for (const [word, ownOnly] of pathWords(t)) {
      if (insidePlugin(pluginDir, fileDir, word, ownOnly)) {
        lines.add(`${word} lacks the \${CLAUDE_PLUGIN_ROOT}/ prefix`);
      }
    }
    for (const problem of rootProblems(t, pluginDir)) lines.add(problem);
  }
  for (const line of lines) fail(name, "path", `${rel}: ${line}`);
}

function listMarkdown(dir, rel = "") {
  const here = path.join(dir, rel);
  if (!fs.existsSync(here)) return [];
  const found = [];
  for (const e of fs.readdirSync(here, { withFileTypes: true })) {
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) found.push(...listMarkdown(dir, child));
    else if (e.isFile() && e.name.endsWith(".md")) found.push(child);
  }
  return found.sort();
}

function checkWorkflow(name, pluginDir, rel) {
  const text = fs.readFileSync(path.join(pluginDir, rel), "utf8");
  try {
    compileWorkflow(text);
  } catch (err) {
    fail(name, "workflow", `${rel}: ${err.message}`);
  }
}

function checkPlugin(name) {
  const pluginDir = path.join(root, "plugins", name);
  const manifestRel = ".claude-plugin/plugin.json";
  const manifest = path.join(pluginDir, manifestRel);
  if (!fs.existsSync(manifest)) {
    fail(name, "plugin.json", `${manifestRel} not found`);
  } else {
    let json;
    try {
      json = readJson(manifest);
    } catch (err) {
      fail(
        name,
        "plugin.json",
        `${manifestRel} is not valid JSON: ${err.message}`,
      );
    }
    if (json !== undefined) {
      if (!json || typeof json !== "object" || Array.isArray(json))
        fail(name, "plugin.json", `${manifestRel} is not a JSON object`);
      else if ("dependencies" in json)
        fail(name, "dependencies", `${manifestRel} has a dependencies key`);
    }
  }
  const isFile = (e) => e.isFile();
  for (const skill of listDir(path.join(pluginDir, "skills"), (e) =>
    e.isDirectory(),
  )) {
    const rel = `skills/${skill}/SKILL.md`;
    if (fs.existsSync(path.join(pluginDir, rel)))
      checkMarkdown(name, pluginDir, rel);
    else fail(name, "skill", `${rel} not found`);
    for (const f of listMarkdown(path.join(pluginDir, "skills", skill))) {
      if (f !== "SKILL.md")
        checkMarkdown(name, pluginDir, `skills/${skill}/${f}`, {
          frontmatter: false,
        });
    }
  }
  for (const f of listMarkdown(path.join(pluginDir, "agents"))) {
    checkMarkdown(name, pluginDir, `agents/${f}`);
  }
  for (const f of listDir(
    path.join(pluginDir, "workflows"),
    (e) => isFile(e) && e.name.endsWith(".js"),
  )) {
    checkWorkflow(name, pluginDir, `workflows/${f}`);
  }
}

function isFolder(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// A root that is no folder would otherwise print a catalog failure for every file it lacks.
if (!isFolder(root)) {
  fail("root", "root", `${root} is not a folder`);
} else {
  const plugins = listDir(path.join(root, "plugins"), (e) => e.isDirectory());

  validate("root", ["."]);
  for (const name of plugins)
    validate(name, ["--profile", "directory", `plugins/${name}`]);
  checkCatalog();
  for (const name of plugins) checkPlugin(name);
}

for (const line of failures) console.log(line);
process.exitCode = failures.length ? 1 : 0;
