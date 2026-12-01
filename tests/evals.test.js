"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { parseFrontmatter, parseYaml } = require("../scripts/frontmatter.js");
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

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const typeOf = (v) => (typeof v === "string" && v !== "" ? v : null);

// A file whose first non-blank line is not a fence has no frontmatter; one that starts on a fence is parsed whole, so a bad fence is an error.
function readFront(file) {
  const text = readText(file);
  const first = text.split("\n").find((line) => line.trim() !== "");
  if (first === undefined || !first.trim().startsWith("---"))
    return { data: Object.create(null), errors: [] };
  const { data, errors } = parseFrontmatter(text);
  return { data, errors };
}

// Returns the graders (grader files in sorted order, then case.yaml graders in order) and the parser errors of the grader files.
// type is null when absent or not a non-empty string; a rejected file is one the parser reported on.
function graders(dir, caseDoc) {
  const found = [];
  const errors = [];
  const gradersDir = path.join(dir, "graders");
  if (fs.existsSync(gradersDir)) {
    for (const file of fs
      .readdirSync(gradersDir)
      .filter((f) => f.endsWith(".md"))
      .sort()) {
      const doc = readFront(path.join(gradersDir, file));
      const where = `graders/${file}`;
      for (const message of doc.errors) errors.push({ file: where, message });
      found.push({
        where,
        type: typeOf(doc.data.type),
        rejected: doc.errors.length > 0,
      });
    }
  }
  const list = caseDoc.data.graders;
  const items = list == null ? [] : Array.isArray(list) ? list : [null];
  items.forEach((item, i) =>
    found.push({
      where: `case.yaml grader ${i + 1}`,
      type: isMap(item) ? typeOf(item.type) : null,
      rejected: caseDoc.errors.length > 0,
    }),
  );
  return { found, errors };
}

// execution.scaffold_script, then context.scaffold_script; equal paths once, and bad counts the values that are no non-empty string.
function scaffoldPaths(dir, data) {
  const paths = [];
  let bad = 0;
  for (const parent of ["execution", "context"]) {
    const holder = data[parent];
    if (!isMap(holder) || !Object.hasOwn(holder, "scaffold_script")) continue;
    const value = holder.scaffold_script;
    if (typeof value !== "string" || value === "") bad++;
    else {
      const resolved = path.resolve(dir, value);
      if (!paths.includes(resolved)) paths.push(resolved);
    }
  }
  return { paths, bad };
}

