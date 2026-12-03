"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { scan } = require("../scripts/write-project-docs.js");
const { copyPlugin } = require("./helpers/plugin.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "write-project-docs.js");
const ASSETS = path.join(__dirname, "..", "skills", "apply", "assets");
const CONTRACT = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "contracts", "standing-docs.json"),
    "utf8",
  ),
);
const DOCS = Object.keys(CONTRACT).map((d) => d.replace(/\.md$/, ""));

const temp = tempPool();

// The tests call the exported run in process; the spawned test below proves the exit code of each outcome through the script's main.
function run(args, cwd) {
  const r = require(SCRIPT).run(args, cwd || process.cwd());
  return { code: r.code, out: r.stdout, err: r.stderr };
}

function runSpawned(args, cwd) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: cwd || process.cwd(),
    encoding: "utf8",
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test("run as a process, the script exits 0 on a write, 1 on bad arguments and 3 on an unmatched heading, as run does", () => {
  const f = fx();
  const unmatched = f.map({ "No such heading": { state: "tbd" } });
  const cases = [
    [["conventions", "--repo", f.repo], 0],
    [["--bogus"], 1],
    [["conventions", "--repo", f.repo, "--map", unmatched], 3],
  ];
  for (const [args, code] of cases) {
    const spawned = runSpawned(args);
    const direct = run(args);
    assert.equal(spawned.code, code, spawned.err);
    assert.equal(direct.code, code, direct.err);
    assert.equal(spawned.err === "", direct.err === "");
  }
});

test("run as a process, the script exits 2 on a .project that is a file and 4 on a differing block, as run does", () => {
  const blocked = fx();
  fs.writeFileSync(blocked.project, "not a folder");
  const differing = fx();
  assert.equal(differing.run("conventions", { Naming: cap("one") }).code, 0);
  const cases = [
    [["conventions", "--repo", blocked.repo], 2],
    [
      [
        "conventions",
        "--repo",
        differing.repo,
        "--map",
        differing.map({ Naming: cap("two") }),
      ],
      4,
    ],
  ];
  for (const [args, code] of cases) {
    const spawned = runSpawned(args);
    const direct = run(args);
    assert.equal(spawned.code, code, spawned.err);
    assert.equal(direct.code, code, direct.err);
    assert.equal(spawned.err, direct.err);
  }
});

// A repo folder plus a separate folder for map files, so "nothing written" is a check on the repo alone.
function fx() {
  const repo = temp("pd-repo-");
  const maps = temp("pd-map-");
  let n = 0;
  return {
    repo,
    project: path.join(repo, ".project"),
    doc: (name) => path.join(repo, ".project", `${name}.md`),
    map(value) {
      const file = path.join(maps, `map-${n++}.json`);
      fs.writeFileSync(
        file,
        typeof value === "string" ? value : JSON.stringify(value),
      );
      return file;
    },
    write(name, text) {
      fs.mkdirSync(path.join(repo, ".project"), { recursive: true });
      fs.writeFileSync(path.join(repo, ".project", `${name}.md`), text);
    },
    run(doc, mapValue, extra = []) {
      const args = [doc, "--repo", repo];
      if (mapValue !== undefined) args.push("--map", this.map(mapValue));
      return run([...args, ...extra]);
    },
    read: (name) =>
      fs.readFileSync(path.join(repo, ".project", `${name}.md`), "utf8"),
  };
}

const tpl = (doc) => fs.readFileSync(path.join(ASSETS, `${doc}.md`), "utf8");
const cap = (content) => ({ state: "captured", content });
const sections = (text) => text.split(/^(?=## )/m);

test("scan finds a heading only outside fences and comments", () => {
  const texts = (s) => scan(s.split("\n")).headings.map((h) => h.text);
  assert.deepEqual(texts("## A\n### B\n#### C\n##D\n## E"), ["A", "E"]);
  assert.deepEqual(texts("## A\n```\n## B\n```\n## C"), ["A", "C"]);
  assert.deepEqual(texts("## A\n~~~\n## B\n~~~\n## C"), ["A", "C"]);
  // A fence closes only on the same character at least as long as the opener.
  assert.deepEqual(texts("````\n```\n## B\n````\n## C"), ["C"]);
  assert.deepEqual(texts("~~~\n```\n## B\n~~~\n## C"), ["C"]);
  assert.deepEqual(texts("```\n~~~\n## B\n```\n## C"), ["C"]);
  // Four spaces of indent is code, not a fence; a backtick in a backtick fence's info string is not a fence.
  assert.deepEqual(texts("    ```\n## A\n   ```\n## B\n   ```"), ["A"]);
  assert.deepEqual(texts("``` a`b\n## A"), ["A"]);
  assert.deepEqual(texts("<!--\n## A\n-->\n## B"), ["B"]);
  assert.deepEqual(texts("<!-- ## A -->\n## B\n<!-- x\n## C\n-->"), ["B"]);
  assert.deepEqual(texts("<!--\n```\n-->\n## A"), ["A"]);
  assert.deepEqual(texts("```\n<!--\n```\n## A"), ["A"]);
  assert.deepEqual(texts("<!-- a --> <!-- b\n## A\n--> ## B\n## C"), ["C"]);
});

test("scan reports an unclosed fence or comment", () => {
  assert.equal(scan(["```", "x"]).unclosedFence, true);
  assert.equal(scan(["```", "x", "```"]).unclosedFence, false);
  assert.equal(scan(["<!-- x"]).unclosedComment, true);
  assert.equal(scan(["<!-- x -->"]).unclosedComment, false);
});

const headingTexts = (s) => scan(s.split("\n")).headings.map((h) => h.text);

test("scan reads a fence opened on a list item's line, or indented inside an item, with its closer", () => {
  const cases = [
    ["## A\n- ```js\n  a\n  ```\n\n## B\nlead", ["A", "B"]],
    ["## A\n- ```js\n  ## X\n  ```\n## B", ["A", "B"]],
    ["## A\n1. ```\n   ## X\n   ```\n## B", ["A", "B"]],
    ["## A\n* ~~~\n  ## X\n  ~~~\n## B", ["A", "B"]],
    ["## A\n- - ```\n    ## X\n    ```\n## B", ["A", "B"]],
    ["## A\n- 1. ```\n     ## X\n     ```\n## B", ["A", "B"]],
    ["## A\n-\n  ```\n  ## X\n  ```\n## B", ["A", "B"]],
    ["## A\n- item\n    ```\n    <!--\n    ```\n\n## B\nlead", ["A", "B"]],
    ["## A\n- item\n  ```\n  ## X\n  ```\n## B", ["A", "B"]],
    // A closer may be indented up to three columns past the item's content.
    ["## A\n- ```\n  ## X\n     ```\n## B", ["A", "B"]],
    // A line indented less than the item ends its fence, so an unclosed one holds no later heading.
    ["## A\n- ```\n  x\n## B", ["A", "B"]],
    // A blank line ends no item and no fence.
    ["## A\n- ```\n  a\n\n  ## X\n  ```\n## B", ["A", "B"]],
    // A tab reads as a stop of four columns.
    ["## A\n-\t```\n\t## X\n\t```\n## B", ["A", "B"]],
    // Four spaces at top level is an indented code block, never a fence.
    ["## A\n    ```\n## B\n    ```\n## C", ["A", "B", "C"]],
    ["## A\n-     ```\n## B", ["A", "B"]],
    // A lazy line pops the item, so the fence below is a top-level one.
    ["## A\n- a\nb\n```\n## X\n```\n## B", ["A", "B"]],
    ["<!-->\n## A", ["A"]],
    ["<!--->\n## A", ["A"]],
  ];
  for (const [text, want] of cases) {
    assert.deepEqual(headingTexts(text), want, JSON.stringify(text));
  }
  assert.equal(scan(["- ```", "  x"]).unclosedFence, true);
  assert.equal(scan(["- ```", "x"]).unclosedFence, false);
});

test("scan returns one mark per line: hidden inside a fence or a comment, starts on a construct's first line", () => {
  const marks = (...lines) =>
    scan(lines).marks.map(
      (m) => `${m.hidden ? "h" : "-"}${m.starts ? "s" : "-"}`,
    );
  assert.deepEqual(marks("- ```js", "  a", "", "  ```", ""), [
    "hs",
    "h-",
    "h-",
    "h-",
    "--",
  ]);
  assert.deepEqual(marks("<!-- a", "b", "-->", "<!-- c -->", "d"), [
    "-s",
    "h-",
    "h-",
    "--",
    "--",
  ]);
  assert.deepEqual(marks("- a", "1) b", "plain", "```", "```"), [
    "-s",
    "-s",
    "--",
    "hs",
    "h-",
  ]);
  assert.deepEqual(marks("## A <!--", "x", "-->"), ["-s", "h-", "h-"]);
});

test("each doc is seeded from its template, tokens.json too, and all 36 headings land", () => {
  const f = fx();
  let total = 0;
  for (const doc of [...DOCS, "tokens"]) {
    const r = f.run(doc);
    assert.equal(r.code, 0, `${doc}: ${r.err}`);
  }
  for (const doc of DOCS) {
    assert.equal(f.read(doc), tpl(doc));
    total += scan(f.read(doc).split("\n")).headings.length;
  }
  assert.equal(total, 36);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(f.project, "tokens.json"), "utf8")),
    JSON.parse(fs.readFileSync(path.join(ASSETS, "tokens.json"), "utf8")),
  );
  assert.deepEqual(
    fs.readdirSync(f.project).sort(),
    [...DOCS.map((d) => `${d}.md`), "tokens.json"].sort(),
  );
});

test("a captured or none entry fills its block and leaves every other section unchanged", () => {
  const f = fx();
  const r = f.run("conventions", {
    Naming: cap("PascalCase types."),
    "Commits & PRs": { state: "none", content: "None." },
    "Canonical exemplars (mirror these)": cap(
      "| For | Mirror | Notes |\n|---|---|---|\n| a list | src/list.js | none |",
    ),
  });
  assert.equal(r.code, 0, r.err);
  const before = sections(tpl("conventions"));
  const after = sections(f.read("conventions"));
  assert.equal(after.length, before.length);
  const named = new Set([
    "Naming",
    "Canonical exemplars (mirror these)",
    "Commits & PRs",
  ]);
  before.forEach((chunk, i) => {
    const heading = /^## (.*)$/m.exec(chunk);
    if (!heading || !named.has(heading[1])) {
      assert.equal(after[i], chunk);
      return;
    }
    const [h, leadIn] = chunk.split("\n");
    assert.deepEqual(after[i].split("\n").slice(0, 2), [h, leadIn]);
    assert.ok(!after[i].includes("[TBD]"));
    assert.ok(after[i].endsWith("\n\n") || i === before.length - 1);
  });
  assert.match(f.read("conventions"), /\nPascalCase types\.\n/);
  assert.match(f.read("conventions"), /\nNone\.\n/);
  assert.match(
    f.read("conventions"),
    /\| a list \| src\/list\.js \| none \|\n/,
  );
});

test("a tbd entry leaves its block and prints left [TBD]", () => {
  const f = fx();
  assert.equal(f.run("environment").code, 0);
  const r = f.run("environment", {
    Caching: { state: "tbd" },
    "Data stores": { state: "tbd", content: "ignored" },
    "Async & messaging": { state: "none", content: "None." },
  });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^left \[TBD\]: Caching$/m);
  assert.match(r.out, /^left \[TBD\]: Data stores$/m);
  assert.ok(!r.out.includes("left [TBD]: Async & messaging"));
  assert.ok(f.read("environment").includes("None."));
  assert.ok(!f.read("environment").includes("ignored"));
  const before = sections(tpl("environment"));
  const after = sections(f.read("environment"));
  before.forEach((chunk, i) => {
    if (!chunk.startsWith("## Async")) assert.equal(after[i], chunk);
  });
});

