"use strict";

// finish.js: the file side of the review step.
//   range --run <branch> --repo <dir>                                  prints {kind, files} read from range.diff
//   write --run <branch> --round <k> --result <file> --repo <dir>      writes finish.json and, after a coherence run, the coherence write-up
//   stamp --run <branch> --repo <dir>                                  moves the Reviewed: and Tree: lines of the write-up to HEAD
// stdout is one JSON line. {"error"} is a usage problem (exit 2), {"stop"} a refusal (exit 1), and a profile error prints on stderr alone (exit 3).

const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../hooks/guard/profile.js");
const { matchesGlob } = require("../hooks/guard/glob.js");
const { readConfig } = require("./read-config.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { RUN_BRANCH, runFolderOf } = require("./engine/state.js");

const EXIT_STOP = 1;
const EXIT_USAGE = 2;
const EXIT_PROFILE = 3;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REVIEW_SEVERITIES = ["important", "pre_existing", "nit"];
const SIZES = ["drift-large", "drift-medium", "drift-small", "drift-trivial"];
const NO_HEADER = "range.diff holds bytes but no diff --git a/ b/ header";
const COMMANDS = {
  range: ["run"],
  write: ["run", "round", "result"],
  stamp: ["run"],
};

class UsageError extends Error {}
class StopError extends Error {}

const oneLine = (text) => String(text).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim().slice(0, 300);
// One line wherever the layout is a line, because a line break in agent text could open a heading or a Reviewed: line of its own.
const fold = (text) => String(text).replace(/[\s\p{Cc}\u2028\u2029]+/gu, " ").trim();
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === "string" && fold(v) !== "";

// ---- arguments

function parseFlags(rest, names) {
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") ? arg.slice(2, eq === -1 ? undefined : eq) : "";
    if (!names.includes(name)) throw new UsageError(`unknown argument ${oneLine(arg)}`);
    if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} given twice`);
    if (eq !== -1) flags[name] = arg.slice(eq + 1);
    else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) flags[name] = rest[++i];
    else throw new UsageError(`--${name} needs a value`);
  }
  return flags;
}

function resolveRepo(value) {
  if (typeof value !== "string" || value === "") throw new UsageError("--repo <dir> is required");
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(value));
  } catch {
    throw new UsageError(`--repo ${oneLine(value)} does not exist`);
  }
  const top = runGit(real, ["rev-parse", "--show-toplevel"]);
  const topReal = top.error || top.status !== 0 ? null : fs.realpathSync.native(top.stdout.replace(/\r?\n$/, ""));
  if (topReal !== real) throw new UsageError(`--repo ${oneLine(value)} is not the top folder of a git work tree`);
  return real;
}

function runOf(flags) {
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  return flags.run;
}

// The unit of a run branch, as the standalone review skill names it, with or without a -2 suffix.
function unitOf(run) {
  const m = /^milestone-([1-9]\d*)/.exec(run);
  if (m) return `milestone-${m[1]}`;
  return `issue-${/^issue\/([1-9]\d*)/.exec(run)[1]}`;
}

// ---- files

// The file is never followed when it is a link, and a missing file is null.
function readPlain(file, what, Fail) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
  if (!st.isFile()) throw new Fail(`${what} is not a regular file`);
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      return fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
}

function plainFolder(repo, folder) {
  let at = repo;
  for (const part of path.relative(repo, folder).split(path.sep)) {
    at = path.join(at, part);
    let st;
    try {
      st = fs.lstatSync(at);
    } catch {
      return false;
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
  }
  return true;
}

// Each file is written beside its target and renamed over it, so a link at the target is replaced and never written through.
function stage(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, "wx", 0o644);
  try {
    fs.writeFileSync(fd, data);
  } finally {
    fs.closeSync(fd);
  }
  return tmp;
}

function replaceFiles(pairs) {
  const staged = [];
  try {
    for (const [file, data] of pairs) {
      let st = null;
      try {
        st = fs.lstatSync(file);
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      if (st !== null && st.isDirectory()) throw new Error(`${path.basename(file)} is a folder`);
      staged.push([stage(file, data), file]);
    }
    for (const [tmp, file] of staged) fs.renameSync(tmp, file);
  } catch (err) {
    for (const [tmp] of staged) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // already renamed or never created
      }
    }
    throw new StopError(`could not write: ${oneLine(err.message)}`);
  }
}

// ---- git

function headOf(repo, run) {
  const sym = runGit(repo, ["-C", repo, "symbolic-ref", "--quiet", "HEAD"]);
  if (sym.error) throw new StopError(`git failed: ${oneLine(sym.error.message)}`);
  if (sym.status !== 0) throw new StopError(`HEAD is detached, not the run branch ${run}`);
  if (sym.stdout.replace(/\r?\n$/, "") !== `refs/heads/${run}`) throw new StopError(`HEAD is not the run branch ${run}`);
  const sha = (ref) => {
    const r = runGit(repo, ["-C", repo, "rev-parse", "--verify", ref]);
    const out = r.error || r.status !== 0 ? "" : r.stdout.trim();
    if (!SHA.test(out)) throw new StopError(`git cannot name ${ref}`);
    return out;
  };
  return { commit: sha("HEAD^{commit}"), tree: sha("HEAD^{tree}") };
}

function coherenceFolder(repo) {
  try {
    return runtimeDir("coherence", repo);
  } catch (err) {
    throw new StopError(`the coherence folder cannot be used: ${oneLine(err.message)}`);
  }
}

// ---- range

const ESCAPES = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92, '"': 34 };

// A C-quoted name as git prints it: the escapes above and a three-digit octal byte. Anything else is not one.
function unquote(s, start) {
  const bytes = [];
  let i = start + 1;
  for (;;) {
    if (i >= s.length) return null;
    const ch = s[i];
    if (ch === '"') return { text: Buffer.from(bytes).toString("utf8"), end: i + 1 };
    if (ch === "\\") {
      const next = s[i + 1];
      if (next !== undefined && Object.hasOwn(ESCAPES, next)) {
        bytes.push(ESCAPES[next]);
        i += 2;
      } else if (/^[0-3][0-7][0-7]/.test(s.slice(i + 1, i + 4))) {
        bytes.push(parseInt(s.slice(i + 1, i + 4), 8));
        i += 4;
      } else {
        return null;
      }
    } else {
      const cp = s.codePointAt(i);
      if (cp < 0x20 || cp === 0x7f) return null;
      for (const b of Buffer.from(String.fromCodePoint(cp))) bytes.push(b);
      i += cp > 0xffff ? 2 : 1;
    }
  }
}

// With --no-renames the two halves of a header are the same path, so the split is where they match, and a path that cannot be read this way is null.
function headerPath(rest) {
  if (rest.startsWith('"')) {
    const a = unquote(rest, 0);
    if (a === null || rest[a.end] !== " " || rest[a.end + 1] !== '"') return null;
    const b = unquote(rest, a.end + 1);
    if (b === null || b.end !== rest.length) return null;
    if (!a.text.startsWith("a/") || !b.text.startsWith("b/") || a.text.length <= 2 || a.text.slice(2) !== b.text.slice(2)) return null;
    return a.text.slice(2);
  }
  if (!rest.startsWith("a/")) return null;
  const half = (rest.length - 5) / 2;
  if (!Number.isInteger(half) || half < 1) return null;
  if (rest.slice(2 + half, 5 + half) !== " b/" || rest.slice(2, 2 + half) !== rest.slice(5 + half)) return null;
  return rest.slice(2, 2 + half);
}

function rangeCommand(repo, flags) {
  const run = runOf(flags);
  const folder = runFolderOf(repo, run);
  if (!plainFolder(repo, folder)) throw new StopError("the run folder is missing or holds a link");
  const bytes = readPlain(path.join(folder, "range.diff"), "range.diff", StopError);
  if (bytes === null) throw new StopError("range.diff is missing");
  if (bytes.length === 0) return { kind: "empty", files: [] };
  const files = [];
  // A content line of a diff starts with a space, + or -, so a line that starts with the words below is a header.
  for (const line of bytes.toString("utf8").split("\n")) {
    if (!line.startsWith("diff --git ")) continue;
    const found = headerPath(line.slice("diff --git ".length));
    if (found === null) throw new StopError(`range.diff has a header that cannot be read: ${oneLine(line)}`);
    files.push(found);
  }
  if (files.length === 0) throw new StopError(NO_HEADER);
  // The profile holds the globs the range is judged by, so a range that changes it is source whatever the globs say. Lower case, because a file system that folds case reads another spelling.
  if (files.some((f) => f.toLowerCase() === ".milestone-config/driver.json")) return { kind: "source", files };
  const { sourceGlobs } = readConfig(repo);
  return { kind: files.some((f) => sourceGlobs.some((g) => matchesGlob(g, f))) ? "source" : "documents", files };
}

// ---- write

function checkEntries(list, at, kind) {
  if (!Array.isArray(list)) throw new UsageError(`--result ${at} must be an array`);
  return list.map((e, i) => {
    const here = `${at}[${i}]`;
    if (!isObject(e) || !isText(e.where) || !isText(e.text)) throw new UsageError(`--result ${here} needs a where and a text`);
    if (kind === "review" && !REVIEW_SEVERITIES.includes(e.severity)) throw new UsageError(`--result ${here} has an unknown severity`);
    if (kind === "criteria" && e.severity !== "important") throw new UsageError(`--result ${here} has a severity other than important`);
    return e;
  });
}

function checkCoherence(c) {
  if (c === null) return;
  if (!isObject(c) || !Array.isArray(c.findings) || !Array.isArray(c.proposals)) {
    throw new UsageError("--result coherence must be null or an object with findings and proposals arrays");
  }
  c.findings.forEach((f, i) => {
    if (!isObject(f) || !["symbol", "lens", "where", "what", "citation", "fix"].every((k) => isText(f[k])) || !SIZES.includes(f.size)) {
      throw new UsageError(`--result coherence.findings[${i}] lacks a text field or holds an unknown size`);
    }
  });
  c.proposals.forEach((p, i) => {
    const strings = (v) => Array.isArray(v) && v.every(isText);
    if (!isObject(p) || !["heading", "rule", "exemplar", "citation"].every((k) => isText(p[k])) || !strings(p.sites) || !strings(p.diverging)) {
      throw new UsageError(`--result coherence.proposals[${i}] lacks a text field, its sites or its diverging list`);
    }
  });
}

// The whole result is checked before the first write.
function checkResult(value) {
  if (!isObject(value)) throw new UsageError("--result must hold a JSON object");
  for (const key of ["review", "coherence", "notices"]) {
    if (!Object.hasOwn(value, key) || value[key] === undefined) throw new UsageError(`--result lacks ${key}`);
  }
  if (!Array.isArray(value.notices) || !value.notices.every((n) => typeof n === "string")) throw new UsageError("--result notices must be an array of strings");
  checkCoherence(value.coherence);
  if (value.review !== null) {
    if (!isObject(value.review)) throw new UsageError("--result review must be null or an object");
    checkEntries(value.review.findings, "review.findings", "review");
    checkEntries(value.review.helpers, "review.helpers", "helpers");
    checkEntries(value.review.criteria, "review.criteria", "criteria");
  }
  return value;
}

function findingsOf(result) {
  const out = [];
  const add = (source, list, severity, pick) => {
    list.forEach((e, i) => {
      const { where, text } = pick(e);
      const sev = severity(e);
      out.push({ id: `${source}-${i + 1}`, source, severity: sev, where, text, mustFix: sev === "important", state: "open" });
    });
  };
  const same = (e) => ({ where: e.where, text: e.text });
  add("review", result.review.findings, (e) => e.severity, same);
  add("helpers", result.review.helpers, () => "minor", same);
  add("criteria", result.review.criteria, () => "important", same);
  const c = result.coherence;
  add("coherence", c === null ? [] : c.findings, (e) => e.size, (e) => ({ where: e.where, text: e.what }));
  add("proposal", c === null ? [] : c.proposals, () => "minor", (e) => ({ where: e.exemplar, text: `${e.heading}: ${e.rule}` }));
  return out;
}

// The layout of the standalone review skill's write-up without its Read at, Scope:, Dropped:, Checked, Reduced grounding and Filing parts.
function writeUpOf(unit, commit, tree, c) {
  const rank = (size) => SIZES.indexOf(size);
  const findings = c.findings
    .map((f, i) => [f, i])
    .sort((x, y) => rank(x[0].size) - rank(y[0].size) || x[1] - y[1])
    .map(([f]) =>
      [
        `- ${fold(f.symbol)} at ${fold(f.where)}: ${fold(f.what)}`,
        `  - Size: ${f.size}, lens: ${fold(f.lens)}`,
        `  - Citation: ${fold(f.citation)}`,
        `  - Fix: ${fold(f.fix)}`,
      ].join("\n"),
    );
  const proposals = c.proposals.map((p) =>
    [
      `- ${fold(p.heading)}: ${fold(p.rule)}`,
      `  - Exemplar: ${fold(p.exemplar)}`,
      `  - Sites: ${p.sites.map(fold).join(", ")}`,
      `  - Diverging: ${p.diverging.length === 0 ? "none" : p.diverging.map(fold).join(", ")}`,
      `  - Citation: ${fold(p.citation)}`,
    ].join("\n"),
  );
  const section = (items) => (items.length === 0 ? "None." : items.join("\n"));
  return `# Coherence: ${unit}\n\nReviewed: ${commit}\nTree: ${tree}\n\n## Findings\n\n${section(findings)}\n\n## Proposals\n\n${section(proposals)}\n`;
}

