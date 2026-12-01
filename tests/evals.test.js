"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { spawnSync } = require("node:child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGINS_DIR = path.join(REPO_ROOT, "plugins");
const FIXTURES = path.join(__dirname, "fixtures", "evals");

const PROMPT_KEYS = new Set([
  "schema_version",
  "name",
  "description",
  "tags",
  "plugins",
  "runs",
  "expected_outcome",
  "model",
  "max_turns",
  "timeout_seconds",
  "allowed_tools",
  "disallowed_tools",
  "append_system_prompt",
  "env",
]);
const CASE_KEYS = new Set([
  "schema_version",
  "name",
  "description",
  "tags",
  "plugins",
  "runs",
  "expected_outcome",
  "execution",
  "context",
  "graders",
]);
const GRADER_TYPES = new Set([
  "regex",
  "tool_used",
  "tool_order",
  "file_exists",
  "llm",
  "baseline",
]);
// results holds run output and mocks holds mock files; neither is a case.
const SKIPPED_DIRS = new Set(["results", "mocks"]);

function isCase(dir) {
  return (
    fs.existsSync(path.join(dir, "prompt.md")) ||
    fs.existsSync(path.join(dir, "case.yaml"))
  );
}

// A directory that is a case is not descended into.
function walk(dir, found) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name)) continue;
    const child = path.join(dir, entry.name);
    if (isCase(child)) found.push(child);
    else walk(child, found);
  }
  return found;
}

