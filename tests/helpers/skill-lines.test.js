"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { skillLines, tokenize, argvOf, readText, fold, gitLine, assertSkillFile, sectionOf, ascending, ruleMatches } = require("./skill-lines.js");
const { tempPool } = require("./temp.js");

const tmp = tempPool();

const SKILL = [
  "# s",
  "",
  "## Loop",
  "",
  "1. **Root.** Run the line below, then [root.md](${CLAUDE_PLUGIN_ROOT}/skills/s/root.md).",
  "",
  '   `echo "<a>"`',
  "",
  "2. **Two.** Then run these, as [two.md](${CLAUDE_PLUGIN_ROOT}/skills/s/two.md) says.",
  "",
  '   `node "${CLAUDE_PLUGIN_ROOT}/x.js" "<a>" \':(glob)<glob>\' ...`',
  "",
  '   `gh api "<a>"`',
  "",
].join("\n");

function plugin() {
  const root = path.join(tmp("skill-lines-"), "plugin");
  fs.mkdirSync(path.join(root, "skills", "s"), { recursive: true });
  fs.writeFileSync(path.join(root, "skills", "s", "SKILL.md"), SKILL);
  fs.writeFileSync(
    path.join(root, "x.js"),
    "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n",
  );
  return {
    root,
    skill: skillLines(path.join(root, "skills", "s", "SKILL.md")),
  };
}

test("the helper reads the text once and finds spans, steps and exactly one matching line", () => {
  const { skill } = plugin();
  assert.equal(skill.text(), skill.text());
  assert.deepEqual(skill.spansOf(skill.text()).length, 3);
  assert.deepEqual(skill.loopSteps(), [
    [1, "Root"],
    [2, "Two"],
  ]);
  assert.ok(skill.stepText("Two").includes("gh api"));
  assert.equal(
    skill.only((s) => s.startsWith("gh"), "gh"),
    'gh api "<a>"',
  );
  assert.equal(
    skill.stepLine((s) => s.startsWith("echo"), "echo", "Root"),
    'echo "<a>"',
  );
  assert.throws(() => skill.only(() => true, "all"), /3 lines/);
  assert.throws(() => skill.only(() => false, "none"), /0 lines/);
  assert.throws(() => skill.stepText("Missing"), /step Missing/);
});

test("tokenize reads quotes like a shell, and argvOf fills values and repeats a glob token", () => {
  assert.deepEqual(tokenize(`a "b c" 'd"e' f`), ["a", "b c", 'd"e', "f"]);
  assert.throws(() => tokenize('a "b'), /unclosed quote/);
  assert.deepEqual(
    argvOf(
      "git -C \"<root>\" diff -- ':(glob)<glob>' ...",
      { root: "/r" },
      { globs: ["a/**", "b"] },
    ),
    ["git", "-C", "/r", "diff", "--", ":(glob)a/**", ":(glob)b"],
  );
  assert.deepEqual(
    argvOf('x "${CLAUDE_PLUGIN_ROOT}/y"', {}, { pluginRoot: "/p" }),
    ["x", "/p/y"],
  );
  assert.throws(() => argvOf('x "<missing>"', {}), /no value for <missing>/);
});

test("runLine runs node as this node with the plugin root filled, and a gh line through the stub", () => {
  const { root, skill } = plugin();
  const out = skill.runLine(
    skill.stepLine((s) => s.startsWith("node"), "node", "Two"),
    { a: "v" },
    { cwd: root, globs: ["g1", "g2"] },
  );
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), ["v", ":(glob)g1", ":(glob)g2"]);
  assert.equal(
    out.args[0].replaceAll("\\", "/"),
    path.join(root, "x.js").replaceAll("\\", "/"),
  );
  assert.deepEqual(out.args.slice(1), ["v", ":(glob)g1", ":(glob)g2"]);

  const calls = [];
  const gh = {
    env: (env) => ({ ...env, MARK: "1" }),
    run: (file, args, opts) => {
      calls.push({ file, args, opts });
      return { status: 0, stdout: "ok", stderr: "" };
    },
  };
  const viaGh = skill.runLine(
    'gh api "<a>"',
    { a: "v" },
    { cwd: "/c", env: { P: "1" }, gh },
  );
  assert.deepEqual(
    [viaGh.status, viaGh.stdout, viaGh.args],
    [0, "ok", ["api", "v"]],
  );
  assert.deepEqual(calls, [
    {
      file: "gh",
      args: ["api", "v"],
      opts: { cwd: "/c", env: { P: "1", MARK: "1" } },
    },
  ]);
});

test("a part's text joins the end of its step, so the step, the lines and the whole text read it by name", () => {
  const { root } = plugin();
  const dir = path.join(root, "skills", "s");
  fs.writeFileSync(path.join(dir, "two.md"), '- more\n\n  `echo "<part>"`\n');
  fs.writeFileSync(path.join(dir, "root.md"), "- first\n");
  const file = path.join(dir, "SKILL.md");
  const parted = skillLines(file, {
    parts: { Two: "two.md", Root: "root.md" },
  });
  assert.ok(parted.stepText("Two").includes('- more\n\n  `echo "<part>"`'));
  assert.ok(!parted.stepText("Two").includes("- first"));
  assert.ok(parted.stepText("Root").includes("- first"));
  assert.ok(!parted.stepText("Root").includes("- more"));
  assert.equal(
    parted.stepLine((s) => s.includes("<part>"), "part", "Two"),
    'echo "<part>"',
  );
  assert.equal(
    parted.only((s) => s.includes("<part>"), "part"),
    'echo "<part>"',
  );
  assert.deepEqual(parted.loopSteps(), [
    [1, "Root"],
    [2, "Two"],
  ]);
  assert.ok(
    parted.text().indexOf("- first") < parted.text().indexOf("2. **Two.**"),
  );
  assert.ok(!skillLines(file).text().includes("- more"));
  assert.throws(
    () => skillLines(file, { parts: { Missing: "two.md" } }).text(),
    /step Missing/,
  );
});

