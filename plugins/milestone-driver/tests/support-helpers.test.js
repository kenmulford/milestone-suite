"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { rowsOf, readRows } = require("./rows.js");
const { readText, walk, listOf, graderDoc, runScaffold } = require("./evals-support.js");
const support = require("./hooks/support.js");

const tmp = tempPool();

test("rowsOf drops blank and # lines and reads CRLF, and readRows splits each row on tabs", () => {
  assert.deepEqual(rowsOf("# header\r\n\r\na\tb\r\n   \r\nc\\nd\te\n"), ["a\tb", "c\\nd\te"]);
  const dir = tmp("rows-");
  const file = path.join(dir, "x.cases.tsv");
  fs.writeFileSync(file, "# h\nname\tone\t\tlast\n");
  assert.deepEqual(readRows(file), [["name", "one", "", "last"]]);
});

test("readText folds CRLF, walk lists files sorted with forward slashes and no folder gives none, and listOf reads an array or a bracket list", () => {
  const dir = tmp("evals-support-");
  fs.mkdirSync(path.join(dir, "b", "c"), { recursive: true });
  fs.writeFileSync(path.join(dir, "b", "c", "z.txt"), "z\r\n");
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  assert.equal(readText(path.join(dir, "b", "c", "z.txt")), "z\n");
  assert.deepEqual(walk(dir), ["a.txt", "b/c/z.txt"]);
  assert.deepEqual(walk(path.join(dir, "none")), []);
  assert.deepEqual(listOf(["x", "y"]), ["x", "y"]);
  assert.deepEqual(listOf("[x, y,z]"), ["x", "y", "z"]);
});

test("graderDoc returns the parsed grader and fails naming the label when the frontmatter has errors", () => {
  const dir = tmp("grader-doc-");
  const good = path.join(dir, "good.md");
  fs.writeFileSync(good, "---\ntype: regex\npattern: a\n---\nbody\n");
  assert.equal(graderDoc(good).data.type, "regex");
  const bad = path.join(dir, "bad.md");
  fs.writeFileSync(bad, "no frontmatter\n");
  assert.throws(() => graderDoc(bad, "the label"), /the label/);
});

test("runScaffold runs the script in cwd with exactly the env it is given", { skip: process.platform === "win32" && "scaffold.sh is Bash" }, () => {
  const dir = tmp("run-scaffold-");
  const script = path.join(dir, "scaffold.sh");
  fs.writeFileSync(script, '#!/bin/bash\nprintf "%s|%s" "$PWD" "$ONLY" > out.txt\n', { mode: 0o755 });
  const cwd = fs.mkdtempSync(path.join(dir, "run-"));
  const out = runScaffold(script, { cwd, env: { PATH: process.env.PATH, ONLY: "yes" } });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(fs.readFileSync(path.join(cwd, "out.txt"), "utf8").split("|")[1], "yes");
});

test("hook support: writeProfile writes an object or a string as given, and envOf prepends node and drops an undefined key", () => {
  const dir = tmp("hook-support-");
  support.writeProfile(dir, { a: 1 });
  const file = path.join(dir, ".milestone-config", "driver.json");
  assert.equal(fs.readFileSync(file, "utf8"), '{"a":1}');
  support.writeProfile(dir, "not json");
  assert.equal(fs.readFileSync(file, "utf8"), "not json");
  support.writeProfile(dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), support.PROFILE);
  const env = support.envOf({ PATH: "/bin", KEEP: "1", DROP: "1" }, { DROP: undefined, ADD: "2" });
  assert.equal(env.PATH, `${path.dirname(process.execPath)}${path.delimiter}/bin`);
  assert.deepEqual([env.KEEP, env.DROP, env.ADD], ["1", undefined, "2"]);
});

test("hook support: hookCommand fills the plugin root of the first or the matcher's entry, and copyPlugin leaves read-config.js out on request", () => {
  const first = support.hookCommand("SessionStart", undefined, "/root");
  assert.equal(first.command, "node");
  assert.equal(first.args[0], "/root/hooks/guard.js");
  const edit = support.hookCommand("PreToolUse", "Write|Edit|NotebookEdit");
  assert.equal(edit.args[0], `${support.PLUGIN}/hooks/guard.js`);
  assert.equal(edit.group.matcher, "Write|Edit|NotebookEdit");
  const dir = tmp("copy-plugin-");
  support.copyPlugin(dir, { readConfig: false });
  assert.ok(fs.existsSync(path.join(dir, "hooks", "guard.js")));
  assert.equal(fs.existsSync(path.join(dir, "scripts")), false);
  support.copyReadConfig(dir);
  assert.ok(fs.existsSync(path.join(dir, "scripts", "read-config.js")));
});
