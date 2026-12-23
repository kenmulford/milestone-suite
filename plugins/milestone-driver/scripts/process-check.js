"use strict";

// process-check.js --status --repo <dir> [--pin <file>]
// process-check.js --verify --repo <dir> --rows <file> [--out <file>] [--pin <file>]
// --status prints `due` or `current` and, when due, writes the manifest hash to --pin. --verify exits 1 when its own manifest is another one than the pin. --verify keeps the auditor's rows that hold, prints {"kept","dropped"}, writes the issue body to --out when a row is kept, then writes the marker.
// Exit 0 is a result in every state of the repo's data, 1 a contract, rows file, runtime folder or write that cannot be used, and 2 a usage error. An error prints one line on stderr and nothing on stdout.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { runGit } = require("../hooks/guard/profile.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");

const EXIT_FAIL = 1;
const EXIT_USAGE = 2;
// The auditor reads only the contract, so the contract's `## Scanned files` section names this same list.
const SCANNED = ["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md", ".project/*.md"];
const COMMAND_KEYS = ["unitTestCmd", "unitTestRerunCmd", "e2eTestCmd", "preflightCmd"];
const CONTRACT = path.join(__dirname, "..", "skills", "solve-milestone", "references", "process-contract.md");
const MARKER = "process-check.json";
const ROW_FIELDS = ["file", "quote", "row", "change", "replacement"];
const MODES = ["status", "verify"];
const VALUES = ["repo", "rows", "out", "pin"];
// An auditor reply is a few rows; a larger file is not one, and every row costs a search of its file.
const MAX_ROWS_BYTES = 1024 * 1024;
const MAX_MARKER_BYTES = 4096;
const MAX_PIN_BYTES = 4096;
// GitHub refuses an issue body over 65,536 characters; the rows that would pass this are dropped.
const MAX_BODY = 60000;
const MAX_CHANGE = 300;
const MAX_QUOTE = 1000;
const PURPOSE = "These lines of the project's instruction files restate or replace a step milestone-driver runs; each item names the file, the contract row, the change and the replacement text.";
// Windows has no O_NOFOLLOW; there the lstat before each open is the only check.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
// Tab is allowed; every other control character, and the Unicode line separators, could end the one line a row prints on.
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

class UsageError extends Error {}
class StopError extends Error {}

const oneLine = (text) => String(text).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, 300);
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
// Built from its code point, because the Edit and Write tools rewrite an escape in the source.
const BOM = String.fromCodePoint(0xfeff);
const stripBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

const isRealDir = (dir) => lstatOrNull(dir)?.isDirectory() === true;

// A link is never followed: the file must be a regular file by lstat and is opened without following one. Any other state reads as absent.
function readPlain(file, limit = Infinity) {
  const st = lstatOrNull(file);
  if (st === null || !st.isFile() || st.size > limit) return null;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
    try {
      return fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

// ---- the manifest

function scanFiles(repo) {
  const rels = ["CLAUDE.md", "AGENTS.md"];
  if (isRealDir(path.join(repo, ".claude"))) rels.push(".claude/CLAUDE.md");
  if (isRealDir(path.join(repo, ".project"))) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(repo, ".project"));
    } catch {
      // a folder that cannot be listed holds no scanned file
    }
    for (const name of names) if (name.endsWith(".md") && !name.startsWith(".")) rels.push(`.project/${name}`);
  }
  const files = [];
  for (const rel of rels) {
    const bytes = readPlain(path.join(repo, ...rel.split("/")));
    if (bytes !== null) files.push({ rel, bytes });
  }
  // Byte order of the UTF-8 path, so no locale changes the hash.
  return files.sort((a, b) => Buffer.compare(Buffer.from(a.rel, "utf8"), Buffer.from(b.rel, "utf8")));
}

function keyLines(repo) {
  if (!isRealDir(path.join(repo, ".milestone-config"))) return [];
  const bytes = readPlain(path.join(repo, ".milestone-config", "driver.json"));
  if (bytes === null) return [];
  let config;
  try {
    config = JSON.parse(stripBom(bytes.toString("utf8")));
  } catch {
    return [];
  }
  if (!isObject(config)) return [];
  return COMMAND_KEYS.filter((k) => Object.hasOwn(config, k) && typeof config[k] === "string").map((k) => `key ${k} ${JSON.stringify(config[k])}`);
}

function manifestOf(repo, contract) {
  const files = scanFiles(repo);
  const lines = [`contract ${sha256(contract)}`, ...keyLines(repo), ...files.map((f) => `${sha256(f.bytes)} ${JSON.stringify(f.rel)}`)];
  return { digest: sha256(lines.map((l) => `${l}\n`).join("")), files };
}

function readContract() {
  try {
    return fs.readFileSync(CONTRACT);
  } catch (err) {
    throw new StopError(`the contract cannot be read: ${oneLine(err.code ?? err.message)}`);
  }
}

