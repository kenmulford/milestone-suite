"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");
// rows.js readRows is named readTable here, because this file has its own readRows of a plugin table.
const { rowsOf, readRows: readTable } = require("./rows.js");

const PLUGIN = path.resolve(__dirname, "..");

const TABLES = {
  "protected-branch.cases.tsv": 81,
  "parse-md-epic-order.cases.tsv": 20,
  "force-subagent.cases.tsv": 5,
};
const PROTECTED_KINDS = { mcp: 17, push: 22, gh: 42 };
const PROCESS_CHECK = [
  "_expected/auditor.txt",
  "auditor/.milestone-config/driver.json",
  "auditor/.project/build-process.md",
  "auditor/CLAUDE.md",
];

const tmp = tempPool();

// A row with a `tool` value is an mcp row, one without a tool and gated `no-push` is a push row, and one without a tool and gated `no-pr-to-protected` is a gh row.
function kindOf(row) {
  const [, gate, tool] = row.split("\t");
  if (tool !== "") return "mcp";
  if (gate === "no-push") return "push";
  if (gate === "no-pr-to-protected") return "gh";
  return "other";
}

function readRows(root, table) {
  const file = path.join(root, "tests", "data", table);
  return rowsOf(fs.readFileSync(file, "utf8"));
}

function processCheckFiles(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    )
    .sort();
}

// Every problem names the file it found wrong.
function checkCarried(root) {
  const problems = [];
  for (const [table, want] of Object.entries(TABLES)) {
    let rows;
    try {
      rows = readRows(root, table);
    } catch (err) {
      problems.push(`${table}: cannot be read (${err.code})`);
      continue;
    }
    if (rows.length !== want) {
      problems.push(`${table}: expected ${want} rows, found ${rows.length}`);
    }
    if (table !== "protected-branch.cases.tsv") continue;
    const found = { mcp: 0, push: 0, gh: 0, other: 0 };
    for (const row of rows) found[kindOf(row)] += 1;
    for (const [kind, count] of Object.entries(PROTECTED_KINDS)) {
      if (found[kind] !== count) {
        problems.push(
          `${table}: expected ${count} ${kind} rows, found ${found[kind]}`,
        );
      }
    }
    if (found.other !== 0) {
      problems.push(`${table}: ${found.other} rows are of no kind`);
    }
  }
  const dir = path.join(root, "tests", "fixtures", "process-check");
  for (const rel of PROCESS_CHECK) {
    if (!fs.existsSync(path.join(dir, rel))) {
      problems.push(`process-check/${rel}: missing`);
    }
  }
  const present = fs.existsSync(dir) ? processCheckFiles(dir) : [];
  if (present.length !== PROCESS_CHECK.length) {
    problems.push(
      `process-check/: expected ${PROCESS_CHECK.length} files, found ${present.length}`,
    );
  }
  return problems;
}

// The copy sits in a scratch folder so the carried files are never edited.
function scratchRoot() {
  const root = tmp("driver-carried-");
  fs.cpSync(path.join(PLUGIN, "tests", "data"), path.join(root, "tests", "data"), {
    recursive: true,
  });
  fs.cpSync(
    path.join(PLUGIN, "tests", "fixtures"),
    path.join(root, "tests", "fixtures"),
    { recursive: true },
  );
  return root;
}

function editTable(root, table, edit) {
  const file = path.join(root, "tests", "data", table);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  fs.writeFileSync(file, edit(lines).join("\n"));
}

const firstRow = (lines) => lines.findIndex((l) => l !== "" && l[0] !== "#");

test("each carried table holds its count of rows", () => {
  for (const [table, want] of Object.entries(TABLES)) {
    assert.equal(readRows(PLUGIN, table).length, want, table);
  }
});

test("protected-branch.cases.tsv holds 17 mcp, 22 push and 42 gh rows", () => {
  const found = { mcp: 0, push: 0, gh: 0, other: 0 };
  for (const row of readRows(PLUGIN, "protected-branch.cases.tsv")) {
    found[kindOf(row)] += 1;
  }
  assert.deepEqual(found, { mcp: 17, push: 22, gh: 42, other: 0 });
});

test("process-check holds the 4 carried files at their relative paths", () => {
  const dir = path.join(PLUGIN, "tests", "fixtures", "process-check");
  assert.deepEqual(processCheckFiles(dir), [...PROCESS_CHECK].sort());
});

