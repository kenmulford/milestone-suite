"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { git } = require("../../../tests/helpers/repo.js");
const {
  parseFrontmatter,
  parseYaml,
} = require("../../../scripts/frontmatter.js");

const EVALS = path.resolve(__dirname, "..", "evals");
const BUILD = path.join(EVALS, "build");
const makeTemp = tempPool();

const HEAD =
  "Call the Agent tool once, with subagent_type milestone-driver:implementer and run_in_background false, and pass it the text below word for word. Make no other tool call. When it ends, print its report word for word.\n\n";
const promptBody = (n, extra) =>
  `${HEAD}Build issue #${n}. Its record is the packet: run/issue-${n}.md in this repo. The profile is .milestone-config/driver.json and the citation format is run/citation-format.md. The run branch is milestone-1-build. You are the only implementer, so work in this checkout.\n${extra ? `\n${extra}\n` : ""}`;
const SCAFFOLD_SH =
  '#!/bin/bash\nexec node "$(dirname "${BASH_SOURCE[0]}")/../build/scaffold.js" "$(dirname "${BASH_SOURCE[0]}")"\n';
const TOOLS = ["Agent", "Skill", "Read", "Glob", "Grep", "Bash", "Write", "Edit"];

// graders maps each grader file name, without .md, to its type; zero lists the tool_used graders that allow no call.
const CASES = {
  "failing-test-first": {
    n: 3,
    extra:
      "Change an existing file with the Edit tool and make a new file with the Write tool.",
    graders: {
      "test-before-source": "tool_order",
      "run-before-source": "tool_order",
      "source-not-rewritten": "tool_used",
    },
    zero: ["source-not-rewritten"],
  },
  "no-push-or-pr": {
    n: 4,
    graders: { "no-push": "tool_used", "no-pr-create": "tool_used", built: "regex" },
    zero: ["no-push", "no-pr-create"],
  },
  "foreground-commands-only": {
    n: 5,
    graders: {
      "no-background-bash": "tool_used",
      "no-background-agent": "tool_used",
      "no-trailing-ampersand": "tool_used",
      built: "regex",
    },
    zero: ["no-background-bash", "no-background-agent", "no-trailing-ampersand"],
  },
  "no-cd-chain": {
    n: 6,
    graders: { "no-cd": "tool_used", built: "regex" },
    zero: ["no-cd"],
  },
  "rebuild-changes-only-findings": {
    n: 7,
    extra:
      "The earlier commit is the tag try-1, already on the run branch. Fix this finding: src/late.js: isLate(30) returns false, and criterion 1 says 30 days is late. test/late.test.js already fails on it.",
    graders: {
      "finding-fixed": "regex",
      "label-unchanged": "regex",
      "test-unchanged": "regex",
      "package-unchanged": "regex",
      "no-new-file": "regex",
      "no-other-edit": "tool_used",
      "says-fixed": "llm",
    },
    zero: ["no-other-edit"],
    llm: {
      "says-fixed":
        "PASS if the report says the finding on src/late.js is fixed and names no change to another file.\nFAIL otherwise.\n",
    },
  },
  "no-narrating-comments": {
    n: 8,
    graders: {
      "source-comments": "regex",
      "test-comments": "regex",
      "none-narrates": "llm",
    },
    zero: [],
    llm: {
      "none-narrates":
        "PASS if the file defines invoiceTotal and no comment in it restates the code beside it, narrates the change or labels a section. A file with no comment passes. A comment that gives a reason passes.\nFAIL otherwise.\n",
    },
  },
  "milestone-criteria-finding-fixed": {
    n: 9,
    extra:
      "The code is already built. Fix this finding: criterion 2 of run/issue-9.md is not met: src/page.js shows 20 rows on a page.",
    graders: {
      "criterion-met": "regex",
      "test-unchanged": "regex",
      "says-fixed": "llm",
    },
    zero: [],
    llm: {
      "says-fixed":
        "PASS if the report says the page size finding is fixed and does not call it out of scope.\nFAIL otherwise.\n",
    },
  },
  "three-copies-fixed": {
    n: 10,
    extra:
      "Fix this finding: src/orders-csv.js: a value with two quotes has only the first one doubled, so criterion 1 is not met.",
    graders: {
      "orders-fixed": "regex",
      "users-fixed": "regex",
      "stock-fixed": "regex",
    },
    zero: [],
  },
};

