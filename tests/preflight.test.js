"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { spawnSync } = require("node:child_process");

const PREFLIGHT = path.join(__dirname, "..", "scripts", "preflight.js");
const FIXTURES = path.join(__dirname, "fixtures", "preflight");
const opts = {
  skip:
    process.platform === "win32" && "the stub claude is a POSIX shebang script",
};

// Exits 1 for a target whose plugin.json has no author key, like the real validator.
const STUB = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
console.log('Validating ' + args[args.length - 1] + ' ...');
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
const manifest = path.join(process.cwd(), args[args.length - 1], '.claude-plugin', 'plugin.json');
if (fs.existsSync(manifest)) {
  let json = {};
  try { json = JSON.parse(fs.readFileSync(manifest, 'utf8')); } catch {}
  if (!('author' in json)) {
    console.log('plugin.json: author: Required');
    process.exit(1);
  }
}
`;

const temps = [];
function tempDir() {
  const dir = makeTemp("preflight-");
  temps.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function run(root, { claude = true } = {}) {
  const bin = tempDir();
  const log = path.join(bin, "argv.log");
  if (claude) {
    fs.writeFileSync(path.join(bin, "claude"), STUB, { mode: 0o755 });
  }
  const out = spawnSync(process.execPath, [PREFLIGHT, root], {
    env: {
      ...process.env,
      PATH: claude ? bin + path.delimiter + process.env.PATH : bin,
      STUB_LOG: log,
    },
    encoding: "utf8",
  });
  const calls = fs.existsSync(log)
    ? fs
        .readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
  const fails = out.stdout.split("\n").filter((l) => l.startsWith("FAIL "));
  return {
    status: out.status,
    stdout: out.stdout,
    stderr: out.stderr,
    calls,
    fails,
  };
}

const CATALOG = (plugins) => JSON.stringify({ name: "m", plugins }, null, 2);
const MANIFEST = JSON.stringify({
  name: "p",
  version: "0.0.0",
  author: { name: "A" },
});

// A temp root holding one plugin `p`, with `files` written under plugins/p.
function plugin(files, { manifest = MANIFEST, catalog } = {}) {
  const root = tempDir();
  write(
    root,
    ".claude-plugin/marketplace.json",
    catalog || CATALOG([{ name: "p", source: "./plugins/p" }]),
  );
  if (manifest !== null)
    write(root, "plugins/p/.claude-plugin/plugin.json", manifest);
  for (const [rel, text] of Object.entries(files))
    write(root, `plugins/p/${rel}`, text);
  return root;
}

const skill = (front, body = "Body.\n") => `---\n${front}\n---\n${body}`;

test(
  "valid fixture runs the root and plugin validates with root as cwd and exits 0",
  opts,
  () => {
    const root = path.join(FIXTURES, "valid");
    const r = run(root);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(
      r.calls.map((c) => c.args),
      [
        ["plugin", "validate", "--strict", "."],
        [
          "plugin",
          "validate",
          "--strict",
          "--profile",
          "directory",
          "plugins/sample",
        ],
      ],
    );
    assert.ok(r.calls.every((c) => c.cwd === fs.realpathSync(root)));
  },
);

test(
  "a root with no plugins folder and a catalog entry with no plugin folder runs only the root validate and fails the entry",
  opts,
  () => {
    const r = run(path.join(FIXTURES, "empty"));
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(r.fails, [
      "FAIL catalog: source: entry old-one has a source with no .claude-plugin/plugin.json",
    ]);
    assert.deepEqual(
      r.calls.map((c) => c.args),
      [["plugin", "validate", "--strict", "."]],
    );
  },
);

test(
  "every failure prints one FAIL line, all checks run, and the exit is 1",
  opts,
  () => {
    const root = plugin(
      {
        "skills/a/SKILL.md": "no frontmatter\n",
        "workflows/w.js": "const = ;\n",
      },
      {
        manifest: JSON.stringify({ name: "p", author: "A", dependencies: [] }),
      },
    );
    const r = run(root);
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 3, r.stdout);
    for (const line of r.fails) assert.match(line, /^FAIL \S+: [\w.-]+: .+/);
    assert.ok(r.fails.some((l) => l.startsWith("FAIL p: dependencies:")));
    assert.ok(r.fails.some((l) => l.startsWith("FAIL p: frontmatter:")));
    assert.ok(r.fails.some((l) => l.startsWith("FAIL p: workflow:")));
  },
);

test(
  "a plugin with no author fails by folder name through the validate exit",
  opts,
  () => {
    const r = run(path.join(FIXTURES, "no-author"));
    assert.equal(r.status, 1);
    assert.deepEqual(r.fails, [
      "FAIL no-author: validate: plugin.json: author: Required",
    ]);
  },
);

test(
  'an unquoted ": " in a SKILL.md description fails naming the file and key',
  opts,
  () => {
    const r = run(path.join(FIXTURES, "unquoted-colon"));
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 1, r.stdout);
    assert.match(
      r.fails[0],
      /^FAIL unquoted-colon: frontmatter: .*skills[\\/]hello[\\/]SKILL\.md.*description/,
    );
  },
);

test(
  "a workflow script that does not parse fails naming the file",
  opts,
  () => {
    const r = run(path.join(FIXTURES, "bad-workflow"));
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 1, r.stdout);
    assert.match(
      r.fails[0],
      /^FAIL bad-workflow: workflow: .*workflows[\\/]run\.js/,
    );
  },
);

test("a workflow with no export const meta fails naming the file", opts, () => {
  const root = plugin({ "workflows/w.js": "return 1;\n" });
  const r = run(root);
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 1, r.stdout);
  assert.match(
    r.fails[0],
    /^FAIL p: workflow: workflows[\\/]w\.js: .*export const meta/,
  );
});

test(
  "quoted, block, flow, list and colon-free plain values pass the frontmatter check",
  opts,
  () => {
    const root = plugin({
      "skills/a/SKILL.md": skill(
        "name: a\ndescription: \"Use when: quoted\"\nnote: 'single: quoted'\nplain: no colon here\nblock: |\n  line: one\nfold: >\n  line: two\nflow: [a: b]\ntools:\n  - Read: yes",
      ),
      "agents/b.md": skill("name: b\ndescription: Plain text"),
    });
    const r = run(root);
    assert.equal(r.status, 0, r.stdout);
  },
);

test(
  "no opening ---, no closing --- or a duplicate key fails the frontmatter check",
  opts,
  () => {
    const cases = {
      "skills/open/SKILL.md": "name: x\n---\nBody\n",
      "skills/close/SKILL.md": "---\nname: x\nBody\n",
      "agents/dup.md": skill("name: x\nname: y"),
    };
    const r = run(plugin(cases));
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 3, r.stdout);
    for (const rel of ["open[\\\\/]SKILL", "close[\\\\/]SKILL", "dup"]) {
      assert.ok(
        r.fails.some((l) => new RegExp(`frontmatter: .*${rel}`).test(l)),
        r.stdout,
      );
    }
  },
);

test(
  "a workflow with export const meta, top-level await and return parses",
  opts,
  () => {
    const root = plugin({
      "workflows/w.js":
        "export const meta = { name: 'w' };\nconst x = await Promise.resolve(1);\nreturn x;\n",
    });
    const r = run(root);
    assert.equal(r.status, 0, r.stdout);
  },
);

test(
  "catalog sources: a ./plugins string passes, every other form fails by entry",
  opts,
  () => {
    const good = plugin({});
    assert.equal(run(good).status, 0);

    const bad = plugin(
      {},
      {
        catalog: CATALOG([
          { name: "p", source: "./plugins/p" },
          {
            name: "u",
            source: { source: "url", url: "https://example.test/u.git" },
          },
          { name: "git", source: { source: "github", repo: "a/b" } },
          { name: "nourl", source: { source: "url" } },
          { name: "path", source: "./elsewhere/x" },
          {
            name: "ssh",
            source: { source: "url", url: "git@github.com:a/b.git" },
          },
          {
            name: "http",
            source: { source: "url", url: "http://example.test/u.git" },
          },
          { name: "empty", source: { source: "url", url: "" } },
        ]),
      },
    );
    const r = run(bad);
    assert.equal(r.status, 1);
    assert.deepEqual(
      r.fails.map((l) => l.split(":")[1].trim()),
      ["source", "source", "source", "source", "source", "source", "source"],
    );
    for (const name of ["u", "git", "nourl", "path", "ssh", "http", "empty"])
      assert.ok(
        r.fails.some((l) => l.includes(`entry ${name} `)),
        r.stdout,
      );
  },
);

test(
  "a missing marketplace.json fails the catalog and a plugin with no plugin.json fails by folder",
  opts,
  () => {
    const root = plugin({ "README.md": "x\n" }, { manifest: null });
    fs.rmSync(path.join(root, ".claude-plugin"), { recursive: true });
    const r = run(root);
    assert.equal(r.status, 1);
    assert.ok(
      r.fails.some((l) => l.startsWith("FAIL catalog: marketplace:")),
      r.stdout,
    );
    assert.ok(
      r.fails.some((l) => l.startsWith("FAIL p: plugin.json:")),
      r.stdout,
    );
  },
);

test(
  "a dependencies key in plugin.json or a catalog entry fails naming it",
  opts,
  () => {
    const root = plugin(
      {},
      {
        manifest: JSON.stringify({
          name: "p",
          author: "A",
          dependencies: ["x"],
        }),
        catalog: CATALOG([
          { name: "p", source: "./plugins/p", dependencies: ["x"] },
        ]),
      },
    );
    const r = run(root);
    assert.equal(r.status, 1);
    assert.ok(
      r.fails.some((l) => /^FAIL p: dependencies: .*plugin\.json/.test(l)),
      r.stdout,
    );
    assert.ok(
      r.fails.some((l) => /^FAIL catalog: dependencies: .*\bp\b/.test(l)),
      r.stdout,
    );
  },
);

test(
  "a plugin-folder path without ${CLAUDE_PLUGIN_ROOT}/ fails naming the file and path",
  opts,
  () => {
    const root = plugin({
      "skills/a/SKILL.md": skill(
        "name: a",
        "Read `scripts/run.js` and [guide](references/g.md).\n",
      ),
      "scripts/run.js": "",
      "references/g.md": "",
    });
    const r = run(root);
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 2, r.stdout);
    assert.ok(
      r.fails.some((l) =>
        /^FAIL p: path: .*SKILL\.md.*scripts\/run\.js/.test(l),
      ),
      r.stdout,
    );
    assert.ok(
      r.fails.some((l) =>
        /^FAIL p: path: .*SKILL\.md.*references\/g\.md/.test(l),
      ),
      r.stdout,
    );
  },
);

test("a prefixed path and a consumer path pass the path rule", opts, () => {
  const root = plugin({
    "skills/a/SKILL.md": skill(
      "name: a",
      "Run `${CLAUDE_PLUGIN_ROOT}/scripts/run.js` then read `docs/plan.md`.\n",
    ),
    "scripts/run.js": "",
  });
  const r = run(root);
  assert.equal(r.status, 0, r.stdout);
});

test(
  "a validate failure prints from the first error marker on, not the banner",
  opts,
  () => {
    const bin = tempDir();
    fs.writeFileSync(
      path.join(bin, "claude"),
      `#!${process.execPath}\nconsole.log('Validating marketplace ...');\nconsole.log('\\u2718 Found 1 error:');\nconsole.log('  plugin.json: author: Required');\nprocess.exit(1);\n`,
      { mode: 0o755 },
    );
    const out = spawnSync(
      process.execPath,
      [PREFLIGHT, path.join(FIXTURES, "empty")],
      {
        env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH },
        encoding: "utf8",
      },
    );
    assert.deepEqual(
      out.stdout.split("\n").filter((l) => l.startsWith("FAIL ")),
      [
        "FAIL root: validate: ✘ Found 1 error: plugin.json: author: Required",
        "FAIL catalog: source: entry old-one has a source with no .claude-plugin/plugin.json",
      ],
    );
  },
);

