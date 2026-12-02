"use strict";

// find-design-set.js #<n> | <brief file> | --inline <file>
// Prints one JSON line {"step","path","inRepo"} for the approved design set of the brief, or nothing when there is none. The script reads only: it writes no file and calls GitHub once, for a #<n> brief.
// Exit 0 is a set or none, 1 is two sets on one step, a set that names another brief or a failed read or `gh` call, 2 is another argument shape or a git error, and 3 is a designer.json it cannot use. Each failure is on stderr.
// Steps, first hit wins: named (a path in the brief's text), brief-dir (the brief file's own folder), brief-line (the set whose Brief: line names the brief), slug-dir (<designDocsDir>/<slug>/).

const fs = require("node:fs");
const path = require("node:path");
const { slug } = require("../contracts/slug.js");
const { ConfigError, readKey } = require("./config.js");
const { spawnTool } = require("./lib/spawn.js");
const { stripBom, foldPath: fold } = require("./lib/text.js");

const USAGE = "usage: find-design-set #<n> | <brief file> | --inline <file>";
const DESIGNER_FILE = ".milestone-config/designer.json";
const EDGE_CHARS = "`'\"“”‘’()[]{}<>,;";

class Stop extends Error {
  constructor(status, ...lines) {
    super(lines.join("\n"));
    this.status = status;
    this.lines = lines;
  }
}

function repoRootOf(cwd) {
  const out = spawnTool("git", ["-C", cwd, "rev-parse", "--show-toplevel"]);
  const top = out.ok ? out.stdout.replace(/[\r\n]+$/, "") : "";
  if (top === "") throw new Stop(2, `${cwd} is not inside a git repository`);
  return fs.realpathSync.native(path.resolve(top));
}

// The value, or the default the schema holds, is read by config.js, so the default has one definition.
function designDocsDir(root) {
  const bad = (why) => new Stop(3, `${DESIGNER_FILE}: designDocsDir ${why}`);
  const reasons = { json: "the file is not valid JSON", shape: "the file is not a JSON object" };
  let value;
  try {
    value = readKey(root, "designer", "designDocsDir");
  } catch (err) {
    if (!(err instanceof ConfigError) || err.kind === undefined) throw err;
    throw bad(`cannot be read, because ${reasons[err.kind] ?? `${DESIGNER_FILE} is unreadable (${err.code})`}`);
  }
  if (typeof value !== "string" || value.trim() === "") throw bad("must be a non-empty string");
  const dir = path.resolve(root, value);
  const rel = fold(path.relative(root, dir));
  if (rel === "" || rel.split("/")[0].toLowerCase() === ".git") {
    throw bad("must not be the repo root or inside .git");
  }
  return dir;
}

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// A set is a folder holding spec.md. The real path names it, so two spellings of one folder are one set.
function setAt(root, dir) {
  const real = fs.realpathSync.native(dir);
  const rel = path.relative(root, real);
  const inRepo = rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  return { real, inRepo, shown: fold(inRepo ? rel : real) };
}

// A staged draft and a half-moved set are in folders no other clone holds, so an issue citing them cites files no clone has. The repo root is no set.
function skipped(root, set) {
  return (
    set.real === root ||
    path.basename(set.real).startsWith(".") ||
    (set.inRepo && /^\.milestone-config\/\.runtime(\/|$)/i.test(set.shown))
  );
}

function collect(root, dirs, keep = () => true) {
  const sets = new Map();
  for (const dir of dirs) {
    const set = setAt(root, dir);
    if (!skipped(root, set) && keep(set) && !sets.has(set.real)) sets.set(set.real, set);
  }
  return [...sets.values()];
}

function hit(step, sets) {
  if (sets.length > 1) throw new Stop(1, ...sets.map((s) => s.shown));
  return sets.length === 1 ? { step, path: sets[0].shown, inRepo: sets[0].inRepo } : null;
}

function stripEdges(token) {
  let start = 0;
  let end = token.length;
  while (start < end && EDGE_CHARS.includes(token[start])) start += 1;
  while (end > start && (EDGE_CHARS.includes(token[end - 1]) || token[end - 1] === ".")) end -= 1;
  const cut = token.slice(start, end);
  // A leading ./ or ../ is the start of a path, so only other leading full stops go.
  return /^\.{1,2}\//.test(cut) ? cut : cut.replace(/^\.+/, "");
}

function tokensOf(text) {
  const raw = text.split(/\s+/);
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)]*)\)/g)) raw.push(m[1].trim().split(/\s+/)[0]);
  return raw.map(stripEdges).filter((t) => t.includes("/") && !t.includes("://"));
}

function setDirOf(root, token) {
  const p = path.resolve(root, token);
  if (isDir(p)) return isFile(path.join(p, "spec.md")) ? p : null;
  return isFile(p) && path.basename(p) === "spec.md" ? path.dirname(p) : null;
}

// The first Brief: line before the first "## " heading, because a later line belongs to the set's prose.
function briefValueOf(set) {
  const lines = fs.readFileSync(path.join(set.real, "spec.md"), "utf8").split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith("## ")) return null;
    const m = /^Brief:(.*)$/.exec(line);
    if (m !== null) return m[1].trim();
  }
  return null;
}

// The designer writes <design>/brief.md for an inline brief and for a file brief it copied, so that value names this brief when the copy holds this brief's text.
function claims(brief, set, value) {
  if (brief.key !== null && value === brief.key) return true;
  const copy = [`${set.shown}/brief.md`, "<design>/brief.md"].includes(fold(value));
  const file = path.join(set.real, "brief.md");
  return copy && brief.bytes !== null && isFile(file) && fs.readFileSync(file).equals(brief.bytes);
}