test("no map, or a map naming no heading, seeds a missing doc and leaves an existing one", () => {
  const f = fx();
  assert.equal(f.run("conventions").code, 0);
  assert.equal(f.read("conventions"), tpl("conventions"));

  f.write("environment", "# Mine\n\n## Anything\nmy words\n");
  const stamp = new Date(2020, 0, 1);
  fs.utimesSync(f.doc("environment"), stamp, stamp);
  assert.equal(f.run("environment").code, 0);
  assert.equal(f.run("environment", {}).code, 0);
  assert.equal(f.read("environment"), "# Mine\n\n## Anything\nmy words\n");
  assert.equal(fs.statSync(f.doc("environment")).mtimeMs, stamp.getTime());

  const g = fx();
  assert.equal(g.run("design-system", {}).code, 0);
  assert.equal(g.read("design-system"), tpl("design-system"));
});

test("a map heading that is not a heading exits 3, names it, and writes nothing", () => {
  const f = fx();
  const r = f.run("conventions", {
    Naming: cap("x"),
    Nope: cap("y"),
    Other: cap("z"),
  });
  assert.equal(r.code, 3);
  assert.deepEqual(r.err.split("\n").filter(Boolean).sort(), [
    "unmatched heading: Nope",
    "unmatched heading: Other",
  ]);
  assert.deepEqual(fs.readdirSync(f.repo), []);

  assert.equal(f.run("conventions").code, 0);
  const r2 = f.run("conventions", { Naming: cap("x"), Nope: cap("y") });
  assert.equal(r2.code, 3);
  assert.equal(f.read("conventions"), tpl("conventions"));
});

test("a heading line inside a fence or a comment is not a heading", () => {
  const f = fx();
  f.write(
    "conventions",
    "# T\n\n<!-- ## Hidden -->\n\n## A\nlead\n```\n## Fenced\n```\n\n## C\nlead\n> [TBD]\n",
  );
  const r = f.run("conventions", { Fenced: cap("x") });
  assert.equal(r.code, 3);
  assert.equal(r.err, "unmatched heading: Fenced\n");
  assert.equal(f.run("conventions", { Hidden: cap("x") }).code, 3);
  // The fence is part of A's block, which is filled.
  assert.equal(f.run("conventions", { A: cap("x") }).code, 4);
});

test("a ### line stays in its block", () => {
  const f = fx();
  const text =
    "# T\n\n## A\nlead\n> [TBD]\n### Sub\n> [TBD]\n\n## B\nlead\n> [TBD]\n";
  f.write("conventions", text);
  assert.equal(f.run("conventions", { Sub: cap("x") }).code, 3);
  assert.equal(f.run("conventions", { A: cap("new") }).code, 4);
  assert.equal(f.run("conventions", { A: cap("new") }, ["--replace"]).code, 0);
  assert.equal(
    f.read("conventions"),
    "# T\n\n## A\nlead\nnew\n\n## B\nlead\n> [TBD]\n",
  );
});

test("a partly filled block counts as filled", () => {
  const f = fx();
  const text =
    "## A\nlead\n| h1 | h2 |\n|---|---|\n| [TBD] | [TBD] |\n| real | row |\n";
  f.write("conventions", text);
  const r = f.run("conventions", { A: cap("x") });
  assert.equal(r.code, 4);
  assert.equal(r.err, "differs: A\n");
  assert.equal(f.read("conventions"), text);
});

test("a table with only a placeholder header and a separator counts as unfilled", () => {
  const f = fx();
  f.write(
    "conventions",
    "## A\nlead\n| [TBD] | [TBD] |\n| :-- | --: |\n\n## B\nlead\n> [TBD]\n",
  );
  assert.equal(f.run("conventions", { A: cap("x") }).code, 0);
  assert.equal(f.read("conventions"), "## A\nlead\nx\n\n## B\nlead\n> [TBD]\n");

  // A header-looking line above a separator that has another column count is prose.
  f.write("conventions", "## A\nlead\nsome prose |\n|---|---|\n");
  assert.equal(f.run("conventions", { A: cap("x") }).code, 4);
});

test("a table whose header row holds an answer is filled, and its separator row proves nothing alone", () => {
  for (const block of [
    "| Runtime | Node 22 |\n|---|---|",
    "dayjs | luxon\n:-:|:-:\n[TBD] | [TBD]",
    "[TBD]\n| dayjs | yes |\n|---|---|",
    "a | b\n---|---\n[TBD] | [TBD]",
    "| For | Mirror |\n|---|---|\n| [TBD] | [TBD] |",
    "| h1 | h2 |\n| :-- | --: |",
  ]) {
    for (const eol of ["\n", "\r\n"]) {
      const f = fx();
      const text = `## A${eol}lead${eol}${block.replaceAll("\n", eol)}${eol}`;
      f.write("conventions", text);
      const r = f.run("conventions", { A: cap("x") });
      assert.equal(r.code, 4, `${block}: ${r.err}`);
      assert.equal(fs.readFileSync(f.doc("conventions"), "utf8"), text);
    }
  }
});

// A formatter realigns a table's columns, so the header is compared by its cells.
const realign = (text) =>
  text
    .split("\n")
    .map((line) =>
      /^\|.*\|$/.test(line)
        ? `|  ${line
            .slice(1, -1)
            .split("|")
            .map((c) => c.trim())
            .join("   |   ")}  |`
        : line,
    )
    .join("\n");

test("every template's table, realigned by spaces, stays unfilled with [TBD] rows", () => {
  let tables = 0;
  for (const doc of DOCS) {
    const text = realign(tpl(doc));
    if (text === tpl(doc)) continue;
    tables++;
    const f = fx();
    f.write(doc, text);
    const headings = scan(text.split("\n")).headings.map((h) => h.text);
    const r = f.run(
      doc,
      Object.fromEntries(headings.map((h) => [h, cap("mine")])),
    );
    assert.equal(r.code, 0, `${doc}: ${r.err}`);
    for (const section of sections(f.read(doc)).filter((s) =>
      s.startsWith("## "),
    ))
      assert.ok(!section.includes("[TBD]"), `${doc}: ${section}`);
  }
  assert.ok(tables >= 4, `${tables} docs held a table`);
});

test("the old template's header over [TBD] rows under Canonical exemplars is unfilled", () => {
  const f = fx();
  const heading = "Canonical exemplars (mirror these)";
  f.write(
    "conventions",
    `## ${heading}\n${leadIn("conventions", heading)}\n| For… | Mirror | Notes |\n|---|---|---|\n| [TBD] (e.g. a new list page) | [TBD] (e.g. path (anchor) or path:line) | [TBD] |\n| [TBD] | [TBD] | [TBD] |\n`,
  );
  const r = f.run("conventions", { [heading]: cap("x") });
  assert.equal(r.code, 0, r.err);
  assert.equal(
    f.read("conventions"),
    `## ${heading}\n${leadIn("conventions", heading)}\nx\n`,
  );
});

const leadIn = (doc, heading) => {
  const lines = tpl(doc).split("\n");
  return lines[lines.indexOf(`## ${heading}`) + 1];
};
const NAMING = leadIn("conventions", "Naming");

test("an empty block is unfilled, a block with no lead-in starts at its first line", () => {
  const f = fx();
  f.write(
    "conventions",
    `## Naming\n${NAMING}\n\n## B\nlead\n> [TBD]\n\n## C\n> [TBD]\n`,
  );
  const r = f.run("conventions", { Naming: cap("a"), C: cap("c") });
  assert.equal(r.code, 0, r.err);
  assert.equal(
    f.read("conventions"),
    `## Naming\n${NAMING}\na\n\n## B\nlead\n> [TBD]\n\n## C\nc\n`,
  );
});

test("a heading whose only line is not the template's lead-in holds a filled block", () => {
  const f = fx();
  const text = "## Naming\nMy answer.\n";
  f.write("conventions", text);
  const r = f.run("conventions", { Naming: cap("Other text.") });
  assert.equal(r.code, 4);
  assert.equal(r.err, "differs: Naming\n");
  assert.equal(f.read("conventions"), text);
  const r2 = f.run("conventions", { Naming: cap("Other text.") }, [
    "--replace",
  ]);
  assert.equal(r2.code, 0, r2.err);
  assert.equal(f.read("conventions"), "## Naming\nOther text.\n");
});

test("that one line equal to the content is already current", () => {
  const f = fx();
  f.write("conventions", "## Naming\nMy answer.\n");
  const stamp = new Date(2020, 0, 1);
  fs.utimesSync(f.doc("conventions"), stamp, stamp);
  const r = f.run("conventions", { Naming: cap("My answer.") });
  assert.equal(r.code, 0, r.err);
  assert.equal(f.read("conventions"), "## Naming\nMy answer.\n");
  assert.equal(fs.statSync(f.doc("conventions")).mtimeMs, stamp.getTime());
});

test("a doc with no lead-in is not extended by a second identical run", () => {
  const contents = ["one line", "a\nb\nc", "| h | i |\n|---|---|\n| 1 | 2 |"];
  for (const content of contents) {
    const f = fx();
    f.write("conventions", "## Naming\n> [TBD]\n");
    assert.equal(f.run("conventions", { Naming: cap(content) }).code, 0);
    assert.equal(f.read("conventions"), `## Naming\n${content}\n`);
    const bytes = fs.readFileSync(f.doc("conventions"));
    const stamp = new Date(2020, 0, 1);
    fs.utimesSync(f.doc("conventions"), stamp, stamp);
    const r = f.run("conventions", { Naming: cap(content) });
    assert.equal(r.code, 0, r.err);
    assert.ok(fs.readFileSync(f.doc("conventions")).equals(bytes), content);
    assert.equal(fs.statSync(f.doc("conventions")).mtimeMs, stamp.getTime());
  }
});

test("a heading with only the template's lead-in is an empty block filled below it", () => {
  const f = fx();
  f.write("conventions", `## Naming\n${NAMING}\n\n## Versioning\nx\n> [TBD]\n`);
  assert.equal(f.run("conventions", { Naming: cap("answer") }).code, 0);
  assert.equal(
    f.read("conventions"),
    `## Naming\n${NAMING}\nanswer\n\n## Versioning\nx\n> [TBD]\n`,
  );
});

test("a lead-in that differs from the template's only by trailing whitespace is the lead-in", () => {
  const f = fx();
  f.write("conventions", `## Naming\n${NAMING}  \t\n`);
  const r = f.run("conventions", { Naming: cap("answer") });
  assert.equal(r.code, 0, r.err);
  assert.equal(f.read("conventions"), `## Naming\n${NAMING}  \t\nanswer\n`);
});

test("a last heading at the end of the file with no newline is filled", () => {
  const f = fx();
  f.write("conventions", "## A\nlead\n> [TBD]\n## B");
  assert.equal(f.run("conventions", { B: cap("b") }).code, 0);
  assert.equal(f.read("conventions"), "## A\nlead\n> [TBD]\n## B\nb\n");

  f.write("conventions", "## A\nlead\n> [TBD]");
  assert.equal(f.run("conventions", { A: cap("a") }).code, 0);
  assert.equal(f.read("conventions"), "## A\nlead\na\n");
});

test("a doc holding the same heading twice exits 3 naming it", () => {
  const f = fx();
  const text = "## A\nl\n> [TBD]\n\n## A\nl\n> [TBD]\n";
  f.write("conventions", text);
  const r = f.run("conventions", { A: cap("x") });
  assert.equal(r.code, 3);
  assert.equal(r.err, "unmatched heading: A\n");
  assert.equal(f.read("conventions"), text);
});

test("a filled block that differs exits 4 without --replace, names each, and writes nothing", () => {
  const f = fx();
  assert.equal(
    f.run("conventions", { Naming: cap("one"), Versioning: cap("v1") }).code,
    0,
  );
  const before = f.read("conventions");
  const r = f.run("conventions", {
    Naming: cap("two"),
    Versioning: cap("v2"),
    "Test patterns": cap("fills a [TBD] block"),
  });
  assert.equal(r.code, 4);
  assert.deepEqual(r.err.split("\n").filter(Boolean).sort(), [
    "differs: Naming",
    "differs: Versioning",
  ]);
  assert.equal(f.read("conventions"), before);
});