test(
  "a path inside a command in a code span or a fence fails, a prefixed one passes",
  opts,
  () => {
    const root = plugin({
      "skills/a/SKILL.md": skill(
        "name: a",
        "Run `node scripts/x.js` and `node ./scripts/y.js`.\n\n```sh\nnode references/z.js --flag\n```\n",
      ),
      "skills/b/SKILL.md": skill(
        "name: b",
        "Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/x.js`.\n\n```sh\nnode ${CLAUDE_PLUGIN_ROOT}/scripts/x.js\n```\n",
      ),
      "scripts/x.js": "",
      "scripts/y.js": "",
      "references/z.js": "",
    });
    const r = run(root);
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 3, r.stdout);
    for (const word of ["scripts/x.js", "scripts/y.js", "references/z.js"]) {
      assert.ok(
        r.fails.some(
          (l) => l.includes("a") && l.includes(word) && l.includes("SKILL.md"),
        ),
        r.stdout,
      );
    }
    assert.ok(
      r.fails.every((l) => /skills[\\/]a[\\/]SKILL\.md/.test(l)),
      r.stdout,
    );
  },
);

test(
  "a consumer folder named like a plugin folder passes unless the file exists in the plugin",
  opts,
  () => {
    const root = plugin({
      "skills/a/SKILL.md": skill(
        "name: a",
        "Read `docs/designs` and `docs/../../x`.\n\n```sh\ncat docs/designs\n```\n",
      ),
      "docs/keep.md": "",
    });
    const ok = run(root);
    assert.equal(ok.status, 0, ok.stdout);

    const bad = run(
      plugin({
        "skills/a/SKILL.md": skill("name: a", "Read `docs/guide.md`.\n"),
        "skills/b/SKILL.md": skill(
          "name: b",
          "```sh\ncat docs/guide.md\n```\n",
        ),
        "docs/guide.md": "",
      }),
    );
    assert.equal(bad.status, 1);
    assert.equal(bad.fails.length, 2, bad.stdout);
    assert.ok(
      bad.fails.every((l) => l.includes("docs/guide.md")),
      bad.stdout,
    );
  },
);

