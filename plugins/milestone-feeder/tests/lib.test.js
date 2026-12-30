"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool, withTmp } = require("../../../tests/helpers/temp.js");

const SCRIPTS = path.join(__dirname, "..", "scripts");
const temp = tempPool();
const BOM = String.fromCharCode(0xfeff);
const FENCE = "    ```";

// ---- scripts/lib/text.js

test("text.js: stripBom and lf, and normBody drops trailing newlines where foldBody keeps them", () => {
  const { stripBom, lf, foldBody, normBody, foldPath, oneLine, isObject } = require(path.join(SCRIPTS, "lib", "text.js"));
  assert.equal(stripBom(`${BOM}a`), "a");
  assert.equal(stripBom("a"), "a");
  assert.equal(lf("a\r\nb\rc\n"), "a\nb\rc\n");
  assert.equal(foldBody(`${BOM}a\r\nb\r\n\r\n`), "a\nb\n\n");
  assert.equal(normBody(`${BOM}a\r\nb\r\n\r\n`), "a\nb");
  assert.equal(foldPath("a\\b\\c"), "a/b/c");
  assert.equal(oneLine("  a\u0000b c  "), "a b c");
  assert.equal(isObject({}), true);
  assert.equal(isObject([]), false);
  assert.equal(isObject(null), false);
});

test("text.js: writeAtomic writes the file, leaves no temporary file, and throws a plain Error on failure", () => {
  const { writeAtomic, readText, readJson } = require(path.join(SCRIPTS, "lib", "text.js"));
  const dir = temp("lib-atomic-");
  const target = path.join(dir, "out.json");
  writeAtomic(target, `${BOM}{"a":1}\n`);
  assert.equal(readText(target), `${BOM}{"a":1}\n`);
  assert.deepEqual(readJson(target), { a: 1 });
  assert.deepEqual(fs.readdirSync(dir), ["out.json"]);

  const missing = path.join(dir, "no-such-folder", "out.json");
  assert.throws(
    () => writeAtomic(missing, "x"),
    (err) => err.constructor === Error && err.message === `cannot write ${missing.replaceAll("\\", "/")}`,
  );
});

test("text.js: contract reads a file of the plugin's contracts folder once and hands back the same object, and the checker and deploy-core use it", () => {
  const { contract } = require(path.join(SCRIPTS, "lib", "text.js"));
  assert.equal(typeof contract, "function");
  const body = contract("issue-body.json");
  assert.deepEqual(body, JSON.parse(fs.readFileSync(path.join(__dirname, "..", "contracts", "issue-body.json"), "utf8")));
  assert.equal(contract("issue-body.json"), body);
  const takes = /\{[^}]*\bcontract\b[^}]*\} = require\("\.\/(lib\/)?text\.js"\)/;
  for (const file of ["check-issue-body.js", path.join("lib", "deploy-core.js")]) {
    const source = fs.readFileSync(path.join(SCRIPTS, file), "utf8");
    assert.ok(takes.test(source), `${file} takes contract from text.js`);
    assert.ok(!/new Map\(\)|labelCache/.test(source.split("\n").filter((l) => /^(const contracts\b|let labelCache)/.test(l)).join("\n")), `${file} keeps no cache of contracts of its own`);
  }
});

test("text.js: a stale <file>.<pid>.tmp from a killed run does not block the write, and a failed write unlinks only its own temporary file", () => {
  const { writeAtomic } = require(path.join(SCRIPTS, "lib", "text.js"));
  const dir = temp("lib-atomic-held-");
  const target = path.join(dir, "out.txt");
  const stale = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(stale, "left by a killed run with the same pid");
  writeAtomic(target, "x");
  assert.equal(fs.readFileSync(target, "utf8"), "x");
  assert.equal(fs.readFileSync(stale, "utf8"), "left by a killed run with the same pid");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["out.txt", "out.txt." + process.pid + ".tmp"]);

  const blocked = path.join(dir, "taken");
  fs.mkdirSync(path.join(blocked, "inside"), { recursive: true });
  assert.throws(() => writeAtomic(blocked, "x"), /cannot write/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["out.txt", "out.txt." + process.pid + ".tmp", "taken"]);
});