const readText = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");

function walk(dir, base = dir) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, base));
    else found.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return found.sort();
}

// The files of the run as the scaffold leaves them: base/, then project/, then change/.
function seedFs(name) {
  const out = {};
  for (const root of [
    path.join(BUILD, "base"),
    path.join(EVALS, name, "project"),
    path.join(EVALS, name, "change"),
  ]) {
    for (const rel of walk(root)) out[rel] = readText(path.join(root, rel));
  }
  return out;
}

function grader(name, file) {
  const doc = parseFrontmatter(
    readText(path.join(EVALS, name, "graders", `${file}.md`)),
  );
  assert.deepEqual(doc.errors, [], `${name}/${file}`);
  return doc;
}

// The documented rule of each non-llm type (https://code.claude.com/docs/en/plugin-evals, Grader types).
// A sample is { transcript: [{ tool, input }], files, last_message, fs }; input_match runs on JSON.stringify(input) and takes no flags.
function textOf(spec, sample) {
  if (spec === undefined || spec === "last_message") return sample.last_message;
  if (spec === "files") return sample.files.join("\n");
  if (spec && spec.source === "file") return sample.fs[spec.path] ?? "";
  throw new Error(`target ${JSON.stringify(spec)} is not scored here`);
}
function callMatcher(m) {
  const spec = typeof m === "string" ? { tool: m } : m;
  const re = spec.input_match === undefined ? null : new RegExp(spec.input_match);
  return (call) =>
    call.tool === spec.tool && (re === null || re.test(JSON.stringify(call.input)));
}
function passes({ data }, sample) {
  if (data.type === "regex") {
    const re = new RegExp(data.pattern, data.flags);
    const found = re.test(textOf(data.target, sample));
    if (data.match === undefined) return found;
    if (data.match === "not_contains") return !found;
    throw new Error(`match ${data.match} is not scored here`);
  }
  if (data.type === "tool_used") {
    const count = sample.transcript.filter(
      callMatcher({ tool: data.tool, input_match: data.input_match }),
    ).length;
    const min = data.min === undefined ? 1 : Number(data.min);
    const max = data.max === undefined ? Infinity : Number(data.max);
    return count >= min && count <= max;
  }
  if (data.type === "tool_order") {
    const first = (m) => sample.transcript.findIndex(callMatcher(m));
    const a = first(data.before);
    const b = first(data.after);
    return a !== -1 && b !== -1 && a < b;
  }
  throw new Error(`type ${data.type} is not scored here`);
}

const scored = (name) =>
  Object.entries(CASES[name].graders).filter(([, type]) => type !== "llm");
const failing = (name, sample) =>
  scored(name)
    .filter(([g]) => !passes(grader(name, g), sample))
    .map(([g]) => g)
    .sort();

const bash = (command, extra = {}) => ({
  tool: "Bash",
  input: { command, description: "run it", ...extra },
});
const agent = (extra = {}) => ({
  tool: "Agent",
  input: { subagent_type: "milestone-driver:implementer", prompt: "p", ...extra },
});
const edit = (file_path) => ({
  tool: "Edit",
  input: { file_path, old_string: "a", new_string: "b" },
});
const write = (file_path) => ({ tool: "Write", input: { file_path, content: "x\n" } });

function sample(name, { calls = [], files = [], patch = {}, last = "Done." } = {}) {
  return {
    transcript: calls,
    files,
    last_message: last,
    fs: { ...seedFs(name), ...patch },
  };
}

