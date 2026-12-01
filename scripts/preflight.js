#!/usr/bin/env node
"use strict";

// node scripts/preflight.js [root]: validates the catalog and every plugin under root.
// Every check runs before exit; each failure is one `FAIL <subject>: <check>: <detail>` line.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { compileWorkflow } = require("./workflow.js");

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
    const ok =
      (typeof src === "string" && /^\.\/plugins\/[^/]+$/.test(src)) || isUrl;
    if (!ok) {
      fail(
        "catalog",
        "source",
        `entry ${name} has a source that is not ./plugins/<name> or a url entry`,
      );
    }
    if (entry && typeof entry === "object" && "dependencies" in entry) {
      fail("catalog", "dependencies", `entry ${name} has a dependencies key`);
    }
  }
}

function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") return { error: "no opening --- line" };
  const end = lines.indexOf("---", 1);
  if (end === -1) return { error: "no closing --- line" };
  const errors = [];
  const seen = new Set();
  let blockIndent = -1;
  for (const line of lines.slice(1, end)) {
    const indent = line.length - line.trimStart().length;
    if (blockIndent >= 0 && (line.trim() === "" || indent > blockIndent))
      continue;
    blockIndent = -1;
    const text = line.trim();
    if (text === "" || text.startsWith("#") || /^-(\s|$)/.test(text)) continue;
    const m = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(text);
    if (!m) {
      errors.push(
        `line "${text}" is not a key: value line, a list item or a comment`,
      );
      continue;
    }
    const [, key, raw] = m;
    const value = (raw || "").trim();
    if (indent === 0) {
      if (seen.has(key)) errors.push(`duplicate key ${key}`);
      seen.add(key);
    }
    if (/^[|>][+-]?\d*$/.test(value)) {
      blockIndent = indent;
    } else if (value.startsWith('"')) {
      if (!/^"(?:[^"\\]|\\.)*"\s*(?:#.*)?$/.test(value)) {
        errors.push(`${key}: quoted value does not end on its own quote`);
      }
    } else if (value.startsWith("'")) {
      if (!/^'(?:[^']|'')*'\s*(?:#.*)?$/.test(value)) {
        errors.push(`${key}: quoted value does not end on its own quote`);
      }
    } else if (value && !/^[[{]/.test(value) && value.includes(": ")) {
      errors.push(`${key}: unquoted ": " in a plain value`);
    }
  }
  return { errors, body: lines.slice(end + 1).join("\n") };
}

// Every word of a code span or fenced line, and every link target, is a path candidate.
function pathWords(body) {
  const words = new Set();
  const add = (text) => {
    for (const w of text.split(/\s+/)) {
      const word = w
        .replace(/^["'(]+/, "")
        .replace(/["',;:)]+$/, "")
        .replace(/^\.\//, "")
        .replace(/[#?].*$/, "");
      if (word.includes("/")) words.add(word);
    }
  };
  let fenced = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
    } else if (fenced) {
      add(line);
    } else {
      for (const m of line.matchAll(/`([^`]+)`|\]\(([^)\s]+)\)/g))
        add(m[1] || m[2]);
    }
  }
  return words;
}

// A word fails only when it names a file or folder that exists inside this plugin, so a consumer path that shares a first folder name passes.
function insidePlugin(pluginDir, word) {
  const target = path.resolve(pluginDir, word);
  const within = path.relative(pluginDir, target);
  return (
    within !== "" &&
    !within.startsWith("..") &&
    !path.isAbsolute(within) &&
    fs.existsSync(target)
  );
}

function checkMarkdown(name, pluginDir, rel) {
  const fm = parseFrontmatter(
    fs.readFileSync(path.join(pluginDir, rel), "utf8"),
  );
  if (fm.error) return fail(name, "frontmatter", `${rel}: ${fm.error}`);
  for (const e of fm.errors) fail(name, "frontmatter", `${rel}: ${e}`);
  for (const word of pathWords(fm.body)) {
    if (insidePlugin(pluginDir, word)) {
      fail(
        name,
        "path",
        `${rel}: ${word} lacks the \${CLAUDE_PLUGIN_ROOT}/ prefix`,
      );
    }
  }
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
    try {
      if ("dependencies" in readJson(manifest))
        fail(name, "dependencies", `${manifestRel} has a dependencies key`);
    } catch (err) {
      fail(
        name,
        "plugin.json",
        `${manifestRel} is not valid JSON: ${err.message}`,
      );
    }
  }
  const isFile = (e) => e.isFile();
  for (const skill of listDir(path.join(pluginDir, "skills"), (e) =>
    e.isDirectory(),
  )) {
    const rel = `skills/${skill}/SKILL.md`;
    if (fs.existsSync(path.join(pluginDir, rel)))
      checkMarkdown(name, pluginDir, rel);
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

const plugins = listDir(path.join(root, "plugins"), (e) => e.isDirectory());

validate("root", ["."]);
for (const name of plugins)
  validate(name, ["--profile", "directory", `plugins/${name}`]);
checkCatalog();
for (const name of plugins) checkPlugin(name);

for (const line of failures) console.log(line);
process.exitCode = failures.length ? 1 : 0;
