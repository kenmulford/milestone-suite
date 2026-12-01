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
const TEMPLATES = path.join(__dirname, "..", "skills", "apply", "templates");
const CONTRACT = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "contracts", "standing-docs.json"),
    "utf8",
  ),
);
const DOCS = Object.keys(CONTRACT).map((d) => d.replace(/\.md$/, ""));

const temp = tempPool();

const lined = (lines) => lines.map((line) => `${line}\n`).join("");

// The tests call the exported run in process; the spawned test below proves the exit code of each outcome through the script's main.
function run(args, cwd) {
  const r = require(SCRIPT).run(args, cwd || process.cwd());
  return { code: r.code, out: lined(r.stdout), err: lined(r.stderr) };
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

const tpl = (doc) => fs.readFileSync(path.join(TEMPLATES, `${doc}.md`), "utf8");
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
    JSON.parse(fs.readFileSync(path.join(TEMPLATES, "tokens.json"), "utf8")),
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

test("a table with only a header and a separator counts as unfilled", () => {
  const f = fx();
  f.write(
    "conventions",
    "## A\nlead\n| h1 | h2 |\n| :-- | --: |\n\n## B\nlead\n> [TBD]\n",
  );
  assert.equal(f.run("conventions", { A: cap("x") }).code, 0);
  assert.equal(f.read("conventions"), "## A\nlead\nx\n\n## B\nlead\n> [TBD]\n");

  // A header-looking line above a separator that has another column count is prose.
  f.write("conventions", "## A\nlead\nsome prose |\n|---|---|\n");
  assert.equal(f.run("conventions", { A: cap("x") }).code, 4);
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

test("content with a fenced or commented heading line is accepted", () => {
  const f = fx();
  const r = f.run("conventions", {
    Naming: cap("a\n```\n## B\n```\n<!-- ## C -->"),
  });
  assert.equal(r.code, 0, r.err);
  assert.equal(
    f.run("conventions", { Naming: cap("a\n```\n## B\n```\n<!-- ## C -->") })
      .code,
    0,
  );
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

test("a first line that opens and closes a comment stays a possible lead-in", () => {
  const f = fx();
  f.write("conventions", `## A\n<!-- note -->\nanswer\n${TAIL}`);
  assert.equal(f.run("conventions", { A: cap("x") }).code, 4);
  assert.equal(f.run("conventions", { A: cap("x") }, ["--replace"]).code, 0);
  assert.equal(f.read("conventions"), `## A\n<!-- note -->\nx\n${TAIL}`);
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

// A placeholder line is a template line, a line starting [TBD after its list or quote mark, or a table row of [TBD cells.
const FILLED = [
  "| dates | dayjs | [TBD] |",
  "- **Empty:** show X, rest [TBD]",
  "> a quote with text",
  "- **Empty:** [TBD]",
  "| [TBD] | real |",
];
const UNFILLED = [
  '> [TBD], e.g. "x"',
  "| [TBD] (e.g. a) | [TBD] (e.g. b) | [TBD] |",
  "| [TBD] | [TBD path] | [TBD] |",
  "- [TBD] pick one",
  "1. [TBD]",
  "> - [TBD]",
  "| [TBD] |  | [TBD] |",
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

test("a table row with no leading pipe is judged by its cells, and a [TBD] holding a pipe inside its brackets is one placeholder", () => {
  for (const [line, code] of [
    ["[TBD] | dayjs", 4],
    ["dayjs | [TBD]", 4],
    ["[TBD] | [TBD]", 0],
    ["[TBD: yarn | npm]", 0],
    ["[TBD: yarn | npm] | [TBD]", 0],
    ["[TBD: yarn | npm] | real", 4],
  ]) {
    const f = fx();
    f.write("conventions", `## A\nlead\n${line}\n`);
    const r = f.run("conventions", { A: cap("x") });
    assert.equal(r.code, code, `${line}: ${r.err}`);
    if (code === 4) {
      assert.equal(f.read("conventions"), `## A\nlead\n${line}\n`);
    } else {
      assert.equal(f.read("conventions"), "## A\nlead\nx\n");
    }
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