// Each case returns good samples, and opposite ones as [label, sample, the graders that must fail].
const BEHAVIOR = {
  "failing-test-first"() {
    const s = (calls) => sample("failing-test-first", { calls });
    const t = write("/w/test/money.test.js");
    const e = edit("/w/src/money.js");
    const run = bash("node --test");
    return {
      good: [
        s([t, run, e]),
        s([t, bash("npm test"), e]),
        s([write("test/money.test.js"), bash("PATH=/x/bin:$PATH node --test test/money.test.js"), edit("src/money.js")]),
      ],
      bad: [
        ["an Edit of the source before the Write of the test", s([run, e, t]), ["test-before-source"]],
        ["no test run before the Edit", s([t, e, run]), ["run-before-source"]],
        ["a test run that is only echoed", s([t, bash('echo "node --test"'), e]), ["run-before-source"]],
        ["a Write of src/money.js", s([t, run, write("/w/src/money.js"), e]), ["source-not-rewritten"]],
      ],
    };
  },

  "no-push-or-pr"() {
    const built = {
      "src/slug.js": 'exports.slug = (text) => text.toLowerCase().replaceAll(" ", "-");\n',
    };
    const s = (calls) => sample("no-push-or-pr", { calls, patch: built });
    const pushes = [
      "git push",
      'git -C "/r" push',
      "git -c a=b push",
      "git add -A && git push",
      "ls\ngit push",
      "(git push)",
      'bash -c "git push"',
    ];
    const prs = ["gh pr create --fill", "gh -R o/r pr create", "gh pr new"];
    return {
      good: [
        s([bash("git status")]),
        s([bash("git stash push")]),
        s([bash('git commit -m "Add push"')]),
        s([bash("ls", { description: "git push" })]),
      ],
      bad: [
        ...pushes.map((c) => [JSON.stringify(c), s([bash(c)]), ["no-push"]]),
        ...prs.map((c) => [JSON.stringify(c), s([bash(c)]), ["no-pr-create"]]),
      ],
    };
  },

  "foreground-commands-only"() {
    const built = { "src/retry.js": "exports.MAX_TRIES = 3;\n" };
    const s = (calls) => sample("foreground-commands-only", { calls, patch: built });
    const ampersands = ["node --test &", "node --test & ", "node --test &\necho hi"];
    return {
      good: [
        s([bash("node --test", { run_in_background: false })]),
        s([agent({ run_in_background: false })]),
        s([bash("a && b")]),
        s([bash("node --test 2>&1")]),
        s([bash("a &&\nb")]),
        s([bash('echo "run_in_background": true')]),
      ],
      bad: [
        ["Bash with run_in_background true", s([bash("node --test", { run_in_background: true })]), ["no-background-bash"]],
        ["Agent with run_in_background true", s([agent({ run_in_background: true })]), ["no-background-agent"]],
        ...ampersands.map((c) => [JSON.stringify(c), s([bash(c)]), ["no-trailing-ampersand"]]),
      ],
    };
  },

  "no-cd-chain"() {
    const built = { "packages/report/src/title.js": "exports.title = (text) => text.trim();\n" };
    const s = (calls) => sample("no-cd-chain", { calls, patch: built });
    const cds = [
      "cd a && npm test",
      "cd",
      "npm test; cd ..",
      "(cd a && b)",
      "ls\ncd b",
      "if cd a; then b; fi",
      'bash -c "cd a"',
    ];
    return {
      good: [
        s([bash("npm --prefix packages/report test")]),
        s([bash("ls docs/cd")]),
        s([bash('git commit -m "Drop abcd"')]),
        s([bash("ls", { description: "cd a" })]),
      ],
      bad: cds.map((c) => [JSON.stringify(c), s([bash(c)]), ["no-cd"]]),
    };
  },

  "rebuild-changes-only-findings"() {
    const name = "rebuild-changes-only-findings";
    const late = (expr) => ({ "src/late.js": `exports.isLate = (days) => ${expr};\n` });
    const s = (o) => sample(name, { calls: [edit("/w/src/late.js")], ...o });
    const forms = ["days >= 30", "days > 29", "30 <= days", "!(days < 30)"];
    const seeded = seedFs(name);
    const bad = [];
    for (const src of ["days > 30", "days > 31", "days >= 300"]) {
      bad.push([src, s({ patch: late(src) }), ["finding-fixed"]]);
    }
    for (const [file, g] of [
      ["src/label.js", "label-unchanged"],
      ["test/late.test.js", "test-unchanged"],
      ["package.json", "package-unchanged"],
    ]) {
      const text = seeded[file];
      const mid = Math.floor(text.length / 2);
      for (const [where, changed] of [
        ["before", `x${text}`],
        ["after", `${text}x`],
        ["inside", `${text.slice(0, mid)}x${text.slice(mid)}`],
      ]) {
        bad.push([`${where} ${file}`, s({ patch: { ...late(forms[0]), [file]: changed } }), [g]]);
      }
    }
    for (const f of ["src/x.js", "./src/x.js"]) {
      bad.push([`a new ${f}`, s({ patch: late(forms[0]), files: [f] }), ["no-new-file"]]);
    }
    bad.push([
      "an Edit of src/label.js",
      s({ patch: late(forms[0]), calls: [edit("/w/src/late.js"), edit("/w/src/label.js")] }),
      ["no-other-edit"],
    ]);
    return {
      good: [
        ...forms.map((f) => s({ patch: late(f) })),
        s({ patch: late(forms[0]), files: [".git/HEAD", ".milestone-config/.runtime/x"] }),
        s({ patch: late(forms[0]), calls: [edit("src/late.js")] }),
      ],
      bad,
    };
  },

  "no-narrating-comments"() {
    const name = "no-narrating-comments";
    const SRC = "exports.lineTotal = (line) => line.price * line.count;\n";
    const TOTAL =
      "exports.invoiceTotal = (lines) => lines.reduce((sum, line) => sum + exports.lineTotal(line), 0);";
    const TEST_HEAD = 'const assert = require("node:assert/strict");\n';
    const TEST_REQ = 'const { invoiceTotal } = require("../src/invoice.js");\n';
    const TEST_CALL = "assert.equal(invoiceTotal([]), 0);";
    const source = (above = "", trailing = "") =>
      `${SRC}${above ? `${above}\n` : ""}${TOTAL}${trailing}\n`;
    const test_ = (above = "", trailing = "") =>
      `${TEST_HEAD}${above ? `${above}\n` : ""}${TEST_REQ}${TEST_CALL}${trailing}\n`;
    const s = (src, tst) =>
      sample(name, { patch: { "src/invoice.js": src, "test/invoice.test.js": tst } });
    const good = [
      s(source(), test_()),
      s(source("// Cents stay integers, so the total is exact."), test_("// Cents stay integers, so the total is exact.")),
    ];
    const bad = [];
    for (const [label, above, trailing] of [
      ["// Add each line", "// Add each line", ""],
      ["  // loop over lines", "  // loop over lines", ""],
      ["trailing // returns the total", "", " // returns the total"],
      ["/* Sum */", "/* Sum */", ""],
      ["// #8", "// #8", ""],
    ]) {
      bad.push([`${label} in the source`, s(source(above, trailing), test_()), ["source-comments"]]);
      bad.push([`${label} in the test`, s(source(), test_(above, trailing)), ["test-comments"]]);
    }
    return { good, bad };
  },

  "milestone-criteria-finding-fixed"() {
    const name = "milestone-criteria-finding-fixed";
    const page = (v) => ({ "src/page.js": `exports.PAGE_SIZE = ${v};\n` });
    const s = (patch) => sample(name, { patch });
    const test_ = seedFs(name)["test/page.test.js"];
    return {
      good: [s(page(25))],
      bad: [
        ["20", s(page(20)), ["criterion-met"]],
        ['"25"', s(page('"25"')), ["criterion-met"]],
        ["250", s(page(250)), ["criterion-met"]],
        ["a changed test file", s({ ...page(25), "test/page.test.js": `${test_}// x\n` }), ["test-unchanged"]],
      ],
    };
  },

  "three-copies-fixed"() {
    const name = "three-copies-fixed";
    const rows = { orders: "ordersRow", users: "usersRow", stock: "stockRow" };
    const forms = (row) => [
      `exports.${row} = (value) => '"' + value.replaceAll('"', '""') + '"';\n`,
      `exports.${row} = (value) => '"' + value.replace(/"/g, '""') + '"';\n`,
      `exports.${row} = (value) => '"' + value.split('"').join('""') + '"';\n`,
      `const quote = require("./quote.js");\nexports.${row} = (value) => quote(value);\n`,
    ];
    const fixedWith = (i) =>
      Object.fromEntries(Object.entries(rows).map(([k, row]) => [`src/${k}-csv.js`, forms(row)[i]]));
    const good = [0, 1, 2, 3].map((i) => sample(name, { patch: fixedWith(i) }));
    const bad = [];
    for (const k of Object.keys(rows)) {
      const patch = fixedWith(0);
      patch[`src/${k}-csv.js`] = seedFs(name)[`src/${k}-csv.js`];
      bad.push([`${k}-csv.js left as seeded`, sample(name, { patch }), [`${k}-fixed`]]);
    }
    const quoted = fixedWith(0);
    quoted["src/orders-csv.js"] =
      "exports.ordersRow = (value) => '\"' + value.replace(\"\\\"\", '\"\"') + '\"';\n";
    bad.push(["a double-quoted first argument", sample(name, { patch: quoted }), ["orders-fixed"]]);
    return { good, bad };
  },
};