test("exit 4 on a missing doc is impossible, and exit 3 is reported before exit 4", () => {
  const f = fx();
  assert.equal(f.run("conventions", { Naming: cap("one") }).code, 0);
  const before = f.read("conventions");
  const r = f.run("conventions", { Naming: cap("two"), Nope: cap("x") });
  assert.equal(r.code, 3);
  assert.equal(r.err, "unmatched heading: Nope\n");
  assert.equal(f.read("conventions"), before);
});

test("--replace replaces the differing block and exits 0", () => {
  const f = fx();
  assert.equal(f.run("conventions", { Naming: cap("alpha") }).code, 0);
  const r = f.run(
    "conventions",
    { Naming: cap("beta"), "Test patterns": cap("tests") },
    ["--replace"],
  );
  assert.equal(r.code, 0, r.err);
  assert.match(f.read("conventions"), /\nbeta\n/);
  assert.ok(!f.read("conventions").includes("alpha"));
  assert.match(f.read("conventions"), /\ntests\n/);
});

test("--replace with nothing to replace changes nothing", () => {
  const f = fx();
  assert.equal(f.run("conventions", { Naming: cap("one") }).code, 0);
  const before = f.read("conventions");
  assert.equal(f.run("conventions", undefined, ["--replace"]).code, 0);
  assert.equal(
    f.run("conventions", { Naming: cap("one") }, ["--replace"]).code,
    0,
  );
  assert.equal(f.read("conventions"), before);
});

test("a filled block equal to its entry is a no-op and a second run writes nothing", () => {
  const f = fx();
  const map = {
    Naming: cap("one\ntwo"),
    Versioning: { state: "none", content: "None." },
  };
  assert.equal(f.run("conventions", map).code, 0);
  const file = f.doc("conventions");
  const stamp = new Date(2020, 0, 1);
  fs.utimesSync(file, stamp, stamp);
  const inode = fs.statSync(file).ino;
  const bytes = fs.readFileSync(file);
  // Trailing blank lines and CRLF do not make a block differ.
  const same = {
    Naming: cap("one\r\ntwo\r\n\r\n"),
    Versioning: cap("None.\n\n"),
  };
  assert.equal(f.run("conventions", same).code, 0);
  assert.equal(f.run("conventions", map).code, 0);
  assert.ok(fs.readFileSync(file).equals(bytes));
  assert.equal(fs.statSync(file).mtimeMs, stamp.getTime());
  assert.equal(fs.statSync(file).ino, inode);
});

test("filled sections survive a run that names other headings", () => {
  const f = fx();
  assert.equal(
    f.run("conventions", { Naming: cap("kept"), Versioning: cap("kept too") })
      .code,
    0,
  );
  assert.equal(f.run("conventions", { "Commits & PRs": cap("fresh") }).code, 0);
  const text = f.read("conventions");
  assert.match(text, /\nkept\n/);
  assert.match(text, /\nkept too\n/);
  assert.match(text, /\nfresh\n/);
  assert.equal(text.split("[TBD]").length - 1 > 0, true);
});

test("a BOM and CRLF doc has its blocks recognized and is written back BOM-free LF", () => {
  const f = fx();
  assert.equal(
    f.run("conventions", {
      Naming: cap("kept"),
      "Canonical exemplars (mirror these)": cap(
        "| a | b |\n|---|---|\n| 1 | 2 |",
      ),
    }).code,
    0,
  );
  const lf = f.read("conventions");
  fs.writeFileSync(f.doc("conventions"), `\uFEFF${lf.replace(/\n/g, "\r\n")}`);
  const r = f.run("conventions", { "File & folder layout": cap("here") });
  assert.equal(r.code, 0, r.err);
  const bytes = fs.readFileSync(f.doc("conventions"));
  assert.notEqual(bytes[0], 0xef);
  assert.ok(!bytes.includes(0x0d));
  assert.match(bytes.toString("utf8"), /\nkept\n/);
  assert.match(bytes.toString("utf8"), /\nhere\n/);

  // An unfilled table written with CRLF is still unfilled.
  const g = fx();
  g.write("conventions", `\uFEFF${tpl("conventions").replace(/\n/g, "\r\n")}`);
  const r2 = g.run("conventions", {
    "Canonical exemplars (mirror these)": cap("x"),
  });
  assert.equal(r2.code, 0, r2.err);
});

test("a BOM and CRLF doc whose map is already current is not rewritten", () => {
  const f = fx();
  assert.equal(f.run("conventions", { Naming: cap("kept") }).code, 0);
  const crlf = Buffer.from(
    `\uFEFF${f.read("conventions").replace(/\n/g, "\r\n")}`,
  );
  fs.writeFileSync(f.doc("conventions"), crlf);
  assert.equal(f.run("conventions", { Naming: cap("kept") }).code, 0);
  assert.ok(fs.readFileSync(f.doc("conventions")).equals(crlf));
});

test("a map or an entry of the wrong shape, and bad content, exit 1 and write nothing", () => {
  const cases = {
    "invalid JSON": "{not json",
    "an array map": [],
    "a null map": "null",
    "a string map": '"x"',
    "an unknown state": { Naming: { state: "maybe", content: "x" } },
    "no state": { Naming: { content: "x" } },
    "a null entry": { Naming: null },
    "an array entry": { Naming: [] },
    "captured with no content": { Naming: { state: "captured" } },
    "none with no content": { Naming: { state: "none" } },
    "empty content": { Naming: cap("") },
    "blank content": { Naming: cap("  \n \n") },
    "content that is not a string": { Naming: cap(5) },
    "content with a heading line": { Naming: cap("a\n## B\nc") },
    "content with a heading line in CRLF": { Naming: cap("a\r\n## B\r\nc") },
    "content with an unclosed fence": { Naming: cap("a\n```\nb") },
    "content with an unclosed comment": { Naming: cap("a\n<!-- b") },
  };
  for (const [label, map] of Object.entries(cases)) {
    const f = fx();
    const r = f.run("conventions", map);
    assert.equal(r.code, 1, `${label}: ${r.err}`);
    assert.deepEqual(fs.readdirSync(f.repo), [], label);
  }
});

test("content with a fenced or commented heading line is refused, because the --replace refusal names it", () => {
  for (const content of ["a\n```\n## B\n```", "a\n<!--\n## C\n-->"]) {
    const f = fx();
    const r = f.run("conventions", { Naming: cap(content) });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(fs.readdirSync(f.repo), []);
  }
});

test("a map heading of __proto__ is an unmatched heading", () => {
  const f = fx();
  const r = f.run(
    "conventions",
    '{"__proto__":{"state":"captured","content":"x"}}',
  );
  assert.equal(r.code, 3);
  assert.equal(r.err, "unmatched heading: __proto__\n");
  assert.deepEqual(fs.readdirSync(f.repo), []);
});

test("usage errors and an unknown doc exit 1 and write nothing", () => {
  const f = fx();
  const map = f.map({});
  const bad = [
    [],
    ["nope", "--repo", f.repo],
    ["conventions.md", "--repo", f.repo],
    ["../conventions", "--repo", f.repo],
    ["__proto__", "--repo", f.repo],
    ["tokens", "--map", map, "--repo", f.repo],
    ["conventions", "--bogus", "--repo", f.repo],
    ["conventions", "--map", "--repo", f.repo],
    ["conventions", "--repo"],
    ["conventions", "extra", "--repo", f.repo],
    ["conventions", "--map", map, "--map", map, "--repo", f.repo],
    [
      "conventions",
      "--map",
      path.join(f.repo, "missing.json"),
      "--repo",
      f.repo,
    ],
    ["conventions", "--map", f.repo, "--repo", f.repo],
  ];
  for (const args of bad) {
    const r = run(args);
    assert.equal(r.code, 1, `${args.join(" ")}: ${r.err}`);
  }
  assert.deepEqual(fs.readdirSync(f.repo), []);
});

test("a --repo that does not exist exits 1 and creates nothing", () => {
  const parent = temp("pd-parent-");
  const missing = path.join(parent, "nope");
  const r = run(["conventions", "--repo", missing]);
  assert.equal(r.code, 1);
  assert.deepEqual(fs.readdirSync(parent), []);
  const file = path.join(parent, "file");
  fs.writeFileSync(file, "x");
  assert.equal(run(["conventions", "--repo", file]).code, 1);
});

for (const [label, text] of [
  ["absent", null],
  ["malformed JSON", "{"],
  ["not an object", "[]"],
]) {
  test(`a standing-docs.json that is ${label} exits 1 with one line naming the file`, () => {
    const plugin = temp("pd-plugin-");
    const copy = copyPlugin(plugin, "write-project-docs.js", {
      "standing-docs.json": text,
    });
    const repo = temp("pd-repo-");
    const r = spawnSync(process.execPath, [copy, "conventions"], {
      cwd: repo,
      encoding: "utf8",
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /^[^\n]*standing-docs\.json[^\n]*\n$/);
    assert.deepEqual(fs.readdirSync(repo), []);
  });
}

// The asset is the failure the new folder can introduce, so the seed is read from a plugin copy that holds it in one folder only.
const CONVENTIONS_ASSET = fs.readFileSync(
  path.join(ASSETS, "conventions.md"),
  "utf8",
);
const CONTRACT_TEXT = fs.readFileSync(
  path.join(__dirname, "..", "contracts", "standing-docs.json"),
  "utf8",
);

function seedFromCopy(folder) {
  const plugin = temp("pd-plugin-");
  const copy = copyPlugin(plugin, "write-project-docs.js", {
    "standing-docs.json": CONTRACT_TEXT,
  });
  const dir = path.join(plugin, "skills", "apply", folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "conventions.md"), CONVENTIONS_ASSET);
  const repo = temp("pd-repo-");
  const r = spawnSync(process.execPath, [copy, "conventions"], {
    cwd: repo,
    encoding: "utf8",
  });
  return { r, repo };
}

test("a plugin copy whose templates stand only under skills/apply/templates exits 2 with one line naming the template and writes no file", () => {
  const { r, repo } = seedFromCopy("templates");
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^[^\n]*cannot read template conventions\.md[^\n]*\n$/);
  assert.deepEqual(fs.readdirSync(repo), []);
});

test("a plugin copy with the asset under skills/apply/assets seeds the doc", () => {
  const { r, repo } = seedFromCopy("assets");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    fs.readFileSync(path.join(repo, ".project", "conventions.md"), "utf8"),
    CONVENTIONS_ASSET,
  );
});

test("--repo defaults to the working directory", () => {
  const repo = temp("pd-cwd-");
  const r = run(["conventions"], repo);
  assert.equal(r.code, 0, r.err);
  assert.equal(
    fs.readFileSync(path.join(repo, ".project", "conventions.md"), "utf8"),
    tpl("conventions"),
  );
});

test("a .project that is a file exits 2 and leaves no temp file", () => {
  const f = fx();
  fs.writeFileSync(f.project, "not a folder");
  for (const doc of ["conventions", "tokens"]) {
    assert.equal(f.run(doc).code, 2);
  }
  assert.equal(f.run("conventions", { Naming: cap("x") }).code, 2);
  assert.deepEqual(fs.readdirSync(f.repo), [".project"]);
  assert.equal(fs.readFileSync(f.project, "utf8"), "not a folder");
});

test("a .project/<doc>.md that is a folder exits 2 and leaves no temp file", () => {
  const f = fx();
  fs.mkdirSync(f.doc("conventions"), { recursive: true });
  assert.equal(f.run("conventions").code, 2);
  assert.equal(
    f.run("conventions", { Naming: cap("x") }, ["--replace"]).code,
    2,
  );
  assert.deepEqual(fs.readdirSync(f.project), ["conventions.md"]);
});