test("a part whose step does not link it by its plugin-root path throws, naming the step and the file", () => {
  const { root } = plugin();
  const dir = path.join(root, "skills", "s");
  fs.writeFileSync(path.join(dir, "two.md"), "- more\n");
  const file = path.join(dir, "SKILL.md");
  fs.writeFileSync(
    file,
    SKILL.replace(
      " as [two.md](${CLAUDE_PLUGIN_ROOT}/skills/s/two.md) says",
      "",
    ),
  );
  assert.throws(
    () => skillLines(file, { parts: { Two: "two.md" } }).text(),
    /step Two links two\.md/,
  );
  fs.writeFileSync(
    file,
    SKILL.replace("/skills/s/two.md", "/skills/other/two.md"),
  );
  assert.throws(
    () => skillLines(file, { parts: { Two: "two.md" } }).text(),
    /step Two links two\.md/,
  );
  fs.writeFileSync(
    file,
    SKILL.replace(
      " as [two.md](${CLAUDE_PLUGIN_ROOT}/skills/s/two.md) says",
      "",
    ).replace(
      "then [root.md]",
      "then [two.md](${CLAUDE_PLUGIN_ROOT}/skills/s/two.md), then [root.md]",
    ),
  );
  assert.throws(
    () => skillLines(file, { parts: { Two: "two.md" } }).text(),
    /step Two links two\.md/,
    "a link in another step does not count",
  );
});

test("runLine throws, naming the line, when the command never started", () => {
  const { root, skill } = plugin();
  const line = 'echo "<a>"';
  assert.throws(
    () =>
      skill.runLine(
        line,
        { a: "v" },
        { cwd: path.join(root, "no-such-folder") },
      ),
    (err) => err.message.includes(line) && /ENOENT/.test(err.message),
  );
});

test("readText folds CRLF to LF", () => {
  const file = path.join(tmp("skill-lines-text-"), "a.md");
  fs.writeFileSync(file, "a\r\nb\r\n");
  assert.equal(readText(file), "a\nb\n");
});

test("sectionOf returns the section from its heading to the next one and fails on a missing name", () => {
  const text = "intro\n## One\nfirst\n## Two\nsecond\n";
  assert.equal(sectionOf(text, "One"), "## One\nfirst\n");
  assert.equal(sectionOf(text, "Two"), "## Two\nsecond\n");
  assert.throws(() => sectionOf(text, "Three"), /section Three/);
  assert.throws(() => sectionOf("## OneMore\nx\n", "One"), /section One/);
});

test("ascending needs every needle after the one before it", () => {
  ascending("a b c b", ["a", "b", "c", "b"]);
  assert.throws(() => ascending("a b c", ["b", "a"]), /out of order or missing: a/);
  assert.throws(() => ascending("a b", ["a", "z"]), /missing: z/);
});

test("ruleMatches unwraps only a rule that starts with Bash( and ends with ), so a bare pattern keeps its own parentheses", () => {
  assert.ok(ruleMatches("echo (a)", "echo (a)"));
  assert.equal(ruleMatches("echo (a)", "echo (a"), false);
  assert.ok(ruleMatches("Bash(echo (a))", "echo (a)"));
});

test("ruleMatches reads * as any text and every other character as itself, with or without Bash( )", () => {
  assert.ok(ruleMatches("Bash(gh issue close * --reason completed)", 'gh issue close "7" --reason completed'));
  assert.ok(ruleMatches("gh issue close *", "gh issue close 7"));
  assert.equal(ruleMatches("Bash(gh issue close *)", "gh issue view 7"), false);
  assert.equal(ruleMatches("Bash(git log.*)", "git logx"), false);
  assert.ok(ruleMatches("Bash(git log.*)", "git log.anything"));
});

test("fold turns Windows separators into /", () => {
  assert.equal(fold("a\\b/c"), "a/b/c");
});

test("assertSkillFile accepts a clean file and rejects a BOM, a CR, a missing final newline, a long file and a dash glyph", () => {
  const dir = tmp("skill-file-");
  const bad = (name, text) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    return file;
  };
  assertSkillFile(bad("ok.md", "one\ntwo\n"));
  assert.throws(() => assertSkillFile(bad("bom.md", `${String.fromCharCode(0xfeff)}x\n`)), /BOM/);
  assert.throws(() => assertSkillFile(bad("cr.md", `x${String.fromCharCode(13)}\n`)), /CR/);
  assert.throws(() => assertSkillFile(bad("end.md", "x")), /final newline/);
  assert.throws(() => assertSkillFile(bad("long.md", "x\n".repeat(3)), { maxLines: 3 }), /line count/);
  assertSkillFile(bad("cap.md", "x\n".repeat(2)), { maxLines: 3 });
  for (const code of [0x2013, 0x2014])
    assert.throws(() => assertSkillFile(bad(`dash${code}.md`, `a ${String.fromCharCode(code)} b\n`)), /dash glyph/);
});

test("gitLine runs a GIT_INDEX_FILE line as git with that variable set", () => {
  const skill = { argvOf: (line, values) => argvOf(line, values) };
  const out = gitLine(skill, 'GIT_INDEX_FILE="<index>" git rev-parse --git-path index', { index: "/tmp/x-index" }, { PATH: process.env.PATH });
  assert.equal(typeof out.status, "number");
  assert.throws(() => gitLine(skill, "git status", {}, {}), /GIT_INDEX_FILE/);
});