// The first cell of each row of the table whose header starts with `Row`.
function contractRows(contract) {
  const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  const lines = contract.toString("utf8").split(/\r?\n/);
  const head = lines.findIndex((l) => l.startsWith("|") && cells(l)[0] === "Row");
  const names = [];
  for (let i = head + 2; head !== -1 && i < lines.length && lines[i].startsWith("|"); i++) names.push(cells(lines[i])[0]);
  if (names.length === 0) throw new StopError("the contract holds no table of rows");
  return names;
}

// ---- the marker

// The first `worktree` entry is the main checkout; a repo that git cannot list is its own main.
function mainCheckout(repo) {
  let first = null;
  const z = runGit(repo, ["worktree", "list", "--porcelain", "-z"]);
  if (!z.error && z.status === 0) {
    first = z.stdout.split("\0")[0];
  } else if (!z.error) {
    // git before 2.36 has no -z and prints a path with a special character quoted, which is not used.
    const plain = runGit(repo, ["worktree", "list", "--porcelain"]);
    if (!plain.error && plain.status === 0) first = plain.stdout.split(/\r?\n/)[0];
    if (first !== null && first.startsWith('worktree "')) first = null;
  }
  if (first === null || !first.startsWith("worktree ") || first.length === 9) return repo;
  const main = path.resolve(first.slice(9));
  return isRealDir(main) ? main : repo;
}

function markerFolder(main) {
  return path.dirname(runtimeDir("driver", main));
}

function markerHash(file) {
  const bytes = readPlain(file, MAX_MARKER_BYTES);
  if (bytes === null) return null;
  try {
    const marker = JSON.parse(bytes.toString("utf8"));
    return isObject(marker) && Object.hasOwn(marker, "hash") && typeof marker.hash === "string" ? marker.hash : null;
  } catch {
    return null;
  }
}

// The data goes to a temp file beside the target, which is renamed over it; a link or a folder at the target is refused.
function writeAtomic(file, data, what) {
  const st = lstatOrNull(file);
  if (st !== null && (st.isSymbolicLink() || st.isDirectory())) throw new StopError(`${what} is a link or a folder`);
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    const fd = fs.openSync(tmp, "wx");
    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // never created, or already renamed
    }
    throw new StopError(`${what} could not be written: ${oneLine(err.code ?? err.message)}`);
  }
}

// ---- status

function isCurrent(repo, digest) {
  const main = mainCheckout(repo);
  // No marker means due, and the runtime folder is not created to find that out.
  if (lstatOrNull(path.join(main, ".milestone-config", ".runtime", MARKER)) === null) return false;
  let folder;
  try {
    folder = markerFolder(main);
  } catch {
    return false;
  }
  return markerHash(path.join(folder, MARKER)) === digest;
}

// The pin is the state this run's audit starts from: the main checkout can change branch while the auditor reads, and --verify refuses any other state.
function status(repo, pin) {
  const { digest } = manifestOf(repo, readContract());
  if (isCurrent(repo, digest)) return "current";
  if (pin !== undefined) writeAtomic(path.resolve(pin), `${digest}\n`, "--pin");
  return "due";
}

// ---- verify

function readPin(file) {
  const bytes = readPlain(file, MAX_PIN_BYTES);
  if (bytes === null) throw new StopError("--pin cannot be read");
  const hash = /^([0-9a-f]{64})(?:\r?\n)?$/.exec(bytes.toString("utf8"));
  if (hash === null) throw new StopError("--pin does not hold one lower case sha256 hash");
  return hash[1];
}

function readRows(file) {
  const st = lstatOrNull(file);
  if (st === null) throw new StopError("--rows cannot be read: it does not exist");
  if (!st.isFile()) throw new StopError("--rows is not a regular file");
  if (st.size > MAX_ROWS_BYTES) throw new StopError("--rows is larger than 1 MiB");
  const bytes = readPlain(file, MAX_ROWS_BYTES);
  if (bytes === null) throw new StopError("--rows cannot be read");
  let rows;
  try {
    rows = JSON.parse(stripBom(bytes.toString("utf8")));
  } catch {
    throw new StopError("--rows is not JSON");
  }
  if (!Array.isArray(rows)) throw new StopError("--rows is not a JSON array");
  return rows;
}

function occurrences(text, quote) {
  let n = 0;
  for (let i = text.indexOf(quote); i !== -1 && n < 2; i = text.indexOf(quote, i + 1)) n++;
  return n;
}

const blank = (s) => s.trim() === "";
const codePoints = (s) => [...s].length;
const replacementOf = (row) => `See milestone-driver process-contract row "${row}".`;
const printable = (s) => !UNPRINTABLE.test(s.replaceAll("\t", ""));