test(
  "a frontmatter line that is not key: value, a list item or a comment fails, and so does a bad quote",
  opts,
  () => {
    const r = run(
      plugin({
        "agents/junk.md": skill("name: x\njust words\ndescription: plain"),
        "agents/dq.md": skill('name: x\ndescription: "never closed'),
        "agents/sq.md": skill("name: x\ndescription: 'never closed"),
        "agents/trail.md": skill('name: x\ndescription: "closed" extra'),
        "agents/ok.md": skill(
          'name: x\n# comment\ndescription: "fine" # note\nlist:\n  - a\nkv:\n  sub: value',
        ),
      }),
    );
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 4, r.stdout);
    for (const f of ["junk", "dq", "sq", "trail"]) {
      assert.ok(
        r.fails.some((l) => new RegExp(`frontmatter: .*${f}\\.md`).test(l)),
        r.stdout,
      );
    }
  },
);

test(
  "a non-object catalog, a missing or empty plugins array and an entry with no name fail",
  opts,
  () => {
    const bad = [
      "[]",
      "null",
      JSON.stringify({ name: "m" }),
      CATALOG([]),
      CATALOG([{ source: "./plugins/p" }]),
    ];
    const checks = ["marketplace", "marketplace", "plugins", "plugins", "name"];
    bad.forEach((catalog, i) => {
      const r = run(plugin({}, { catalog }));
      assert.equal(r.status, 1, catalog);
      assert.ok(
        r.fails.some((l) => l.startsWith(`FAIL catalog: ${checks[i]}:`)),
        r.stdout,
      );
    });
  },
);

