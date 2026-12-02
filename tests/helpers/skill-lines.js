"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// A command or a pattern stands alone on its line as one code span, so a test reads it from there.
const SPAN = /^\s*`([^`]+)`\s*$/;

function spansOf(text) {
  return text
    .split("\n")
    .map((line) => SPAN.exec(line))
    .filter(Boolean)
    .map((m) => m[1]);
}

// Splits a command line the way a POSIX shell reads quotes, so no test depends on the host shell.
function tokenize(line) {
  const tokens = [];
  let cur = null;
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur ??= "";
    } else if (/\s/.test(ch)) {
      if (cur !== null) tokens.push(cur);
      cur = null;
    } else {
      cur = (cur ?? "") + ch;
    }
  }
  assert.equal(quote, null, `unclosed quote in ${line}`);
  if (cur !== null) tokens.push(cur);
  return tokens;
}

function fill(token, values) {
  return token.replace(/<([^<>]+)>/g, (whole, name) => {
    assert.ok(name in values, `no value for ${whole} in ${token}`);
    return values[name];
  });
}

// A bare `...` token repeats the token before it once per glob; ${CLAUDE_PLUGIN_ROOT} is replaced by pluginRoot when one is given.
function argvOf(line, values, { globs = [], pluginRoot } = {}) {
  const read =
    pluginRoot === undefined
      ? line
      : line.replaceAll("${CLAUDE_PLUGIN_ROOT}", () => pluginRoot);
  const tokens = tokenize(read);
  const out = [];
  tokens.forEach((token, i) => {
    if (token === "...") return;
    if (tokens[i + 1] === "...") {
      for (const glob of globs) out.push(fill(token, { ...values, glob }));
    } else {
      out.push(fill(token, values));
    }
  });
  return out;
}

// `node` runs as the test's own node; a `gh` line runs through the stub in opts.gh.
function runLine(line, values, { cwd, env, globs = [], gh, pluginRoot } = {}) {
  const [cmd, ...args] = argvOf(line, values, { globs, pluginRoot });
  const file = cmd === "node" ? process.execPath : cmd;
  const out =
    cmd === "gh"
      ? gh.run(file, args, { cwd, env: gh.env(env) })
      : spawnSync(file, args, { cwd, env, encoding: "utf8" });
  // A command that never started has a null status, which reads as a plain failure.
  if (out.error) throw new Error(`${line}: ${out.error.message}`);
  return { status: out.status, stdout: out.stdout, stderr: out.stderr, args };
}

// A part is a file beside the SKILL.md that holds the body of one loop step; its text joins the end of that step.
// The step must link the part by its plugin-root path, because a part the SKILL.md never names is never read.
function withParts(raw, dir, parts) {
  let out = raw;
  const where = `${path.basename(path.dirname(dir))}/${path.basename(dir)}`;
  for (const [step, file] of Object.entries(parts)) {
    const head = new RegExp(`^\\d+\\. \\*\\*${step}\\.\\*\\*`, "m").exec(out);
    assert.ok(head, `step ${step} for part ${file}`);
    const from = head.index + head[0].length;
    const next = out.slice(from).search(/^\d+\. \*\*/m);
    const end = next < 0 ? out.length : from + next;
    assert.ok(
      out
        .slice(head.index, end)
        .includes(`(\${CLAUDE_PLUGIN_ROOT}/${where}/${file})`),
      `step ${step} links ${file}`,
    );
    const part = fs.readFileSync(path.join(dir, file), "utf8").trimEnd();
    const tail = out.slice(end);
    out = `${out.slice(0, end).trimEnd()}\n\n${part}\n${tail ? `\n${tail}` : ""}`;
  }
  return out;
}

// The plugin root defaults to the folder two levels above the SKILL.md, which is where ${CLAUDE_PLUGIN_ROOT} points.
// parts maps a step name to the file holding its body, so a test reads that step by name whichever file holds it.
function skillLines(
  skillFile,
  {
    pluginRoot = path.resolve(path.dirname(skillFile), "..", ".."),
    parts = {},
  } = {},
) {
  let cached;
  const text = () =>
    (cached ??= withParts(
      fs.readFileSync(skillFile, "utf8"),
      path.dirname(skillFile),
      parts,
    ));

  function only(predicate, what) {
    const found = spansOf(text()).filter(predicate);
    assert.equal(found.length, 1, `${what}: ${found.length} lines in SKILL.md`);
    return found[0];
  }

  function loopSteps() {
    return [
      ...text()
        .slice(text().indexOf("## Loop"))
        .matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm),
    ].map((m) => [Number(m[1]), m[2]]);
  }

  // The text of one loop step, from its bold name to the next step.
  function stepText(name) {
    const loop = text().slice(text().indexOf("## Loop"));
    const chunk = loop
      .split(/^(?=\d+\. \*\*)/m)
      .find((c) => c.startsWith(`${/^\d+/.exec(c)?.[0]}. **${name}.**`));
    assert.ok(chunk, `step ${name}`);
    return chunk;
  }

  function stepLine(predicate, what, step) {
    const found = spansOf(stepText(step)).filter(predicate);
    assert.equal(
      found.length,
      1,
      `${what}: ${found.length} lines in the ${step} step`,
    );
    return found[0];
  }

  return {
    text,
    spansOf,
    only,
    stepText,
    stepLine,
    loopSteps,
    tokenize,
    argvOf: (line, values, opts = {}) =>
      argvOf(line, values, { pluginRoot, ...opts }),
    runLine: (line, values, opts = {}) =>
      runLine(line, values, { pluginRoot, ...opts }),
  };
}

// A file read with Windows line ends folded to LF, so a test pins one text on every platform.
function readText(file) {
  return fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
}

// A path with Windows separators folded to `/`, so a test compares one spelling on every platform.
const fold = (p) => p.replaceAll("\\", "/");

// A line that starts with a GIT_INDEX_FILE assignment runs as git with that variable set; `skill` is the skillLines of the file the line came from.
function gitLine(skill, line, values, env) {
  const [assign, cmd, ...args] = skill.argvOf(line, values);
  assert.match(assign, /^GIT_INDEX_FILE=/);
  assert.equal(cmd, "git");
  return spawnSync("git", args, {
    encoding: "utf8",
    env: { ...env, GIT_INDEX_FILE: assign.slice("GIT_INDEX_FILE=".length) },
  });
}

const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

// One fixed string per statement; the failure message names it.
function has(text, fixed) {
  assert.ok(text.includes(fixed), `missing: ${fixed}`);
}

function once(text, fixed) {
  assert.equal(text.split(fixed).length - 1, 1, `not exactly once: ${fixed}`);
}

const EMPHASIS = ["MUST", "NEVER", "ALWAYS", "CRITICAL", "IMPORTANT", "ONLY", "NOT", "DO"];

// A prompt states a rule with its reason and never with capital letters; a caller that allows capitals inside code spans strips them first.
function assertNoEmphasis(text) {
  for (const word of EMPHASIS) {
    assert.ok(!new RegExp(`\\b${word}\\b`).test(text), `capital-letter emphasis: ${word}`);
  }
}

// The shape every SKILL.md keeps: no BOM, no CR, a final newline, under the line cap and no dash glyph.
function assertSkillFile(file, { maxLines = 500 } = {}) {
  const bytes = fs.readFileSync(file);
  assert.notEqual(bytes[0], 0xef, `BOM in ${file}`);
  const text = bytes.toString("utf8");
  assert.ok(!text.includes("\r"), `CR in ${file}`);
  assert.ok(text.endsWith("\n"), `final newline in ${file}`);
  assert.ok(text.split("\n").length - 1 < maxLines, `line count of ${file}`);
  assert.ok(!DASH.test(text), `dash glyph in ${file}`);
}

// The `## <name>` section of a text, from its heading to the next `## ` heading.
function sectionOf(text, name) {
  const found = text.split(/^(?=## )/m).find((p) => p.startsWith(`## ${name}\n`));
  assert.ok(found, `section ${name}`);
  return found;
}

// Each needle occurs after the one before it.
function ascending(text, needles) {
  let at = -1;
  for (const n of needles) {
    const i = text.indexOf(n, at + 1);
    assert.ok(i > at, `out of order or missing: ${n}`);
    at = i;
  }
}

// A permission rule is `Bash(<pattern>)` or the bare pattern; `*` stands for any text and every other character is itself.
function ruleMatches(rule, line) {
  const pattern = rule.startsWith("Bash(") && rule.endsWith(")") ? rule.slice(5, -1) : rule;
  const escaped = pattern.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${escaped.join(".*")}$`).test(line);
}

module.exports = { skillLines, spansOf, tokenize, argvOf, runLine, readText, fold, gitLine, DASH, has, once, assertNoEmphasis, assertSkillFile, sectionOf, ascending, ruleMatches };