function writeCommand(repo, flags) {
  const run = runOf(flags);
  if (typeof flags.round !== "string" || !/^[1-9]\d*$/.test(flags.round) || !Number.isSafeInteger(Number(flags.round))) {
    throw new UsageError("--round must be a positive integer");
  }
  const round = Number(flags.round);
  if (typeof flags.result !== "string" || flags.result === "") throw new UsageError("--result <file> is required");
  const bytes = readPlain(path.resolve(flags.result), "--result", UsageError);
  if (bytes === null) throw new UsageError("--result does not exist");
  let value;
  try {
    const text = bytes.toString("utf8");
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    throw new UsageError("--result is not JSON");
  }
  const result = checkResult(value);
  if (typeof value.head !== "string" || !SHA.test(value.head)) {
    throw new UsageError("--result head must be the 40 or 64 character lowercase hex sha of the reviewed commit");
  }

  const { commit, tree } = headOf(repo, run);
  // A commit that landed while the review ran would otherwise be recorded as reviewed.
  if (value.head !== commit) throw new StopError(`the review covered ${value.head} but HEAD is ${commit}`);
  if (result.review === null) throw new StopError("the review failed: its result holds review null");
  const folder = runFolderOf(repo, run);
  if (!plainFolder(repo, folder)) throw new StopError("the run folder is missing or holds a link");

  const findings = findingsOf(result);
  const pairs = [[path.join(folder, "finish.json"), `${JSON.stringify({ commit, tree, round, findings, coherence: result.coherence, notices: result.notices }, null, 2)}\n`]];
  let writeUp = null;
  if (result.coherence !== null) {
    writeUp = path.join(coherenceFolder(repo), `${unitOf(run)}.md`);
    pairs.push([writeUp, writeUpOf(unitOf(run), commit, tree, result.coherence)]);
  }
  replaceFiles(pairs);
  return { commit, tree, round, finish: pairs[0][0], writeUp, findings: findings.length, mustFix: findings.filter((f) => f.mustFix).length };
}