// ---- scripts/lib/markdown.js

test("fenceMask: a fence line and every line inside it are true, closing needs the same character and at least the opening length", () => {
  const { fenceMask } = require(path.join(SCRIPTS, "lib", "markdown.js"));
  assert.deepEqual(fenceMask(["a", "```", "b", "```", "c"]), [false, true, true, true, false]);
  assert.deepEqual(fenceMask(["````", "```", "x", "````", "y"]), [true, true, true, true, false]);
  assert.deepEqual(fenceMask(["~~~", "```", "x", "~~~", "y"]), [true, true, true, true, false]);
  assert.deepEqual(fenceMask(["```", "x", "``` info", "y"]), [true, true, true, true]);
  assert.deepEqual(fenceMask(["``` has `tick", "x"]), [false, false]);
  assert.deepEqual(fenceMask([]), []);
});

test("fenceMask: a fence opens after any leading spaces or tabs, and an indented closer closes", () => {
  const { fenceMask } = require(path.join(SCRIPTS, "lib", "markdown.js"));
  assert.deepEqual(fenceMask(["   ```", "x"]), [true, true]);
  assert.deepEqual(fenceMask([FENCE, "x", FENCE, "y"]), [true, true, true, false], "a 4-space fence opens and closes");
  assert.deepEqual(fenceMask(["\t```", "x", "\t```", "y"]), [true, true, true, false], "a tab-indented fence opens and closes");
  assert.deepEqual(fenceMask(["```", "x", FENCE, "y"]), [true, true, true, false], "a column-0 fence is closed by an indented closer");
  assert.deepEqual(fenceMask(["```", "x", "\t```", "y"]), [true, true, true, false]);
  assert.deepEqual(fenceMask([FENCE, "x", "  ````", "y"]), [true, true, true, false], "a longer closer closes");
  assert.deepEqual(fenceMask([FENCE, "x", "  ``", "y"]), [true, true, true, true], "a shorter closer does not");
});

test("cutSection: cuts the heading through the line before the next level-two heading, or to the end, and gives the section without blank edges", () => {
  const { cutSection } = require(path.join(SCRIPTS, "lib", "markdown.js"));
  const H = "## Hand checks";
  assert.deepEqual(cutSection("A.\n\n## Hand checks\n\n- x\n- y\n", H), { body: "A.\n", section: "- x\n- y" });
  assert.deepEqual(cutSection("A.\n\n## Hand checks\n- x\n\n## Next\n\nB.\n", H), { body: "A.\n\n## Next\n\nB.\n", section: "- x" });
  assert.deepEqual(cutSection("## Hand checks\n- x\n", H), { body: "", section: "- x" });
  assert.deepEqual(cutSection("A.\r\n\r\n## Hand checks\r\n\r\n- x\r\n", H), { body: "A.\r\n", section: "- x" });
});

test("cutSection: no heading leaves the text as it was, a blank section is cut with no section text, and a fenced heading stays", () => {
  const { cutSection } = require(path.join(SCRIPTS, "lib", "markdown.js"));
  const H = "## Hand checks";
  assert.deepEqual(cutSection("A.\n\n## Next\n\nB.\n", H), { body: "A.\n\n## Next\n\nB.\n", section: "" });
  assert.deepEqual(cutSection("A.\n\n## Hand checks\n\n\n", H), { body: "A.\n", section: "" });
  const fenced = "A.\n\n```\n## Hand checks\n\n- x\n```\n";
  assert.deepEqual(cutSection(fenced, H), { body: fenced, section: "" });
  assert.deepEqual(cutSection("A.\n\n## Hand checks\n\n```\n## inner\n```\n", H), { body: "A.\n", section: "```\n## inner\n```" });
});