function keepRows(rows, names, files) {
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const texts = new Map();
  const kept = [];
  for (const r of rows) {
    if (!isObject(r) || !ROW_FIELDS.every((k) => Object.hasOwn(r, k) && typeof r[k] === "string")) continue;
    const { file, row, change, replacement } = r;
    const quote = r.quote.replaceAll("\r", "");
    const scanned = byRel.get(file);
    if (scanned === undefined || !names.includes(row)) continue;
    if (blank(quote) || blank(change) || blank(replacement)) continue;
    if (![file, quote, change, replacement].every(printable)) continue;
    if (replacement !== "DELETE" && replacement !== replacementOf(row)) continue;
    if (codePoints(change) > MAX_CHANGE || codePoints(quote) > MAX_QUOTE) continue;
    if (!texts.has(file)) texts.set(file, scanned.bytes.toString("utf8").replaceAll("\r", ""));
    if (occurrences(texts.get(file), quote) !== 1) continue;
    kept.push({ file, row, change, quote, replacement });
  }
  // The first row that would not fit ends the list, so the order the auditor gave is the order kept.
  let size = PURPOSE.length + 3;
  const fit = [];
  for (const k of kept) {
    const add = itemOf(k).length + (fit.length > 0 ? 1 : 0);
    if (size + add > MAX_BODY) break;
    size += add;
    fit.push(k);
  }
  return fit;
}

// A code span with one backtick more than the longest run inside it and a space on each side, so no text in it closes the span early or starts a block.
function span(text) {
  let longest = 0;
  for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const mark = "`".repeat(longest + 1);
  return `${mark} ${text} ${mark}`;
}

const itemOf = (k) => `- file ${span(k.file)}, row ${span(k.row)}, change ${span(k.change)}, quote ${span(k.quote)}, replacement ${span(k.replacement)}`;

function renderBody(kept) {
  return `${PURPOSE}\n\n${kept.map(itemOf).join("\n")}\n`;
}

function verify(repo, flags, hooks) {
  const contract = readContract();
  const names = contractRows(contract);
  const pinned = flags.pin === undefined ? null : readPin(path.resolve(flags.pin));
  const rows = readRows(path.resolve(flags.rows));
  const first = manifestOf(repo, contract);
  if (pinned !== null && pinned !== first.digest) throw new StopError("--pin holds another state than the files --verify read, so no row was checked");
  const kept = keepRows(rows, names, first.files);
  const folder = markerFolder(mainCheckout(repo));
  if (flags.out !== undefined && kept.length > 0) writeAtomic(path.resolve(flags.out), renderBody(kept), "--out");
  if (hooks.beforeMarker) hooks.beforeMarker();
  // The marker names the state the rows were checked against, so a file edited meanwhile never reads as audited.
  if (manifestOf(repo, contract).digest !== first.digest) throw new StopError("a scanned file changed while --verify ran, so no marker was written");
  writeAtomic(path.join(folder, MARKER), `${JSON.stringify({ hash: first.digest })}\n`, "the marker");
  return { kept: kept.length, dropped: rows.length - kept.length };
}

// ---- arguments and entry

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") ? arg.slice(2, eq === -1 ? undefined : eq) : "";
    const mode = MODES.includes(name);
    if (!(mode || VALUES.includes(name)) || (mode && eq !== -1)) throw new UsageError(`unknown argument ${oneLine(arg)}`);
    if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} given twice`);
    if (mode) flags[name] = true;
    else if (eq !== -1) flags[name] = arg.slice(eq + 1);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) flags[name] = argv[++i];
    else throw new UsageError(`--${name} needs a value`);
  }
  if (flags.status && flags.verify) throw new UsageError("--status and --verify cannot both be given");
  if (!flags.status && !flags.verify) throw new UsageError("one of --status or --verify is required");
  if (typeof flags.repo !== "string" || flags.repo === "") throw new UsageError("--repo <dir> is required");
  if (flags.status && (flags.rows !== undefined || flags.out !== undefined)) throw new UsageError("--rows and --out go with --verify");
  if (flags.verify && (flags.rows === undefined || flags.rows === "")) throw new UsageError("--verify needs --rows <file>");
  if (flags.out === "") throw new UsageError("--out needs a value");
  if (flags.pin === "") throw new UsageError("--pin needs a value");
  return flags;
}

function execute(argv, hooks = {}) {
  try {
    const flags = parseFlags(argv);
    const repo = path.resolve(flags.repo);
    if (!fs.statSync(repo, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`--repo ${oneLine(flags.repo)} is not a folder`);
    const stdout = flags.status ? `${status(repo, flags.pin)}\n` : `${JSON.stringify(verify(repo, flags, hooks))}\n`;
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const code = err instanceof UsageError ? EXIT_USAGE : EXIT_FAIL;
    const message = err instanceof UsageError || err instanceof StopError ? err.message : `process-check failed: ${err && err.message}`;
    return { status: code, stdout: "", stderr: `process-check: ${oneLine(message)}\n` };
  }
}

function main(argv) {
  const { status: code, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = code;
}

module.exports = { main, execute, SCANNED };

if (require.main === module) main(process.argv.slice(2));