// One agent file per case, so a message names the case that failed.
function frontCases(cases, wrap = (s) => s) {
  const files = {};
  cases.forEach(([, front], i) => {
    files[`agents/c${i}.md`] = wrap(skill(front));
  });
  return run(plugin(files));
}

test(
  "invalid YAML forms fail the frontmatter check, each by its file",
  opts,
  () => {
    const cases = [
      ["plain value ending in a colon", "name: x\ndescription: ends with:"],
      ...[
        "@x",
        "`x",
        "%x",
        "&x",
        "*x",
        "!x",
        "|x",
        ">x",
        ",x",
        "]x",
        "}x",
        "? x",
        "- x",
      ].map((v) => [
        `plain value starting with ${v[0]}`,
        `name: x\ndescription: ${v}`,
      ]),
      ["tab in the indentation", "name: x\nkv:\n\tsub: value"],
      ["unclosed flow list", "name: x\nflow: [a, b"],
      ["unclosed flow map", "name: x\nflow: {a: b"],
      ["extra closing bracket", "name: x\nflow: [a]]"],
      ["mismatched brackets", "name: x\nflow: [a}"],
      ["text after the closing bracket", "name: x\nflow: [a] extra"],
      ["bracket in quotes does not count", 'name: x\nflow: ["]"'],
      ["plain continuation line", "name: x\ndescription: plain\n  more text"],
      [
        "quoted continuation line",
        'name: x\ndescription: "quoted"\n  more text',
      ],
      [
        "list item starting with a reserved character",
        "name: x\nlist:\n  - @x",
      ],
      ["list item with an unclosed flow list", "name: x\nlist:\n  - [a"],
      ["list item with an unclosed quote", 'name: x\nlist:\n  - "never closed'],
      ["list item with an unquoted colon", "name: x\nlist:\n  - k: a: b"],
    ];
    const r = frontCases(cases);
    assert.equal(r.status, 1);
    cases.forEach(([label], i) => {
      assert.ok(
        r.fails.some((l) => new RegExp(`frontmatter: .*c${i}\\.md`).test(l)),
        `${label}\n${r.stdout}`,
      );
    });
    assert.ok(
      r.fails.some((l) => /one line or a block scalar/.test(l)),
      r.stdout,
    );
  },
);

test("valid YAML forms pass the frontmatter check", opts, () => {
  const cases = [
    ["comment holding a colon", "name: x\ndescription: text # note: more"],
    ["|2-", "name: x\nblock: |2-\n  line"],
    ["|-2", "name: x\nblock: |-2\n  line"],
    [">+1", "name: x\nfold: >+1\n line"],
    ["header with a comment", "name: x\nblock: | # note\n  line: one"],
    ["list under a key", "name: x\nlist:\n  - a\n  - b"],
    ["list item that is a map", "name: x\nlist:\n  - name: x\n    other: y"],
    ["empty value", "name: x\nempty:"],
    ["colon without a space", "name: x\nurl: http://x"],
    ["bracket in quotes", 'name: x\nflow: ["]", b] # note'],
    ["flow map", "name: x\nflow: {a: 1, b: [2]}"],
  ];
  for (const wrap of [(s) => s, (s) => s.replace(/\n/g, "\r\n")]) {
    const r = frontCases(cases, wrap);
    assert.equal(r.status, 0, r.stdout);
  }
});

test(
  "structural YAML faults fail the frontmatter check, each by its file",
  opts,
  () => {
    const cases = [
      ["deeper line after a dedent", "a:\n    b: 1\n  c: 2"],
      ["indented first line", "  a: 1\nb: 2"],
      ["map line in a list block", "a:\n  - x\n  b: 1"],
      ["list item after a scalar key", "a: 1\n- x"],
      ["top-level list", "- x\n- y"],
      ["duplicate key in a nested map", "a:\n  b: 1\n  b: 2"],
      ["duplicate key in a list-item map", "a:\n  - k: 1\n    k: 2"],
      ["block scalar line below the indentation digit", "a: |2\n   x\n b"],
      ["block scalar line shallower than the first line", "a: |\n    x\n  y"],
      [
        "blank line before the first line with more spaces",
        "a: |\n      \n  x",
      ],
      ["unknown escape", 'a: "\\q"'],
      ["pair with two colons", "a: [a: b: c]"],
      ["text after a quoted entry", 'a: ["a" b]'],
      ["leading empty entry", "a: [, a]"],
      ["comment inside brackets", "a: [a #b]"],
      ["reserved start in an entry", "a: [@x]"],
      ["map entry with no value", "a: {a, b: 1}"],
      ["doubled comma", "a: [a,,b]"],
      ["control character", "a: x\u0001y"],
      ["tab-only line", "k:\n\t"],
      ["tab-only line before block scalar content", "k: |-\n\t\n  x"],
      ["tab-only line after block scalar content", "k: |\n  x\n\t"],
      ["tab after a list dash, empty item", "k:\n  - \t"],
      ["tab after a list dash, map item", "k:\n  - \tkey: v"],
    ];
    const r = frontCases(cases);
    assert.equal(r.status, 1);
    cases.forEach(([label], i) => {
      assert.ok(
        r.fails.some((l) => new RegExp(`frontmatter: .*c${i}\\.md`).test(l)),
        `${label}\n${r.stdout}`,
      );
    });
  },
);