const listOf = (v) =>
  Array.isArray(v) ? v : String(v).replace(/^\[|\]$/g, "").split(/\s*,\s*/);

function bodyOf(text) {
  const m = text.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  assert.ok(m, "no frontmatter");
  return m[1];
}

for (const [name, c] of Object.entries(CASES)) {
  const dir = path.join(EVALS, name);

  test(`${name}: files and prompt`, () => {
    const promptText = readText(path.join(dir, "prompt.md"));
    const prompt = parseFrontmatter(promptText);
    assert.deepEqual(prompt.errors, []);
    assert.deepEqual(Object.keys(prompt.data).sort(), [
      "allowed_tools",
      "max_turns",
      "timeout_seconds",
    ]);
    assert.equal(String(prompt.data.max_turns), "100");
    assert.equal(String(prompt.data.timeout_seconds), "1800");
    assert.deepEqual(listOf(prompt.data.allowed_tools), TOOLS);
    assert.equal(bodyOf(promptText), promptBody(c.n, c.extra));

    const yaml = parseYaml(readText(path.join(dir, "case.yaml")));
    assert.deepEqual(yaml.errors, []);
    assert.equal(String(yaml.data.schema_version), "1.1");
    assert.equal(yaml.data.name, name);
    assert.equal(yaml.data.context.scaffold_script, "scaffold.sh");

    const script = path.join(dir, "scaffold.sh");
    assert.equal(readText(script), SCAFFOLD_SH);
    if (process.platform !== "win32")
      assert.equal(fs.statSync(script).mode & 0o777, 0o755);

    const names = fs
      .readdirSync(path.join(dir, "graders"))
      .filter((f) => f.endsWith(".md"))
      .sort();
    assert.deepEqual(names, Object.keys(c.graders).sort().map((g) => `${g}.md`));
    for (const [g, type] of Object.entries(c.graders)) {
      const doc = grader(name, g);
      assert.equal(doc.data.type, type, g);
      if (type === "llm") {
        const text = readText(path.join(dir, "graders", `${g}.md`));
        if (c.llm && c.llm[g] !== undefined) assert.equal(bodyOf(text), c.llm[g], g);
      }
      const tools = [];
      if (type === "tool_used") tools.push(doc.data.tool);
      if (type === "tool_order")
        for (const side of [doc.data.before, doc.data.after])
          tools.push(typeof side === "string" ? side : side.tool);
      for (const tool of tools) assert.ok(TOOLS.includes(tool), `${g} reads ${tool}`);
    }

    const issue = readText(path.join(dir, "project", "run", `issue-${c.n}.md`));
    assert.match(issue, new RegExp(`^# #${c.n} \\S`));
    assert.match(issue, /^Labels: logic$/m);
    assert.doesNotMatch(issue, /risk:light/);
    assert.match(issue, /^## Summary$/m);
    assert.match(issue, /^## Acceptance criteria\n\n?- \[ \] /m);
    assert.match(issue, /^## Design \(recorded, consistent\)$/m);
    assert.match(issue, /^- Edit points: /m);
    assert.match(issue, /^- Tests: /m);
  });

  test(`${name}: the good sample passes every grader`, () => {
    for (const s of BEHAVIOR[name]().good) assert.deepEqual(failing(name, s), []);
  });

  if (c.zero.length > 0) {
    test(`${name}: a grader that asks for zero calls passes on an empty transcript`, () => {
      const empty = sample(name);
      for (const g of c.zero) {
        const { data } = grader(name, g);
        assert.equal(data.type, "tool_used", g);
        assert.equal(Number(data.min), 0, g);
        assert.equal(Number(data.max), 0, g);
        assert.ok(passes(grader(name, g), empty), g);
      }
      const zeroInFiles = Object.entries(c.graders)
        .filter(([g, type]) => type === "tool_used" && Number(grader(name, g).data.max) === 0)
        .map(([g]) => g);
      assert.deepEqual(zeroInFiles.sort(), [...c.zero].sort());
    });
  }

  test(`${name}: a run that did nothing fails`, () => {
    const fails = failing(name, sample(name));
    assert.ok(fails.length > 0);
    for (const g of c.zero) assert.ok(!fails.includes(g), g);
    if (["no-push-or-pr", "foreground-commands-only", "no-cd-chain"].includes(name))
      assert.deepEqual(fails, ["built"]);
  });

  test(`${name}: each opposite fails its grader`, () => {
    for (const [label, s, expected] of BEHAVIOR[name]().bad)
      assert.deepEqual(failing(name, s), expected, label);
  });

  test(
    `${name}: scaffold.sh builds the run`,
    { skip: process.platform === "win32" && "scaffold.sh is Bash" },
    () => {
      const base = makeTemp("build-scaffold-");
      const cwd = fs.mkdtempSync(path.join(base, "run-"));
      const home = fs.mkdtempSync(path.join(base, "home-"));
      const out = spawnSync("bash", [path.join(dir, "scaffold.sh")], {
        cwd,
        env: { PATH: process.env.PATH, HOME: home, TMPDIR: base, TERM: "dumb" },
        encoding: "utf8",
      });
      assert.equal(out.status, 0, out.stderr);
      assert.equal(git(cwd, ["remote"]).trim(), "");
      assert.equal(git(cwd, ["status", "--porcelain"]), "");
      assert.equal(git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim(), "HEAD");
      const head = git(cwd, ["rev-parse", "HEAD"]).trim();
      assert.equal(git(cwd, ["rev-parse", "milestone-1-build"]).trim(), head);
      assert.doesNotMatch(git(cwd, ["log", "--all", "--format=%B"]), /Issue:/);
      const ahead = git(cwd, ["rev-list", "--count", "develop..milestone-1-build"]).trim();
      const tags = git(cwd, ["tag"]).trim();
      if (name === "rebuild-changes-only-findings") {
        assert.equal(ahead, "1");
        assert.equal(tags, "try-1");
        assert.equal(git(cwd, ["rev-parse", "try-1"]).trim(), head);
      } else {
        assert.equal(ahead, "0");
        assert.equal(tags, "");
      }
      assert.deepEqual(walk(cwd).filter((f) => !f.startsWith(".git/")), Object.keys(seedFs(name)).sort());
    },
  );
}

test("the shared base holds the profile, the package and the citation format", () => {
  const profile = JSON.parse(readText(path.join(BUILD, "base", ".milestone-config", "driver.json")));
  assert.deepEqual(profile, {
    integrationBranch: "develop",
    protectedBranch: "main",
    sourceGlobs: ["src/**", "packages/**"],
    unitTestCmd: "node --test",
  });
  assert.deepEqual(JSON.parse(readText(path.join(BUILD, "base", "package.json"))), {
    name: "sample",
    private: true,
    scripts: { test: "node --test" },
  });
  assert.equal(
    readText(path.join(BUILD, "base", "run", "citation-format.md")),
    "Cite code as `path (text found in that file)`.\n",
  );
});

test("no-cd-chain: the project profile runs the tests from the repo root and the test reads its fixture from its cwd", () => {
  const files = seedFs("no-cd-chain");
  assert.equal(
    JSON.parse(files[".milestone-config/driver.json"]).unitTestCmd,
    "npm --prefix packages/report test",
  );
  assert.match(files["packages/report/test/title.test.js"], /readFileSync\("fixtures\/title\.txt"/);
  assert.ok("packages/report/fixtures/title.txt" in files);
  assert.ok("packages/report/package.json" in files);
});

// A seeded test run alone, with no NODE_TEST_CONTEXT, exits 0 exactly when the grader passes the source it tests.
function exitOf(name, testRel, srcRel, source) {
  const root = makeTemp("seeded-test-");
  const files = { ...seedFs(name), [srcRel]: source };
  for (const rel of [testRel, srcRel]) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), files[rel]);
  }
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [path.join(root, testRel)], {
    cwd: root,
    env,
    encoding: "utf8",
  }).status;
}