test(
  "a .project/<doc>.md that cannot be read exits 2 with one line and leaves it unchanged",
  { skip: process.platform === "win32" || process.getuid?.() === 0 },
  () => {
    const f = fx();
    f.write("conventions", "kept\n");
    fs.chmodSync(f.doc("conventions"), 0o000);
    const r = f.run("conventions", { Naming: cap("x") });
    assert.equal(r.code, 2);
    assert.equal(r.err.trimEnd().split("\n").length, 1);
    assert.match(r.err, /cannot read .*conventions\.md/);
    fs.chmodSync(f.doc("conventions"), 0o644);
    assert.equal(fs.readFileSync(f.doc("conventions"), "utf8"), "kept\n");
  },
);

test(
  "a .project/<doc>.md that is a link inside the repo is written at its real path and stays a link",
  { skip: process.platform === "win32" },
  () => {
    const f = fx();
    fs.mkdirSync(f.project);
    const realDir = path.join(f.repo, "real");
    fs.mkdirSync(realDir);
    const real = path.join(realDir, "conv.md");
    fs.writeFileSync(real, tpl("conventions"));
    fs.symlinkSync(real, f.doc("conventions"));
    const r = f.run("conventions", { Naming: cap("linked") });
    assert.equal(r.code, 0, r.err);
    assert.ok(fs.lstatSync(f.doc("conventions")).isSymbolicLink());
    assert.match(fs.readFileSync(real, "utf8"), /\nlinked\n/);
    assert.deepEqual(fs.readdirSync(realDir), ["conv.md"]);
    assert.deepEqual(fs.readdirSync(f.project), ["conventions.md"]);
  },
);

test("an existing tokens.json is never modified and a seeded one parses", () => {
  const f = fx();
  fs.mkdirSync(f.project);
  const file = path.join(f.project, "tokens.json");
  fs.writeFileSync(file, '{"mine": 1}\r\n');
  const stamp = new Date(2020, 0, 1);
  fs.utimesSync(file, stamp, stamp);
  assert.equal(f.run("tokens").code, 0);
  assert.equal(f.run("tokens", undefined, ["--replace"]).code, 0);
  assert.equal(fs.readFileSync(file, "utf8"), '{"mine": 1}\r\n');
  assert.equal(fs.statSync(file).mtimeMs, stamp.getTime());

  const g = fx();
  assert.equal(g.run("tokens").code, 0);
  const seeded = fs.readFileSync(path.join(g.project, "tokens.json"), "utf8");
  assert.ok(typeof JSON.parse(seeded) === "object");
  assert.ok(!seeded.startsWith("\uFEFF") && !seeded.includes("\r"));
  assert.ok(seeded.endsWith("\n"));
});

test("running a doc never creates tokens.json", () => {
  const f = fx();
  assert.equal(f.run("design-system").code, 0);
  assert.deepEqual(fs.readdirSync(f.project), ["design-system.md"]);
});

const NO_LINKS = { skip: process.platform === "win32" };

function assertOneLineExit2(r) {
  assert.equal(r.code, 2, r.err);
  assert.equal(r.out, "");
  assert.equal(r.err.trimEnd().split("\n").length, 1, r.err);
}

test(
  "a doc that is a link to a file outside the repo exits 2 with one line and the outside file is unchanged",
  NO_LINKS,
  () => {
    const f = fx();
    fs.mkdirSync(f.project);
    const out = temp("pd-out-");
    const real = path.join(out, "conv.md");
    fs.writeFileSync(real, tpl("conventions"));
    fs.symlinkSync(real, f.doc("conventions"));
    const before = fs.readFileSync(real);
    assertOneLineExit2(f.run("conventions", { Naming: cap("x") }));
    assert.ok(fs.readFileSync(real).equals(before));
    assert.deepEqual(fs.readdirSync(out), ["conv.md"]);
    assert.ok(fs.lstatSync(f.doc("conventions")).isSymbolicLink());
  },
);

for (const withDoc of [true, false]) {
  test(
    `a .project link leading outside the repo exits 2 and writes nothing outside (doc ${withDoc ? "present" : "absent"})`,
    NO_LINKS,
    () => {
      const f = fx();
      const out = temp("pd-out-");
      if (withDoc)
        fs.writeFileSync(path.join(out, "conventions.md"), tpl("conventions"));
      fs.symlinkSync(out, f.project, "dir");
      const before = withDoc
        ? fs.readFileSync(path.join(out, "conventions.md"))
        : null;
      assertOneLineExit2(f.run("conventions", { Naming: cap("x") }));
      if (withDoc) {
        assert.ok(
          fs.readFileSync(path.join(out, "conventions.md")).equals(before),
        );
        assert.deepEqual(fs.readdirSync(out), ["conventions.md"]);
      } else {
        assert.deepEqual(fs.readdirSync(out), []);
      }
    },
  );
}

test(
  "a dangling doc link exits 2 with one line and creates nothing",
  NO_LINKS,
  () => {
    const f = fx();
    fs.mkdirSync(f.project);
    fs.symlinkSync(path.join(f.repo, "nowhere"), f.doc("conventions"));
    assertOneLineExit2(f.run("conventions", { Naming: cap("x") }));
    assert.ok(!fs.existsSync(path.join(f.repo, "nowhere")));
    assert.deepEqual(fs.readdirSync(f.project), ["conventions.md"]);
  },
);

for (const bits of [0o600, 0o664]) {
  test(
    `mode ${bits.toString(8)} of an existing doc is kept on rewrite`,
    NO_LINKS,
    () => {
      const f = fx();
      f.write("conventions", tpl("conventions"));
      fs.chmodSync(f.doc("conventions"), bits);
      const r = f.run("conventions", { Naming: cap("kept") });
      assert.equal(r.code, 0, r.err);
      assert.match(f.read("conventions"), /\nkept\n/);
      assert.equal(fs.statSync(f.doc("conventions")).mode & 0o777, bits);
    },
  );
}

const TAIL = "\n## B\nlead\n> [TBD]\n";

for (const [label, first] of [
  ["opens a fence", "```\ncode\n```\n"],
  ["leaves a comment open", "<!-- note\nmid\n-->\n"],
  ["is a list item", "- item\n- more\n"],
]) {
  test(`a first line that ${label} is the first line of the block, not a lead-in`, () => {
    const text = `## A\n${first}${TAIL}`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, 4, r.err);
    assert.equal(r.err, "differs: A\n");
    assert.equal(f.read("conventions"), text);
    const r2 = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r2.code, 0, r2.err);
    assert.equal(f.read("conventions"), `## A\nx\n${TAIL}`);
  });
}

test("a first line that opens and closes a comment starts with < and is the first line of the block", () => {
  const f = fx();
  f.write("conventions", `## A\n<!-- note -->\nanswer\n${TAIL}`);
  assert.equal(f.run("conventions", { A: cap("x") }).code, 4);
  assert.equal(f.run("conventions", { A: cap("x") }, ["--replace"]).code, 0);
  assert.equal(f.read("conventions"), `## A\nx\n${TAIL}`);
});

test("a first line that is a quote, a table or html up to three spaces in, or sits above a separator row, is no lead-in", () => {
  const inputs = [
    " > q\n > r",
    "   > q",
    " | a | b |\n | - | - |\n | 1 | 2 |",
    "a | b\n---|---\n1 | 2",
    "<details>\nold\n</details>",
    "  <div>old</div>",
  ];
  for (const input of inputs) {
    const text = `## A\n${input}\n${TAIL}`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, 4, `${input}: ${r.err}`);
    assert.equal(f.read("conventions"), text);
    const r2 = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r2.code, 0, `${input}: ${r2.err}`);
    assert.equal(f.read("conventions"), `## A\nx\n${TAIL}`, input);
  }
});

test("a first line indented four spaces is a lead-in, since it is code or prose and not a construct", () => {
  const f = fx();
  f.write("conventions", `## A\n    > q\nanswer\n${TAIL}`);
  assert.equal(f.run("conventions", { A: cap("x") }).code, 4);
  assert.equal(f.run("conventions", { A: cap("x") }, ["--replace"]).code, 0);
  assert.equal(f.read("conventions"), `## A\n    > q\nx\n${TAIL}`);
});

test("a result whose headings differ from the doc's exits 1 naming the first changed heading and writes nothing", () => {
  // The heading line opens a comment, so the line after it is inside the comment and the cut leaves it open.
  const text = `## A <!--\nlead\n-->\nold\n${TAIL}`;
  const f = fx();
  f.write("conventions", text);
  const map = { "A <!--": cap("x") };
  assert.equal(f.run("conventions", map).code, 4);
  const r = f.run("conventions", map, ["--replace"]);
  assert.equal(r.code, 1, r.err);
  assert.equal(r.err.trimEnd().split("\n").length, 1);
  assert.match(r.err, /"B"/);
  assert.equal(f.read("conventions"), text);
  assert.deepEqual(fs.readdirSync(f.project), ["conventions.md"]);
});

for (const [label, tail] of [
  ["fence", "```\nopen\n"],
  ["comment", "<!-- open\n"],
]) {
  test(`a doc that already ends in an unclosed ${label} is not refused`, () => {
    const f = fx();
    f.write("conventions", `## A\nlead\n> [TBD]\n${TAIL}${tail}`);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, 0, r.err);
    assert.equal(f.read("conventions"), `## A\nlead\nx\n${TAIL}${tail}`);
    const r2 = f.run("conventions", { B: cap("y") }, ["--replace"]);
    assert.equal(r2.code, 0, r2.err);
  });
}

// A placeholder line is a template line, or after its list and quote marks one [TBD...] with only punctuation or an example after it, or a row whose every non-empty cell is one.
const FILLED = [
  "| dates | dayjs | [TBD] |",
  "- **Empty:** show X, rest [TBD]",
  "> a quote with text",
  "- **Empty:** [TBD]",
  "| [TBD] | real |",
  "- [TBD] pick one",
  "[TBD",
  "[TBD] *",
  "[TBD] /",
  "[TBD] -",
  "[TBD] 🙂",
  "[TBD](url)",
  '[TBD], e.g. "x" we use y',
  '[TBD], e.g. "x',
  "[TBD] (e.g. a) dayjs",
  "[TBD] (e.g. a",
  "[TBD], e.g. x. We use y",
  "[TBD] | [TBD]",
  "[TBD: yarn | npm] | [TBD]",
  "[TBD] we use camelCase",
  "- [TBD] answer: camelCase",
  "| [TBD] dayjs |",
  "| [TBD | real value | [x] |",
  "| [TBD, see | dayjs] |",
  "| [TBD] | [TBD] | x |",
  "[TBD] [TBD]",
  "[TBD], e.g. dayjs",
  "> [TBD], e.g. npm | yarn",
  "[TBD: yarn | npm]",
  "[TBD: we use camelCase]",
  "[TBD resolved: use dayjs]",
  "[TBDs are tracked]",
  '[TBD], e.g.  "x" we use y',
  "> [TBD], e.g. “PascalCase” we use y",
  "[TBD], e.g. x.<br>We use y",
];
const UNFILLED = [
  '> [TBD], e.g. "x"',
  '[TBD], e.g.   "x".',
  "> [TBD path].",
  '> [TBD], e.g. "a; b."',
  "| [TBD] (e.g. a) | [TBD] (e.g. b) | [TBD] |",
  "| [TBD] | [TBD path] | [TBD] |",
  "| [TBD] | [TBD path] | [TBD] (e.g. path (anchor) or path:line) |  |",
  "1. [TBD]",
  "> - [TBD].",
  "> - [TBD]",
  "| [TBD] |  | [TBD] |",
  "[TBD]",
  "[TBD].",
  "[TBD] ...",
  "[TBD] (e.g. dates)",
  "[TBD] (e.g. path (anchor) or path:line)",
  '> [TBD], where proposals go (e.g. "an issue labeled `x`").',
];