test("cutSection: only the exact heading is cut, with trailing blanks allowed, and every copy of it is", () => {
  const { cutSection } = require(path.join(SCRIPTS, "lib", "markdown.js"));
  const H = "## Hand checks";
  for (const other of ["## Hand checks and more", "### Hand checks", "## hand checks", "##  Hand checks", " ## Hand checks"]) {
    const text = `A.\n\n${other}\n\n- x\n`;
    assert.deepEqual(cutSection(text, H), { body: text, section: "" }, other);
  }
  assert.deepEqual(cutSection("A.\n\n## Hand checks  \n- x\n", H), { body: "A.\n", section: "- x" });
  assert.deepEqual(cutSection("A.\n\n## Hand checks\n- x\n\n## Mid\nM\n\n## Hand checks\n- y\n", H), {
    body: "A.\n\n## Mid\nM\n",
    section: "- x\n\n- y",
  });
});

test("dependencyText reads the Dependencies section through cutSection, so a fenced heading is no section and the next level-two heading ends it", () => {
  const { dependencyText } = require(path.join(SCRIPTS, "deploy.js"));
  assert.equal(dependencyText("A.\n\n## Dependencies\n\n- #B\n- #C\n\n## Hand checks\n\n- #D\n"), "- #B\n- #C");
  assert.equal(dependencyText("A.\n\n```\n## Dependencies\n- #B\n```\n"), "");
  assert.equal(dependencyText("A.\n\n## Dependencies\n\n```\n## inner\n- #B\n```\n"), "```\n## inner\n- #B\n```");
  assert.equal(dependencyText("A.\n"), "");
});

test("deploy-core.js reads the Hand checks heading from the contract and holds no copy of it", () => {
  const { cutHandChecks } = require(path.join(SCRIPTS, "lib", "deploy-core.js"));
  const opener = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "contracts", "comments.json"), "utf8")).openers.handChecks;
  assert.deepEqual(cutHandChecks(`A.\n\n${opener}\n\n- x\n`), { body: "A.\n", handChecks: `${opener}\n\n- x` });
  assert.ok(!fs.readFileSync(path.join(SCRIPTS, "lib", "deploy-core.js"), "utf8").includes(`"${opener}"`));
});

test("a fence indented 4 spaces masks its lines for deploy.js tag scan", () => {
  const { findTags } = require(path.join(SCRIPTS, "deploy.js"));
  assert.deepEqual(
    findTags(`${FENCE}\n#A\n\n#B\n${FENCE}\n#C\n`, new Set(["#A", "#B", "#C"])).map((f) => f.tag),
    ["#C"],
  );
});

test("a fence indented 4 spaces hides a heading from plan-file.js, and the heading after the closer still starts an issue", () => {
  const { parsePlan, renderPlan } = require(path.join(SCRIPTS, "plan-file.js"));
  const text = renderPlan({
    goal: "Goal",
    milestoneTitle: "v1 - Goal",
    versionProvenance: "explicit",
    sourceBrief: "inline",
    originalBrief: "Brief.\n",
    waves: "- Wave 1: #A\n",
    issues: [{ tag: "#A", title: "First", labels: ["logic"], marker: "", body: `${FENCE}\n### #B - Second   [logic]\nBody.\n${FENCE}\n### #C - Third   [logic]\nBody.\n` }],
    grounding: "none\n",
    needsHumanInput: "none\n",
  });
  assert.deepEqual(parsePlan(text).issues.map((i) => i.tag), ["#A", "#C"]);
});

test("a fence indented 4 spaces masks a Sites searched sample for check-issue-body.js, and a heading after the closer counts", () => {
  const { check } = require(path.join(SCRIPTS, "check-issue-body.js"));
  const dir = temp("lib-body-fence-");
  const body = path.join(dir, "body.md");
  const sections = path.join(dir, "sections.txt");
  fs.writeFileSync(body, `${FENCE}\n- Sites searched: none\n${FENCE}\n## Wanted\n`);
  fs.writeFileSync(sections, "## Wanted\n");
  assert.deepEqual(check([body, dir, "--sections", sections]), { status: 0, stdout: "", stderr: "" });
});