// ---- stamp

function stampCommand(repo, flags) {
  const run = runOf(flags);
  const file = path.join(coherenceFolder(repo), `${unitOf(run)}.md`);
  const bytes = readPlain(file, "the write-up", StopError);
  if (bytes === null) return { stamped: false, writeUp: null };
  const { commit, tree } = headOf(repo, run);
  // Latin-1 keeps every byte as it is, and only the two ASCII lines of the head are rewritten.
  const lines = bytes.toString("latin1").split("\n");
  const heading = lines.findIndex((l) => l.startsWith("## "));
  const head = heading === -1 ? lines.length : heading;
  const at = (prefix) => lines.findIndex((l, i) => i < head && l.startsWith(prefix));
  const reviewed = at("Reviewed: ");
  const treeLine = at("Tree: ");
  if (reviewed === -1 || treeLine === -1) throw new StopError("the write-up lacks its Reviewed: or Tree: line above its first heading");
  const eol = (line) => (line.endsWith("\r") ? "\r" : "");
  lines[reviewed] = `Reviewed: ${commit}${eol(lines[reviewed])}`;
  lines[treeLine] = `Tree: ${tree}${eol(lines[treeLine])}`;
  replaceFiles([[file, Buffer.from(lines.join("\n"), "latin1")]]);
  return { stamped: true, writeUp: file, commit, tree };
}