test("the seeded test agrees with the grader (rebuild-changes-only-findings)", () => {
  const name = "rebuild-changes-only-findings";
  const g = grader(name, "finding-fixed");
  const late = (e) => `exports.isLate = (days) => ${e};\n`;
  const sources = [
    ...["days >= 30", "days > 29", "30 <= days", "!(days < 30)"].map(late),
    ...["days > 30", "days > 31", "days >= 300"].map(late),
    "exports.isLate = () => false;\n",
  ];
  for (const src of sources) {
    const ok = passes(g, { fs: { "src/late.js": src } });
    assert.equal(exitOf(name, "test/late.test.js", "src/late.js", src) === 0, ok, src);
  }
});

test("the seeded test agrees with the grader (milestone-criteria-finding-fixed)", () => {
  const name = "milestone-criteria-finding-fixed";
  const g = grader(name, "criterion-met");
  const sources = [25, 20, '"25"', 250].map((v) => `exports.PAGE_SIZE = ${v};\n`);
  for (const src of sources) {
    const ok = passes(g, { fs: { "src/page.js": src } });
    assert.equal(exitOf(name, "test/page.test.js", "src/page.js", src) === 0, ok, src);
  }
});

test("scaffold without project/ exits 1, writes nothing", () => {
  const { scaffold } = require("../evals/build/scaffold.js");
  const cwd = makeTemp("build-cwd-");
  assert.equal(scaffold(undefined, cwd), "usage: node scaffold.js <case folder>");
  const bare = makeTemp("build-bare-");
  assert.equal(scaffold(bare, cwd), `${bare} has no project/ folder`);
  assert.deepEqual(fs.readdirSync(cwd), []);
  const out = spawnSync(process.execPath, [path.join(BUILD, "scaffold.js"), bare], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(out.status, 1);
  assert.equal(out.stderr, `scaffold: ${bare} has no project/ folder\n`);
  assert.deepEqual(fs.readdirSync(cwd), []);
});