// Cases under an eval root, labelled by their path relative to the label base.
function findCases(evalRoot) {
  if (!fs.existsSync(evalRoot)) return [];
  const root = isCase(evalRoot) ? [evalRoot] : walk(evalRoot, []);
  return root
    .map((dir) => ({
      dir,
      label: path.relative(evalRoot, dir).split(path.sep).join("/"),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function findRealCases() {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  const cases = [];
  for (const plugin of fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
    if (!plugin.isDirectory()) continue;
    const evalRoot = path.join(PLUGINS_DIR, plugin.name, "evals");
    for (const found of findCases(evalRoot)) {
      cases.push({ dir: found.dir, label: `${plugin.name}/${found.label}` });
    }
  }
  return cases;
}

function readText(file) {
  return fs.readFileSync(file, "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n");
}

// Node 22 built-ins have no YAML parser: the frontmatter is the text between the first two fences.
function frontmatter(text) {
  const lines = text.split("\n");
  if (lines[0].trim() !== "---") return [];
  const end = lines.indexOf("---", 1);
  return end === -1 ? lines.slice(1) : lines.slice(1, end);
}

function topLevelKeys(lines) {
  const keys = [];
  for (const line of lines) {
    const m = /^([A-Za-z_][\w-]*):/.exec(line);
    if (m) keys.push(m[1]);
  }
  return keys;
}

const TYPE_LINE = /^type:\s*["']?([^"'\s#]+)/;

// A grader's type is read only from a line at the indent of the grader's own keys, so a nested `type:` is never its type.
function itemType(itemLines) {
  const first = /^(\s*)-(?:(\s+)(.*))?$/.exec(itemLines[0]);
  const inline = first[3] !== undefined && /\S/.test(first[3]);
  const firstKey = inline
    ? undefined
    : itemLines.slice(1).find((l) => /\S/.test(l));
  const keyIndent = inline
    ? first[1].length + 1 + first[2].length
    : firstKey === undefined
      ? -1
      : /^\s*/.exec(firstKey)[0].length;
  const own = [
    inline ? first[3] : "",
    ...itemLines
      .slice(1)
      .filter((l) => /\S/.test(l) && /^\s*/.exec(l)[0].length === keyIndent)
      .map((l) => l.slice(keyIndent)),
  ];
  for (const line of own) {
    const m = TYPE_LINE.exec(line);
    if (m) return m[1];
  }
  return null;
}

// Returns one { where, type } per grader: grader files in sorted order, then case.yaml graders in order. type is null when absent.
function graders(dir, caseYamlLines) {
  const found = [];
  const gradersDir = path.join(dir, "graders");
  if (fs.existsSync(gradersDir)) {
    for (const file of fs
      .readdirSync(gradersDir)
      .filter((f) => f.endsWith(".md"))
      .sort()) {
      const own = frontmatter(readText(path.join(gradersDir, file)))
        .map((l) => TYPE_LINE.exec(l))
        .find(Boolean);
      found.push({ where: `graders/${file}`, type: own ? own[1] : null });
    }
  }
  const start = caseYamlLines.findIndex((line) => /^graders:/.test(line));
  const inlineValue =
    start === -1
      ? ""
      : caseYamlLines[start]
          .replace(/^graders:/, "")
          .replace(/(^|\s)#.*$/, "")
          .trim();
  // Flow-style values are beyond these helpers: report the one unreadable grader rather than skip it.
  if (inlineValue !== "" && !/^\[\s*\]$/.test(inlineValue))
    found.push({ where: "case.yaml grader 1", type: null });
  else if (start !== -1) {
    const rest = caseYamlLines.slice(start + 1);
    const next = rest.findIndex((line) => /^[A-Za-z_][\w-]*:/.test(line));
    const block = next === -1 ? rest : rest.slice(0, next);
    const dashes = block.filter((l) => /^\s*-(\s|$)/.test(l));
    if (dashes.length) {
      const indent = /^\s*/.exec(dashes[0])[0].length;
      const items = [];
      for (const line of block) {
        if (/^\s*-(\s|$)/.test(line) && /^\s*/.exec(line)[0].length === indent)
          items.push([line]);
        else if (items.length) items[items.length - 1].push(line);
      }
      items.forEach((item, i) =>
        found.push({
          where: `case.yaml grader ${i + 1}`,
          type: itemType(item),
        }),
      );
    }
  }
  return found;
}

function scaffoldPath(dir, caseYamlLines) {
  for (const line of caseYamlLines) {
    const m = /^\s+scaffold_script:\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$/.exec(
      line,
    );
    if (m) return path.resolve(dir, m[1]);
  }
  return null;
}

// Static rules: returns the failure messages for a case, each starting with its label.
function checkStatic(dir, label) {
  const failures = [];
  const promptFile = path.join(dir, "prompt.md");
  const caseFile = path.join(dir, "case.yaml");
  const caseYamlLines = fs.existsSync(caseFile)
    ? readText(caseFile).split("\n")
    : [];

  if (fs.existsSync(promptFile)) {
    for (const key of topLevelKeys(frontmatter(readText(promptFile)))) {
      if (!PROMPT_KEYS.has(key))
        failures.push(`${label}: unknown frontmatter key ${key}`);
    }
  }
  for (const key of topLevelKeys(caseYamlLines)) {
    if (!CASE_KEYS.has(key))
      failures.push(`${label}: unknown frontmatter key ${key}`);
  }
  const found = graders(dir, caseYamlLines);
  if (!found.some((g) => GRADER_TYPES.has(g.type))) {
    failures.push(
      `${label}: no grader of a known type (${[...GRADER_TYPES].join(", ")})`,
    );
  }
  for (const { where, type } of found) {
    if (type === null) failures.push(`${label}: no type in ${where}`);
    else if (!GRADER_TYPES.has(type))
      failures.push(`${label}: unknown grader type ${type} in ${where}`);
  }
  return { failures, scaffold: scaffoldPath(dir, caseYamlLines) };
}

const SCAFFOLD_TIMEOUT_MS = 120000;

function runScaffold(script, label, timeout = SCAFFOLD_TIMEOUT_MS) {
  const base = makeTemp("scaffold-run-");
  try {
    const cwd = fs.mkdtempSync(path.join(base, "scaffold-"));
    const home = fs.mkdtempSync(path.join(base, "home-"));
    const out = spawnSync("bash", [script], {
      cwd,
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: base, TERM: "dumb" },
      encoding: "utf8",
      timeout,
    });
    if (out.error && out.error.code === "ETIMEDOUT")
      return [`${label}: scaffold timed out after ${timeout} ms`];
    if (out.error)
      return [`${label}: scaffold did not run: ${out.error.message}`];
    if (out.status !== 0)
      return [
        `${label}: scaffold exited ${out.status} (${path.basename(script)})`,
      ];
    return [];
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

function checkCase(dir, label) {
  const { failures, scaffold } = checkStatic(dir, label);
  if (scaffold && process.platform !== "win32")
    failures.push(...runScaffold(scaffold, label));
  return failures;
}

test(
  "a scaffold that outlives its timeout fails with a message that names the timeout",
  { skip: process.platform === "win32" },
  () => {
    const dir = makeTemp("slow-scaffold-");
    try {
      const script = path.join(dir, "slow.sh");
      fs.writeFileSync(script, "exec sleep 5\n");
      assert.deepEqual(runScaffold(script, "slow-case", 200), [
        "slow-case: scaffold timed out after 200 ms",
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

function writeCase(files) {
  const dir = makeTemp("eval-case-");
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

for (const { dir, label } of findRealCases()) {
  test(`eval case ${label}`, () => {
    assert.deepEqual(checkCase(dir, label), []);
  });
}

test("the fixture walk finds the ok case and the three bad cases", () => {
  const labels = findCases(FIXTURES).map((c) => c.label);
  assert.deepEqual(labels, [
    "no-grader",
    "ok",
    "scaffold-exit-1",
    "unknown-key",
  ]);
});

test("the walk skips results and mocks folders", () => {
  const root = writeCase({
    "case-a/prompt.md": "---\nname: a\n---\n",
    "results/run-1/prompt.md": "---\nname: r\n---\n",
    "mocks/m/case.yaml": "name: m\n",
  });
  try {
    assert.deepEqual(
      findCases(root).map((c) => c.label),
      ["case-a"],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a missing evals folder yields no case", () => {
  assert.deepEqual(
    findCases(path.join(os.tmpdir(), "no-such-evals-folder")),
    [],
  );
});

test("the ok fixture passes", { skip: process.platform === "win32" }, () => {
  assert.deepEqual(checkCase(path.join(FIXTURES, "ok"), "ok"), []);
});

test("an unknown frontmatter key fails naming the case and the key", () => {
  const failures = checkCase(path.join(FIXTURES, "unknown-key"), "unknown-key");
  assert.deepEqual(failures, [
    "unknown-key: unknown frontmatter key bogus_key",
  ]);
});

test("a case with no grader fails naming the case", () => {
  const failures = checkCase(path.join(FIXTURES, "no-grader"), "no-grader");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^no-grader: no grader of a known type/);
});

test(
  "a scaffold that exits 1 fails naming the case and the exit code",
  { skip: process.platform === "win32" },
  () => {
    const failures = checkCase(
      path.join(FIXTURES, "scaffold-exit-1"),
      "scaffold-exit-1",
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0], /^scaffold-exit-1: scaffold exited 1\b/);
  },
);

function failuresOf(label, files) {
  const dir = writeCase(files);
  try {
    return checkCase(dir, label);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a grader with an unknown type does not count as a grader and is named", () => {
  const failures = failuresOf("odd", {
    "prompt.md": "---\nname: odd\n---\n",
    "graders/odd.md": "---\ntype: vibes\n---\n",
  });
  assert.equal(failures.length, 2);
  assert.match(failures[0], /^odd: no grader of a known type/);
  assert.equal(failures[1], "odd: unknown grader type vibes in graders/odd.md");
});

test("one unknown grader type fails even when another grader is valid", () => {
  assert.deepEqual(
    failuresOf("mix", {
      "graders/a.md": "---\ntype: regex\n---\n",
      "case.yaml": "name: mix\ngraders:\n  - type: regex\n  - type: vibes\n",
    }),
    ["mix: unknown grader type vibes in case.yaml grader 2"],
  );
});

test("a grader file with no top-level type or no frontmatter fails with no type", () => {
  assert.deepEqual(
    failuresOf("nt", {
      "graders/a.md": "---\ntype: regex\n---\n",
      "graders/b.md": "---\noptions:\n  type: regex\n---\n",
      "graders/c.md": "type: regex\n",
    }),
    ["nt: no type in graders/b.md", "nt: no type in graders/c.md"],
  );
});

test("a nested type line in a case.yaml grader is never its type", () => {
  assert.deepEqual(
    failuresOf("nest", {
      "case.yaml":
        "name: nest\ngraders:\n  - type: regex\n  - name: b\n    options:\n      type: regex\n",
    }),
    ["nest: no type in case.yaml grader 2"],
  );
});

test("case.yaml graders at indent 0, with type not first, quoted, or in flow style", () => {
  assert.deepEqual(
    failuresOf("ind", {
      "case.yaml":
        'name: ind\ngraders:\n- name: a\n  type: "regex"\n- type: regex\n',
    }),
    [],
  );
  assert.deepEqual(
    failuresOf("flow", {
      "case.yaml": "name: flow\ngraders: []\n",
    }).length,
    1,
  );
});

test("a case with only typeless graders gets the no-grader message and one line each", () => {
  assert.deepEqual(
    failuresOf("bare", {
      "graders/a.md": "---\nname: a\n---\n",
      "case.yaml": "name: bare\ngraders:\n  - name: b\n",
    }),
    [
      `bare: no grader of a known type (${[...GRADER_TYPES].join(", ")})`,
      "bare: no type in graders/a.md",
      "bare: no type in case.yaml grader 1",
    ],
  );
});

test("a case.yaml grader of a known type counts and a case with no scaffold runs none", () => {
  const dir = writeCase({
    "case.yaml": "name: yaml\ngraders:\n  - type: regex\n    pattern: ok\n",
  });
  try {
    assert.deepEqual(checkCase(dir, "yaml"), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a list item whose dash stands alone is a grader read at its first key indent", () => {
  assert.deepEqual(
    failuresOf("lone", {
      "graders/a.md": "---\ntype: regex\n---\n",
      "case.yaml": "name: lone\ngraders:\n  -\n    type: vibes\n",
    }),
    ["lone: unknown grader type vibes in case.yaml grader 1"],
  );
});

test("a flow-style graders value that is not empty reports no type in grader 1", () => {
  const a = { "graders/a.md": "---\ntype: regex\n---\n" };
  assert.deepEqual(
    failuresOf("flow2", {
      ...a,
      "case.yaml": "name: flow2\ngraders: [{type: regex}]\n",
    }),
    ["flow2: no type in case.yaml grader 1"],
  );
  assert.deepEqual(
    failuresOf("flow3", { ...a, "case.yaml": "name: flow3\ngraders: []\n" }),
    [],
  );
});