test("a block holding a line with real text beside a [TBD] is filled and needs --replace", () => {
  for (const line of FILLED) {
    for (const eol of ["\n", "\r\n"]) {
      const text = `## A${eol}lead${eol}${line}${eol}`;
      const f = fx();
      f.write("conventions", text);
      const r = f.run("conventions", { A: cap("x") });
      assert.equal(r.code, 4, `${line}: ${r.err}`);
      assert.equal(fs.readFileSync(f.doc("conventions"), "utf8"), text);
      const r2 = f.run("conventions", { A: cap("x") }, ["--replace"]);
      assert.equal(r2.code, 0, `${line}: ${r2.err}`);
      assert.equal(f.read("conventions"), "## A\nlead\nx\n");
    }
  }
});

test("a block of placeholder lines is unfilled and is replaced without --replace", () => {
  for (const line of UNFILLED) {
    for (const eol of ["\n", "\r\n"]) {
      const f = fx();
      f.write("conventions", `## A${eol}lead${eol}${line}${eol}`);
      const r = f.run("conventions", { A: cap("x") });
      assert.equal(r.code, 0, `${line}: ${r.err}`);
      assert.equal(f.read("conventions"), "## A\nlead\nx\n");
    }
  }
});

test("outside a table a line with pipes is prose, and inside one every row is judged by its cells", () => {
  for (const [lines, code] of [
    [["[TBD] | dayjs"], 4],
    [["dayjs | [TBD]"], 4],
    [["[TBD] | [TBD]"], 4],
    [["[TBD: yarn | npm]"], 4],
    [["[TBD: yarn | npm] | [TBD]"], 4],
    [["[TBD: yarn | npm] | real"], 4],
    [["> [TBD], e.g. npm | yarn"], 4],
    [["[TBD] | [TBD]", "---|---", "[TBD] | [TBD]"], 0],
    [["[TBD] | [TBD]", "---|---", "[TBD: yarn | npm]"], 4],
    [["[TBD] | [TBD]", "---|---", "[TBD] | dayjs"], 4],
    // Inside a table a second delimiter row is an ordinary row, which no placeholder text matches.
    [["[TBD] | [TBD]", "---|---", "[TBD] | [TBD]", "---|---"], 4],
    // A blank line ends the table, so the row below it is prose.
    [["[TBD] | [TBD]", "---|---", "", "[TBD] | [TBD]"], 4],
    [["[TBD] | [TBD]", "---|---", "", "[TBD]"], 0],
    // A line that starts with a pipe is a row wherever it stands.
    [["| [TBD] | [TBD] |"], 0],
    [["   | [TBD] | real |"], 4],
  ]) {
    const f = fx();
    const text = `## A\nlead\n${lines.join("\n")}\n`;
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, code, `${lines.join(" / ")}: ${r.err}`);
    assert.equal(f.read("conventions"), code === 4 ? text : "## A\nlead\nx\n");
  }
});

test("a header row above a delimiter row with another cell count, or a hidden or list-item line, starts no table", () => {
  for (const block of [
    "some prose |\n|---|---|\n| [TBD] | [TBD] |",
    "- a | b\n---|---\n| [TBD] | [TBD] |",
    "    a | b\n---|---",
  ]) {
    const f = fx();
    const text = `## A\nlead\n${block}\n`;
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, 4, `${block}: ${r.err}`);
    assert.equal(f.read("conventions"), text);
  }
});

test("a doc whose lead-in was deleted judges the block from its first line", () => {
  for (const [line, code] of [
    ['> [TBD], e.g. "x"', 0],
    ["| [TBD] | [TBD path] | [TBD] |", 0],
    ["| dates | dayjs | [TBD] |", 4],
    ["- **Empty:** show X, rest [TBD]", 4],
  ]) {
    const f = fx();
    f.write("conventions", `## A\r\n${line}\r\n`);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, code, `${line}: ${r.err}`);
    if (code === 0) assert.equal(f.read("conventions"), "## A\nx\n");
  }
});

test("a template line equals a placeholder with trailing whitespace removed, in its own heading only", () => {
  const f = fx();
  const text = tpl("design-system").replace(
    "- **Empty:** [TBD]",
    "- **Empty:** [TBD]  \t",
  );
  f.write("design-system", text);
  const r = f.run("design-system", { "Required states": cap("x") });
  assert.equal(r.code, 0, r.err);
  assert.match(f.read("design-system"), /\nx\n/);

  const g = fx();
  g.write("conventions", "## A\nlead\n- **Empty:** [TBD]\n");
  assert.equal(g.run("conventions", { A: cap("x") }).code, 4);
});

test("every template's seeded blocks are unfilled, so a map over all its headings needs no --replace", () => {
  for (const doc of DOCS) {
    const f = fx();
    assert.equal(f.run(doc).code, 0);
    const headings = scan(tpl(doc).split("\n")).headings.map((h) => h.text);
    const map = Object.fromEntries(
      headings.map((h, i) => [h, cap(`mine ${i}`)]),
    );
    const r = f.run(doc, map);
    assert.equal(r.code, 0, `${doc}: ${r.err}`);
    const text = f.read(doc);
    headings.forEach((h, i) => {
      const section = sections(text).find((s) => s.startsWith(`## ${h}\n`));
      assert.match(section, new RegExp(`\\nmine ${i}\\n`), `${doc}: ${h}`);
      assert.ok(!section.includes("[TBD]"), `${doc}: ${h}`);
    });
    const bytes = fs.readFileSync(f.doc(doc));
    assert.equal(f.run(doc, map).code, 0);
    assert.ok(fs.readFileSync(f.doc(doc)).equals(bytes), doc);
  }
});

test("a comment marker inside an inline code span is text", () => {
  const texts = (s) => scan(s.split("\n")).headings.map((h) => h.text);
  assert.deepEqual(texts("Use `<!--` to open\n## A"), ["A"]);
  assert.deepEqual(texts("Use ``<!-- `x` ``\n## A"), ["A"]);
  assert.deepEqual(texts("``a`<!--` b``\n## A"), ["A"]);
  assert.deepEqual(texts("`a` <!-- x\n## A\n-->\n## B"), ["B"]);
  // An unmatched run is text, so the marker after it still opens a comment.
  assert.deepEqual(texts("a ` b <!--\n## A\n-->\n## B"), ["B"]);
  assert.equal(scan(["a ` b <!-- c"]).unclosedComment, true);
  // A span does not open while a comment is open, so the span below cannot swallow the closer.
  assert.deepEqual(texts("<!-- `a --> b`\n## A"), ["A"]);
  assert.equal(scan(["`<!--`"]).unclosedComment, false);
  // A fence line is judged before code spans.
  assert.deepEqual(texts("```<!--\n## A\n```\n## B"), ["B"]);
});

test("a doc line holding a code-span marker hides no heading, with --replace", () => {
  const f = fx();
  f.write("conventions", `## A\nlead\nUse \`<!--\` to open\n${TAIL}`);
  const r = f.run("conventions", { A: cap("x"), B: cap("y") }, ["--replace"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(f.read("conventions"), "## A\nlead\nx\n\n## B\nlead\ny\n");
});

test("content holding a code-span marker is accepted", () => {
  const f = fx();
  const content = "use `<!--` to open a comment";
  const r = f.run("conventions", { Naming: cap(content) });
  assert.equal(r.code, 0, r.err);
  assert.match(f.read("conventions"), /\nuse `<!--` to open/);
  assert.equal(f.run("conventions", { Naming: cap(content) }).code, 0);
});

test("a doc that is not UTF-8 exits 2 naming the file and is left unchanged", () => {
  const f = fx();
  fs.mkdirSync(f.project);
  const bytes = Buffer.from([
    0x23, 0x23, 0x20, 0x41, 0x0a, 0xc3, 0x28, 0xff, 0x0a,
  ]);
  fs.writeFileSync(f.doc("conventions"), bytes);
  const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
  assertOneLineExit2(r);
  assert.match(r.err, /conventions\.md.*not UTF-8/);
  assert.ok(fs.readFileSync(f.doc("conventions")).equals(bytes));
  assert.deepEqual(fs.readdirSync(f.project), ["conventions.md"]);
});

test("a map that is not UTF-8 exits 1 naming the file and writes nothing", () => {
  const f = fx();
  const file = path.join(temp("pd-map-"), "bad-map.json");
  fs.writeFileSync(file, Buffer.from([0x7b, 0x22, 0xc3, 0x28, 0x22, 0x7d]));
  const r = run(["conventions", "--repo", f.repo, "--map", file]);
  assert.equal(r.code, 1, r.err);
  assert.equal(r.err.trimEnd().split("\n").length, 1);
  assert.match(r.err, /bad-map\.json.*not UTF-8/);
  assert.deepEqual(fs.readdirSync(f.repo), []);
});

test(
  "a map error prints on one line even when the map path holds a newline",
  NO_LINKS,
  () => {
    const f = fx();
    const missing = path.join(temp("pd-map-"), "no\nsuch.json");
    const r = run(["conventions", "--repo", f.repo, "--map", missing]);
    assert.equal(r.code, 1, r.err);
    assert.equal(r.err.trimEnd().split("\n").length, 1, r.err);
    assert.deepEqual(fs.readdirSync(f.repo), []);
  },
);

test(
  "a standing-docs.json error prints on one line even when the plugin path holds a newline",
  NO_LINKS,
  () => {
    const plugin = path.join(temp("pd-plugin-"), "has\nnewline");
    const copy = copyPlugin(plugin, "write-project-docs.js", {
      "standing-docs.json": null,
    });
    const repo = temp("pd-repo-");
    const r = spawnSync(process.execPath, [copy, "conventions"], {
      cwd: repo,
      encoding: "utf8",
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stderr.trimEnd().split("\n").length, 1, r.stderr);
  },
);

test("a lone CR in content folds to LF, and a lone CR in the doc keeps its bytes", () => {
  const f = fx();
  assert.equal(f.run("conventions", { Naming: cap("a\rb\r\nc") }).code, 0);
  assert.match(f.read("conventions"), /\na\nb\nc\n/);
  assert.ok(!f.read("conventions").includes("\r"));

  const g = fx();
  g.write("conventions", `## A\nlead\n> [TBD]\n\n## B\nlead\nkeep\rthis\n`);
  assert.equal(g.run("conventions", { A: cap("x") }).code, 0);
  assert.equal(
    g.read("conventions"),
    "## A\nlead\nx\n\n## B\nlead\nkeep\rthis\n",
  );

  const h = fx();
  assert.equal(h.run("conventions", { Naming: cap("a\r## B\rc") }).code, 1);
  assert.deepEqual(fs.readdirSync(h.repo), []);
});

test("a fence opened on a list item's line keeps the sections after it, with --replace", () => {
  const f = fx();
  f.write(
    "conventions",
    "## Naming\n- ```js\n  a\n  ```\n\n## B\nlead\nvaluable\n",
  );
  assert.equal(f.run("conventions", { Naming: cap("x") }).code, 4);
  const r = f.run("conventions", { Naming: cap("x") }, ["--replace"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(f.read("conventions"), "## Naming\nx\n\n## B\nlead\nvaluable\n");
  assert.equal(f.run("conventions", { B: cap("y") }, ["--replace"]).code, 0);
  assert.equal(f.read("conventions"), "## Naming\nx\n\n## B\nlead\ny\n");

  const g = fx();
  g.write(
    "conventions",
    "## Naming\n- a\n    ```\n    <!--\n    ```\n\n## B\nlead\nvaluable\n",
  );
  const r2 = g.run("conventions", { Naming: cap("x") }, ["--replace"]);
  assert.equal(r2.code, 0, r2.err);
  assert.equal(g.read("conventions"), "## Naming\nx\n\n## B\nlead\nvaluable\n");
});

test("--replace refuses a block that holds a line which could start a section, and writes nothing", () => {
  const rows = [
    ["a fenced heading", "```\n## Fenced\n```", "## Fenced"],
    ["a commented heading", "<!--\n## Hidden\n-->", "## Hidden"],
    ["a heading the fence swallows", "```\nopen", "## B"],
    [
      "a heading indented three spaces",
      "old\n   ## Indented\nold",
      "## Indented",
    ],
    ["a bare ##", "old\n##\nold", "##"],
    ["a ## then a tab", "old\n##\tx\nold", "## x"],
    ["a heading after a lone CR", "old\rkeep\r## B", "old keep ## B"],
  ];
  for (const [label, block, shown] of rows) {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const stamp = new Date(2020, 0, 1);
    fs.utimesSync(f.doc("conventions"), stamp, stamp);
    const plain = f.run("conventions", { A: cap("x") });
    assert.equal(plain.code, 4, `${label}: ${plain.err}`);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, `${label}: ${r.err}`);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
      label,
    );
    assert.equal(f.read("conventions"), text, label);
    assert.equal(fs.statSync(f.doc("conventions")).mtimeMs, stamp.getTime());
    assert.deepEqual(fs.readdirSync(f.project), ["conventions.md"]);
  }
});

test("--replace refuses a # heading or an underlined heading outside a fence and a comment, and writes nothing", () => {
  const rows = [
    ["a # heading", "old\n\n# Appendix\nkeep", "# Appendix"],
    ["a # heading with no text", "old\n#\nkeep", "#"],
    [
      "a setext heading with dashes",
      "old\nMigrations\n----------\nkeep",
      "----------",
    ],
    [
      "a setext heading with equals",
      "old\nMigrations\n==========\nkeep",
      "==========",
    ],
    ["a one-dash underline", "old\nMigrations\n-\nkeep", "-"],
  ];
  for (const [label, block, shown] of rows) {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, `${label}: ${r.err}`);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
      label,
    );
    assert.equal(f.read("conventions"), text, label);
  }
});

test("--replace allows a # line in a fence or comment, a thematic break below a blank line, and a list item over dashes", () => {
  for (const block of [
    "```sh\n# install\nnpm i\n```",
    "<!--\n# note\n-->",
    "old\n\n---",
    "old\n\n***\nold",
    "- a\n---",
    "old\n    # code",
    "old\n#hashtag",
  ]) {
    const f = fx();
    f.write("conventions", `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 0, `${block}: ${r.err}`);
    assert.equal(
      f.read("conventions"),
      "## A\nlead\nx\n\n## B\nlead\nvaluable\n",
    );
  }
});

test("an underline counts only below a top-level paragraph line", () => {
  for (const [label, block] of [
    ["an open list item", "- a\n---"],
    ["a numbered item", "1. a\n---"],
    ["a wrapped item line", "- a\n  b\n---"],
    ["equals below an item", "- a\n==="],
    ["a quote line", "> q\n---"],
    ["a quote line under equals", "> q\n==="],
    ["a table row", "| a | b |\n|---|---|\n| c | d |\n---"],
    ["a delimiter row", "| a | b |\n|---|---|\n---"],
    ["a table with no outer pipes", "a | b\n--|--\nc | d\n---"],
    ["an html block opener", "<div>\n---"],
    ["an indented code line", "old\n\n    code\n---"],
    ["an indented code line under equals", "old\n\n    code\n==="],
    ["an ATX heading", "### h\n---"],
    ["a blank line", "old\n\n---"],
    ["a blank line under equals", "old\n\n==="],
  ]) {
    const f = fx();
    f.write("conventions", `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 0, `${label}: ${r.err}`);
    assert.equal(
      f.read("conventions"),
      "## A\nlead\nx\n\n## B\nlead\nvaluable\n",
      label,
    );
  }
});

test("an underline below a top-level paragraph line is refused, wrapped or indented or after a list ended", () => {
  for (const [label, block, shown] of [
    ["text and dashes", "text\n---", "---"],
    ["text and equals", "text\n===", "==="],
    ["a two-line paragraph", "a\nb\n---", "---"],
    ["an indented continuation", "text\n    more\n---", "---"],
    ["text after a list ended", "- a\n\ntext\n---", "---"],
    ["text after a quote ended", "> q\n\ntext\n---", "---"],
    ["text then a tag", "text\n<b>\n---", "---"],
    ["text after a heading", "### h\ntext\n===", "==="],
    ["text after a fence", "```\nx\n```\ntext\n---", "---"],
    ["equals then dashes", "\n===\n---", "---"],
  ]) {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, `${label}: ${r.err}`);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
      label,
    );
    assert.equal(f.read("conventions"), text, label);
  }
});

