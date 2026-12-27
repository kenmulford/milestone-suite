"use strict";

// version.js --repo <dir> --run <branch> --title <milestone title>
// Resolves the version the run sets in every file of `versionFiles` (the root .claude-plugin/plugin.json when the key is absent) and records it in <run folder>/version.json as {to, title, files}. It writes no target, because `ready` makes the version commit after its merge of the integration branch and sets the files then.
// A title with a plain X.Y.Z version names a bump, which is applied to the highest version the targets hold on origin/<integrationBranch>, so a milestone that began before another one merged never sets a version the integration branch already holds.
// A milestone that ships in two runs is bumped once: when the integration branch holds the version that an earlier run of the milestone recorded and that run merged, that version stands and the record says so in `shipped`.
// It reads every target of the branch before it records anything, so a target that cannot be set stops the run with nothing recorded.
// stdout is one JSON line. {"ok", "action"} is a result (exit 0), {"stop"} a refusal (exit 1), {"error"} a usage problem (exit 2), and a profile error prints on stderr alone (exit 3).

const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { readConfig } = require("./read-config.js");
const { rangeHoldsChange, writeAtomic } = require("./changelog.js");
const { ProbeError, RUN_BRANCH, runFolderOf, readRunFile, mergedPullRequests } = require("./engine/state.js");
const { start } = require("./shared/git.js");
const { folderName } = require("./shared/run-folder.js");
const { oneLine, isObject, stripBom } = require("./shared/text.js");
const { lstatOrNull, plainFolder, readPlain, writeAtomic: writeText } = require("./shared/files.js");
const { EXIT_PROFILE, UsageError, StopError, statusOf, resolveRepo, parseFlags } = require("./shared/cli.js");

const FLAGS = ["repo", "run", "title"];
const MANIFEST = ".claude-plugin/plugin.json";
const DEFAULT_TARGET = [MANIFEST, { json: ["/version"] }];
const RECORD = "version.json";
const NO_FILES = "no version files: set versionFiles in driver.json";
// A JSON file is held as latin1 beside its parsed form, so the bytes outside a version value stay as they are.
const BOM = "ï»¿";
const BLANK = /[ \t\r\n]/;
// A pattern target is decoded strictly and keeps its BOM, so the bytes it writes back are the bytes it read.
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const skipped = (note) => (note === undefined ? { ok: true, action: "skipped" } : { ok: true, action: "skipped", note });

// ---- the title

const PART = "(?:0|[1-9][0-9]*)";
// A prerelease or build identifier is non-empty and ends in a letter or digit, so a dot or hyphen that ends the title stays out of the version.
const IDENT = "[0-9A-Za-z-]*[0-9A-Za-z]";
const CANDIDATE = new RegExp(`[vV]?${PART}(?:\\.${PART}){1,3}(?:-${IDENT}(?:\\.${IDENT})*)?(?:\\+${IDENT}(?:\\.${IDENT})*)?`, "g");
const TOUCHES = /[0-9A-Za-z.]/;

