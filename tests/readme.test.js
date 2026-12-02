"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tempPool } = require("./helpers/temp.js");

const REPO_ROOT = path.resolve(__dirname, "..");
const makeDir = tempPool();

const HEADINGS = [
  "Plugins",
  "Order",
  "Install",
  "Requirements",
  "Permission rules",
  "Resume a run",
  "Turn a plugin off",
];
// The marketplace and the banner file name, and the config folder, are not plugins.
const NOT_PLUGINS = new Set(["milestone-suite", "milestone-config"]);
const PLACEHOLDER = "\u0001";

function lines(text) {
  return text.split(/\r?\n/);
}

// The `## ` headings outside a code fence, so a comment line in a code block is not one.
function headingProblems(text) {
  const found = [];
  let fenced = false;
  for (const line of lines(text)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) found.push(line.slice(3).trim());
  }
  if (found.join("\n") === HEADINGS.join("\n")) return [];
  return [`headings are [${found.join(", ")}], want [${HEADINGS.join(", ")}]`];
}

// A path loses a query or anchor, emphasis marks that wrap the whole word as a matched pair (**x**, *x*, __x__, _x_) and a trailing . , : or ), and a path with a * left is a pattern and is not checked.
function stripPath(word) {
  let w = word.replace(/[#?].*$/, "");
  const pair = /^(\*+|_+)(.+)\1([.,:)]*)$/.exec(w);
  if (pair) w = pair[2] + pair[3];
  for (let prev; prev !== w; ) {
    prev = w;
    w = w.replace(/[.,:)]+$/, "");
  }
  return w;
}

// Only the segments before the first placeholder are read.
function existingPath(root, word) {
  const w = stripPath(word);
  if (w.includes("*")) return null;
  const segments = w.split("/");
  const mark = segments.findIndex((s) => s.includes(PLACEHOLDER));
  const bare = (mark === -1 ? segments : segments.slice(0, mark)).join("/");
  if (bare === "" || bare === ".") return null;
  return fs.existsSync(path.join(root, ...bare.split("/"))) ? null : bare;
}

