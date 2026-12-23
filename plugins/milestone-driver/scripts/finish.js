"use strict";

// finish.js: the file side of the review step.
//   range --run <branch> --repo <dir>                                  prints {kind, files} read from range.diff
//   write --run <branch> --round <k> --result <file> --repo <dir>      writes finish.json and, after a coherence run, the coherence write-up
//   light --run <branch> --repo <dir>                                  writes the finish.json of a run that options.json records as light, with no write-up
//   stamp --run <branch> --repo <dir>                                  moves the Reviewed: and Tree: lines of the write-up to HEAD
//   update --run <branch> --round <k> --answers <file> --introduced <file> --repo <dir>   records a fix round in finish.json and stamps the write-up
//   update --record --run <branch> --round <k> --answers <file> --repo <dir>   answers findings from a restated criterion: fixed closes only an issue-file finding whose criterion the edit changed or removed, open reopens a decision finding, restated.json goes, and commit, tree and round stay
// stdout is one JSON line. {"error"} is a usage problem (exit 2), {"stop"} a refusal (exit 1), and a profile error prints on stderr alone (exit 3).

const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../hooks/guard/profile.js");
const { matchesGlob } = require("../hooks/guard/glob.js");
const { readConfig } = require("./read-config.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { RUN_BRANCH, RESTATED, FINDING_STATE, runFolderOf, readRunFile, readRunLog, conflictsOf, validFinish, openMustFix } = require("./engine/state.js");
const { oneLine, isObject, stripBom } = require("./shared/text.js");
const { readPlain: readFile, plainFolder } = require("./shared/files.js");
const { EXIT_PROFILE, UsageError, StopError, statusOf, resolveRepo, parseFlags } = require("./shared/cli.js");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REVIEW_SEVERITIES = ["important", "pre_existing", "nit"];
const CRITERIA_SEVERITIES = ["important", "hand-check"];
const SIZES = ["drift-large", "drift-medium", "drift-small", "drift-trivial"];
const NO_HEADER = "range.diff holds bytes but no diff --git a/ b/ header";
const COMMANDS = {
  range: ["run"],
  write: ["run", "round", "result"],
  light: ["run"],
  stamp: ["run"],
  update: ["run", "round", "answers", "introduced", "record"],
};
const FINISH_KEYS = ["commit", "tree", "round", "findings", "coherence", "notices"];
const FINDING_KEYS = ["id", "source", "severity", "where", "text", "mustFix", "state"];

// One line wherever the layout is a line, because a line break in agent text could open a heading or a Reviewed: line of its own.
const fold = (text) => String(text).replace(/[\s\p{Cc}\u2028\u2029]+/gu, " ").trim();
const isText = (v) => typeof v === "string" && fold(v) !== "";

// ---- arguments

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

// The bytes of a regular file, never followed when it is a link; a missing file is null.
const readPlain = (file, what, Fail) => readFile(file, what, Fail)?.bytes ?? null;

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
    if (kind === "criteria" && !CRITERIA_SEVERITIES.includes(e.severity)) throw new UsageError(`--result ${here} has a severity other than important or hand-check`);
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
  add("criteria", result.review.criteria, (e) => e.severity, same);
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

function roundOf(flags) {
  if (typeof flags.round !== "string" || !/^[1-9]\d*$/.test(flags.round) || !Number.isSafeInteger(Number(flags.round))) {
    throw new UsageError("--round must be a positive integer");
  }
  return Number(flags.round);
}

function writeCommand(repo, flags) {
  const run = runOf(flags);
  const round = roundOf(flags);
  if (typeof flags.result !== "string" || flags.result === "") throw new UsageError("--result <file> is required");
  const bytes = readPlain(path.resolve(flags.result), "--result", UsageError);
  if (bytes === null) throw new UsageError("--result does not exist");
  let value;
  try {
    value = JSON.parse(stripBom(bytes.toString("utf8")));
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

// ---- light

// A light run has no review, and `engine.js ready` still requires a finish.json.
function lightCommand(repo, flags) {
  const run = runOf(flags);
  const { commit, tree } = headOf(repo, run);
  const folder = runFolderOf(repo, run);
  if (!plainFolder(repo, folder)) throw new StopError("the run folder is missing or holds a link");
  const options = readRunFile(repo, folder, "options.json", (v) => isObject(v) && v.light === true && isText(v.reason));
  if (options === null) throw new StopError("options.json is missing, cannot be read or does not record a light run with a reason");
  // A light run has no review to find such a finding again, so replacing it would merge the bug or drop its conflict line from the pull request body.
  const findings = readRunFile(repo, folder, "finish.json", validFinish)?.findings ?? [];
  const held = [...openMustFix(findings), ...findings.filter((f) => f.state === "decision")];
  if (held.length > 0) throw new StopError(`finish.json holds ${oneLine(held.map((f) => f.id).join(", "))}, which a light run has no review to settle: run without --light`);
  const finishFile = path.join(folder, "finish.json");
  const notices = [`Light run: ${options.reason}. No triage, code review or full test suite ran.`];
  replaceFiles([[finishFile, `${JSON.stringify({ commit, tree, round: 1, findings: [], coherence: null, notices }, null, 2)}\n`]]);
  return { commit, tree, round: 1, finish: finishFile, writeUp: null, findings: 0, mustFix: 0 };
}

// ---- stamp

// The write-up's bytes with the two head lines moved to commit and tree. Latin-1 keeps every other byte as it is.
function stampedBytes(bytes, commit, tree) {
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
  return Buffer.from(lines.join("\n"), "latin1");
}

// A write-up that finish.json does not record as a coherence run is another run's, and stamping it would record a review that never happened. Only a missing finish.json records none: one that is not JSON or not the known shape is a stop that names the file, because `ready` stamps only after its own check passed, so a file that only this check rejects must not pass silently.
function coherenceRecorded(repo, run) {
  const bytes = readPlain(path.join(runFolderOf(repo, run), "finish.json"), "finish.json", StopError);
  if (bytes === null) return false;
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new StopError("finish.json is not JSON");
  }
  return checkFinish(parsed).coherence !== null;
}

function stampCommand(repo, flags) {
  const run = runOf(flags);
  const file = path.join(coherenceFolder(repo), `${unitOf(run)}.md`);
  const bytes = readPlain(file, "the write-up", StopError);
  if (bytes === null || !coherenceRecorded(repo, run)) return { stamped: false, writeUp: null };
  const { commit, tree } = headOf(repo, run);
  replaceFiles([[file, stampedBytes(bytes, commit, tree)]]);
  return { stamped: true, writeUp: file, commit, tree };
}

// ---- update

function inputFile(flags, name) {
  if (typeof flags[name] !== "string" || flags[name] === "") throw new UsageError(`--${name} <file> is required`);
  const bytes = readPlain(path.resolve(flags[name]), `--${name}`, StopError);
  if (bytes === null) throw new StopError(`--${name} does not exist`);
  try {
    return JSON.parse(stripBom(bytes.toString("utf8")));
  } catch {
    throw new StopError(`--${name} is not JSON`);
  }
}

// A gate answer names no finding because gates.json holds the gates, a merge answer names none because a merge conflict of `ready` enters the fix list as merge-<k>, and a ci answer names none because red checks enter the fix list as ci-<pr>, so each is skipped after its shape is checked. checkFinish refuses a finding with such an id, so a skipped answer never hides a real one.
const LIST_ONLY_ID = /^(?:gate|merge|ci)-/;

// Under --record an answer is fixed or open and names a finding, so a decision answer and a list-only id are stops: the record path has no fix round to settle either.
function checkAnswers(list, record = false) {
  if (!Array.isArray(list)) throw new StopError("--answers must hold a JSON array");
  const seen = new Set();
  const answers = [];
  list.forEach((a, i) => {
    if (!isObject(a) || !isText(a.id)) throw new StopError(`--answers[${i}] needs an id`);
    if (!FINDING_STATE.includes(a.state)) throw new StopError(`--answers[${i}] has an unknown state`);
    if (record && a.state === "decision") throw new StopError(`--answers[${i}] has a state other than fixed or open, which --record takes`);
    if (LIST_ONLY_ID.test(a.id)) {
      if (record) throw new StopError(`--answers[${i}] names a gate-, merge- or ci- id, which --record does not take`);
      return;
    }
    if (seen.has(a.id)) throw new StopError(`--answers holds two answers for ${oneLine(a.id)}`);
    seen.add(a.id);
    answers.push({ id: a.id, state: a.state });
  });
  return answers;
}

function checkIntroduced(list) {
  if (!Array.isArray(list)) throw new StopError("--introduced must hold a JSON array");
  return list.map((e, i) => {
    if (!isObject(e) || !isText(e.where) || !isText(e.text)) throw new StopError(`--introduced[${i}] needs a where and a text`);
    return { where: e.where, text: e.text };
  });
}

function checkFinish(value) {
  const shape = (o, keys) => isObject(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
  const bad = (why) => {
    throw new StopError(`finish.json is not the known shape: ${why}`);
  };
  if (!shape(value, FINISH_KEYS)) bad("its keys are not commit, tree, round, findings, coherence and notices");
  if (!SHA.test(String(value.commit)) || !SHA.test(String(value.tree))) bad("commit or tree is not a sha");
  if (!Number.isSafeInteger(value.round) || value.round < 1) bad("round is not a positive integer");
  if (!Array.isArray(value.findings)) bad("findings is not an array");
  if (value.coherence !== null && !isObject(value.coherence)) bad("coherence is neither null nor an object");
  if (!Array.isArray(value.notices) || !value.notices.every((n) => typeof n === "string")) bad("notices is not an array of strings");
  const ids = new Set();
  value.findings.forEach((f, i) => {
    const text = ["id", "source", "severity", "where", "text"];
    if (!shape(f, FINDING_KEYS) || !text.every((k) => typeof f[k] === "string") || typeof f.mustFix !== "boolean" || !FINDING_STATE.includes(f.state)) bad(`findings[${i}]`);
    if (LIST_ONLY_ID.test(f.id)) bad(`findings[${i}] has an id with the reserved prefix gate-, merge- or ci-`);
    if (ids.has(f.id)) bad(`findings[${i}] repeats an id`);
    ids.add(f.id);
  });
  return value;
}

function loadFinish(repo, run) {
  const folder = runFolderOf(repo, run);
  if (!plainFolder(repo, folder)) throw new StopError("the run folder is missing or holds a link");
  const finishFile = path.join(folder, "finish.json");
  const bytes = readPlain(finishFile, "finish.json", StopError);
  if (bytes === null) throw new StopError("finish.json is missing");
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new StopError("finish.json is not JSON");
  }
  return { folder, finishFile, file: checkFinish(parsed) };
}

// A fixed answer under --record closes only a finding on an issue file of the run folder, and only one about a criterion that the writer's edit changed or removed. The guard sits here and not in the skill, because a script keeps the record path from closing a finding on code or on a criterion the edit left alone. It returns the reason a fixed answer is refused, or null.
//   - The prefix is built as brief.js builds the path, and the words after it are the opening words of the criterion, with or without the parentheses of `path (anchor)`. The edit left the criterion alone while the issue file still holds those words.
//   - The heading of the criteria section is the anchor of a missing `Cause:` line, and no edit of words makes a destination run, so a finding that names either stays open. The destination names of the profile are compared as written in the finding's text.
function closeProblem(repo, folder, held) {
  const prefix = path.join(folder, "issue-");
  const m = held.where.startsWith(prefix) ? /^([1-9]\d*)\.md(?: ([\s\S]*))?$/.exec(held.where.slice(prefix.length)) : null;
  if (m === null) return "whose where is not an issue file of the run folder: --record never closes a finding on code";
  const [, n, rest = ""] = m;
  const words = fold(rest.startsWith("(") && rest.endsWith(")") ? rest.slice(1, -1) : rest);
  if (words === "") return "whose where names no criterion after the issue file: --record closes only a finding about a criterion the edit changed or removed";
  const destinations = readConfig(repo).testDestinations;
  const named = isObject(destinations) && Object.keys(destinations).some((name) => held.text.includes(name));
  if (words === "## Acceptance criteria" || held.text.includes("Cause:") || named) return "a finding about a Cause: line or a destination run: an edit of the body meets neither";
  const bytes = readPlain(path.join(folder, `issue-${n}.md`), `issue-${n}.md`, StopError);
  if (bytes === null) return `whose issue-${n}.md is missing`;
  if (bytes.toString("utf8").includes(words)) return `whose criterion still opens with "${oneLine(words)}" in issue-${n}.md: --record closes only a finding about a criterion the edit changed or removed`;
  return null;
}

// No git HEAD, no coherence folder and no write-up are read: commit, tree and round stay as read, so the gates.json of that tree stays valid and the write-up's Reviewed: and Tree: lines still name the tree.
function recordCommand(repo, flags, run, round) {
  if (Object.hasOwn(flags, "introduced")) throw new StopError("--introduced cannot be given with --record, because --record adds no finding");
  const answers = checkAnswers(inputFile(flags, "answers"), true);
  const { folder, finishFile, file } = loadFinish(repo, run);
  if (round !== file.round) throw new StopError(`--round ${round} is not the round ${file.round} of finish.json: the record answers the round the finding was made in`);
  const byId = new Map(file.findings.map((f) => [f.id, f]));
  for (const a of answers) {
    const held = byId.get(a.id);
    if (held === undefined) throw new StopError(`--answers names ${oneLine(a.id)}, which finish.json does not hold`);
    const problem = a.state === "fixed" ? closeProblem(repo, folder, held) : null;
    if (problem !== null) throw new StopError(`--answers closes ${oneLine(a.id)}, ${problem}`);
    if (a.state === "open" && held.state !== "decision") throw new StopError(`--answers reopens ${oneLine(a.id)}, which is not in state decision`);
  }
  if (answers.length > 0) {
    const states = new Map(answers.map((a) => [a.id, a.state]));
    const findings = file.findings.map((f) => (states.has(f.id) ? { ...f, state: states.get(f.id) } : f));
    replaceFiles([[finishFile, `${JSON.stringify({ ...file, findings }, null, 2)}\n`]]);
  }
  // Removed last, so a call that stopped above leaves the restated issues listed for the next brief. A file that is already gone is the same answer.
  fs.rmSync(path.join(folder, RESTATED), { force: true });
  return { commit: file.commit, tree: file.tree, round: file.round, finish: finishFile, writeUp: null, answered: answers.length, introduced: 0 };
}

// A decision answer holds only with the `Conflict: <id>` line of its finding in the run branch log, because `ready` stops on a decision finding that has none and nothing else would clear it. Without the line the finding is open again, and the next round builds it or writes the line.
function answerStates(repo, run, answers) {
  const decided = answers.some((a) => a.state === "decision");
  const conflicts = decided ? conflictsOf(readRunLog(repo, readConfig(repo), `refs/heads/${run}`)) : null;
  return new Map(answers.map((a) => [a.id, a.state === "decision" && !conflicts.has(a.id) ? "open" : a.state]));
}

// Everything is checked before the first write, and finish.json and the stamped write-up move in one replaceFiles call.
function updateCommand(repo, flags) {
  const run = runOf(flags);
  const round = roundOf(flags);
  if (flags.record) return recordCommand(repo, flags, run, round);
  const answers = checkAnswers(inputFile(flags, "answers"));
  const introduced = checkIntroduced(inputFile(flags, "introduced"));
  const { finishFile, file } = loadFinish(repo, run);
  if (round < file.round) throw new StopError(`--round ${round} is below the round ${file.round} of finish.json: the input is stale`);
  const byId = new Map(file.findings.map((f) => [f.id, f]));
  for (const a of answers) if (!byId.has(a.id)) throw new StopError(`--answers names ${oneLine(a.id)}, which finish.json does not hold`);
  const added = [];
  const again = new Set();
  introduced.forEach((e, i) => {
    const id = `verify-${round}-${i + 1}`;
    const held = byId.get(id);
    if (held === undefined) {
      added.push({ id, source: "review", severity: "important", where: e.where, text: e.text, mustFix: true, state: "open" });
    } else if (held.where !== e.where || held.text !== e.text) {
      throw new StopError(`finish.json already holds ${id} with other text`);
    } else if (!answers.some((a) => a.id === id)) {
      // The review found the same problem again, so a held entry that an earlier round marked fixed is open. checkFinish allows any boolean in mustFix, so it is set too.
      again.add(id);
    }
  });

  const { commit, tree } = headOf(repo, run);
  const states = answerStates(repo, run, answers);
  const settled = (f) => (states.has(f.id) ? { ...f, state: states.get(f.id) } : again.has(f.id) ? { ...f, state: "open", mustFix: true } : f);
  const findings = [...file.findings.map(settled), ...added];
  const pairs = [[finishFile, `${JSON.stringify({ ...file, commit, tree, round, findings }, null, 2)}\n`]];
  const writeUp = path.join(coherenceFolder(repo), `${unitOf(run)}.md`);
  const current = file.coherence === null ? null : readPlain(writeUp, "the write-up", StopError);
  if (current !== null) pairs.push([writeUp, stampedBytes(current, commit, tree)]);
  replaceFiles(pairs);
  return { commit, tree, round, finish: finishFile, writeUp: current === null ? null : writeUp, answered: answers.length, introduced: introduced.length };
}

// ---- entry

// --record takes no value, but parseFlags demands one for every name it lists, so the token leaves argv before parseFlags runs. A value or a second token is a usage error, because a half-read flag must not answer findings.
function takeRecord(rest) {
  const at = rest.flatMap((arg, i) => (arg === "--record" || arg.startsWith("--record=") ? [i] : []));
  if (at.length === 0) return { rest, record: false };
  if (at.length > 1) throw new UsageError("--record given twice");
  if (rest[at[0]] !== "--record") throw new UsageError("--record takes no value");
  return { rest: rest.filter((_, i) => i !== at[0]), record: true };
}

function dispatch(argv) {
  const name = argv[0];
  if (typeof name !== "string" || !Object.hasOwn(COMMANDS, name)) throw new UsageError(`unknown subcommand ${oneLine(name ?? "")}`);
  const taken = name === "update" ? takeRecord(argv.slice(1)) : { rest: argv.slice(1), record: false };
  const flags = parseFlags(taken.rest, [...COMMANDS[name], "repo"]);
  if (taken.record) flags.record = true;
  const repo = resolveRepo(flags.repo);
  if (name === "range") return rangeCommand(repo, flags);
  if (name === "write") return writeCommand(repo, flags);
  if (name === "light") return lightCommand(repo, flags);
  if (name === "update") return updateCommand(repo, flags);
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
  return { status: statusOf(result), stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