function readIssue(n, cwd) {
  const out = spawnTool("gh", ["issue", "view", n, "--json", "title,body"], { cwd });
  if (!out.ok) {
    const why = out.status === null ? out.problem : out.stderr.trim();
    throw new Stop(1, why || `gh issue view ${n} exited with ${out.status}`);
  }
  let issue;
  try {
    issue = JSON.parse(out.stdout);
  } catch {
    issue = null;
  }
  if (issue === null || typeof issue !== "object" || typeof issue.title !== "string") {
    throw new Stop(1, `gh issue view ${n} returned no title`);
  }
  return { title: issue.title, body: typeof issue.body === "string" ? issue.body : "" };
}

// An issue brief has the issue's body as its text and its title as the slug source, a file brief its content and its first "# " heading, else its name, and an inline brief its text and its first line.
function readBrief(shape, root) {
  if (shape.kind === "issue") {
    const issue = readIssue(shape.arg.slice(1), root);
    return { kind: "issue", key: shape.arg, text: issue.body, bytes: null, slugSource: issue.title, file: null };
  }
  let bytes;
  try {
    bytes = fs.readFileSync(shape.file);
  } catch (err) {
    throw new Stop(1, `cannot read the brief ${fold(shape.file)} (${err.code})`);
  }
  const text = stripBom(bytes.toString("utf8"));
  if (shape.kind === "inline") {
    return { kind: "inline", key: null, text, bytes, slugSource: text.split(/\r?\n/)[0], file: null };
  }
  const real = fs.realpathSync.native(shape.file);
  const rel = path.relative(root, real);
  const inside = rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  const heading = /^# (.*)$/m.exec(text);
  return {
    kind: "file",
    key: inside ? fold(rel) : null,
    text,
    bytes,
    slugSource: heading === null ? path.basename(real, path.extname(real)) : heading[1],
    file: real,
  };
}

// The argument is #<n>, a brief file, or --inline <file>, a file whose content is the brief's text. `plan` writes an inline brief to a file, because brief text enters a command only as a value that passes its pattern.
function shapeOf(argv, cwd) {
  if (argv.length === 1 && /^#[0-9]+$/.test(argv[0])) return { kind: "issue", arg: argv[0] };
  if (argv.length === 1 && isFile(path.resolve(cwd, argv[0]))) return { kind: "file", file: path.resolve(cwd, argv[0]) };
  if (argv.length === 2 && argv[0] === "--inline" && isFile(path.resolve(cwd, argv[1]))) {
    return { kind: "inline", file: path.resolve(cwd, argv[1]) };
  }
  throw new Stop(2, USAGE);
}

function find(root, designDir, brief) {
  const named = hit(
    "named",
    collect(
      root,
      tokensOf(brief.text)
        .map((t) => setDirOf(root, t))
        .filter((d) => d !== null),
      // The text of an issue may come from an account with no write access, and an outside set is quoted into public issues.
      (set) => brief.kind !== "issue" || set.inRepo,
    ),
  );
  if (named !== null) return named;

  if (brief.kind === "file") {
    const dir = path.dirname(brief.file);
    const found = hit("brief-dir", isFile(path.join(dir, "spec.md")) ? collect(root, [dir]) : []);
    if (found !== null) return found;
  }

  if (brief.kind === "issue" || (brief.kind === "file" && brief.key !== null)) {
    let names = [];
    try {
      names = fs.readdirSync(designDir).sort();
    } catch (err) {
      if (err.code !== "ENOENT" && err.code !== "ENOTDIR") throw new Stop(1, `cannot list ${fold(designDir)} (${err.code})`);
    }
    const dirs = names.filter((n) => !n.startsWith(".")).map((n) => path.join(designDir, n)).filter((d) => isFile(path.join(d, "spec.md")));
    const matching = collect(root, dirs).filter((set) => {
      const value = briefValueOf(set);
      return value !== null && claims(brief, set, value);
    });
    const found = hit("brief-line", matching);
    if (found !== null) return found;
  }

  let name;
  try {
    name = slug(brief.slugSource);
  } catch {
    return null;
  }
  const dir = path.join(designDir, name);
  if (!isFile(path.join(dir, "spec.md"))) return null;
  const [set] = collect(root, [dir]);
  if (set === undefined) return null;
  const value = briefValueOf(set);
  if (value !== null && !claims(brief, set, value)) {
    throw new Stop(1, `the set at ${set.shown} has Brief: ${value}, which names another brief`);
  }
  return hit("slug-dir", [set]);
}

function run(argv, cwd = process.cwd()) {
  try {
    const shape = shapeOf(argv, cwd);
    const root = repoRootOf(cwd);
    const designDir = designDocsDir(root);
    const found = find(root, designDir, readBrief(shape, root));
    return { status: 0, stdout: found === null ? "" : `${JSON.stringify(found)}\n`, stderr: "" };
  } catch (err) {
    if (err instanceof Stop) return { status: err.status, stdout: "", stderr: `${err.lines.join("\n")}\n` };
    return { status: 1, stdout: "", stderr: `${String(err && err.message).split(/\r?\n/)[0]}\n` };
  }
}

function main() {
  const out = run(process.argv.slice(2));
  process.stdout.write(out.stdout);
  process.stderr.write(out.stderr);
  process.exitCode = out.status;
}

module.exports = { run, tokensOf, stripEdges };

if (require.main === module) main();