// Every span of the title that names a version, in order: {version, start, end, marked}, where marked is true for a v in front. A candidate with a letter, digit or dot against either end is no candidate, which is how 1.02.3, 1.2.3abc and 1.2.3.4.5 name none.
function titleSpans(title) {
  const found = [];
  for (const m of title.matchAll(CANDIDATE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (start > 0 && TOUCHES.test(title[start - 1])) continue;
    if (end < title.length && TOUCHES.test(title[end])) continue;
    const marked = /^[vV]/.test(m[0]);
    const body = marked ? m[0].slice(1) : m[0];
    const core = /^[0-9.]+/.exec(body)[0];
    const parts = core.split(".").length;
    // A bare number is also a section number, a date or a count, so it counts only where a version stands: at either end, and a bare 2-part one only as the whole title.
    const edge = start === 0 || end === title.length;
    if (!marked && !(parts === 2 ? start === 0 && end === title.length : edge)) continue;
    const version = parts === 2 ? `${core}.0${body.slice(core.length)}` : body;
    found.push({ version, start, end, marked });
  }
  return found;
}

// The versions a title names, each once and in order.
const versionsOf = (title) => [...new Set(titleSpans(title).map((s) => s.version))];

// The title with each span of its one version written as `to`, a v marker and every other byte kept.
function retitle(title, to) {
  let out = title;
  for (const s of titleSpans(title).sort((a, b) => b.start - a.start)) out = `${out.slice(0, s.start)}${s.marked ? title[s.start] : ""}${to}${out.slice(s.end)}`;
  return out;
}

// ---- the order of versions

const SPLIT = /^([0-9]+(?:\.[0-9]+)*)(?:-([^+]*))?(?:\+.*)?$/;

// Numeric parts left to right with a missing one as 0; at equal numbers a prerelease sorts below its release. Build metadata takes no part, and a string that is no version is never below another.
function isBelow(to, from) {
  const a = SPLIT.exec(to);
  const b = SPLIT.exec(from);
  if (a === null || b === null) return false;
  const x = a[1].split(".").map(BigInt);
  const y = b[1].split(".").map(BigInt);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? 0n;
    const q = y[i] ?? 0n;
    if (p !== q) return p < q;
  }
  return a[2] !== undefined && b[2] === undefined;
}

// The highest of the versions, or null for none.
const highestOf = (values) => values.reduce((high, v) => (high === null || isBelow(high, v) ? v : high), null);

// ---- the version set

const PLAIN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

// The title's version names a bump: X.0.0 a major one, X.Y.0 a minor one and X.Y.Z with Z above 0 a patch one. The bump is applied to `held`, the highest version the targets hold on the integration branch, and the title's version stands when it is higher, so a milestone whose predecessor never shipped keeps its title. A version with a prerelease or build part, or with other than three numeric parts, names no bump and is set as the title has it.
function versionSet(titleVersion, held) {
  const m = PLAIN.exec(titleVersion);
  if (m === null || held === null || isBelow(held, titleVersion)) return titleVersion;
  const [, minor, patch] = m.slice(1).map(BigInt);
  const [a, b = 0n, c = 0n] = /^[0-9]+(?:\.[0-9]+)*/.exec(held)[0].split(".").map(BigInt);
  const next = patch > 0n ? [a, b, c + 1n] : minor > 0n ? [a, b + 1n, 0n] : [a + 1n, 0n, 0n];
  return next.join(".");
}

// ---- the manifest

const skipBlank = (s, i) => {
  while (i < s.length && BLANK.test(s[i])) i++;
  return i;
};

// s[i] is the opening quote; returns the index after the closing one.
function endOfString(s, i) {
  for (i++; s[i] !== '"'; i++) if (s[i] === "\\") i++;
  return i + 1;
}

function endOfValue(s, i) {
  if (s[i] === '"') return endOfString(s, i);
  if (s[i] === "{" || s[i] === "[") {
    for (let depth = 0; ; i++) {
      if (s[i] === '"') i = endOfString(s, i) - 1;
      else if (s[i] === "{" || s[i] === "[") depth++;
      else if ((s[i] === "}" || s[i] === "]") && --depth === 0) return i + 1;
    }
  }
  while (i < s.length && !/[,}\]\t\r\n ]/.test(s[i])) i++;
  return i;
}

const utf8 = (latin1) => Buffer.from(latin1, "latin1").toString("utf8");

// The members of the object or the elements of the array at s[i], each as its key (an array element's index as a decimal string) and the start of its value. The text has parsed as JSON already.
function children(s, i) {
  const object = s[i] === "{";
  const close = object ? "}" : "]";
  const out = [];
  i = skipBlank(s, i + 1);
  while (s[i] !== close) {
    if (s[i] === ",") {
      i = skipBlank(s, i + 1);
      continue;
    }
    let key = String(out.length);
    if (object) {
      const keyEnd = endOfString(s, i);
      key = JSON.parse(utf8(s.slice(i, keyEnd)));
      i = skipBlank(s, skipBlank(s, keyEnd) + 1);
    }
    out.push({ key, start: i });
    i = skipBlank(s, endOfValue(s, i));
  }
  return out;
}

