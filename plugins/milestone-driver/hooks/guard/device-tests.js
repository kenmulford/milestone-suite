"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readProfile } = require("./profile.js");
const { isObject, readInput, denyPreTool } = require("./input.js");
const { startDir, topLevel, IMPLEMENTER } = require("./edit.js");

const REASON =
  "milestone-driver: tests run at the gate, so the implementer does not run device or end-to-end tests. Write the test, finish the build and return. scripts/destination.js is the one way to run a device test.";
const RUNNER = path.join(__dirname, "..", "..", "scripts", "destination.js");

// `&>` and `>|` are redirections, so these are matched before the operators.
const REDIRECTS = ["<<<", "<<-", "&>>", "<<", ">>", "<&", ">&", "&>", ">|", "<>", "<", ">"];
const OPERATORS = ["&&", "||", "|&", ";", "|", "&", "\n"];

// Where the text goes on after the here-document bodies that start at `at`.
function afterBodies(text, at, heredocs) {
  let next = at;
  for (const { delimiter, tabs } of heredocs) {
    while (next < text.length) {
      const newline = text.indexOf("\n", next);
      const end = newline < 0 ? text.length : newline;
      const line = text.slice(next, end);
      next = end + 1;
      if ((tabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
    }
  }
  return next;
}

// Where a quoted run that takes backslash escapes ends, past its closing mark.
function pastEscaped(text, at, close) {
  let i = at;
  while (i < text.length && text[i] !== close) i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}

// The shell text from `at` up to `closer` as parts of words with their quotes removed, and where it ends. A group in parentheses or backticks is read only to find its end, so what it runs is not judged.
function scan(text, at = 0, closer = "") {
  const parts = [];
  const heredocs = [];
  let words = [];
  let word = null;
  let redirect = null;
  let piped = false;
  let i = at;
  const add = (s) => (word = (word ?? "") + s);
  const endWord = () => {
    if (word === null) return;
    if (redirect === null) words.push(word);
    else if (redirect !== "other") heredocs.push({ delimiter: word, tabs: redirect === "<<-" });
    redirect = null;
    word = null;
  };
  const endPart = (operator) => {
    endWord();
    redirect = null;
    if (words.length > 0) {
      parts.push({ words, piped });
      words = [];
      piped = false;
    }
    // A newline after a pipe goes on with the pipeline.
    if (operator === "|" || operator === "|&") piped = true;
    else if (operator !== "\n") piped = false;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === closer) {
      endPart();
      return { parts, end: i + 1 };
    }
    if (c === "\\") {
      if (text[i + 1] !== "\n") add(text[i + 1] ?? "");
      i += 2;
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1);
      const end = close < 0 ? text.length : close;
      add(text.slice(i + 1, end));
      i = end + 1;
    } else if (c === "$" && text[i + 1] === "'") {
      const end = pastEscaped(text, i + 2, "'");
      add(text.slice(i + 2, end - 1));
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      add("");
      while (j < text.length && text[j] !== '"') {
        let end = j + 1;
        if (text[j] === "\\" && '"\\$`\n'.includes(text[j + 1])) {
          end = j + 2;
          if (text[j + 1] !== "\n") add(text[j + 1]);
        } else {
          if (text[j] === "$" && text[j + 1] === "(") end = scan(text, j + 2, ")").end;
          else if (text[j] === "`") end = pastEscaped(text, j + 1, "`");
          add(text.slice(j, end));
        }
        j = end;
      }
      i = j + 1;
    } else if (c === "`" || (c === "$" && text[i + 1] === "(")) {
      i = c === "`" ? pastEscaped(text, i + 1, "`") : scan(text, i + 2, ")").end;
      add("$()");
    } else if (c === "(") {
      i = scan(text, i + 1, ")").end;
    } else if (c === "#" && word === null) {
      const newline = text.indexOf("\n", i);
      i = newline < 0 ? text.length : newline;
    } else if (c === " " || c === "\t") {
      endWord();
      i += 1;
    } else {
      const redirection = REDIRECTS.find((r) => text.startsWith(r, i));
      const operator = redirection === undefined ? OPERATORS.find((o) => text.startsWith(o, i)) : undefined;
      if (redirection !== undefined) {
        // The digits of `2>` name a file descriptor, not a word.
        if (word !== null && /^\d+$/.test(word)) word = null;
        endWord();
        i += redirection.length;
        // `<(` and `>(` are a process substitution and take no target word.
        if (text[i] !== "(") redirect = redirection === "<<" || redirection === "<<-" ? redirection : "other";
      } else if (operator === "\n") {
        endPart(operator);
        i = afterBodies(text, i + 1, heredocs.splice(0));
      } else if (operator !== undefined) {
        endPart(operator);
        i += operator.length;
      } else {
        add(c);
        i += 1;
      }
    }
  }
  endPart();
  return { parts, end: text.length };
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
// Each prefix command with its options that take the next word as a value.
const PREFIXES = new Map([
  ["env", ["-u", "--unset", "-C", "--chdir", "-P", "-S", "--split-string"]],
  ["time", ["-o", "-f"]],
  ["nohup", []],
  ["xcrun", ["--sdk", "-sdk", "--toolchain", "-toolchain"]],
]);

// The words from the program on, or none where the part runs no program.
function programOf(words) {
  let i = 0;
  while (i < words.length) {
    if (ASSIGNMENT.test(words[i])) {
      i += 1;
      continue;
    }
    const name = path.basename(words[i]);
    const valued = PREFIXES.get(name);
    if (valued === undefined) break;
    for (i += 1; i < words.length && words[i].startsWith("-"); i += valued.includes(words[i]) ? 2 : 1) {
      // `xcrun --find` prints where a tool is and runs nothing.
      if (name === "xcrun" && (words[i] === "--find" || words[i] === "-f")) return [];
    }
  }
  return words.slice(i);
}

// The parts of a command that run a program, each with the folder that the `cd` parts before it lead to.
function partsOf(command, from) {
  let dir = from;
  const out = [];
  for (const { words, piped } of scan(command.replace(/\r\n/g, "\n")).parts) {
    const program = programOf(words);
    if (program.length === 0) continue;
    const cd = program[0] === "cd";
    out.push({ words: program, piped, cd, dir });
    const target = cd ? program.slice(1).find((w) => !w.startsWith("-")) : undefined;
    if (target !== undefined) dir = path.resolve(dir, target);
  }
  return out;
}

const SHELLS = ["sh", "bash", "zsh"];
const LAUNCHERS = [...SHELLS, "node", "npm", "npx", "pnpm", "yarn", "swift", "python", "python3"];
const WRAPPERS = ["gradlew", "gradlew.bat", "mvnw", "mvnw.cmd", "manage.py", "artisan"];

const slashed = (w) => (path.sep === "\\" ? w.replace(/\\/g, "/") : w);
const isWrapper = (w) => WRAPPERS.includes(path.basename(w)) || slashed(w).split("/").includes("node_modules");
const isLauncher = (w) => LAUNCHERS.includes(path.basename(w)) || isWrapper(w);

// Where a launcher's first word that is no option stands, else -1. The word after a shell's -c is code, which is not read.
function argumentAt(words) {
  if (words.length === 0 || !isLauncher(words[0])) return -1;
  const at = words.findIndex((w, i) => i > 0 && !w.startsWith("-"));
  if (at > 0 && SHELLS.includes(path.basename(words[0])) && words.slice(1, at).some((w) => /^-[A-Za-z]*c/.test(w))) return -1;
  return at;
}

const bare = (w) => slashed(w).replace(/^(\.\/)+/, "");

// The implementer types absolute paths, so a path that ends in the configured one is the same program or script.
function samePath(judged, configured) {
  const given = bare(judged);
  const wanted = bare(configured);
  return given === wanted || given.endsWith(`/${wanted}`);
}

function startsWithWords(judged, configured) {
  const argument = argumentAt(configured);
  return (
    judged.length >= configured.length &&
    configured.every((w, i) => (i === 0 || i === argument ? samePath(judged[i], w) : judged[i] === w))
  );
}

const isXcodeTool = (words) => ["xcodebuild", "simctl"].includes(path.basename(words[0]));

// The words each part of a configured command is compared by, or null where it is not compared: every part is left to the xcodebuild and simctl rules, or one is too short to tell a test from any other run.
function comparedWords(parts) {
  const kept = parts.filter((p) => !p.piped);
  if (kept.every((p) => isXcodeTool(p.words))) return null;
  const cut = kept.map(({ words }) => {
    const variable = words.findIndex((w) => w.includes("$"));
    return variable < 0 ? words : words.slice(0, variable);
  });
  const vague = (words) =>
    words.length === 0 ||
    (isLauncher(words[0]) && (words.length === 1 || (words.length === 2 && isWrapper(words[1]))));
  return cut.some(vague) ? null : cut;
}

// Whether the judged parts hold the configured ones in a row. A `cd` part or a later pipe stage of the judged command may stand between them, as it was left out of the configured one.
function holds(judged, configured) {
  return judged.some((_, from) => {
    let at = from;
    return configured.every((words, n) => {
      while (n > 0 && at < judged.length && (judged[at].cd || judged[at].piped) && !startsWithWords(judged[at].words, words)) at += 1;
      return at < judged.length && startsWithWords(judged[at++].words, words);
    });
  });
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// The script files that the parts name, as paths below top.
function scriptsOf(parts, top) {
  const scripts = [];
  for (const { words, dir } of parts) {
    for (const at of [0, argumentAt(words)]) {
      if (at < 0 || LAUNCHERS.includes(words[at])) continue;
      const file = path.resolve(dir, words[at]);
      const rel = path.relative(top, file);
      if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
      if (!isWrapper(words[at]) && !isWrapper(rel) && isFile(file)) scripts.push(slashed(rel));
    }
  }
  return scripts;
}

const runsScript = (words, scripts) =>
  [0, argumentAt(words)].some((at) => at >= 0 && at < words.length && scripts.some((s) => samePath(words[at], s)));

const ACTIONS = ["test", "test-without-building"];
const NAMING_OPTIONS = ["-scheme", "-target", "-configuration", "-testPlan", "-derivedDataPath"];

function runsDeviceTool(words) {
  const name = path.basename(words[0] ?? "");
  if (name === "simctl") return true;
  return name === "xcodebuild" && words.some((w, i) => ACTIONS.includes(w) && !NAMING_OPTIONS.includes(words[i - 1]));
}

function realOrNull(file) {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return null;
  }
}

function isRunner({ words, dir }) {
  if (!/^node(\.exe)?$/.test(path.basename(words[0]))) return false;
  const script = words.find((w, i) => i > 0 && !w.startsWith("-"));
  if (script === undefined) return false;
  const real = realOrNull(path.resolve(dir, script));
  return real !== null && real === realOrNull(RUNNER);
}

function denies(command, cwd, top, profile) {
  // A part that runs the plugin's runner keeps its place with no words, so no rule matches it.
  const judged = partsOf(command, cwd).map((p) => (isRunner(p) ? { ...p, words: [] } : p));
  if (judged.some((p) => runsDeviceTool(p.words))) return true;
  const destinations = Object.values(profile.testDestinations ?? {}).map((d) => d.cmd);
  return [profile.e2eTestCmd, ...destinations]
    .filter((configured) => typeof configured === "string")
    .some((configured) => {
      const parts = partsOf(configured, top).filter((p) => !p.cd);
      const scripts = scriptsOf(parts, top);
      if (judged.some((p) => runsScript(p.words, scripts))) return true;
      const words = comparedWords(parts);
      return words !== null && holds(judged, words);
    });
}

function run(input, env) {
  if (typeof input.agent_id !== "string" || input.agent_id === "" || input.agent_type !== IMPLEMENTER) return false;
  const command = isObject(input.tool_input) ? input.tool_input.command : undefined;
  if (typeof command !== "string") return false;
  const start = path.resolve(startDir(input, env));
  const top = topLevel(start);
  const profile = readProfile(top);
  if (profile === null || profile.testsAtEnd !== true) return false;
  const cwd = typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : start;
  return denies(command, cwd, top, profile);
}

function main(args, env = process.env) {
  try {
    const input = readInput();
    if (input === null || !run(input, env)) return 0;
    denyPreTool(REASON);
  } catch {
    // The entry sets no onFailure: a throw never stops a build.
  }
  return 0;
}

module.exports = { main };
