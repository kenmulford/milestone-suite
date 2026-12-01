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

const BLOCK_HEADER = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?(?:[ \t]+#.*)?$/;
const RESERVED_START = /^(?:[@`%&*!|>,\]}]|\?(?:\s|$)|-(?:\s|$))/;
// A quoted scalar holds only YAML's escapes.
const DQ =
  /"(?:[^"\\]|\\(?:[0abtnvfre "/\\N_LP]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}))*"/y;
const SQ = /'(?:[^']|'')*'/y;

function plainProblem(token) {
  if (RESERVED_START.test(token))
    return `plain value starts with "${token[0]}", a reserved character`;
  if (/:$/.test(token)) return "plain value ends in a colon";
  if (/:[ \t]/.test(token)) return 'unquoted ": " in a plain value';
  return "";
}

// Recursive descent over a flow value: an entry is a quoted string, a nested flow value or a plain scalar; a map entry is key: value.
function flowProblem(v) {
  let i = 0;
  const ws = () => {
    while (v[i] === " " || v[i] === "\t") i++;
  };
  const quoted = () => {
    const re = v[i] === '"' ? DQ : SQ;
    re.lastIndex = i;
    const m = re.exec(v);
    if (!m) throw "has an unclosed or invalid quote";
    i += m[0].length;
  };
  const plain = (stop, pair) => {
    const s = i;
    while (i < v.length && !stop()) {
      if (v[i] === "[" || v[i] === "{")
        throw "has a bracket inside a plain value";
      i++;
    }
    const token = v.slice(s, i).trim();
    if (token === "") throw "has an empty entry";
    if (/(^|[ \t])#/.test(token)) throw "has a comment inside its brackets";
    const parts = token.split(/:[ \t]/);
    if (parts.length > (pair ? 2 : 1))
      throw 'has an unquoted ": " in a plain value';
    for (const p of parts) {
      const bad = plainProblem(p.trim());
      if (bad) throw `has a bad entry: ${bad}`;
    }
  };
  const item = (pair) => {
    ws();
    if (v[i] === '"' || v[i] === "'") quoted();
    else if (v[i] === "[" || v[i] === "{") nested();
    else plain(() => ",]}".includes(v[i]), pair);
  };
  const entry = (open) => {
    if (open === "[") return item(true);
    ws();
    if (v[i] === '"' || v[i] === "'") quoted();
    else
      plain(
        () =>
          ",]}".includes(v[i]) ||
          (v[i] === ":" && /[ \t]/.test(v[i + 1] || "")),
        false,
      );
    ws();
    if (v[i] !== ":") throw "has a map entry that is not key: value";
    i++;
    item(false);
  };
  const nested = () => {
    const open = v[i++];
    const close = open === "[" ? "]" : "}";
    for (;;) {
      ws();
      if (v[i] === close) return void i++;
      entry(open);
      ws();
      if (v[i] === ",") i++;
      else if (v[i] === close) return void i++;
      else throw "has unbalanced brackets";
    }
  };
  try {
    nested();
  } catch (e) {
    if (typeof e === "string") return e;
    throw e;
  }
  const rest = v.slice(i);
  return rest.trim() === "" || /^[ \t]+#/.test(rest)
    ? ""
    : "has text after its closing bracket";
}

function valueProblem(raw) {
  const value = raw.trim();
  if (value === "" || value.startsWith("#")) return { kind: "empty" };
  if (BLOCK_HEADER.test(value)) return { kind: "block" };
  if (value[0] === '"' || value[0] === "'") {
    const re = value[0] === '"' ? DQ : SQ;
    re.lastIndex = 0;
    const m = re.exec(value);
    return m && /^(?:[ \t]+#.*)?$/.test(value.slice(m[0].length))
      ? { kind: "scalar" }
      : { error: "quoted value does not end on its own quote", kind: "scalar" };
  }
  if (/^[[{]/.test(value)) {
    const problem = flowProblem(value);
    return problem
      ? { error: `flow value ${problem}`, kind: "scalar" }
      : { kind: "scalar" };
  }
  const plain = value.replace(/[ \t]#.*$/, "").trim();
  if (RESERVED_START.test(plain))
    return {
      error: `plain value starts with "${plain[0]}", a reserved character`,
      kind: "scalar",
    };
  if (/:$/.test(plain))
    return { error: "plain value ends in a colon", kind: "scalar" };
  if (/:[ \t]/.test(plain))
    return { error: 'unquoted ": " in a plain value', kind: "scalar" };
  return { kind: "scalar" };
}

// Accepts a strict subset of YAML and fails everything else, so a file it passes is valid.
function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") return { error: "no opening --- line" };
  const end = lines.indexOf("---", 1);
  if (end === -1) return { error: "no closing --- line" };
  const L = lines.slice(1, end);
  const errors = [];
  let pos = 0;
  const indentOf = (s) => s.length - s.trimStart().length;
  const isDash = (s) => /^-(\s|$)/.test(s.trim());
  const err = (m) => errors.push(m);
  // Moves to the next content line; a blank or comment line is skipped and a tab-indented one is reported.
  const peek = () => {
    for (; pos < L.length; pos++) {
      const t = L[pos].trim();
      if (t === "" || t.startsWith("#")) continue;
      if (!/^ *\t/.test(L[pos])) return true;
    }
    return false;
  };
  // A block scalar's lines stand deeper than the block holding its key, and at the indent of its first line or its digit.
  const blockScalar = (header, parent) => {
    const digit = /[1-9]/.exec(header);
    let fixed = digit ? parent + Number(digit[0]) : -1;
    let blankMax = 0;
    for (; pos < L.length; pos++) {
      const line = L[pos];
      if (line.trim() === "") {
        if (fixed < 0) blankMax = Math.max(blankMax, line.length);
        continue;
      }
      const ind = indentOf(line);
      if (ind <= parent) break;
      if (fixed < 0) {
        fixed = ind;
        if (blankMax > ind)
          err(
            "a blank line before a block scalar's first line has more spaces than it",
          );
      } else if (ind < fixed)
        err(`line "${line.trim()}" is less indented than its block scalar`);
    }
  };
  // The value is done: a deeper line is a continuation of a plain or quoted value.
  const scalar = (ind) => {
    while (peek() && indentOf(L[pos]) > ind) {
      err(
        `line "${L[pos].trim()}" continues the value above it; use one line or a block scalar`,
      );
      pos++;
    }
  };
  const value = (raw, label, ind) => {
    const r = valueProblem(raw);
    if (r.error) err(`${label}: ${r.error}`);
    if (r.kind === "block") blockScalar(raw.trim(), ind);
    else if (r.kind === "scalar") scalar(ind);
    return r.kind === "empty";
  };
  const child = (ind, sameIndentList) => {
    if (!peek()) return;
    const ci = indentOf(L[pos]);
    if (ci > ind) block(ci);
    else if (sameIndentList && ci === ind && isDash(L[pos])) listLoop(ci, true);
  };
  const kv = (text, ind, keys) => {
    const m = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(text);
    if (!m)
      return err(
        `line "${text}" is not a key: value line, a list item or a comment`,
      );
    if (keys.has(m[1])) err(`duplicate key ${m[1]}`);
    keys.add(m[1]);
    if (value(m[2] || "", m[1], ind)) child(ind, true);
  };
  const block = (ind) =>
    isDash(L[pos]) ? listLoop(ind, false) : mapLoop(ind, new Set());
  // Every line of a block stands at its indent; a shallower line ends it and a deeper one is not a child of anything.
  const mapLoop = (indent, keys) => {
    while (peek()) {
      const ind = indentOf(L[pos]);
      const text = L[pos].trim();
      if (ind < indent) return;
      pos++;
      if (ind > indent)
        err(`line "${text}" is indented deeper than the block it follows`);
      else if (isDash(text)) err(`list item "${text}" in a map block`);
      else kv(text, ind, keys);
    }
  };
  const listLoop = (indent, inline) => {
    while (peek()) {
      const ind = indentOf(L[pos]);
      const text = L[pos].trim();
      if (ind < indent || (inline && ind === indent && !isDash(text))) return;
      pos++;
      if (ind > indent)
        err(`line "${text}" is indented deeper than the block it follows`);
      else if (!isDash(text))
        err(`line "${text}" is a map line in a list block`);
      else {
        const rest = text.slice(1).trimStart();
        const col = ind + text.length - rest.length;
        if (rest === "") child(ind, false);
        else if (/^[A-Za-z_][\w-]*:(\s|$)/.test(rest)) {
          const keys = new Set();
          kv(rest, col, keys);
          mapLoop(col, keys);
        } else value(rest, "list item", ind);
      }
    }
  };
  L.forEach((line) => {
    if (/^[ \t]*\t|^ *-[ \t]*\t/.test(line))
      err(`line "${line.trim()}" has a tab in its indentation`);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(line))
      err(`line "${line.trim()}" holds a control character`);
  });
  mapLoop(0, new Set());
  return { errors, body: lines.slice(end + 1).join("\n") };
}

// Every word of a code span or fenced line, and every link target, is a path candidate.
function pathWords(body) {
  const words = new Set();
  const add = (text) => {
    for (const w of text.split(/\s+/)) {
      const word = w
        .replace(/^--?[\w-]+=/, "")
        .replace(/^["'(]+/, "")
        .replace(/["',;:).]+$/, "")
        .replace(/^\.\//, "")
        .replace(/[#?].*$/, "");
      if (word.includes("/")) words.add(word);
    }
  };
  // A fence closes only on the same character, at least as long, with no info text.
  let fence = null;
  for (const line of body.split("\n")) {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        m &&
        m[1][0] === fence.char &&
        m[1].length >= fence.len &&
        m[2].trim() === ""
      )
        fence = null;
      else add(line);
    } else if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      fence = { char: m[1][0], len: m[1].length };
    } else {
      for (const s of line.matchAll(
        /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)|\]\(([^)\s]+)\)/g,
      ))
        add(s[2] || s[3]);
    }
  }
  return words;
}

// A word fails only when it names a file or folder that exists inside this plugin, so a consumer path that shares a first folder name passes.
function insidePlugin(pluginDir, fileDir, word) {
  // A bare top-level folder name such as tests/ also exists in a consumer repo, so only the file's own folder can fail it.
  const bare = /^[^/]+\/$/.test(word);
  return (bare ? [fileDir] : [pluginDir, fileDir]).some((base) => {
    const target = path.resolve(base, word);
    const within = path.relative(pluginDir, target);
    return (
      within !== "" &&
      within !== ".." &&
      !within.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(within) &&
      fs.existsSync(target)
    );
  });
}

function checkMarkdown(name, pluginDir, rel, { frontmatter = true } = {}) {
  const text = fs.readFileSync(path.join(pluginDir, rel), "utf8");
  let body = text;
  if (frontmatter) {
    const fm = parseFrontmatter(text);
    if (fm.error) return fail(name, "frontmatter", `${rel}: ${fm.error}`);
    for (const e of fm.errors) fail(name, "frontmatter", `${rel}: ${e}`);
    body = fm.body;
  }
  const fileDir = path.dirname(path.join(pluginDir, rel));
  for (const word of pathWords(body)) {
    if (insidePlugin(pluginDir, fileDir, word)) {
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

const plugins = listDir(path.join(root, "plugins"), (e) => e.isDirectory());

validate("root", ["."]);
for (const name of plugins)
  validate(name, ["--profile", "directory", `plugins/${name}`]);
checkCatalog();
for (const name of plugins) checkPlugin(name);

for (const line of failures) console.log(line);
process.exitCode = failures.length ? 1 : 0;