// The span of the value that the steps of a pointer name from the value at s[i]. Keys are matched as parsed, so a nested key and text inside a string are never matched, and the last of a repeated key is the one JSON.parse keeps.
function spanAt(s, i, steps) {
  if (steps.length === 0) return { start: i, end: endOfValue(s, i) };
  if (s[i] !== "{" && s[i] !== "[") return null;
  const hits = children(s, i).filter((c) => c.key === steps[0]);
  return hits.length === 0 ? null : spanAt(s, hits[hits.length - 1].start, steps.slice(1));
}

// ---- the targets

const stop = (file, reason) => new StopError(`${oneLine(file)}: ${reason}`);
const stopNotVersion = (file, value) => stop(file, `${oneLine(JSON.stringify(value))} is not a version`);

// Each reader returns the text it edited with the encoding to write it back in, and the span of every version in it: {start, end, value, wrap}, where wrap is the quote that a JSON string value keeps around the new one.
function readJson(name, bytes, pointers) {
  let parsed;
  try {
    parsed = JSON.parse(stripBom(bytes.toString("utf8")));
  } catch {
    throw stop(name, "is not valid JSON");
  }
  if (!isObject(parsed)) throw stop(name, "is not a JSON object");
  const text = bytes.toString("latin1");
  const root = skipBlank(text, text.startsWith(BOM) ? BOM.length : 0);
  const spans = [];
  for (const pointer of pointers) {
    // RFC 6901: ~1 is read before ~0, so ~01 is the two characters ~1.
    const steps = pointer.slice(1).split("/").map((step) => step.replace(/~1/g, "/").replace(/~0/g, "~"));
    const span = spanAt(text, root, steps);
    if (span === null || text[span.start] !== '"') throw stop(name, `${oneLine(pointer)} holds no string`);
    const value = JSON.parse(utf8(text.slice(span.start, span.end)));
    if (!SPLIT.test(value)) throw stopNotVersion(name, value);
    if (!spans.some((s) => s.start === span.start)) spans.push({ ...span, value, wrap: '"' });
  }
  return { text, encoding: "latin1", spans };
}

function readPattern(name, bytes, source) {
  let text;
  try {
    text = UTF8.decode(bytes);
  } catch {
    throw stop(name, "is not valid UTF-8");
  }
  const spans = [];
  // The d flag only adds the indices of each group to a match.
  for (const m of text.matchAll(new RegExp(source, "gmd"))) {
    const value = m[1] ?? "";
    if (!SPLIT.test(value)) throw stopNotVersion(name, value);
    const [start, end] = m.indices[1];
    spans.push({ start, end, value, wrap: "" });
  }
  if (spans.length === 0) throw stop(name, "the pattern matches nothing");
  return { text, encoding: "utf8", spans };
}

// `value` is the highest version the file holds, which is the one compared with the title's.
function parseTarget(name, bytes, edit) {
  const found = Object.hasOwn(edit, "json") ? readJson(name, bytes, edit.json) : readPattern(name, bytes, edit.pattern);
  return { ...found, value: highestOf(found.spans.map((s) => s.value)) };
}

function readTarget(repo, [name, edit]) {
  const file = path.join(repo, name);
  // readPlain guards the file and not its folder, and a write through a linked folder lands outside the repo.
  if (!plainFolder(repo, path.dirname(file))) throw stop(name, "its folder is a link or no folder");
  let read;
  try {
    read = readPlain(file, name, StopError);
  } catch {
    throw stop(name, "is a link, no regular file or cannot be read");
  }
  if (read === null) throw stop(name, "no such file");
  return { name, file, mode: read.mode, bytes: read.bytes, ...parseTarget(name, read.bytes, edit) };
}