test("force-subagent.cases.tsv rows carry name, path, agent_id, sourceGlobs and want", () => {
  const rows = readRows(PLUGIN, "force-subagent.cases.tsv").map((row) =>
    row.split("\t"),
  );
  assert.deepEqual(
    rows.map((r) => r[0]),
    [
      "deny-doublestar",
      "allow-unmatched",
      "allow-docs",
      "allow-subagent-context",
      "globstar-root",
    ],
  );
  for (const r of rows) {
    assert.equal(r.length, 5, r[0]);
    assert.ok(Array.isArray(JSON.parse(r[3])), `${r[0]} sourceGlobs`);
    assert.ok(["deny", "allow"].includes(r[4]), `${r[0]} want`);
  }
  assert.deepEqual(
    rows.map((r) => [r[0], r[2], r[4]]),
    [
      ["deny-doublestar", "", "deny"],
      ["allow-unmatched", "", "allow"],
      ["allow-docs", "", "allow"],
      ["allow-subagent-context", "agent-571", "allow"],
      ["globstar-root", "", "deny"],
    ],
  );
});

test("the carried files pass the check", () => {
  assert.deepEqual(checkCarried(PLUGIN), []);
});

test("removing one row from a carried table fails and names the table", () => {
  for (const [table, want] of Object.entries(TABLES)) {
    const root = scratchRoot();
    editTable(root, table, (lines) => {
      lines.splice(firstRow(lines), 1);
      return lines;
    });
    const problems = checkCarried(root);
    assert.ok(
      problems.includes(`${table}: expected ${want} rows, found ${want - 1}`),
      problems.join("\n"),
    );
  }
});

test("removing one file of process-check fails and names the file", () => {
  for (const rel of PROCESS_CHECK) {
    const root = scratchRoot();
    fs.rmSync(path.join(root, "tests", "fixtures", "process-check", rel));
    const problems = checkCarried(root);
    assert.ok(problems.includes(`process-check/${rel}: missing`), rel);
    assert.ok(
      problems.includes("process-check/: expected 4 files, found 3"),
      rel,
    );
  }
});

test("a table holding only its # header lines counts 0 rows and fails", () => {
  for (const table of Object.keys(TABLES)) {
    const root = scratchRoot();
    editTable(root, table, (lines) =>
      lines.filter((l) => l === "" || l[0] === "#"),
    );
    assert.equal(readRows(root, table).length, 0, table);
    assert.ok(
      checkCarried(root).some((p) => p.startsWith(`${table}: expected`)),
      table,
    );
  }
});

test("a missing table fails and names the table", () => {
  const root = scratchRoot();
  fs.rmSync(path.join(root, "tests", "data", "parse-md-epic-order.cases.tsv"));
  assert.deepEqual(checkCarried(root), [
    "parse-md-epic-order.cases.tsv: cannot be read (ENOENT)",
  ]);
});

test("a protected-branch row that changes kind fails the kind count", () => {
  const root = scratchRoot();
  editTable(root, "protected-branch.cases.tsv", (lines) => {
    const at = lines.findIndex((l) => kindOf(l) === "mcp" && l[0] !== "#");
    const cells = lines[at].split("\t");
    cells[2] = "";
    lines[at] = cells.join("\t");
    return lines;
  });
  const problems = checkCarried(root);
  assert.ok(
    problems.includes(
      "protected-branch.cases.tsv: expected 17 mcp rows, found 16",
    ),
    problems.join("\n"),
  );
  assert.ok(
    problems.some((p) => /^protected-branch\.cases\.tsv: expected \d+ (push|gh) rows/.test(p)),
    problems.join("\n"),
  );
});

test("# lines and blank lines are not rows, and a row holding the two characters \\n is one row", () => {
  const text = [
    "# name\tbody",
    "",
    "   ",
    "one\ta\\nb",
    "# a comment",
    "two\tc\\n\\nd",
    "",
  ].join("\n");
  assert.deepEqual(rowsOf(text), ["one\ta\\nb", "two\tc\\n\\nd"]);
  assert.deepEqual(rowsOf("# only\n# headers\n"), []);
  assert.deepEqual(rowsOf("one\ta\r\ntwo\tb\r\n"), ["one\ta", "two\tb"]);
});

test("rowsOf drops blank and # lines and reads CRLF, and readRows splits each row on tabs", () => {
  assert.deepEqual(rowsOf("# header\r\n\r\na\tb\r\n   \r\nc\\nd\te\n"), ["a\tb", "c\\nd\te"]);
  const dir = tmp("rows-");
  const file = path.join(dir, "x.cases.tsv");
  fs.writeFileSync(file, "# h\nname\tone\t\tlast\n");
  assert.deepEqual(readTable(file), [["name", "one", "", "last"]]);
});