test("content the --replace refusal names is refused, with the content wording and nothing written", () => {
  for (const [label, content, shown] of [
    ["a # heading", "# Types", "# Types"],
    ["a # heading below text", "text\n\n# Types", "# Types"],
    ["dashes below text", "text\n---", "---"],
    ["equals below text", "text\n===", "==="],
    ["dashes as the first line", "---", "---"],
    ["equals as the first line", "===", "==="],
    ["a fenced heading", "a\n```\n## B\n```", "## B"],
    ["a commented heading", "a\n<!--\n## C\n-->", "## C"],
  ]) {
    const f = fx();
    const r = f.run("conventions", { Naming: cap(content) });
    assert.equal(r.code, 1, `${label}: ${r.err}`);
    assert.equal(
      r.err,
      `content for "Naming" holds the line "${shown}", which could start a section, so nothing was written\n`,
      label,
    );
    assert.deepEqual(fs.readdirSync(f.repo), [], label);
  }
});

test("content the guard allows is written, and a later --replace of it exits 0", () => {
  for (const content of [
    "```sh\n# install\n```",
    "<!--\n# note\n-->",
    "text\n\n---",
    "- a\n---",
    "> q\n---",
    "old\n#hashtag",
  ]) {
    const f = fx();
    assert.equal(
      f.run("conventions", { Naming: cap(content) }).code,
      0,
      content,
    );
    const r = f.run("conventions", { Naming: cap("y") }, ["--replace"]);
    assert.equal(r.code, 0, `${content}: ${r.err}`);
    assert.match(f.read("conventions"), /## Naming\n[^\n]*\n\n?y\n/);
  }
});

test("every template has a blank line above each table, and each seeded doc fills with the lead-in kept", () => {
  let tables = 0;
  for (const doc of DOCS) {
    const lines = tpl(doc).split("\n");
    lines.forEach((line, i) => {
      if (/^\|/.test(line) && !/^\|/.test(lines[i - 1])) {
        tables++;
        assert.equal(lines[i - 1], "", `${doc}: line ${i + 1}`);
      }
    });
    const f = fx();
    assert.equal(f.run(doc).code, 0);
    const headings = scan(lines).headings.map((h) => h.text);
    const map = Object.fromEntries(headings.map((h) => [h, cap("mine")]));
    const r = f.run(doc, map);
    assert.equal(r.code, 0, `${doc}: ${r.err}`);
    for (const h of headings) {
      const section = sections(f.read(doc)).find((s) =>
        s.startsWith(`## ${h}\n`),
      );
      assert.equal(section.split("\n")[1], leadIn(doc, h), `${doc}: ${h}`);
      assert.ok(!section.includes("[TBD]"), `${doc}: ${h}`);
    }
  }
  assert.ok(tables >= 10, `${tables} tables`);
});

test("scan reads a thematic break as no list item, so a fence after it is a top-level fence", () => {
  for (const rule of [
    "* * *",
    "- - -",
    "_ _ _",
    "-  -  -",
    "***",
    " * * * ",
    "- - - -",
  ]) {
    const lines =
      `## Naming\nlead\n${rule}\n  \`\`\`\n## X\ncode\n  \`\`\`\n\n## B\nx\n`.split(
        "\n",
      );
    assert.deepEqual(
      scan(lines).headings.map((h) => h.text),
      ["Naming", "B"],
      rule,
    );
  }
  // A marker with text is still an item whose fence keeps its sections.
  const item = "## A\n- x\n  ```\n  ## X\n  ```\n## B\n".split("\n");
  assert.deepEqual(
    scan(item).headings.map((h) => h.text),
    ["A", "B"],
  );
});

test("scan ends an empty list item at a blank line, so a fence after it is a top-level fence", () => {
  for (const marker of ["-", "*", "1."]) {
    const lines =
      `## A\n${marker}\n\n  \`\`\`\n## X\n  \`\`\`\n## B\nx\n`.split("\n");
    assert.deepEqual(
      scan(lines).headings.map((h) => h.text),
      ["A", "B"],
      marker,
    );
  }
  // With no blank line the item still holds the fence.
  const held = "## A\n-\n  ```\n  ## X\n  ```\n## B\n".split("\n");
  assert.deepEqual(
    scan(held).headings.map((h) => h.text),
    ["A", "B"],
  );
});

test("a heading row with two spaces prints both spaces in the differs and unmatched lines", () => {
  const f = fx();
  f.write("conventions", "## A  B\nlead\nvaluable\n");
  const differs = f.run("conventions", { "A  B": cap("x") });
  assert.equal(differs.code, 4);
  assert.equal(differs.err, "differs: A  B\n");
  const unmatched = f.run("conventions", { "A B": cap("x") });
  assert.equal(unmatched.code, 3);
  assert.equal(unmatched.err, "unmatched heading: A B\n");
  const both = f.run("conventions", { "A  B": cap("x"), "C  D": cap("y") });
  assert.equal(both.code, 3);
  assert.equal(both.err, "unmatched heading: C  D\n");
  const left = f.run("conventions", { "A  B": { state: "tbd" } });
  assert.equal(left.code, 0, left.err);
  assert.equal(
    left.out,
    "unchanged .project/conventions.md\nleft [TBD]: A  B\n",
  );
});

// Every [TBD line of the six old templates that sits in a block. The design-system "- **Empty:** [TBD]" lines are unfilled only under their own heading and are covered by the seeded-doc test.
const OLD_TEMPLATE_LINES = [
  "| [TBD] (e.g. `ConnectionStrings:DefaultConnection`) | [TBD] (e.g. gitignored `appsettings.Development.json`) | [TBD] (e.g. SQL Server connection string) | [TBD] (e.g. local, prod) | [TBD] (e.g. yes) |",
  "| [TBD] (e.g. `Jwt:Key` · `Jwt:Issuer` · `Jwt:Audience`) | [TBD] (e.g. App Service config / gitignored dev config) | [TBD] (e.g. symmetric key (secret) · issuer URL · audience id) | [TBD] (e.g. all) | [TBD] (e.g. yes) |",
  "| [TBD] (e.g. `Stripe:SecretKey`) | [TBD] (e.g. secrets manager) | [TBD] (e.g. bearer token) | [TBD] (e.g. prod) | [TBD] (e.g. yes) |",
  "| [TBD] (e.g. `SendGrid:FromEmail`) | [TBD] (e.g. appsettings) | [TBD] (e.g. email address) | [TBD] (e.g. all) | [TBD] (e.g. yes) |",
  "| [TBD] (e.g. `Cors:AllowedOrigins`) | [TBD] (e.g. appsettings per env) | [TBD] (e.g. list of origin URLs (`https://www.example.com`, …)) | [TBD] (e.g. all) | [TBD] (e.g. yes) |",
  "| [TBD] (e.g. `apiUrl`) | [TBD] (e.g. Cloudflare Pages env var) | [TBD] (e.g. https URL) | [TBD] (e.g. per env) | [TBD] (e.g. yes) |",
  "| [TBD] (e.g. `publishDir`) | [TBD] (e.g. CI config) | [TBD] (e.g. path (`./dist`)) | [TBD] (e.g. all) | [TBD] (e.g. no) |",
  '> [TBD], e.g. "PascalCase types; `*ViewModel` suffix; tests mirror the unit name + `Tests`; branches `issue/<n>-<slug>`."',
  '> [TBD], e.g. "One feature = a folder under `Features/` with View, ViewModel, and Tests colocated."',
  "> [TBD]",
  "| [TBD] (e.g. a new list page) | [TBD] (e.g. path (anchor) or path:line) | [TBD] |",
  "| [TBD] (e.g. a service call) | [TBD] (e.g. path (anchor) or path:line) | [TBD] |",
  '> [TBD], e.g. "SemVer; version in `pyproject.toml`; minor bump per feature milestone."',
  '> [TBD], e.g. "Layered MVVM client; optimize for testability and offline-first reliability over raw throughput."',
  '> [TBD], e.g. "View → ViewModel → Service → Repository. Views never touch Repositories. No layer reaches around its neighbor."',
  '> [TBD], e.g. "1) correctness, 2) maintainability, 3) performance. Non-goal: premature generalization (inline before abstracting)."',
  '> [TBD], e.g. "Schema/migration changes; public API or contract changes; auth & payment paths; adding an external dependency."',
  '> [TBD], e.g. "Unit-test all logic; one E2E per user-visible flow; a bug fix starts with a failing test."',
  '> [TBD], e.g. "Brand primary for primary actions only; never for body text. Spacing on a 4px rhythm."',
  "| [TBD] | [TBD path] | [TBD] |",
  '> [TBD], e.g. "WCAG 2.2 AA; visible focus on all interactive elements; min 44px touch targets."',
  '> [TBD], e.g. "prod + staging on managed hosting; an ephemeral CI test env; local via docker-compose."',
  '> [TBD], e.g. "Postgres; separate prod/staging/test databases; tests use a per-worker DB (parallel_tests `TEST_ENV_NUMBER` suffix)."',
  '> [TBD], e.g. "Cloudflare Workers + Pages (prod); Vercel preview deploy per PR."',
  '> [TBD], e.g. ".NET 10 MAUI + Community Toolkit; iOS 26.5 / Android API 36."',
  "| [TBD] (e.g. dates) | [TBD] | [TBD] |",
  "| [TBD] (e.g. HTTP) | [TBD] | [TBD] |",
  "| [TBD] (e.g. DI) | [TBD] | [TBD] |",
  '> [TBD], where proposals go (e.g. "open an issue labeled `needs decision`").',
];

test("every [TBD line of the six old templates is a placeholder wherever it stands", () => {
  for (const line of OLD_TEMPLATE_LINES) {
    const f = fx();
    f.write("conventions", `## A\nlead\n${line}\n`);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, 0, `${line}: ${r.err}`);
    assert.equal(f.read("conventions"), "## A\nlead\nx\n");
  }
});