// A manifest whose folder is a link or no folder counts as present, so that it stops where it is read and does not pass for a repo with no targets.
function targetsOf(repo, config) {
  if (config.versionFiles != null) return Object.entries(config.versionFiles);
  const file = path.join(repo, ".claude-plugin", "plugin.json");
  const folder = path.dirname(file);
  const present = lstatOrNull(file) !== null || (lstatOrNull(folder) !== null && !plainFolder(repo, folder));
  return present ? [DEFAULT_TARGET] : [];
}

function readTargets(repo, config) {
  return targetsOf(repo, config)
    .map((target) => readTarget(repo, target))
    .map(({ name, value, spans }) => ({ path: name, value, values: spans.map((s) => s.value) }));
}

// The spans are cut from the end, so each start stays valid while the ones before it are replaced. `to` holds only digits, letters, `.`, `-` and `+`, so it needs no escape inside the quotes.
function rewrite(target, to) {
  let text = target.text;
  for (const s of [...target.spans].sort((a, b) => b.start - a.start)) {
    if (s.value !== to) text = `${text.slice(0, s.start)}${s.wrap}${to}${s.wrap}${text.slice(s.end)}`;
  }
  return Buffer.from(text, target.encoding);
}

// Writes every target that differs from `to` and returns the names it wrote, none when every target holds `to` already. Every target is read before any is written, so a target that cannot be set changes nothing, and a target that cannot be written puts back the ones before it.
function setTargets(repo, config, to) {
  const targets = targetsOf(repo, config).map((entry) => readTarget(repo, entry));
  const differing = targets.filter((t) => t.spans.some((s) => s.value !== to));
  const written = [];
  try {
    for (const t of differing) {
      try {
        writeAtomic(t.file, rewrite(t, to), t.mode, t.name);
      } catch {
        throw stop(t.name, "cannot be written");
      }
      written.push(t);
    }
  } catch (err) {
    // A target that cannot be put back keeps its new value. The stop still names the write that failed first, and `kept` tells the caller which files it has to restore, because a call that throws returns no paths.
    err.kept = [];
    for (const t of written.reverse()) {
      try {
        writeAtomic(t.file, t.bytes, t.mode, t.name);
      } catch {
        err.kept.push(t.name);
      }
    }
    throw err;
  }
  return differing.map((t) => t.name);
}

// The bytes setTargets writes over `bytes` of the target `name` when the version set is `to`, or null when the profile has no such target. A file that holds no version throws the StopError of parseTarget. `ready` compares them with a commit that claims to be its version commit, because the subject of a commit proves nothing about its content.
function versionedBytes(repo, config, name, bytes, to) {
  const entry = targetsOf(repo, config).find(([n]) => n === name);
  return entry === undefined ? null : rewrite(parseTarget(name, bytes, entry[1]), to);
}

// ---- the integration branch