test("a fence indented 4 spaces hides a heading from check-remediation.js until its closer", () => {
  const { headings } = require(path.join(SCRIPTS, "check-remediation.js"));
  assert.deepEqual(headings(`${FENCE}\n# A\n${FENCE}\n# B\n`).map((h) => h.key), ["# B"]);
});

// ---- the one spawn policy

test("deploy.js starts gh with no repo-locating GIT_ variable, and keeps GIT_CONFIG_COUNT", { skip: process.platform === "win32" && "the gh stub is a POSIX executable" }, () => {
  const bin = temp("lib-gh-env-");
  const seen = path.join(bin, "seen.json");
  fs.writeFileSync(
    path.join(bin, "gh"),
    `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify(Object.keys(process.env).filter((k) => k.toUpperCase().startsWith("GIT_")).sort()));\nprocess.exitCode = 1;\n`,
    { mode: 0o755 },
  );
  const env = {
    ...process.env,
    PATH: [bin, process.env.PATH].join(path.delimiter),
    GIT_DIR: "/nowhere",
    GIT_WORK_TREE: "/nowhere",
    GIT_INDEX_FILE: "/nowhere/index",
    GIT_CONFIG_COUNT: "1",
    GIT_SSH_COMMAND: "ssh -i key",
  };
  const out = spawnSync(process.execPath, [path.join(SCRIPTS, "deploy.js"), "read-body", "5", path.join(bin, "body.md")], { cwd: bin, env, encoding: "utf8" });
  assert.equal(out.status, 4, out.stdout + out.stderr);
  const left = JSON.parse(fs.readFileSync(seen, "utf8"));
  assert.deepEqual(left.filter((k) => ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"].includes(k)), []);
  assert.ok(left.includes("GIT_CONFIG_COUNT") && left.includes("GIT_SSH_COMMAND"), left.join());
});

test("spawnTool gives an input over 65536 bytes to the child as a file, byte for byte, and leaves no temporary folder", () => {
  const { spawnTool } = require(path.join(SCRIPTS, "lib", "spawn.js"));
  const child = "const fs = require('node:fs'); process.stderr.write(String(fs.fstatSync(0).isFile())); process.stdout.write(fs.readFileSync(0)); process.exitCode = 3;";
  const holder = temp("spawn-input-");
  // Fewer than 65536 characters, and more than 65536 bytes.
  const long = "é".repeat(32769);
  for (const [input, isFile] of [[long, true], ["x".repeat(65536), false]]) {
    const r = withTmp(holder, () => spawnTool(process.execPath, ["-e", child], { input }));
    assert.equal(r.stdout, input);
    assert.deepEqual([r.ok, r.status, r.stderr], [false, 3, String(isFile)]);
    assert.deepEqual(fs.readdirSync(holder), []);
  }

  const absent = withTmp(holder, () => spawnTool(path.join(holder, "no-such-command"), [], { input: long }));
  assert.deepEqual([absent.ok, absent.status, absent.stdout, absent.stderr], [false, null, "", ""]);
  assert.match(absent.problem, /ENOENT/);
  assert.deepEqual(fs.readdirSync(holder), []);
});

test("spawnTool starts no child when the file for a long input cannot be made", () => {
  const { spawnTool } = require(path.join(SCRIPTS, "lib", "spawn.js"));
  const dir = temp("spawn-input-");
  const marker = path.join(dir, "started");
  const child = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`;
  const r = withTmp(path.join(dir, "missing"), () => spawnTool(process.execPath, ["-e", child], { input: "x".repeat(65537) }));
  assert.deepEqual([r.ok, r.status, r.stdout, r.stderr], [false, null, "", ""]);
  assert.match(r.problem, /ENOENT/);
  assert.equal(fs.existsSync(marker), false);
});

test("spawnTool returns stdout raw, so a lone CR survives", () => {
  const { spawnTool } = require(path.join(SCRIPTS, "lib", "spawn.js"));
  const r = spawnTool(process.execPath, ["-e", "process.stdout.write('a\\rb\\r\\nc')"]);
  assert.equal(r.ok, true, r.problem);
  assert.equal(r.stdout, "a\rb\r\nc");
});