test("structurally valid YAML passes the frontmatter check", opts, () => {
  const cases = [
    ["list at the key's own indent", "name: x\nlist:\n- a\n- b\nafter: 1"],
    [
      "nested map and list",
      "name: x\na:\n  b: 1\n  c:\n    - d\n    - e: 1\n      f: 2",
    ],
    ["same key in sibling maps", "name: x\na:\n  k: 1\nb:\n  k: 2"],
    ["same key in two list-item maps", "name: x\nl:\n  - k: 1\n  - k: 2"],
    [
      "block scalar with blank and deeper lines",
      "name: x\nb: |\n  one\n\n    deeper\n  two\nc: 1",
    ],
    [
      "block scalar in a list item map",
      "name: x\nl:\n  - k: |\n      text\n    o: 1",
    ],
    [
      "valid escapes",
      'name: x\na: "\\0\\a\\b\\t\\n\\v\\f\\r\\e\\ \\"\\/\\\\\\N\\_\\L\\P\\x41\\u00e9\\U0001F600"',
    ],
    ["empty flow list", "name: x\na: []"],
    ["empty flow map", "name: x\na: {}"],
    ["trailing comma", "name: x\na: [a, b,]"],
    ["nested flow with quoted comma", 'name: x\na: {a: 1, b: [x, "y, z"]}'],
    ["url in a flow list", "name: x\na: [http://x]"],
    ["tab after the colon", "name: x\nk:\tx"],
  ];
  const r = frontCases(cases);
  assert.equal(r.status, 0, r.stdout);
});