// The bytes of `name` in the tree of `ref`, or null when the tree holds no such path. A link or a folder there is no version file.
function blobAt(spawn, repo, ref, name) {
  const git = (args) => {
    try {
      return start({ spawn, repo }, args);
    } catch (err) {
      if (err instanceof ProbeError) throw new StopError(err.message);
      throw err;
    }
  };
  const shown = ref.replace(/^refs\/remotes\//, "");
  const listed = git(["ls-tree", "-z", "--full-tree", ref, "--", name]);
  if (listed.status !== 0) throw stop(name, `cannot be read on ${shown}`);
  if (listed.out === "") return null;
  const m = /^([0-7]+) (\S+) ([0-9a-f]{40,64})\t/.exec(listed.out);
  if (m === null || m[2] !== "blob" || m[1] === "120000") throw stop(name, `is a link or no regular file on ${shown}`);
  const blob = git(["cat-file", "blob", m[3]]);
  if (blob.status !== 0) throw stop(name, `cannot be read on ${shown}`);
  return Buffer.from(blob.bytes);
}

// [{name, value}] for each target that origin/<integration> holds, with the highest version of the file as `value`. The branch's own files never enter, because a read after the version commit would bump twice, and a target that is absent there holds no version.
function readHeld(spawn, repo, config, integration) {
  const ref = `refs/remotes/origin/${integration}`;
  const held = [];
  for (const [name, edit] of targetsOf(repo, config)) {
    const bytes = blobAt(spawn, repo, ref, name);
    if (bytes !== null) held.push({ name, value: parseTarget(name, bytes, edit).value });
  }
  return held;
}

const highest = (held) => highestOf(held.map((f) => f.value));

const validRecord = (v) => isObject(v) && typeof v.to === "string" && PLAIN.test(v.to);

// The run folders of the pull requests that merged for milestone `number`. A run folder outlives its run and a run that never merged leaves one too, so only a merged head vouches for the record in it.
function mergedFolders(repo, config, number) {
  try {
    return new Set(mergedPullRequests(repo, config, { kind: "milestone", number }, [], false).map((p) => folderName(p.head)));
  } catch (err) {
    if (err instanceof ProbeError) throw new StopError(err.message);
    throw err;
  }
}

// The highest version that an earlier run of this milestone recorded, read from the version.json of every other run folder of the milestone number whose run merged, or null. The run branch of a run that never merged keeps its name and so its folder, which this call has emptied already, but a rename of the milestone gives the next run another folder and leaves the old record behind, so a folder counts only when a merged pull request has its name as its head. A record that is no plain version, a folder that is a link or case-folded and a number that only starts the same, such as 66 for 6, are never read. The merged pull requests are read only when a record is there to check.
function earlierVersion(repo, config, run) {
  const m = /^milestone-([1-9][0-9]*)(?:-|$)/.exec(run);
  if (m === null) return null;
  const driver = path.dirname(runFolderOf(repo, run));
  if (!plainFolder(repo, driver)) return null;
  const same = new RegExp(`^milestone-${m[1]}(?:-|$)`);
  let names;
  try {
    names = fs.readdirSync(driver);
  } catch {
    return null;
  }
  const recorded = [];
  for (const name of names) {
    if (name === folderName(run) || !same.test(name)) continue;
    const record = readRunFile(repo, path.join(driver, name), RECORD, validRecord);
    if (record !== null) recorded.push({ name, to: record.to });
  }
  if (recorded.length === 0) return null;
  const ran = mergedFolders(repo, config, Number(m[1]));
  return highestOf(recorded.filter((r) => ran.has(r.name)).map((r) => r.to));
}

// What `ready` sets from the record of the last call and the integration branch as it is now. The record's title carries the version it set, which only grows, and a bump keeps its kind, so the title's bump is the same one on every call. A record whose title holds no plain version is set as it stands and stops when the integration branch holds a higher one. A record with `shipped` is one of a run that found the version of an earlier run of the milestone on the integration branch: the milestone has taken its bump, so the version that branch holds stands, and a branch that no longer holds that ship is planned from the title as any other.
function replan(record, held) {
  const top = highest(held);
  if (typeof record.shipped === "string" && SPLIT.test(record.shipped) && top !== null && !isBelow(top, record.shipped)) return { to: top, title: record.title };
  const [titleVersion] = typeof record.title === "string" ? versionsOf(record.title) : [];
  if (titleVersion === undefined || !PLAIN.test(titleVersion)) {
    const ahead = held.find((f) => isBelow(record.to, f.value));
    if (ahead !== undefined) throw new StopError(`${oneLine(ahead.name)} holds ${ahead.value}, the title names ${record.to}`);
    return { to: record.to, title: record.title };
  }
  const to = versionSet(titleVersion, highest(held));
  return { to, title: to === titleVersion ? record.title : retitle(record.title, to) };
}

const relative = (repo, file) => path.relative(repo, file).split(path.sep).join("/");

// ---- entry

function dispatch(argv, options) {
  const flags = parseFlags(argv, FLAGS);
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  if (typeof flags.title !== "string" || /^[ \t]*$/.test(flags.title)) throw new UsageError("--title <milestone title> is required");
  if (/[\r\n\u2028\u2029\0]/.test(flags.title)) throw new UsageError("--title must be one line");
  const repo = resolveRepo(flags.repo);
  const spawn = options.spawn ?? ((...args) => childProcess.spawnSync(...args));

  const config = readConfig(repo);

  // A write or a delete through a linked folder lands outside the repo, so a run folder with a link in it is left alone. version.json goes first, so every result but a resolved one leaves none.
  const folder = runFolderOf(repo, flags.run);
  const record = path.join(folder, RECORD);
  const folderOk = plainFolder(repo, folder);
  if (folderOk) {
    try {
      fs.rmSync(record, { force: true });
    } catch {
      throw stop(relative(repo, record), "cannot be removed");
    }
  }

  if (config.versioning === false) return skipped();
  const entries = targetsOf(repo, config);
  if (entries.length === 0) return skipped(config.versioning === true ? NO_FILES : undefined);
  if (!rangeHoldsChange(spawn, repo, config.integrationBranch, flags.run)) return skipped();

  const title = flags.title.replace(/^[ \t]+|[ \t]+$/g, "");
  const found = versionsOf(title);
  if (found.length === 0) return skipped(config.versioning === true ? "no version in the title" : undefined);
  if (found.length > 1) return skipped(`two versions in the title: ${found[0]}, ${found[1]}`);
  const named = found[0];

  // Every target is read before anything is recorded, so a target that cannot be set stops the run.
  const targets = entries.map((entry) => readTarget(repo, entry));
  let to = named;
  // `shipped` is the version an earlier run of this milestone recorded and merged, when the integration branch holds it already. The title then names a bump that was applied, so the integration branch's own version stands and the milestone is neither bumped again nor renamed.
  let shipped;
  if (PLAIN.test(named)) {
    const held = highest(readHeld(spawn, repo, config, config.integrationBranch));
    const earlier = earlierVersion(repo, config, flags.run);
    if (held !== null && earlier !== null && !isBelow(held, earlier)) {
      to = held;
      shipped = earlier;
    } else {
      to = versionSet(named, held);
    }
  } else {
    const ahead = targets.find((t) => isBelow(named, t.value));
    if (ahead !== undefined) return skipped(`${named} is below ${ahead.value} in ${oneLine(ahead.name)}`);
  }
  if (!folderOk) throw new StopError("the run folder is missing or holds a link");

  const files = targets.map((t) => t.name);
  const renamed = to === named || shipped !== undefined ? title : retitle(title, to);
  const resolved = { to, title: renamed, files, ...(shipped === undefined ? {} : { shipped }) };
  try {
    writeText(record, `${JSON.stringify(resolved, null, 2)}\n`, StopError);
  } catch {
    throw stop(relative(repo, record), "cannot be written");
  }
  return { ok: true, action: "resolved", ...resolved };
}

// Exit 0 is a result, 1 a stop, 2 a usage error and 3 a profile error, which prints its message on stderr and nothing on stdout.
function execute(argv, options = {}) {
  let result;
  try {
    result = dispatch(argv, options);
  } catch (err) {
    if (err instanceof UsageError) result = { error: err.message };
    else if (err instanceof StopError) result = { stop: err.message };
    else if (err && err.exitCode === EXIT_PROFILE) return { status: EXIT_PROFILE, stdout: "", stderr: `${err.message}\n` };
    else result = { stop: `version failed: ${oneLine(err && err.message)}` };
  }
  return { status: statusOf(result), stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute, readTargets, targetsOf, versionedBytes, versionsOf, versionSet, retitle, setTargets, readHeld, replan };

if (require.main === module) main(process.argv.slice(2));