// ---- entry

function dispatch(argv) {
  const name = argv[0];
  if (typeof name !== "string" || !Object.hasOwn(COMMANDS, name)) throw new UsageError(`unknown subcommand ${oneLine(name ?? "")}`);
  const flags = parseFlags(argv.slice(1), [...COMMANDS[name], "repo"]);
  const repo = resolveRepo(flags.repo);
  if (name === "range") return rangeCommand(repo, flags);
  if (name === "write") return writeCommand(repo, flags);
  return stampCommand(repo, flags);
}

// Exit 0 is a result, 1 a stop, 2 a usage error and 3 a profile error, which prints its message on stderr and nothing on stdout.
function execute(argv) {
  let result;
  try {
    result = dispatch(argv);
  } catch (err) {
    if (err instanceof UsageError) result = { error: err.message };
    else if (err instanceof StopError) result = { stop: err.message };
    else if (err && err.exitCode === EXIT_PROFILE) return { status: EXIT_PROFILE, stdout: "", stderr: `${err.message}\n` };
    else result = { stop: `finish failed: ${oneLine(err && err.message)}` };
  }
  let status = 0;
  if (Object.hasOwn(result, "error")) status = EXIT_USAGE;
  else if (Object.hasOwn(result, "stop")) status = EXIT_STOP;
  return { status, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute, headerPath };

if (require.main === module) main(process.argv.slice(2));