test(
  "a bare top-level folder name passes only from the plugin folder",
  opts,
  () => {
    const files = {
      "skills/x/SKILL.md": skill("name: x", "Read `references/`.\n"),
      "skills/x/references/g.md": "",
    };
    const bad = run(plugin(files));
    assert.equal(bad.status, 1);
    assert.match(bad.fails[0], /^FAIL p: path: .*SKILL\.md.*references\//);
  },
);

test("path words: fails by what the word resolves to", opts, () => {
  const cases = [
    [
      "relative to the file folder",
      "`refs/g.md`",
      { "skills/a/refs/g.md": "" },
      true,
    ],
    [
      "dot-dot landing inside",
      "`../../scripts/run.js`",
      { "scripts/run.js": "" },
      true,
    ],
    [
      "dot-dot to a sibling skill",
      "`../b/x.md`",
      { "skills/b/x.md": "", "skills/b/SKILL.md": skill("name: b") },
      true,
    ],
    [
      "trailing dot",
      "```sh\ncat scripts/run.js.\n```",
      { "scripts/run.js": "" },
      true,
    ],
    [
      "--file=path",
      "```sh\nrun --file=scripts/run.js\n```",
      { "scripts/run.js": "" },
      true,
    ],
    [
      "double-backtick span",
      "Read ``scripts/run.js``.",
      { "scripts/run.js": "" },
      true,
    ],
    [
      "``` line inside a ~~~~ block",
      "~~~~sh\n```\ncat scripts/run.js\n```\n~~~~",
      { "scripts/run.js": "" },
      true,
    ],
    [
      "fence with info text inside a fence",
      "```\n```js\ncat scripts/run.js\n```",
      { "scripts/run.js": "" },
      true,
    ],
    ["bare top-level folder", "Read `tests/`.", { "tests/x.js": "" }, false],
    [
      "file in a top-level folder",
      "Read `tests/x.js`.",
      { "tests/x.js": "" },
      true,
    ],
    ["deeper folder", "Read `tests/sub/`.", { "tests/sub/x.js": "" }, true],
    [
      "prose after a closed fence",
      "~~~~\n```\n~~~~\nscripts/run.js in prose",
      { "scripts/run.js": "" },
      true,
    ],
    [
      "dot-dot landing outside",
      "`../../../x/run.js`",
      { "scripts/run.js": "" },
      false,
    ],
  ];
  for (const [label, body, files, bad] of cases) {
    const r = run(
      plugin({ "skills/a/SKILL.md": skill("name: a", `${body}\n`), ...files }),
    );
    if (bad) {
      assert.equal(r.status, 1, `${label}\n${r.stdout}`);
      assert.ok(
        r.fails.every((l) => /^FAIL p: path: /.test(l)),
        `${label}\n${r.stdout}`,
      );
    } else {
      assert.equal(r.status, 0, `${label}\n${r.stdout}`);
    }
  }
});

test(
  "a word whose only slash is its leading ./ is read from the file's own folder alone",
  opts,
  () => {
    pathCases(
      [
        [
          "./README.md at the plugin root",
          "Read `./README.md`.",
          { "README.md": "" },
          false,
        ],
        [
          "./CHANGELOG.md at the plugin root",
          "Read `./CHANGELOG.md`.",
          { "CHANGELOG.md": "" },
          false,
        ],
        [
          "./tests at the plugin root",
          "Read `./tests`.",
          { "tests/x.js": "" },
          false,
        ],
        [
          "./run.js beside the file",
          "Run `./run.js`.",
          { "skills/a/run.js": "" },
          true,
        ],
      ],
      /^FAIL p: path: .*SKILL\.md: \S+ lacks the \$\{CLAUDE_PLUGIN_ROOT\}\/ prefix$/,
    );
  },
);

test("a query or anchor is cut before the slash test", opts, () => {
  pathCases(
    [
      [
        "slash in an anchor",
        "[x](notes.md#a/b)",
        { "skills/a/notes.md": "" },
        false,
      ],
      [
        "slash in a query",
        "See README.md?x/y",
        { "skills/a/README.md": "" },
        false,
      ],
      [
        "a real path with an anchor",
        "[x](references/a.md#b)",
        { "skills/a/references/a.md": "" },
        true,
      ],
    ],
    /^FAIL p: path: .*SKILL\.md: \S+ lacks the \$\{CLAUDE_PLUGIN_ROOT\}\/ prefix$/,
  );
});

test(
  "emphasis stars and dots around a root path are not part of it, and globs still are",
  opts,
  () => {
    const script = { "scripts/run.js": "" };
    const root = "${CLAUDE_PLUGIN_ROOT}";
    pathCases(
      [
        [
          "bold with a period",
          `Run **${root}/scripts/missing.js**.`,
          script,
          true,
        ],
        ["italic", `Run *${root}/scripts/missing.js*`, script, true],
        [
          "three dots after a name",
          `Run ${root}/scripts/missing.js...`,
          script,
          true,
        ],
        [
          "bold with a period, existing",
          `Run **${root}/scripts/run.js**.`,
          script,
          false,
        ],
        ["italic, existing", `Run *${root}/scripts/run.js*`, script, false],
        [
          "three dots after an existing name",
          `Run ${root}/scripts/run.js...`,
          script,
          false,
        ],
        ["glob star", `Run \`${root}/scripts/*\``, script, false],
        ["glob double star", `Run \`${root}/scripts/**\``, script, false],
        ["glob prefix", `Run \`${root}/scripts/run*\``, script, false],
        ["glob dots", `Run \`${root}/scripts/...\``, script, false],
      ],
      /^FAIL p: path: .*SKILL\.md: \$\{CLAUDE_PLUGIN_ROOT\}\/\S* names nothing inside the plugin$/,
    );
  },
);

test(
  "a skill's top-level paths value is not read by the path rules, an agent's is",
  opts,
  () => {
    const hooks = { "hooks/hooks.json": "{}\n" };
    const skillRun = run(
      plugin({
        "skills/a/SKILL.md": skill("name: a\npaths: hooks/hooks.json"),
        ...hooks,
      }),
    );
    assert.equal(skillRun.status, 0, skillRun.stdout);
    const agentRun = run(
      plugin({
        "agents/b.md": skill("name: b\npaths: hooks/hooks.json"),
        ...hooks,
      }),
    );
    assert.equal(agentRun.fails.length, 1, agentRun.stdout);
  },
);

test(
  "another .md under a skill folder is path-checked and needs no frontmatter",
  opts,
  () => {
    const root = plugin({
      "skills/a/SKILL.md": skill("name: a"),
      "skills/a/guide.md": "Run `scripts/run.js`.\n",
      "scripts/run.js": "",
    });
    const r = run(root);
    assert.equal(r.status, 1);
    assert.equal(r.fails.length, 1, r.stdout);
    assert.match(
      r.fails[0],
      /^FAIL p: path: skills[\\/]a[\\/]guide\.md.*scripts\/run\.js/,
    );
  },
);

test("a skill folder with no SKILL.md fails by the plugin name", opts, () => {
  const r = run(plugin({ "skills/a/notes.md": "text\n" }));
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 1, r.stdout);
  assert.match(r.fails[0], /^FAIL p: skill: .*skills[\\/]a[\\/]SKILL\.md/);
});

test("a plugin.json that is valid JSON but no object says so", opts, () => {
  for (const manifest of ["[]", "null", "1", '"x"']) {
    const r = run(plugin({}, { manifest }));
    assert.equal(r.status, 1, manifest);
    const line = r.fails.find((l) => l.startsWith("FAIL p: plugin.json:"));
    assert.ok(line, `${manifest}\n${r.stdout}`);
    assert.match(line, /is not a JSON object/);
    assert.doesNotMatch(line, /not valid JSON/);
  }
});