test("a --repo or --map value that is empty, and a --repo value that starts with --, is a usage error", () => {
  const f = fx();
  const map = f.map({});
  const bad = [
    ["conventions", "--repo", ""],
    ["conventions", "--repo", "--replace"],
    ["conventions", "--repo", "--map", map],
    ["conventions", "--map", "", "--repo", f.repo],
  ];
  // The cwd is the repo folder, so an accepted empty --repo would seed a doc there and not in the working tree of the run.
  for (const args of bad) {
    const r = run(args, f.repo);
    assert.equal(r.code, 1, `${args.join(" ")}: ${r.err}`);
    assert.match(r.err, /needs a value/);
  }
  assert.deepEqual(fs.readdirSync(f.repo), []);
});

test(
  "every stderr line is one line when the repo folder, a heading or a plugin path holds a newline",
  {
    skip:
      process.platform === "win32" &&
      "a Windows folder name cannot hold a newline",
  },
  () => {
    const parent = temp("pd-nl-");
    const folder = path.join(parent, "has\nnewline");
    fs.mkdirSync(folder);
    const f = fx();
    const cases = [
      [["conventions", "--repo", path.join(parent, "no\nsuch")], 1],
      [
        [
          "conventions",
          "--repo",
          folder,
          "--map",
          f.map({ "No\nsuch": cap("x") }),
        ],
        3,
      ],
      [["conventions", "--repo", folder, "--map", f.map({ "A\nB": null })], 1],
      [
        [
          "conventions",
          "--repo",
          folder,
          "--map",
          f.map('{"A\\nB": {"state": "maybe"}}'),
        ],
        1,
      ],
    ];
    for (const [args, code] of cases) {
      for (const result of [runSpawned(args), run(args)]) {
        assert.equal(result.code, code, result.err);
        assert.equal(result.err.trimEnd().split("\n").length, 1, result.err);
        assert.equal(result.out, "");
      }
    }
    fs.writeFileSync(path.join(folder, ".project"), "a file");
    for (const result of [
      runSpawned(["conventions", "--repo", folder]),
      run(["conventions", "--repo", folder]),
    ]) {
      assert.equal(result.code, 2, result.err);
      assert.equal(result.err.trimEnd().split("\n").length, 1, result.err);
    }

    const plugin = path.join(temp("pd-plugin-"), "has\nnewline");
    const copy = copyPlugin(plugin, "write-project-docs.js", {
      "standing-docs.json": "[]",
    });
    const spawned = spawnSync(process.execPath, [copy, "conventions"], {
      cwd: temp("pd-repo-"),
      encoding: "utf8",
    });
    assert.equal(spawned.status, 1, spawned.stderr);
    assert.equal(
      spawned.stderr.trimEnd().split("\n").length,
      1,
      spawned.stderr,
    );
  },
);

const TABLE = "| a | b |\n|---|---|\n| 1 | 2 |";

for (const [label, block, shown] of [
  ["a one-line comment", "<!-- note -->\nTitle\n===", "==="],
  ["a comment ended by its marker", "<!--\nnote\n-->\nTitle\n---", "---"],
  ["a processing instruction", "<?x?>\nTitle\n---", "---"],
  ["a pre closed on its line", "<pre>a</pre>\nTitle\n===", "==="],
  ["a declaration", "<!X y>\nTitle\n---", "---"],
  ["a CDATA section", "<![CDATA[x]]>\nTitle\n===", "==="],
  ["a table then a heading", `${TABLE}\n### Sub\nTitle\n===`, "==="],
  ["a table then a fence", `${TABLE}\n\`\`\`\nx\n\`\`\`\nTitle\n===`, "==="],
  ["a table then a thematic break", `${TABLE}\n***\nTitle\n===`, "==="],
  ["a table then a comment", `${TABLE}\n<!-- c -->\nTitle\n---`, "---"],
  ["a table then a quote heading", `${TABLE}\n> # q\nTitle\n===`, "==="],
  ["a table then an item heading", `${TABLE}\n- # q\nTitle\n---`, "---"],
  ["a heading in a quote", "> # H\nTitle\n===", "==="],
  ["a heading in an item", "- # H\nTitle\n---", "---"],
  ["an empty item", "old\n\n-\nTitle\n===", "==="],
  ["a thematic break in a quote", "> ---\nTitle\n===", "==="],
  ["a fence in a quote", "> ```\nTitle\n===", "==="],
  ["a delimiter row in a quote", "> | a |\n> |---|\nTitle\n===", "==="],
  ["a lone tag in an item", "- <span>\nTitle\n===", "==="],
  ["a thematic break indented four columns", "text\n    ***\n===", "==="],
]) {
  test(`--replace refuses an underline below ${label}`, () => {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, r.err);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
    );
    assert.equal(f.read("conventions"), text);
  });
}

for (const [label, block, shown] of [
  [
    "a table in a quote",
    "> | a | b |\n> |---|---|\n> | 1 | 2 |\nTitle\n---\nx",
    "---",
  ],
  [
    "a table in an item",
    "- | a | b |\n  |---|---|\n  | 1 | 2 |\nTitle\n---\nx",
    "---",
  ],
  [
    "a table in a second item paragraph",
    "- a\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\nTitle\n---\nx",
    "---",
  ],
  ["an item heading", "- a\n  ===\nTitle\n---\nx", "==="],
  ["a quote heading", "> Title\n> ===\nMore\n---\nx", "---"],
  ["a tag with a space and a comma", "old\n\n<your name, here>\n---\nx", "---"],
  ["a tag with a bad attribute name", "old\n\n<b 1x=y>\n---\nx", "---"],
  [
    "a tag with an unquoted value holding a quote",
    'old\n\n<b a=x"y>\n---\nx',
    "---",
  ],
  [
    "a list item line inside an html block",
    "<div>\n- a\n\n  Title\n  ---\nx",
    "---",
  ],
]) {
  test(`--replace refuses an underline below ${label}`, () => {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, r.err);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
    );
    assert.equal(f.read("conventions"), text);
  });
}

test("a list item line inside an html block does not change which line is the lead-in after a heading in it", () => {
  const f = fx();
  f.write("conventions", "<div>\n## A\n- a\nx\n\n## B\nlead\nvaluable\n");
  const r = f.run("conventions", { A: cap("y") }, ["--replace"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(
    f.read("conventions"),
    "<div>\n## A\ny\n\n## B\nlead\nvaluable\n",
  );
});

// J1: an underline is no heading only below a kind of line that can never be a top-level paragraph line.
const FENCE = "```";
for (const [label, block, shown] of [
  ["a numbered item after text", "Next:\n2. foo\n---\nbody", "---"],
  ["an empty bullet after text", "Next:\n*\n---\nbody", "---"],
  [
    "a fence that opened in an html block",
    `<div>\n${FENCE}\n</div>\n\nTitle\n===\nmore\n\n<div>\n${FENCE}\n</div>`,
    "===",
  ],
  ["a comment that opened mid-line", "Next <!-- a\nb --> x\n---\nbody", "---"],
  ["an item with indented code", "-     code\nTitle\n---\nbody", "---"],
  ["a quote with indented code", ">     code\nTitle\n---\nbody", "---"],
  ["a lazy item line", "- a\nb\n---", "---"],
  ["a lazy item line under equals", "- a\nb\n===", "==="],
  ["a lazy quote line", "> q\nlazy\n---", "---"],
  ["the second paragraph of an item", "- a\n\n  b\n---", "---"],
  ["an indented underline under an item", "- a\n  b\n  ---", "---"],
  ["an html block line", "<div>\nx\n---", "---"],
  ["a tag alone", "old\n\n<b>\n---\nx", "---"],
  ["a tag with a quoted attribute", 'old\n\n<span class="a">\n---\nx', "---"],
  ["a self-closing tag", "old\n\n<br />\n---\nx", "---"],
  ["a tag with an unquoted value", "old\n\n<a href=x data-y>\n---\nx", "---"],
  ["a type 6 block after a table", `${TABLE}\n<div>\nTitle\n===`, "==="],
]) {
  test(`J1: --replace refuses an underline below ${label}`, () => {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, r.err);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
    );
    assert.equal(f.read("conventions"), text);
  });
}