// Static rules: returns the failure messages for a case, each starting with its label, and the scaffold scripts to run.
function checkStatic(dir, label) {
  const failures = [];
  const promptFile = path.join(dir, "prompt.md");
  const caseFile = path.join(dir, "case.yaml");
  const prompt = fs.existsSync(promptFile) ? readFront(promptFile) : null;
  const caseDoc = fs.existsSync(caseFile)
    ? parseYaml(readText(caseFile))
    : { data: Object.create(null), errors: [] };

  for (const [file, doc, keys] of [
    ["prompt.md", prompt, PROMPT_KEYS],
    ["case.yaml", fs.existsSync(caseFile) ? caseDoc : null, CASE_KEYS],
  ]) {
    if (!doc) continue;
    for (const message of doc.errors)
      failures.push(`${label}: ${file}: ${message}`);
    for (const key of Object.keys(doc.data)) {
      if (!keys.has(key))
        failures.push(`${label}: unknown frontmatter key ${key}`);
    }
  }
  const { found, errors } = graders(dir, caseDoc);
  for (const { file, message } of errors)
    failures.push(`${label}: ${file}: ${message}`);
  if (!found.some((g) => GRADER_TYPES.has(g.type))) {
    failures.push(
      `${label}: no grader of a known type (${[...GRADER_TYPES].join(", ")})`,
    );
  }
  for (const { where, type, rejected } of found) {
    if (rejected) continue;
    if (type === null) failures.push(`${label}: no type in ${where}`);
    else if (!GRADER_TYPES.has(type))
      failures.push(`${label}: unknown grader type ${type} in ${where}`);
  }
  const scaffolds = [];
  if (caseDoc.errors.length === 0) {
    const { paths, bad } = scaffoldPaths(dir, caseDoc.data);
    for (let i = 0; i < bad; i++)
      failures.push(`${label}: scaffold_script is not a path`);
    scaffolds.push(...paths);
  }
  return { failures, scaffolds };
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
  const { failures, scaffolds } = checkStatic(dir, label);
  if (process.platform !== "win32") {
    for (const script of scaffolds)
      failures.push(...runScaffold(script, label));
  }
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

test("a flow-style graders value is read", () => {
  const a = { "graders/a.md": "---\ntype: regex\n---\n" };
  assert.deepEqual(
    failuresOf("flow2", {
      ...a,
      "case.yaml": "name: flow2\ngraders: [{type: regex}]\n",
    }),
    [],
  );
  assert.deepEqual(
    failuresOf("flow3", { ...a, "case.yaml": "name: flow3\ngraders: []\n" }),
    [],
  );
});

const GRADER = { "graders/g.md": "---\ntype: regex\n---\n" };
const NOT_A_LINE = "is not a key: value line, a list item or a comment";

test(
  "a scaffold written in flow style, as a block scalar or under context runs",
  { skip: process.platform === "win32" },
  () => {
    const files = { ...GRADER, "bad.sh": "exit 1\n", "ok.sh": "exit 0\n" };
    const caseYamls = [
      "name: x\nexecution: {scaffold_script: bad.sh}\n",
      "name: x\nexecution:\n  scaffold_script: |-\n    bad.sh\n",
      "name: x\nexecution:\n  scaffold_script: >-\n    bad.sh\n",
      "name: x\ncontext:\n  scaffold_script: bad.sh\n",
      'name: x\ncontext:\n  scaffold_script: "bad.sh"\n',
    ];
    for (const yaml of caseYamls) {
      assert.deepEqual(
        failuresOf("x", { ...files, "case.yaml": yaml }),
        ["x: scaffold exited 1 (bad.sh)"],
        yaml,
      );
    }
    assert.deepEqual(
      failuresOf("x", {
        ...files,
        "case.yaml":
          "name: x\nexecution:\n  scaffold_script: ok.sh\ncontext:\n  scaffold_script: bad.sh\n",
      }),
      ["x: scaffold exited 1 (bad.sh)"],
    );
    assert.deepEqual(
      failuresOf("x", {
        ...files,
        "case.yaml":
          "name: x\nexecution:\n  scaffold_script: bad.sh\ncontext:\n  scaffold_script: ./bad.sh\n",
      }),
      ["x: scaffold exited 1 (bad.sh)"],
    );
  },
);

test("a quoted or oddly spaced key is rejected by name", () => {
  for (const [file, line] of [
    ["case.yaml", '"scaffold_script": x'],
    ["case.yaml", '"bogus": 1'],
    ["case.yaml", "bogus : 1"],
    ["prompt.md", '"bogus": 1'],
    ["prompt.md", "bogus : 1"],
  ]) {
    const text =
      file === "prompt.md" ? `---\n${line}\n---\n` : `name: x\n${line}\n`;
    const files =
      file === "prompt.md"
        ? { ...GRADER, "prompt.md": text }
        : { ...GRADER, "case.yaml": text };
    assert.deepEqual(
      failuresOf("x", files),
      [`x: ${file}: line "${line}" ${NOT_A_LINE}`],
      `${file} ${line}`,
    );
  }
  assert.deepEqual(
    failuresOf("x", {
      ...GRADER,
      "case.yaml": 'name: x\nexecution:\n  "scaffold_script": bad.sh\n',
    }),
    [`x: case.yaml: line ""scaffold_script": bad.sh" ${NOT_A_LINE}`],
  );
});

test("an unclosed fence or a leading blank line fails, and a rejected file keeps its known type", () => {
  assert.deepEqual(
    failuresOf("x", { ...GRADER, "prompt.md": "---\nname: x\n" }),
    ["x: prompt.md: no closing --- line"],
  );
  assert.deepEqual(
    failuresOf("x", { ...GRADER, "prompt.md": "\n---\nname: x\n---\n" }),
    ["x: prompt.md: no opening --- line"],
  );
  assert.deepEqual(failuresOf("x", { "graders/a.md": "---\ntype: regex\n" }), [
    "x: graders/a.md: no closing --- line",
    `x: no grader of a known type (${[...GRADER_TYPES].join(", ")})`,
  ]);
  assert.deepEqual(
    failuresOf("x", { "graders/a.md": "---\ntype: regex\nbogus line\n---\n" }),
    [`x: graders/a.md: line "bogus line" ${NOT_A_LINE}`],
  );
  assert.deepEqual(
    failuresOf("x", { "graders/a.md": "---\ntype: vibes\nbogus line\n---\n" }),
    [
      `x: graders/a.md: line "bogus line" ${NOT_A_LINE}`,
      `x: no grader of a known type (${[...GRADER_TYPES].join(", ")})`,
    ],
  );
  assert.deepEqual(
    failuresOf("x", { "graders/a.md": "---\nbogus line\n---\n" }),
    [
      `x: graders/a.md: line "bogus line" ${NOT_A_LINE}`,
      `x: no grader of a known type (${[...GRADER_TYPES].join(", ")})`,
    ],
  );
});

test(
  "a scaffold_script that is no non-empty string fails, and a rejected case.yaml runs none",
  { skip: process.platform === "win32" },
  () => {
    for (const value of [
      "\n    - a.sh",
      ' ""',
      "",
      "\n    k: a.sh",
      " [a.sh]",
    ]) {
      assert.deepEqual(
        failuresOf("x", {
          ...GRADER,
          "case.yaml": `name: x\nexecution:\n  scaffold_script:${value}\n`,
        }),
        ["x: scaffold_script is not a path"],
        JSON.stringify(value),
      );
    }
    assert.deepEqual(
      failuresOf("x", {
        ...GRADER,
        "bad.sh": "exit 1\n",
        "case.yaml":
          'name: x\nexecution:\n  scaffold_script: bad.sh\n"bogus": 1\n',
      }),
      [`x: case.yaml: line ""bogus": 1" ${NOT_A_LINE}`],
    );
  },
);