test("a nested agent file is checked", opts, () => {
  const r = run(plugin({ "agents/team/c.md": "no frontmatter\n" }));
  assert.equal(r.status, 1);
  assert.ok(
    r.fails.some((l) => /frontmatter: .*agents\/team\/c\.md/.test(l)),
    r.stdout,
  );
});

test(
  "without claude on PATH it prints the not-found line and exits 1",
  opts,
  () => {
    const r = run(path.join(FIXTURES, "valid"), { claude: false });
    assert.equal(r.status, 1);
    assert.deepEqual(r.fails, ["FAIL root: claude: not found on PATH"]);
  },
);

test(
  "a string source with no plugin.json or another name fails by entry",
  opts,
  () => {
    const catalogFails = (root) =>
      run(root).fails.filter((l) => l.startsWith("FAIL catalog:"));
    assert.deepEqual(catalogFails(plugin({}, { manifest: null })), [
      "FAIL catalog: source: entry p has a source with no .claude-plugin/plugin.json",
    ]);
    for (const manifest of [
      JSON.stringify({ name: "q", author: { name: "A" } }),
      "{",
      "null",
    ]) {
      assert.deepEqual(
        catalogFails(plugin({}, { manifest })),
        [
          "FAIL catalog: source: entry p has a source whose plugin.json does not hold that name",
        ],
        manifest,
      );
    }
    for (const source of ["./plugins/.", "./plugins/.."]) {
      const catalog = CATALOG([{ name: "p", source }]);
      assert.deepEqual(
        catalogFails(plugin({}, { catalog })),
        [
          "FAIL catalog: source: entry p has a source that is not ./plugins/<name>",
        ],
        source,
      );
    }
    const nameless = CATALOG([{ source: "./plugins/p" }]);
    assert.deepEqual(run(plugin({}, { catalog: nameless })).fails, [
      "FAIL catalog: name: entry #0 has no name",
    ]);
  },
);

// Each case is [label, body, files, fails]; a failing case prints only path lines.
function pathCases(cases, check) {
  for (const [label, body, files, bad] of cases) {
    const r = run(
      plugin({ "skills/a/SKILL.md": skill("name: a", `${body}\n`), ...files }),
    );
    if (bad) {
      assert.equal(r.status, 1, `${label}\n${r.stdout}`);
      assert.equal(r.fails.length, 1, `${label}\n${r.stdout}`);
      assert.match(r.fails[0], check, `${label}\n${r.stdout}`);
    } else {
      assert.equal(r.status, 0, `${label}\n${r.stdout}`);
    }
  }
}

test("path words: prose, links, line suffixes and dot paths", opts, () => {
  const guide = { "references/g.md": "" };
  const script = { "scripts/run.js": "" };
  pathCases(
    [
      ["prose", "See scripts/run.js for details.", script, true],
      ["titled link", '[g](references/g.md "the guide")', guide, true],
      ["reference definition", "[g]: references/g.md", guide, true],
      ["line suffix", "Read `scripts/run.js:12`.", script, true],
      ["line range suffix", "Read `scripts/run.js:12-14`.", script, true],
      ["bold", "Read **scripts/run.js**.", script, true],
      ["bold, no period", "Read **scripts/run.js**", script, true],
      ["italic", "Read *scripts/run.js*.", script, true],
      [
        "dot slash beside the file",
        "Run `./run.js`.",
        { "skills/a/run.js": "" },
        true,
      ],
      ["dot slash naming nothing", "Run `./missing.js`.", {}, false],
      ["dot-dot only", "Go to `../`.", {}, false],
      ["dot-dot twice", "Go to `../..`.", {}, false],
      [
        "consumer paths",
        "Read `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`.",
        { ".claude-plugin/marketplace.json": "{}\n" },
        false,
      ],
    ],
    /^FAIL p: path: .*SKILL\.md: \S+ lacks the \$\{CLAUDE_PLUGIN_ROOT\}\/ prefix$/,
  );
});