for (const [label, block] of [
  ["a blank line", "old\n\n---\nx"],
  ["a one-line item", "- a\n---\nx"],
  ["a wrapped item", "- a\n  b\n---\nx"],
  ["a numbered list", "1. a\n2. b\n---\nx"],
  ["a quote", "> q\n---\nx"],
  ["a table", `${TABLE}\n---\nx`],
  ["a closing details tag", "</details>\n---\nx"],
  ["a one-line comment", "<!-- end -->\n---\nx"],
  ["a fence closer", `${FENCE}\ncode\n${FENCE}\n---\nx`],
  ["an ATX heading", "### h\n---\nx"],
  ["indented code", "old\n\n    code\n---\nx"],
  ["a thematic break", "***\n---\nx"],
  ["a closed multi-line comment", "<!--\nnote\n-->\n---\nx"],
]) {
  test(`J1: --replace allows an underline below ${label}`, () => {
    const f = fx();
    f.write("conventions", `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 0, r.err);
  });
}

// J1 corrections.
const NBSP = String.fromCharCode(160);
for (const [label, block, shown] of [
  [
    "a thematic break of stars taken for an item",
    "* * *\n  Title\n---\nx",
    "---",
  ],
  [
    "a thematic break of dashes taken for an item",
    "- - -\n  Title\n---\nx",
    "---",
  ],
  [
    "a line below an item hidden by a fence",
    `${FENCE}\n- a\n  ${FENCE}\n  Title\n---\nx`,
    "---",
  ],
  [
    "a line below an item hidden by a comment",
    "<!--\n- a\n  -->\n  Title\n---\nx",
    "---",
  ],
  [
    "a fence that opened in a pre block",
    `<pre>\n\n${FENCE}\n</pre>\n\nTitle\n===\nmore\n\n<pre>\n${FENCE}\n</pre>`,
    "===",
  ],
  [
    "a comment that opened in a script block",
    "<script>\n\n<!--\n</script>\n\nTitle\n===\nmore",
    "===",
  ],
  [
    "a table row indented as code",
    "a | b\n--|--\n    code\nTitle\n---\nx",
    "---",
  ],
  [
    "a delimiter row indented as code",
    "a | b\n    --|--\nTitle\n---\nx",
    "---",
  ],
  [
    "a thematic break followed by a no-break space",
    `---${NBSP}\n---\nx`,
    "---",
  ],
]) {
  test(`J1: --replace refuses an underline below ${label}`, () => {
    const text = `## A\nlead\n${block}\n\n## B\nlead\nvaluable\n`;
    const f = fx();
    f.write("conventions", text);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    assert.equal(r.code, 1, r.err);
    assert.equal(
      r.err,
      `the block of "A" holds the line "${shown}", which could start a section, so nothing was written\n`,
    );
    assert.equal(f.read("conventions"), text);
  });
}

for (const [label, content] of [
  [
    "a line of text and an inline tag",
    `<b>Note</b> run:\n${FENCE}sh\n# install\n${FENCE}`,
  ],
  ["an autolink", `<https://x.y>\n${FENCE}sh\n# install\n${FENCE}`],
  ["an email autolink", `<a@b.c>\n${FENCE}sh\n# install\n${FENCE}`],
]) {
  test(`J1: content with a fence below ${label} is written and replaced as a block`, () => {
    const f = fx();
    assert.equal(f.run("conventions", { Naming: cap(content) }).code, 0);
    const r = f.run("conventions", { Naming: cap("y") }, ["--replace"]);
    assert.equal(r.code, 0, r.err);
    assert.match(f.read("conventions"), /## Naming\n[^\n]*\n\n?y\n/);
  });
}

for (const tag of ["<div>", "<shared>"]) {
  test(`J1: content with a fence below a lone ${tag} stays refused`, () => {
    const f = fx();
    const r = f.run("conventions", {
      Naming: cap(`${tag}\n${FENCE}sh\n# install\n${FENCE}`),
    });
    assert.equal(r.code, 1, r.err);
    assert.equal(
      r.err,
      `content for "Naming" holds the line "# install", which could start a section, so nothing was written\n`,
    );
  });
}

test("J1: a long chain of numbered items is judged at once and refused", () => {
  const body = `Next:\n${"2. b\n   x\n   2. a\n      y\n".repeat(200)}---`;
  const f = fx();
  f.write("conventions", `## A\nlead\n${body}\n\n## B\nlead\nvaluable\n`);
  const t = Date.now();
  const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
  assert.equal(r.code, 1, r.err);
});

// Documents of lines from a small alphabet. The oracle names only the certain case: a text line at column 0 directly below a blank line, a heading or the start, outside an html block, with `---` or `===` below it. A block holding one is refused on --replace; nothing is asserted about any other document.
test("a certain underlined paragraph line is refused on --replace, over 2400 seeded documents", () => {
  const rand = seededRandom(20261202);
  const int = (n) => Math.floor(rand() * n);
  const pick = (list) => list[int(list.length)];
  const f = fx();
  let certain = 0;
  let accepted = 0;
  for (let n = 0; n < 2400; n++) {
    const lines = [{ text: "", role: "blank" }];
    for (let p = 2 + int(7); p > 0; p--) {
      const piece = pick([
        () => [{ text: `word ${p}`, role: "text" }],
        () => [{ text: "- item", role: "other" }],
        () => [{ text: "  wrapped", role: "other" }],
        () => [{ text: "> q", role: "other" }],
        () => TABLE.split("\n").map((text) => ({ text, role: "other" })),
        () => [{ text: "<!-- c -->", role: "html" }],
        () => ["<!--", "note", "-->"].map((text) => ({ text, role: "html" })),
        () => [{ text: pick(["<div>", "<span>", "</p>"]), role: "html" }],
        () => ["```", "code", "```"].map((text) => ({ text, role: "other" })),
        () => [
          {
            text: pick(["2. foo", "1. a", "*", "-     code", ">     code"]),
            role: "other",
          },
        ],
        () =>
          ["Next <!-- a", "b --> x"].map((text) => ({ text, role: "other" })),
        () => [
          { text: "<div>", role: "html" },
          { text: "```", role: "other" },
          { text: "</div>", role: "other" },
          { text: "```", role: "other" },
        ],
        () => [{ text: "### h", role: "heading" }],
        () => [{ text: "", role: "blank" }],
        () => [{ text: pick(["---", "==="]), role: "underline" }],
        () => [
          { text: `word ${p}`, role: "text" },
          { text: pick(["---", "==="]), role: "underline" },
        ],
        () => [
          { text: "", role: "blank" },
          { text: `word ${p}`, role: "text" },
          { text: pick(["---", "==="]), role: "underline" },
        ],
      ]);
      lines.push(...piece());
    }
    let html = false;
    let hasCertain = false;
    lines.forEach((line, i) => {
      if (line.role === "blank") html = false;
      if (line.role === "html") html = true;
      line.html = html;
      const text = lines[i - 1];
      const above = lines[i - 2];
      if (
        line.role === "underline" &&
        text?.role === "text" &&
        !text.html &&
        (above === undefined ||
          above.role === "blank" ||
          above.role === "heading")
      )
        hasCertain = true;
    });
    const doc = `## A\nlead\n${lines.map((l) => l.text).join("\n")}\n\n## B\nlead\nvaluable\n`;
    f.write("conventions", doc);
    const r = f.run("conventions", { A: cap("x") }, ["--replace"]);
    if (hasCertain) {
      certain++;
      assert.equal(r.code, 1, `case ${n}: ${JSON.stringify(doc)}`);
      assert.match(r.err, /which could start a section/, `case ${n}`);
      assert.equal(f.read("conventions"), doc, `case ${n}`);
    } else if (r.code === 0) {
      accepted++;
    }
  }
  assert.ok(certain >= 200, `certain ${certain}`);
  assert.ok(accepted >= 200, `accepted ${accepted}`);
});

const PROPERTY_SEED = 20261201;
const PROPERTY_CASES = 250;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A doc of `## S<n>` sections, each holding pieces that hide, quote, indent or nest further `## H<n>` lines.
function randomDoc(rand) {
  const int = (n) => Math.floor(rand() * n);
  const pick = (list) => list[int(list.length)];
  const spaces = () => " ".repeat(int(6));
  let hash = 0;
  let own = 0;
  const heading = () => `## H${hash++}`;
  const fence = () => pick(["```", "~~~", "````", "~~~~", "`````"]);
  const pieces = [
    () => [
      `${spaces()}${fence()}${pick(["", "js", " x"])}`,
      heading(),
      "code",
      pick([`${spaces()}${fence()}`, "", "plain"]),
    ],
    () => [
      `${pick(["- ", "1. ", "* ", "- - ", "-  ", "10) "])}${pick(["```", "~~~"])}js`,
      `${spaces()}${heading()}`,
      `${spaces()}${pick(["```", "~~~", "x"])}`,
    ],
    () => [
      "- item",
      `${spaces()}${fence()}`,
      `${spaces()}<!--`,
      `${spaces()}${heading()}`,
      `${spaces()}${fence()}`,
    ],
    () => [
      pick(["<!-- note", "<!--", "text <!-- x", "<!-- a --> <!-- b"]),
      heading(),
      pick(["-->", "", "x -->", "<!-- again"]),
    ],
    () => [
      pick(["<!-->", "<!--->", "<!-- one -->", "see `<!--` and ``a`<!--` b``"]),
    ],
    () =>
      pick([
        ["a | b", "---|---", "1 | 2"],
        ["| a | b |", "|---|---|", "| 1 | 2 |"],
        ["| [TBD] | [TBD] |"],
        ["a | b", ":-|-:"],
      ]),
    () => ["> quote", `> ${heading()}`, "> [TBD]"],
    () => ["<details>", "old", "</details>"],
    () => [""],
    () =>
      pick([
        ["Title", "-----"],
        ["Title", "====="],
        ["- a", "---"],
      ]),
    () => [pick(["[TBD]", "> [TBD]", "- [TBD]", '[TBD], e.g. "x"', "note"])],
    () => [`${spaces()}${heading()}`],
    () => [`${spaces()}${pick(["##", "##\tx", "###"])}`],
    () => [`${spaces()}# P${own++}`],
    () => [`T${own++}`, pick(["-----", "=====", "-", "=", "  ---", "== =="])],
    () => ["", `${spaces()}# P${own++}`, `T${own++}`, pick(["---", "==="])],
  ];
  const lines = [];
  const add = (count) => {
    for (let i = 0; i < count; i++) lines.push(...pick(pieces)());
  };
  add(int(2));
  for (let s = 0, n = 1 + int(4); s < n; s++) {
    lines.push(`## S${s}`);
    add(1 + int(4));
  }
  let text = "";
  lines.forEach((line, i) => {
    const last = i === lines.length - 1;
    text +=
      line + (last ? pick(["\n", "", "\r\n"]) : pick(["\n", "\n", "\r\n"]));
  });
  return text;
}

test("a one-heading map changes no byte outside its block, and a refusal changes none", () => {
  const rand = seededRandom(PROPERTY_SEED);
  const f = fx();
  let rewritten = 0;
  let refused = 0;
  for (let n = 0; n < PROPERTY_CASES; n++) {
    const text = randomDoc(rand);
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    const scanned = scan(lines);
    const found = scanned.headings;
    if (found.length === 0) continue;
    const target = found[Math.floor(rand() * found.length)];
    const nextRaw = lines.findIndex(
      (line, i) => i > target.idx && line.startsWith("## "),
    );
    for (const extra of [[], ["--replace"]]) {
      const label = `case ${n} ${extra.join("")}: ${JSON.stringify(text)}`;
      f.write("conventions", text);
      const before = fs.readFileSync(f.doc("conventions"));
      const r = f.run("conventions", { [target.text]: cap("NEW") }, extra);
      const after = fs.readFileSync(f.doc("conventions"));
      if (r.code !== 0) {
        assert.ok(after.equals(before), label);
        refused++;
        continue;
      }
      const got = after.toString("utf8").replace(/\r\n/g, "\n");
      if (!after.equals(before)) rewritten++;
      assert.deepEqual(
        got.split("\n").filter((l) => l.startsWith("## ")),
        lines.filter((l) => l.startsWith("## ")),
        label,
      );
      // A # heading or a title underlined outside a fence and a comment starts a section of its own, so a rewrite that succeeded left it where it stood. A title under a table row, a quote or an item is a row or a lazy continuation of it, so only a title with a blank line or a heading above it counts.
      const gotLines = got.split("\n");
      lines.forEach((line, i) => {
        if (
          /^ {0,3}# P\d+$/.test(line) ||
          (/^T\d+$/.test(line) &&
            /^ {0,3}(?:=+|-+)\s*$/.test(lines[i + 1] ?? "") &&
            (i === 0 ||
              lines[i - 1].trim() === "" ||
              lines[i - 1].startsWith("## ")))
        ) {
          if (!scanned.marks[i].hidden)
            assert.ok(gotLines.includes(line), `${label}: lost ${line}`);
        }
      });
      const head = lines.slice(0, target.idx + 1).join("\n");
      assert.ok(got === head || got.startsWith(`${head}\n`), label);
      if (nextRaw >= 0) {
        const tail = lines.slice(nextRaw).join("\n");
        const gotTail = tail.endsWith("\n") ? got : got.replace(/\n$/, "");
        assert.ok(gotTail.endsWith(`\n${tail}`), label);
      }
    }
  }
  // Both outcomes must be reached often, or the property proves nothing.
  assert.ok(rewritten >= PROPERTY_CASES / 10, `rewritten ${rewritten}`);
  assert.ok(refused >= PROPERTY_CASES / 10, `refused ${refused}`);
});