// One problem string per README line that names a command, plugin, path or word that is not there.
function referenceProblems(text, root) {
  const problems = new Set();
  lines(text).forEach((raw, i) => {
    const at = `line ${i + 1}`;
    if (/superpowers|codex/i.test(raw))
      problems.add(`${at} names superpowers or Codex`);
    const withMarks = raw.replace(/<[^<>\n"=/]+>/g, PLACEHOLDER);
    const clean = withMarks.replace(/https?:\/\/[^\s)>\]"'`]*/g, " ");

    for (const m of clean.matchAll(
      /(?<![A-Za-z0-9_.\/-])\/([a-z][a-z0-9-]*):([a-z][a-z0-9-]*)/g,
    )) {
      const [, plugin, name] = m;
      const skill = path.join(root, "plugins", plugin, "skills", name, "SKILL.md");
      const command = path.join(root, "plugins", plugin, "commands", `${name}.md`);
      if (!fs.existsSync(skill) && !fs.existsSync(command))
        problems.add(`${at} names /${plugin}:${name} with no skill or command`);
    }

    for (const m of clean.matchAll(/(?<![A-Za-z0-9-])milestone-[A-Za-z-]+/g)) {
      if (NOT_PLUGINS.has(m[0])) continue;
      if (!fs.existsSync(path.join(root, "plugins", m[0])))
        problems.add(`${at} names plugin ${m[0]} with no plugins/${m[0]} folder`);
    }

    for (const m of clean.matchAll(
      /(?<![\w.\/-])(?:\.\/)?([*_]*(?:plugins|assets|docs)\/[^\s"'`<>\]]*)/g,
    )) {
      const missing = existingPath(root, m[1]);
      if (missing) problems.add(`${at} names ${missing}, which does not exist`);
    }

    for (const m of withMarks.matchAll(/\[[^\]]*\]\(([^)\s]*)[^)]*\)/g)) {
      const target = m[1];
      if (target === "" || /^(#|http|mailto:|\/)/.test(target)) continue;
      const missing = existingPath(root, target.replace(/^(?:\.\/)+/, ""));
      if (missing) problems.add(`${at} links ${missing}, which does not exist`);
    }
  });
  return [...problems];
}

// No test changes the tree, so it is built once.
let fixture;
const fixtureRoot = () => (fixture ??= buildFixture());

function buildFixture() {
  const root = makeDir("readme-");
  const touch = (rel) => {
    const file = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "x\n");
  };
  touch("plugins/milestone-alpha/skills/run/SKILL.md");
  touch("plugins/milestone-alpha/commands/go.md");
  touch("plugins/milestone-alpha-beta/README.md");
  touch("assets/milestone-suite.svg");
  touch("docs/live-check.md");
  touch("docs/a_");
  touch("_archive/notes.md");
  return root;
}

const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");

test("the README has the seven headings in order", () => {
  assert.deepEqual(headingProblems(readme), []);
});

test("the README names no skill, plugin or path that does not exist", () => {
  assert.deepEqual(referenceProblems(readme, REPO_ROOT), []);
});

test("the README names no config-keys link", () => {
  assert.doesNotMatch(readme, /config-keys/);
});

test("the banner tag stays and the two flowchart labels changed", () => {
  assert.match(readme, /<img src="assets\/milestone-suite\.svg"/);
  const flow = readme.match(/```mermaid\n([\s\S]*?)\n```/);
  assert.ok(flow, "the README has a mermaid block");
  assert.match(flow[1], /^%%\{init: \{"flowchart": \{/);
  assert.match(flow[1], /classDef action /);
  assert.ok(
    flow[1].includes('r3["every finding →<br/>a filed issue"]'),
    "r3 label",
  );
  assert.ok(
    flow[1].includes('g2["mid-fidelity wireframes<br/>+ spec.md"]'),
    "g2 label",
  );
});

test("each install and turn-off command names one of the five plugins", () => {
  const marketplace = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, ".claude-plugin", "marketplace.json"), "utf8"),
  );
  for (const name of marketplace.plugins.map((p) => p.name)) {
    assert.ok(
      readme.includes(
        `/plugin install ${name} --marketplace kenmulford/milestone-suite`,
      ),
      `install ${name}`,
    );
    assert.ok(
      readme.includes(`claude plugin disable ${name}@${name} --scope user`),
      `disable ${name}@${name} at user scope`,
    );
    assert.ok(
      readme.includes(`claude plugin disable ${name}@milestone-suite --scope project`),
      `disable ${name} at project scope`,
    );
  }
  assert.match(readme, /Claude Code 2\.1\.299 or later/);
  assert.match(readme, /Node 22 or later/);
});

test("the install section keeps a marketplace install and its update command", () => {
  assert.ok(
    readme.includes("`claude plugin update <name>@milestone-suite`"),
    "update command for a marketplace install",
  );
  assert.ok(readme.includes("\nOtherwise, install the five plugins:\n"), "otherwise lead-in");
  assert.ok(
    readme.includes(
      "An old copy installed at project or local scope takes `--scope project` or `--scope local` in that line, and `claude plugin list` shows the scope of each copy.",
    ),
    "scope sentence",
  );
});

test("the requirements name the designer's gh call and the permission rules the merge flags", () => {
  assert.match(readme, /Every plugin calls `gh`.*designer only for a `#<n>` brief/);
  assert.ok(
    readme.includes("`gh pr merge --squash --delete-branch --match-head-commit`"),
    "merge rule flags",
  );
});

test("headings fail when one is missing, out of order or extra", () => {
  const page = (names) => names.map((n) => `## ${n}\n\ntext\n`).join("\n");
  assert.deepEqual(headingProblems(page(HEADINGS)), []);
  assert.equal(headingProblems(page(HEADINGS.slice(1))).length, 1);
  const swapped = [...HEADINGS];
  [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
  assert.equal(headingProblems(page(swapped)).length, 1);
  assert.equal(headingProblems(page([...HEADINGS, "Extra"])).length, 1);
});

test("a heading line inside a code fence is not a heading", () => {
  const fenced = `${HEADINGS.map((n) => `## ${n}\n`).join("")}\`\`\`\n## Order\n\`\`\`\n`;
  assert.deepEqual(headingProblems(fenced), []);
});

test("a command with no skill and no command file fails, naming the line", () => {
  const root = fixtureRoot();
  assert.deepEqual(
    referenceProblems("ok\nRun `/milestone-alpha:run` then `/milestone-alpha:go`.\n", root),
    [],
  );
  assert.deepEqual(
    referenceProblems("a\nb\nRun `/milestone-alpha:nope`.\n", root),
    ["line 3 names /milestone-alpha:nope with no skill or command"],
  );
  assert.deepEqual(
    referenceProblems("Run /milestone-gone:run.\n", root),
    [
      "line 1 names /milestone-gone:run with no skill or command",
      "line 1 names plugin milestone-gone with no plugins/milestone-gone folder",
    ],
  );
});

test("a plugin, assets, docs path or link target that does not exist fails, naming the line", () => {
  const root = fixtureRoot();
  assert.deepEqual(
    referenceProblems(
      "See plugins/milestone-alpha/README.md and docs/live-check.md.\n",
      root,
    ),
    ["line 1 names plugins/milestone-alpha/README.md, which does not exist"],
  );
  assert.deepEqual(
    referenceProblems("x\n[a](docs/missing.md) and [b](docs/live-check.md)\n", root),
    [
      "line 2 names docs/missing.md, which does not exist",
      "line 2 links docs/missing.md, which does not exist",
    ],
  );
  assert.deepEqual(
    referenceProblems("[a](guide/missing.md)\n", root),
    ["line 1 links guide/missing.md, which does not exist"],
  );
  assert.deepEqual(
    referenceProblems('<img src="assets/gone.svg" width="5">\n', root),
    ["line 1 names assets/gone.svg, which does not exist"],
  );
  assert.deepEqual(
    referenceProblems("The link docs/config-keys.md is gone.\n", root),
    ["line 1 names docs/config-keys.md, which does not exist"],
  );
});

test("a target starting with #, http or mailto: is not checked and an anchor is cut", () => {
  const root = fixtureRoot();
  assert.deepEqual(
    referenceProblems(
      "[a](#plugins) [b](https://example.com/docs/x.md) [c](mailto:a@b.c) [d](docs/live-check.md#top)\n",
      root,
    ),
    [],
  );
});

test("a trailing . , : or ) is dropped from a named path and a path with * is not checked", () => {
  const root = fixtureRoot();
  assert.deepEqual(
    referenceProblems(
      "Read docs/live-check.md. Or (docs/live-check.md), docs/live-check.md: and docs/live-check.md,\n",
      root,
    ),
    [],
  );
  assert.deepEqual(referenceProblems("Every file of plugins/*/skills/*.\n", root), []);
  assert.deepEqual(referenceProblems("Folder docs/.\n", root), []);
});

test("a path in markdown emphasis is checked and a * inside the path still marks a pattern", () => {
  const root = fixtureRoot();
  assert.deepEqual(referenceProblems("See **plugins/gone/README.md** now.\n", root), [
    "line 1 names plugins/gone/README.md, which does not exist",
  ]);
  assert.deepEqual(referenceProblems("See *docs/gone.md* now.\n", root), [
    "line 1 names docs/gone.md, which does not exist",
  ]);
  assert.deepEqual(referenceProblems("See **docs/live-check.md** now.\n", root), []);
  assert.deepEqual(referenceProblems("See **plugins/*/README.md** now.\n", root), []);
  assert.deepEqual(referenceProblems("See _docs/gone.md_ and __docs/gone.md__.\n", root), [
    "line 1 names docs/gone.md, which does not exist",
  ]);
  assert.deepEqual(referenceProblems("See **docs/live-check.md**.\n", root), []);
});

test("a trailing * is a pattern, not emphasis, and a leading or trailing _ stays in the path", () => {
  const root = fixtureRoot();
  assert.deepEqual(
    referenceProblems("Folders plugins/milestone-*, assets/gone-* and docs/*.\n", root),
    [],
  );
  assert.deepEqual(
    referenceProblems("[archive](_archive/notes.md) and [a](docs/a_)\n", root),
    [],
  );
  assert.deepEqual(referenceProblems("[b](_archive/gone.md)\n", root), [
    "line 1 links _archive/gone.md, which does not exist",
  ]);
});

test("a plugin name is a token of letters and hyphens taken whole", () => {
  const root = fixtureRoot();
  assert.deepEqual(
    referenceProblems(
      "kenmulford/milestone-suite, assets/milestone-suite.svg, .milestone-config/ and milestone-alpha-beta.\n",
      root,
    ),
    [],
  );
  assert.deepEqual(referenceProblems("milestone-alpha-gamma runs.\n", root), [
    "line 1 names plugin milestone-alpha-gamma with no plugins/milestone-alpha-gamma folder",
  ]);
  assert.deepEqual(referenceProblems("milestone-alpha's job.\n", root), []);
});

test("superpowers and Codex fail with any case", () => {
  const root = fixtureRoot();
  for (const word of ["superpowers", "Superpowers", "SUPERPOWERS", "codex", "Codex"])
    assert.deepEqual(referenceProblems(`Install ${word} first.\n`, root), [
      "line 1 names superpowers or Codex",
    ]);
});

test("text with no references passes and URL and placeholder text is not checked", () => {
  const root = fixtureRoot();
  assert.deepEqual(referenceProblems("Plain words only.\n", root), []);
  assert.deepEqual(
    referenceProblems(
      "See https://example.com/plugins/milestone-nope/docs/x.md and /plugin install <name> --marketplace a/b.\n",
      root,
    ),
    [],
  );
  assert.deepEqual(
    referenceProblems("Run `/milestone-alpha:<name>` or plugins/<name>/README.md.\n", root),
    [],
  );
});