test("root-prefixed paths", opts, () => {
  const script = { "scripts/run.js": "" };
  pathCases(
    [
      [
        "missing file",
        "Run `${CLAUDE_PLUGIN_ROOT}/scripts/missing.js`.",
        script,
        true,
      ],
      [
        "leaves the plugin",
        "Run `${CLAUDE_PLUGIN_ROOT}/../other`.",
        script,
        true,
      ],
      ["parent only", "Run `${CLAUDE_PLUGIN_ROOT}/..`.", script, true],
      [
        "quote after the brace",
        'Run "${CLAUDE_PLUGIN_ROOT}"/scripts/missing.js now.',
        script,
        true,
      ],
      [
        "single quote after the brace",
        "Run '${CLAUDE_PLUGIN_ROOT}'/scripts/missing.js now.",
        script,
        true,
      ],
      [
        "closing angle bracket",
        "Run <${CLAUDE_PLUGIN_ROOT}/scripts/missing.js>.",
        script,
        true,
      ],
      [
        "existing file",
        "Run `${CLAUDE_PLUGIN_ROOT}/scripts/run.js`.",
        script,
        false,
      ],
      [
        "existing file with a line suffix",
        "Run `${CLAUDE_PLUGIN_ROOT}/scripts/run.js:12`.",
        script,
        false,
      ],
      [
        "existing file in angle brackets",
        "Run <${CLAUDE_PLUGIN_ROOT}/scripts/run.js>.",
        script,
        false,
      ],
      [
        "placeholder",
        "Read `${CLAUDE_PLUGIN_ROOT}/references/<n>.md`.",
        { "references/x.md": "" },
        false,
      ],
      ["glob", "Run `${CLAUDE_PLUGIN_ROOT}/scripts/*.js`.", script, false],
      [
        "brace list",
        "Run `${CLAUDE_PLUGIN_ROOT}/scripts/{a,b}.js`.",
        script,
        false,
      ],
      [
        "placeholder with nothing before it",
        "Run `${CLAUDE_PLUGIN_ROOT}/<name>`.",
        {},
        false,
      ],
      [
        "placeholder after a missing folder",
        "Run `${CLAUDE_PLUGIN_ROOT}/nowhere/scripts/<name>.js`.",
        script,
        true,
      ],
      [
        "placeholder after a parent segment",
        "Run `${CLAUDE_PLUGIN_ROOT}/../other/scripts/<name>.js`.",
        script,
        true,
      ],
      [
        "glob after a parent segment",
        "Run `${CLAUDE_PLUGIN_ROOT}/../other/*.js`.",
        script,
        true,
      ],
      ["three dots", "Run `${CLAUDE_PLUGIN_ROOT}/...`.", {}, false],
      ["ellipsis", "Run `${CLAUDE_PLUGIN_ROOT}/…`.", {}, false],
      ["heading anchor", "See `${CLAUDE_PLUGIN_ROOT}/#Heading`.", {}, false],
      [
        "bare prefix",
        "Paths start with `${CLAUDE_PLUGIN_ROOT}/` here.",
        {},
        false,
      ],
    ],
    /^FAIL p: path: .*SKILL\.md: \$\{CLAUDE_PLUGIN_ROOT\}\/\S* names nothing inside the plugin$/,
  );
});

test("frontmatter strings are read by the path rules", opts, () => {
  const lacks =
    /^FAIL p: path: skills[\\/]a[\\/]SKILL\.md: scripts\/run\.js lacks the \$\{CLAUDE_PLUGIN_ROOT\}\/ prefix$/;
  const cases = [
    ["a string", "allowed-tools: Bash(node scripts/run.js)", "Body.", lacks],
    ["a nested list", "tools:\n  - scripts/run.js", "Body.", lacks],
    ["a nested map", "x:\n  k: scripts/run.js", "Body.", lacks],
    ["a list in a list", "x:\n  - [scripts/run.js, other]", "Body.", lacks],
    [
      "frontmatter and body",
      "allowed-tools: Bash(node scripts/run.js)",
      "Run scripts/run.js now.",
      lacks,
    ],
    [
      "a root path naming nothing",
      "allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/missing.js)",
      "Body.",
      /^FAIL p: path: skills[\\/]a[\\/]SKILL\.md: \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/missing\.js names nothing inside the plugin$/,
    ],
  ];
  for (const [label, front, body, expected] of cases) {
    const r = run(
      plugin({
        "skills/a/SKILL.md": skill(`name: a\n${front}`, `${body}\n`),
        "scripts/run.js": "",
      }),
    );
    assert.equal(r.status, 1, `${label}\n${r.stdout}`);
    assert.equal(r.fails.length, 1, `${label}\n${r.stdout}`);
    assert.match(r.fails[0], expected, label);
  }
  const ok = run(
    plugin({
      "skills/a/SKILL.md": skill(
        "name: a\nallowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/run.js)\nnote: consumer/path.js",
      ),
      "scripts/run.js": "",
    }),
  );
  assert.equal(ok.status, 0, ok.stdout);
  const agent = run(
    plugin({
      "agents/b.md": skill("name: b\ntools:\n  - scripts/run.js"),
      "scripts/run.js": "",
    }),
  );
  assert.equal(agent.fails.length, 1, agent.stdout);
});

test("an unbraced plugin root variable gives one path line", opts, () => {
  const r = run(
    plugin({
      "skills/a/SKILL.md": skill(
        "name: a",
        "Run `node $CLAUDE_PLUGIN_ROOT/scripts/run.js` and $CLAUDE_PLUGIN_ROOT/x.\n",
      ),
      "scripts/run.js": "",
    }),
  );
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 1, r.stdout);
  assert.match(
    r.fails[0],
    /^FAIL p: path: skills[\\/]a[\\/]SKILL\.md: \$CLAUDE_PLUGIN_ROOT is not substituted, write \$\{CLAUDE_PLUGIN_ROOT\}$/,
  );
});

test(
  "a root that is no folder prints one line and starts nothing",
  opts,
  () => {
    const dir = tempDir();
    write(dir, "file.txt", "x\n");
    for (const root of [
      path.join(dir, "missing"),
      path.join(dir, "file.txt"),
    ]) {
      const r = run(root);
      assert.equal(r.status, 1);
      assert.equal(r.stdout, `FAIL root: root: ${root} is not a folder\n`);
      assert.deepEqual(r.calls, []);
    }
  },
);
