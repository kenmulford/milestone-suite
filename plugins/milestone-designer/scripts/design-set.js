"use strict";

// design-set.js <start|check|review|approve|discard> ...
// start <brief>: prints one JSON line {slug, staging, design, briefRef, briefPath, domainSkills, uiSurfaceGlobs, designDocs}.
// Exit 0 is success, 1 a usage, config, gh, git or slug error, 3 the design-doc gate and 4 a name collision. Each failure is one stderr line, and a refusal writes nothing. Each later subcommand records its own codes.
// check <slug>: prints ok on stdout for a staged set that meets contracts/design-set.md, else one "<rule>: <detail>" stderr line per failure. Exit 0 is a pass, 1 a rule failure or a runtime folder that is linked or tracked, 2 a usage error or no staged set. On exit 1, check and approve start every line that is not a rule line with "error: ".
// The slug source, the Brief: line and the real paths are read as milestone-feeder's find-design-set.js reads them, so both scripts find one set for one brief.

const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { slug } = require("../contracts/slug.js");

const RUNTIME_ROOT = ".milestone-config/.runtime";
const RUNTIME_REL = `${RUNTIME_ROOT}/designer`;
const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath";
const USAGE = "usage: design-set.js <start|check|review|approve|discard>";
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const DESIGN_SYSTEM = ".project/design-system.md";
const TOKENS = ".project/tokens.json";
const DEFAULT_DESIGN_DIR = "docs/designs";
const GATE_LINE = `No filled section in ${DESIGN_SYSTEM}. Run /milestone-bootstrapper:plan.`;
const BOM = String.fromCharCode(0xfeff);
const CONTROL = new RegExp(`[\\p{Cc}${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]+`, "gu");

class Stop extends Error {
  constructor(status, line) {
    super(line);
    this.status = status;
    this.line = line;
  }
}

const stripBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);
const fold = (text) => String(text).replace(/\\/g, "/");
const oneLine = (text) => String(text).replace(CONTROL, " ").trim();
const isInside = (rel) => rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
const usageOf = (cmd) => `usage: design-set.js ${cmd} <${cmd === "start" ? "brief" : "slug"}>`;
const fsStop = (status, what, err) => new Stop(status, `${what} (${err.code || "error"})`);
// Split as find-design-set.js splits, so a BOM stays on the first line; only check reads past it, through linesOf.
const splitLines = (data) => String(data).split(/\r?\n/);
const linesOf = (data) => splitLines(stripBom(String(data)));

// The header ends at the first line starting "## ", fenced or not, as find-design-set.js reads it.
function headerOf(lines) {
  const end = lines.findIndex((l) => l.startsWith("## "));
  return lines.slice(0, end < 0 ? lines.length : end);
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

// Windows paths differ in case alone and in the slash. Posix volumes, macOS included, may be case-sensitive, so a path that differs in case there is another path, and a link such as docs -> Docs must not read as the same one.
const samePath = (a, b) => (process.platform === "win32" ? fold(a).toLowerCase() === fold(b).toLowerCase() : fold(a) === fold(b));

// The link test uses the JS realpathSync, which keeps the typed case of each real segment and resolves each link, so a path typed in another case is not a link and docs -> Docs is. realpathSync.native returns the case on disk, so it is used wherever a path is written or made relative.
// null when absent. A link, an entry that is not of `kind` ("file" or "folder"; any kind when it is omitted) and an entry with a link on its path are refused, so the one place that decides a path is real is here. `refusal` builds the Stop of a site whose message is its own.
function realEntry(abs, shown, kind, refusal = () => new Stop(1, `${shown} must be a real ${kind}`)) {
  const st = lstatOrNull(abs);
  if (st === null) return null;
  const wrong = st.isSymbolicLink() || (kind === "file" && !st.isFile()) || (kind === "folder" && !st.isDirectory());
  if (wrong || !samePath(fs.realpathSync(abs), abs)) throw refusal();
  return st;
}

// find-design-set.js treats only a regular file (after links) as a file brief and as a set file.
function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// A git hook sets GIT_DIR and its kin, which would point git and gh at another repo, so the child gets no GIT_ variable. Windows would start a git.exe or gh.exe found in the current folder, so the child gets the variable that stops that search, and the parent holds it for the call because the search reads the parent's value.
function childEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith("GIT_")) env[key] = value;
  }
  env[NO_CWD_EXE] = "1";
  return env;
}

function withNoCwdExe(fn) {
  const had = Object.hasOwn(process.env, NO_CWD_EXE);
  const saved = process.env[NO_CWD_EXE];
  process.env[NO_CWD_EXE] = "1";
  try {
    return fn();
  } finally {
    if (had) process.env[NO_CWD_EXE] = saved;
    else delete process.env[NO_CWD_EXE];
  }
}

function spawnTool(cmd, args, cwd) {
  const r = withNoCwdExe(() => spawnSync(cmd, args, { cwd, env: childEnv(), encoding: "utf8", maxBuffer: Infinity, windowsHide: true }));
  const stderr = (r.stderr || "").replace(/\r/g, "");
  const status = r.error ? null : r.status;
  const first = stderr.split("\n").find((l) => l.trim() !== "");
  return {
    ok: status === 0,
    status,
    stdout: r.stdout || "",
    stderr,
    problem: r.error ? r.error.message : first || `exit ${r.status ?? r.signal}`,
  };
}

// As contracts/runtime-dir.js finds it: the nearest ancestor holding any .git entry, a worktree's being a file.
function findRoot(cwd) {
  const start = fs.realpathSync.native(cwd);
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (lstatOrNull(path.join(dir, ".git")) !== null) return { root: dir, git: true };
    if (path.dirname(dir) === dir) return { root: start, git: false };
  }
}

// The real path of a path that may not exist yet: its nearest existing ancestor, resolved by `resolve`, plus the missing rest.
function realPath(p, resolve = fs.realpathSync.native) {
  const rest = [];
  for (let cur = p; ; cur = path.dirname(cur)) {
    try {
      return path.join(resolve(cur), ...rest.reverse());
    } catch (err) {
      if (err.code !== "ENOENT" && err.code !== "ENOTDIR") throw err;
      if (path.dirname(cur) === cur) throw err;
      rest.push(path.basename(cur));
    }
  }
}

function readJsonObject(root, name) {
  const rel = `.milestone-config/${name}.json`;
  let text;
  try {
    text = fs.readFileSync(path.join(root, rel), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw fsStop(1, `${rel}: cannot read it`, err);
  }
  let value;
  try {
    value = JSON.parse(stripBom(text));
  } catch {
    throw new Stop(1, `${rel}: invalid JSON`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Stop(1, `${rel}: must be a JSON object`);
  }
  return value;
}

// contracts/driver.schema.json types both lists as string[], and a wrong type would reach a later step as a path.
function stringList(raw, key) {
  if (!Object.hasOwn(raw, key)) return [];
  const value = raw[key];
  if (!Array.isArray(value) || !value.every((s) => typeof s === "string")) {
    throw new Stop(1, `driver.json: ${key} must be an array of strings`);
  }
  // workflows/wireframes.js rejects an empty entry after the architect has run.
  if (value.includes("")) throw new Stop(1, `driver.json: ${key} must hold no empty string`);
  return [...value];
}

// `asked` is the path as designer.json names it, before a link on it is followed.
function designDirOf(root, designer) {
  const value = Object.hasOwn(designer, "designDocsDir") ? designer.designDocsDir : DEFAULT_DESIGN_DIR;
  const bad = (why) => new Stop(1, `designer.json: designDocsDir ${why}`);
  if (typeof value !== "string" || value.trim() === "") throw bad("must be a non-empty string");
  // On posix a backslash is a name character, so the committed path would differ per platform.
  if (value.includes("\\")) throw bad("must use / as its separator");
  const asked = path.resolve(root, value);
  const dir = realPath(asked);
  const rel = path.relative(root, dir);
  const inside = isInside(rel);
  if (rel === "" || (inside && fold(rel).split("/")[0].toLowerCase() === ".git")) {
    throw bad("must not be the repo root or inside .git");
  }
  // approve and discard delete here, and the runtime folder holds staging.
  const runtime = fold(rel).toLowerCase();
  if (inside && (runtime === RUNTIME_ROOT || runtime.startsWith(`${RUNTIME_ROOT}/`))) {
    throw bad(`must not be under ${RUNTIME_ROOT}`);
  }
  const shown = inside ? fold(rel) : fold(dir);
  // A regular file, or a file on the path, would crash the first read below it with ENOTDIR. Windows reports ENOENT, not ENOTDIR, for a path below a regular file, so a missing path is judged by its nearest existing ancestor and not by the error code.
  let st = null;
  try {
    st = fs.lstatSync(dir);
  } catch (err) {
    if (err.code === "ENOTDIR") throw new Stop(1, `${shown} must be a real folder`);
    if (err.code !== "ENOENT") throw err;
    for (let up = path.dirname(dir); path.dirname(up) !== up; up = path.dirname(up)) {
      const above = lstatOrNull(up);
      if (above === null) continue;
      if (!above.isDirectory()) throw new Stop(1, `${shown} must be a real folder`);
      break;
    }
  }
  if (st !== null && !st.isDirectory()) throw new Stop(1, `${shown} must be a real folder`);
  return { dir, asked, shown, inside };
}

function readConfig(root) {
  const designer = readJsonObject(root, "designer");
  const driver = readJsonObject(root, "driver");
  return {
    designDir: designDirOf(root, designer),
    domainSkills: stringList(driver, "domainSkills"),
    uiSurfaceGlobs: stringList(driver, "uiSurfaceGlobs"),
  };
}

// The text before the first "## " heading belongs to no section, so the template's header comment never counts.
function sectionsOf(text) {
  const sections = [];
  let current = null;
  for (const line of linesOf(text)) {
    if (line.startsWith("## ")) {
      current = [];
      sections.push(current);
    } else if (current !== null) {
      current.push(line);
    }
  }
  return sections;
}

const unfilledLine = (line) => line.includes("[TBD]") || /^None(?![A-Za-z0-9])/.test(line.replace(/^[>\-*|_ ]+/, ""));

function assertDesignDocs(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, DESIGN_SYSTEM), "utf8");
  } catch (err) {
    if (["ENOENT", "ENOTDIR", "EISDIR"].includes(err.code)) throw new Stop(3, GATE_LINE);
    throw fsStop(1, `${DESIGN_SYSTEM}: cannot read it`, err);
  }
  if (!sectionsOf(text).some((lines) => !lines.some(unfilledLine))) throw new Stop(3, GATE_LINE);
}

function readIssueTitle(n, root) {
  const out = spawnTool("gh", ["issue", "view", n, "--json", "title"], root);
  if (!out.ok) throw new Stop(1, `gh issue view ${n} failed: ${out.problem}`);
  let issue;
  try {
    issue = JSON.parse(out.stdout);
  } catch {
    issue = null;
  }
  if (typeof issue !== "object" || issue === null || typeof issue.title !== "string") {
    throw new Stop(1, `gh issue view ${n} returned no title`);
  }
  return issue.title;
}

// An issue brief has its title as the slug source, a file brief its first "# " heading, else its file name, and an inline brief its first line.
function readBrief(arg, root, cwd) {
  if (/^#[0-9]+$/.test(arg)) {
    return { kind: "issue", label: arg, bytes: null, rel: null, source: readIssueTitle(arg.slice(1), root) };
  }
  const file = path.resolve(cwd, arg);
  if (!isFile(file)) {
    return { kind: "inline", label: "the inline text", bytes: Buffer.from(arg, "utf8"), rel: null, source: linesOf(arg)[0] };
  }
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (err) {
    throw fsStop(1, `cannot read the brief ${fold(file)}`, err);
  }
  const real = fs.realpathSync.native(file);
  const rel = path.relative(root, real);
  const heading = /^# (.*)$/m.exec(stripBom(bytes.toString("utf8")));
  return {
    kind: "file",
    label: fold(isInside(rel) ? rel : real),
    bytes,
    rel: isInside(rel) ? fold(rel) : null,
    source: heading === null ? path.basename(real, path.extname(real)) : heading[1],
  };
}

// A tracked file is in the repo already and an ignored one is kept out on purpose, so neither is copied. Only exit 1 of git means "not tracked" and "not ignored"; any other result stops the run, because a check that fails open would copy a file its owner kept out.
function isCopied(brief, root, git) {
  if (brief.kind === "issue") return false;
  if (brief.kind === "inline" || brief.rel === null || !git) return true;
  // check-ignore rejects the literal-pathspecs option, so the ./ prefix is what keeps a name that starts with ":" from reading as pathspec magic.
  const target = `./${brief.rel}`;
  const asks = [
    ["ls-files", ["--literal-pathspecs", "-C", root, "ls-files", "--error-unmatch", "--", target]],
    ["check-ignore", ["-C", root, "check-ignore", "-q", "--", target]],
  ];
  for (const [name, args] of asks) {
    const out = spawnTool("git", args, root);
    if (out.ok) return false;
    if (out.status !== 1) throw new Stop(1, `git ${name} failed: ${out.problem}`);
  }
  return true;
}

// null when the header holds no Brief: line, else its trimmed value. Every caller but check passes splitLines, because the feeder finds no Brief: line behind a BOM and the two scripts must agree on which folders are sets.
function briefValueOf(lines) {
  for (const line of headerOf(lines)) {
    const m = /^Brief:(.*)$/.exec(line);
    if (m !== null) return m[1].trim();
  }
  return null;
}

// A committed set is read through realEntry's folder only, so a regular file in it is read and a link is read as absent.
function regularBytes(file) {
  const st = lstatOrNull(file);
  return st !== null && st.isFile() ? fs.readFileSync(file) : null;
}

// designDocsDir may name a folder that is not ours, so a folder is a design set only when it holds a regular spec.md whose header has a Brief: value.
function committedSet(dir) {
  const st = lstatOrNull(dir);
  if (st === null || !st.isDirectory()) return null;
  const spec = regularBytes(path.join(dir, "spec.md"));
  const briefValue = spec === null ? null : briefValueOf(splitLines(spec));
  return briefValue ? { spec, briefValue } : null;
}

// The staging folder is trusted only through the runtimeDir call, which has not run yet, so a file in it is read only when no link is on its path.
function readStaged(file) {
  let st;
  try {
    st = realEntry(file, fold(file), undefined, () => new Stop(1, `${fold(file)} must be a real path, not a link`));
  } catch (err) {
    if (err.code === "ENOTDIR") return null;
    throw err;
  }
  return st !== null && st.isFile() ? fs.readFileSync(file) : null;
}

// A set's Brief: value names this brief when it equals briefRef, or when it names <design>/brief.md and that file holds this brief's bytes, so a brief copied and later committed does not collide with its own set. `named` is how the exit-4 line shows this brief. approve sets `designOnly`: its staged set names itself, so only the committed set is compared, a staged brief.md is the new one by definition, and a committed <design>/brief.md must hold the staged bytes even when the two Brief: lines match.
function assertNoCollision(ctx) {
  // Each file of a site is read when first asked for and once.
  const siteOf = (shown, abs, read) => {
    const seen = new Map();
    return {
      shown,
      file: (name) => {
        if (!seen.has(name)) seen.set(name, read(path.join(abs, name)));
        return seen.get(name);
      },
    };
  };
  const committed = siteOf(ctx.design, ctx.designAbs, regularBytes);
  const staged = siteOf(ctx.staging, ctx.stagingAbs, readStaged);
  const sites = ctx.designOnly ? [committed] : [committed, staged];
  for (const site of sites) {
    const spec = site.file("spec.md");
    const value = spec === null ? null : briefValueOf(splitLines(spec));
    if (value === null) continue;
    const own = site.file("brief.md");
    const copyRef = [`${ctx.design}/brief.md`, "<design>/brief.md"].includes(fold(value));
    const sameBytes = copyRef && ctx.bytes !== null && own !== null && own.equals(ctx.bytes);
    // Two inline briefs of one slug both read Brief: <design>/brief.md, so in approve the string says nothing and only the bytes tell them apart.
    const names = ctx.designOnly && copyRef ? sameBytes : value === ctx.briefRef || sameBytes;
    if (!names) throw new Stop(4, `the set at ${site.shown} has Brief: ${value}, which names another brief than ${ctx.named}`);
  }
  if (ctx.designOnly) return;
  // A staged brief.md belongs to the brief that copied it, so it is stale when this run copies nothing or copies other bytes. A committed brief.md is checked only when this run copies a brief.
  for (const site of sites) {
    const own = site.file("brief.md");
    if (own === null || !(ctx.copied || site === staged)) continue;
    if (ctx.bytes === null || !own.equals(ctx.bytes)) {
      throw new Stop(4, `${site.shown}/brief.md holds another brief than ${ctx.label}`);
    }
  }
}

function runtimeFolder(root) {
  let real;
  try {
    real = runtimeDir("designer", root);
  } catch (err) {
    throw new Stop(1, String(err.message).split(/\r?\n/)[0]);
  }
  if (fold(path.relative(root, real)) !== RUNTIME_REL) {
    throw new Stop(1, `the runtime folder is ${fold(real)}, not ${RUNTIME_REL}`);
  }
  return real;
}

// A staging folder is deleted by renaming it to .<slug>.del and then deleting that, so a run killed in the delete leaves a folder no command reads as a set. The next start, approve or discard finishes the delete.
function dropDeleted(real, name) {
  fs.rmSync(path.join(real, `.${name}.del`), { recursive: true, force: true });
}

function deleteStaging(dir) {
  const gone = path.join(path.dirname(dir), `.${path.basename(dir)}.del`);
  fs.renameSync(dir, gone);
  fs.rmSync(gone, { recursive: true });
}

function makeStaging(root, name) {
  const real = runtimeFolder(root);
  dropDeleted(real, name);
  const dir = path.join(real, name);
  try {
    fs.mkdirSync(dir);
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  realEntry(dir, `${RUNTIME_REL}/${name}`, "folder");
  return dir;
}

function copyBrief(dir, bytes, shown) {
  const target = path.join(dir, "brief.md");
  const another = () => new Stop(4, `${shown}/brief.md holds another brief than this run's`);
  if (realEntry(target, `${shown}/brief.md`, "file", another) === null) {
    fs.writeFileSync(target, bytes, { flag: "wx" });
  } else if (!fs.readFileSync(target).equals(bytes)) {
    throw another();
  }
}

function start(args, cwd) {
  if (args.length !== 1) throw new Stop(1, usageOf("start"));
  const { root, git } = findRoot(cwd);
  const config = readConfig(root);
  assertDesignDocs(root);

  const brief = readBrief(args[0], root, cwd);
  let name;
  try {
    name = slug(brief.source);
  } catch (err) {
    throw new Stop(1, `cannot make a slug from the brief: ${err.message}`);
  }
  const copied = isCopied(brief, root, git);
  const design = `${config.designDir.shown}/${name}`;
  const staging = `${RUNTIME_REL}/${name}`;
  let briefRef = brief.kind === "issue" ? brief.label : brief.rel;
  let briefPath = brief.kind === "issue" ? null : brief.rel;
  if (copied) {
    briefRef = `${design}/brief.md`;
    briefPath = `${staging}/brief.md`;
  }
  const committed = path.join(config.designDir.dir, name);
  // assertNoCollision reads through the committed folder, so a link or a file there stops the run first. A folder approve would refuse stops here too, before any agent runs.
  realEntry(committed, design, "folder");
  assertReplaceable(config.designDir, committed);
  assertNoCollision({
    briefRef,
    named: brief.kind === "inline" ? `the inline brief "${brief.source}"` : briefRef,
    bytes: brief.bytes,
    copied,
    label: brief.label,
    design,
    designAbs: committed,
    staging,
    stagingAbs: path.join(root, ...staging.split("/")),
  });

  const notice = config.designDir.inside ? "" : `designDocsDir is outside the repo: ${config.designDir.shown}. Continuing.\n`;
  const stagingDir = makeStaging(root, name);
  // An empty staging folder holds no run, so it is seeded; a staged run waiting for review is never overwritten, and discard is the reset. A folder that is not a design set is never copied, because designDocsDir may name a folder that is not ours. Only the regular <stem>.html entries of screens/ are seeded, because check fails any other entry and approve then replaces the set without it.
  if (committedSet(committed) !== null && fs.readdirSync(stagingDir).length === 0) {
    try {
      copyTree(committed, stagingDir, [], (rel, st) => !/^screens\/[^/]+$/.test(rel) || (st.isFile() && SCREEN_FILE.test(rel.slice("screens/".length))));
    } catch (err) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }
  }
  if (copied) copyBrief(stagingDir, brief.bytes, staging);

  const result = {
    slug: name,
    staging,
    design,
    briefRef,
    briefPath,
    domainSkills: config.domainSkills,
    uiSurfaceGlobs: config.uiSurfaceGlobs,
    designDocs: { designSystem: DESIGN_SYSTEM, tokens: isFile(path.join(root, TOKENS)) ? TOKENS : null },
  };
  return { status: 0, stdout: `${JSON.stringify(result)}\n`, stderr: notice };
}

// The cell readers below are milestone-feeder's check-issue-body.js (fenceMask, splitCells, parseCell, controlCells), because a set that check passes has to be one the feeder reads. A plugin cannot read another's folder, so the logic is held here.
const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

function fenceMask(lines) {
  const mask = [];
  let open = null;
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (open !== null) {
      mask.push(true);
      if (m !== null && m[1][0] === open.ch && m[1].length >= open.len && /^[ \t]*$/.test(m[2])) open = null;
    } else if (m !== null && !(m[1][0] === "`" && m[2].includes("`"))) {
      mask.push(true);
      open = { ch: m[1][0], len: m[1].length };
    } else {
      mask.push(false);
    }
  }
  return mask;
}

function splitCells(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s
    .replace(/\\\|/g, "\u0000")
    .split("|")
    .map((cell) => cell.replace(/\u0000/g, "|").trim());
}

function parseCell(cell) {
  if (/^`([^`]+)`$/.test(cell)) return true;
  const m = /^custom: (.*)$/.exec(cell);
  if (m === null) return false;
  const reason = /none found:|recorded:|asked:/.exec(m[1]);
  if (reason === null) return false;
  if (m[1].slice(0, reason.index).replace(/^\s+/, "").replace(/[ ,;-]+$/, "") === "") return false;
  const value = m[1].slice(reason.index + reason[0].length).trim();
  return value !== "" && (reason[0] !== "asked:" || /^".+"$/.test(value));
}

// undefined when there is no Affordances heading (missing-heading reports it), null when the feeder's controlCells would return null, else the rows of the first table with their line numbers.
function affordanceRows(lines, fenced) {
  let level = 0;
  let at = -1;
  for (let i = 0; i < lines.length && at < 0; i += 1) {
    const m = fenced[i] ? null : /^(#{1,6}) Affordances[ \t]*$/.exec(lines[i]);
    if (m !== null) {
      level = m[1].length;
      at = i;
    }
  }
  if (at < 0) return undefined;
  for (let j = at + 1; j < lines.length; j += 1) {
    if (fenced[j]) continue;
    const h = /^(#{1,6}) /.exec(lines[j]);
    if (h !== null && h[1].length <= level) return null;
    if (!/^[ \t]*\|/.test(lines[j])) continue;
    const sep = lines[j + 1];
    if (sep === undefined || fenced[j + 1] || !/^[ \t]*\|?[ \t:|-]*-[ \t:|-]*$/.test(sep)) return null;
    const col = splitCells(lines[j]).indexOf("Control");
    if (col < 0) return null;
    const rows = [];
    for (let k = j + 2; k < lines.length && !fenced[k] && /^[ \t]*\|/.test(lines[k]); k += 1) {
      const cells = splitCells(lines[k]);
      rows.push({ line: k + 1, cells, control: cells[col] || "" });
    }
    return rows;
  }
  return null;
}

const EXPECTED = ["Flows", "Per-screen layout", "Required states", "Affordances", "Pattern to mirror", "Gap resolutions"];
// URL-valued attributes of the HTML spec's attribute index; any name ending in href (xlink:href) is judged too.
const REFERENCING = new Set(["src", "href", "srcset", "action", "data", "poster", "formaction", "background", "ping", "codebase", "cite", "longdesc", "manifest", "archive", "lowsrc", "dynsrc"]);
const LOADING_TAGS = new Set(["iframe", "frame", "frameset", "object", "embed", "applet", "base", "portal"]);
const HTML_SPACE = new Set(["\t", "\n", "\f", "\r", " "]);
const ENTITIES = { colon: ":", sol: "/", lpar: "(", rpar: ")", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", Tab: "\t", NewLine: "\n" };
const NAMED_ENTITY = /&[A-Za-z][A-Za-z0-9]*;/;
const STYLE_ELEMENT = /<style\b[^]*?(?:<\/style|$)/gi;
const ALLOWED_DATA = /^data:image\/(?:png|gif|jpeg|webp)[;,]/i;
const SRCSET_ONE = /^(?:#[^\s,]*|data:image\/(?:png|gif|jpeg|webp)(?:;[^\s,;]*)*,[A-Za-z0-9+/=%]*)(?:[\t\n\f\r ]+[0-9.]+[wx])?$/i;
const isExternal = (target) => !(target.startsWith("#") || ALLOWED_DATA.test(target));
const bare = (target) => target.replace(/[\s"']/g, "");

function headingFailures(lines, fenced) {
  const heads = [];
  lines.forEach((line, i) => {
    if (!fenced[i] && line.startsWith("## ")) heads.push({ text: line.slice(3), line: i + 1 });
  });
  const texts = heads.map((h) => h.text);
  const at = (name) => texts.indexOf(name);
  const out = [];
  const pos = EXPECTED.map(at).filter((p) => p >= 0);
  const copy = at("Copy");
  const gap = at("Gap resolutions");
  if (pos.some((p, i) => i > 0 && p < pos[i - 1]) || (copy >= 0 && gap >= 0 && copy < gap)) {
    out.push(`heading-order: spec.md headings are not in the order ${[...EXPECTED, "Copy"].join(", ")}`);
  }
  // An unlisted heading standing between the nearest present expected headings on either side takes the place of a missing one.
  const listed = new Set([...EXPECTED, "Copy"]);
  const taken = new Set();
  let prev = -1;
  EXPECTED.forEach((name, k) => {
    if (at(name) >= 0) {
      prev = at(name);
      return;
    }
    const next = EXPECTED.slice(k + 1).map(at).find((p) => p >= 0) ?? texts.length;
    const stand = texts.findIndex((t, i) => i > prev && i < next && !listed.has(t) && !taken.has(i));
    if (stand >= 0) {
      taken.add(stand);
      out.push(`renamed-heading: spec.md line ${heads[stand].line} has "## ${texts[stand]}" where "## ${name}" belongs`);
    } else {
      out.push(`missing-heading: spec.md has no "## ${name}" heading`);
    }
  });
  return out;
}

// null when the heading is absent: an exact "## <name>" line outside a fence, up to the next "## " line outside a fence.
function sectionRange(lines, fenced, name) {
  const from = lines.findIndex((l, i) => !fenced[i] && l === `## ${name}`);
  if (from < 0) return null;
  const to = lines.findIndex((l, i) => i > from && !fenced[i] && l.startsWith("## "));
  return lines.slice(from + 1, to < 0 ? lines.length : to).map((l, i) => ({ text: l, fenced: fenced[from + 1 + i] }));
}

function affordanceFailures(lines, fenced) {
  const rows = affordanceRows(lines, fenced);
  if (rows === undefined) return [];
  if (rows === null) return ["missing-control-column: spec.md Affordances has no table with a separator row and a Control column"];
  const out = [];
  for (const { line, cells, control } of rows) {
    const where = `spec.md line ${line}`;
    if (control === "") out.push(`empty-control: ${where} has an empty Control cell`);
    else if (/^[ `]*custom:/.test(control)) {
      // parseCell reads a backticked cell as a plain name, so a backticked custom: cell is rejected here.
      if (!control.startsWith("custom:") || !parseCell(control)) out.push(`custom-no-reason: ${where} has "${control}", which is not custom: <component> then none found:, recorded: or asked: "<words>"`);
    } else if (!parseCell(control)) {
      out.push(`unnamed-control: ${where} has "${control}", which is not one backticked name or a custom: form`);
    }
    if (cells.some((c) => c.includes("(DESTRUCTIVE)")) && !cells.some((c) => /confirm/i.test(c))) {
      out.push(`destructive-no-confirm: ${where} is (DESTRUCTIVE) and no cell of the row names a confirm step`);
    }
  }
  return out;
}

const fromCodePoint = (n) => (n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? String.fromCharCode(0xfffd) : String.fromCodePoint(n));

// One pass, as a browser reads a character reference: numeric references and the named ones above; any other &name; is left as written.
function decodeEntities(text) {
  return text.replace(/&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*);)/g, (all, hex, dec, name) => {
    if (name !== undefined) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : all;
    return fromCodePoint(hex !== undefined ? parseInt(hex, 16) : parseInt(dec, 10));
  });
}

// A CSS escape is one to six hex digits and an optional space, or a backslash and any one character; a backslash before a newline is a line continuation.
function unescapeCss(text) {
  return text.replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|(?:\r\n|[\n\r\f])|([^]))/g, (all, hex, ch) => (hex !== undefined ? fromCodePoint(parseInt(hex, 16)) : (ch ?? "")));
}

// Every "<" followed by a letter is read as a tag start, read to its ">" as the HTML tokenizer reads it, so a tag a parser reads in another context (raw text, foreign content) is still seen.
function tagsOf(html) {
  const tags = [];
  for (let at = html.indexOf("<"); at >= 0; at = html.indexOf("<", at + 1)) {
    if (!/[a-z]/i.test(html[at + 1] ?? "")) continue;
    let i = at + 1;
    while (i < html.length && !HTML_SPACE.has(html[i]) && html[i] !== "/" && html[i] !== ">") i++;
    const tag = { name: html.slice(at + 1, i).toLowerCase(), attrs: [] };
    for (;;) {
      while (HTML_SPACE.has(html[i]) || html[i] === "/") i++;
      if (i >= html.length || html[i] === ">") break;
      const from = i++;
      while (i < html.length && !HTML_SPACE.has(html[i]) && html[i] !== "/" && html[i] !== ">" && html[i] !== "=") i++;
      const name = html.slice(from, i).toLowerCase();
      while (HTML_SPACE.has(html[i])) i++;
      let value;
      if (html[i] === "=") {
        i++;
        while (HTML_SPACE.has(html[i])) i++;
        const quote = html[i];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, i + 1);
          value = html.slice(i + 1, end < 0 ? html.length : end);
          i = end < 0 ? html.length : end + 1;
        } else {
          const start = i;
          while (i < html.length && !HTML_SPACE.has(html[i]) && html[i] !== ">") i++;
          value = html.slice(start, i);
        }
      }
      tag.attrs.push({ name, value });
    }
    tags.push(tag);
  }
  return tags;
}

// decoded is an attribute value after decodeEntities. A browser drops tab and newline anywhere in a URL and trims control characters and spaces at its ends.
function externalTarget(name, decoded) {
  if (NAMED_ENTITY.test(decoded) || name === "ping" || name === "archive") return true;
  const value = decoded.replace(/[\t\n\r]/g, "").replace(/^[\0-\x20]+|[\0-\x20]+$/g, "");
  return name === "srcset" ? !SRCSET_ONE.test(value) : isExternal(value);
}

function cssReferences(text) {
  const css = unescapeCss(text);
  const refs = [];
  for (const m of css.matchAll(/url\(([^)]*)\)|(?<![\w-])src\(([^)]*)\)/gi)) {
    const target = bare(m[1] ?? m[2]);
    if (isExternal(target)) refs.push(`url(${target})`);
  }
  if (/@import/i.test(css)) refs.push("@import");
  if (/image-set\(/i.test(css)) refs.push("image-set(");
  return refs;
}

function screenFailures(html, file) {
  const out = [];
  let script = /<script/i.test(html);
  const refs = [];
  const styled = [...html.matchAll(STYLE_ELEMENT)].map((m) => m[0]);
  const judge = (name, decoded) => {
    if (externalTarget(name, decoded)) refs.push(`${name}="${decoded}"`);
  };
  for (const tag of tagsOf(html)) {
    const has = (name) => tag.attrs.some((a) => a.name === name);
    if (LOADING_TAGS.has(tag.name)) refs.push(`<${tag.name}>`);
    if (tag.name === "meta" && has("http-equiv")) refs.push("<meta http-equiv>");
    if (tag.name === "iframe" && has("srcdoc")) script = true;
    const animated = tag.attrs.find((a) => a.name === "attributename")?.value ?? "";
    const animatesHref = (tag.name === "animate" || tag.name === "set") && /^(?:xlink:)?href$/.test(decodeEntities(animated).trim().toLowerCase());
    for (const { name, value } of tag.attrs) {
      if (value === undefined) continue;
      if (/^on[a-z]+$/.test(name)) script = true;
      else if (REFERENCING.has(name) || (name.endsWith("href") && !name.startsWith("data-"))) judge(name, decodeEntities(value));
      else if (name === "style") styled.push(value);
      else if (animatesHref && (name === "to" || name === "from")) judge("href", decodeEntities(value));
      else if (animatesHref && name === "values") for (const v of decodeEntities(value).split(";")) if (v.trim() !== "") judge("href", v);
    }
  }
  // A style element's text is entity-decoded in foreign content, so both readings are searched, and an entity left undecoded in CSS could stand for a character of url( or @import.
  for (const text of [html, decodeEntities(html)]) refs.push(...cssReferences(text));
  if (styled.some((text) => NAMED_ENTITY.test(decodeEntities(text)))) refs.push("an undecoded entity in CSS");
  if (script) out.push(`screen-script: ${file} holds a script tag or an on<event> attribute`);
  if (refs.length > 0) out.push(`screen-external-reference: ${file} loads ${refs[0].slice(0, 80)}`);
  return out;
}

function slugArg(cmd, args) {
  if (args.length !== 1) throw new Stop(2, usageOf(cmd));
  if (!SLUG.test(args[0])) throw new Stop(2, `${usageOf(cmd)}, where slug matches ${SLUG.source}`);
  return args[0];
}

// The staging folder of a slug, read only after runtimeDir found no link or tracked file below the runtime folder. `required` stops a slug with no staged set; `sweep` finishes the delete of an earlier killed run first.
function stagingOf(root, name, { required = false, sweep = false } = {}) {
  const real = runtimeFolder(root);
  if (sweep) dropDeleted(real, name);
  const dir = path.join(real, name);
  const shown = `${RUNTIME_REL}/${name}`;
  const present = realEntry(dir, shown, "folder") !== null;
  if (required && !present) throw new Stop(2, `no staged set at ${shown}`);
  return { dir, shown, present };
}

// approve copies screens/ whole, so an entry that is not a regular <stem>.html file is reported by name, not skipped.
const SCREEN_FILE = /^[a-z0-9][a-z0-9-]*\.html$/;

function stagedScreens(dir, shown) {
  const screensDir = path.join(dir, "screens");
  if (realEntry(screensDir, `${shown}/screens`, "folder") === null) return { screens: [], invalid: [] };
  const screens = [];
  const invalid = [];
  for (const file of fs.readdirSync(screensDir).sort()) {
    const st = fs.lstatSync(path.join(screensDir, file));
    if (!st.isFile() || !SCREEN_FILE.test(file)) {
      invalid.push(file);
      continue;
    }
    const bytes = readStaged(path.join(screensDir, file));
    if (bytes !== null) screens.push({ stem: file.slice(0, -".html".length), file: `screens/${file}`, html: bytes.toString("utf8") });
  }
  return { screens, invalid };
}

// The table rows of Gap resolutions with a cell that starts "parked, needs input:", each with its text and cells.
function parkedRows(lines, fenced) {
  return (sectionRange(lines, fenced, "Gap resolutions") ?? [])
    .filter((l) => !l.fenced && /^[ \t]*\|/.test(l.text))
    .map((l) => ({ text: l.text, cells: splitCells(l.text) }))
    .filter((row) => row.cells.some((c) => c.startsWith("parked, needs input:")));
}

const reportOf = (failures) => `${failures.map(oneLine).join("\n")}\n`;

// The staged set is read after the runtimeDir call found no link or tracked file below the runtime folder, and readStaged still refuses a link, so a committed set is reachable only through its staged copy. spec is the text of spec.md, null when there is none.
function setFailures(dir, shown) {
  const { screens, invalid } = stagedScreens(dir, shown);
  const failures = [];
  const raw = readStaged(path.join(dir, "spec.md"));
  let spec = null;
  if (raw === null) {
    failures.push(`missing-spec: ${shown} has no spec.md`);
  } else {
    spec = raw.toString("utf8");
    if (spec.startsWith(BOM)) failures.push("spec-bom: spec.md starts with a byte order mark");
    const lines = linesOf(spec);
    const fenced = fenceMask(lines);
    const status = headerOf(lines).find((l) => l.startsWith("Status:"));
    if (status !== undefined && !/^Status: approved \d{4}-\d{2}-\d{2}$/.test(status)) {
      failures.push(`bad-status-line: spec.md has "${status}", not "Status: approved <YYYY-MM-DD>"`);
    }
    if (!briefValueOf(lines)) failures.push("missing-brief-line: spec.md has no Brief: line with a value");
    failures.push(...headingFailures(lines, fenced), ...affordanceFailures(lines, fenced));

    const listed = (sectionRange(lines, fenced, "Per-screen layout") ?? [])
      .filter((l) => !l.fenced && l.text.startsWith("### "))
      .map((l) => l.text.slice(4).trim());
    const parked = new Set();
    for (const { text } of parkedRows(lines, fenced)) {
      for (const m of text.matchAll(/`([^`]+)`/g)) parked.add(m[1].trim());
    }
    const stems = new Set(screens.map((s) => s.stem));
    for (const screen of listed) {
      if (!stems.has(screen)) failures.push(`listed-screen-no-file: spec.md lists "${screen}" and screens/${screen}.html does not exist`);
    }
    for (const s of screens) {
      if (parked.has(s.stem)) failures.push(`parked-screen-drawn: ${s.file} is drawn for "${s.stem}", which a parked, needs input: row names`);
      else if (!listed.includes(s.stem)) failures.push(`screen-file-not-listed: ${s.file} has no "### ${s.stem}" heading under Per-screen layout`);
    }
  }
  for (const file of invalid) failures.push(`screen-entry-invalid: screens/${file} is not a regular <stem>.html file`);
  for (const s of screens) failures.push(...screenFailures(s.html, s.file));
  return { failures, spec };
}

function check(args, cwd) {
  const name = slugArg("check", args);
  const staged = stagingOf(findRoot(cwd).root, name, { required: true });
  const { failures } = setFailures(staged.dir, staged.shown);
  if (failures.length === 0) return { status: 0, stdout: "ok\n", stderr: "" };
  return { status: 1, stdout: "", stderr: reportOf(failures) };
}

const REVIEW_SECTIONS = [
  ["Flows", "flows"],
  ["Required states", "required-states"],
  ["Copy", "copy"],
];
// A screen is model output from a brief another account may write, so the page lets it run no script and load nothing even where check missed it. A srcdoc document inherits this policy, per CSP3 section 7.8, and style-src keeps the screen's own inline styles.
const REVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
const REVIEW_CSS = `body{font:16px/1.5 system-ui,sans-serif;margin:0 auto;max-width:72rem;padding:1rem;color-scheme:light dark}
h2{margin-top:2rem;border-bottom:1px solid currentColor}
iframe{width:100%;height:800px;border:1px solid currentColor;background:#fff}
.text{white-space:pre-wrap;font:inherit}`;

const escapeText = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Inside a quoted attribute value only & and " end or alter the text, so this is all a screen needs to decode to its own bytes.
const escapeAttr = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// The system opener, as the argv spawn takes it. cmd /c start would parse & | ^ in the path, and explorer.exe takes the path as one argument; it exits 1 on success, which startOpener ignores.
function openerFor(platform, file) {
  if (platform === "darwin") return ["open", [file]];
  if (platform === "win32") return ["explorer.exe", [file]];
  return ["xdg-open", [file]];
}

// The opener is started detached, with no stdio, and never waited for, so a missing opener or a non-zero exit of one changes neither what review prints nor its exit code.
function startOpener(file, cwd) {
  const [cmd, args] = openerFor(process.platform, file);
  try {
    withNoCwdExe(() => {
      const child = spawn(cmd, args, { cwd, env: childEnv(), detached: true, stdio: "ignore", windowsHide: true });
      child.on("error", () => {});
      child.unref();
    });
  } catch {
    // The path is printed either way.
  }
}

// null when the heading is absent, as check reads one.
function reviewSection(lines, fenced, name) {
  const range = sectionRange(lines, fenced, name);
  if (range === null) return null;
  return range.map((l) => l.text).join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
}

const parkedItems = (lines, fenced) => parkedRows(lines, fenced).map((row) => row.cells.join(" | "));

function reviewPage(name, parked, screens, sections) {
  const out = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    `<meta http-equiv="Content-Security-Policy" content="${REVIEW_CSP}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Design review: ${escapeText(name)}</title>`,
    `<style>${REVIEW_CSS}</style>`,
    "</head>",
    "<body>",
    `<h1>Design review: ${escapeText(name)}</h1>`,
    '<section id="parked">',
    "<h2>Parked questions</h2>",
    ...(parked.length === 0 ? ["<p>No parked questions.</p>"] : ["<ul>", ...parked.map((p) => `<li>${escapeText(p)}</li>`), "</ul>"]),
    "</section>",
    '<section id="screens">',
    "<h2>Screens</h2>",
  ];
  if (screens.length === 0) out.push("<p>No screens drawn.</p>");
  for (const s of screens) {
    out.push(`<h3>${escapeText(s.stem)}</h3>`, `<iframe title="${escapeText(s.stem)}" srcdoc="${escapeAttr(s.html)}" sandbox=""></iframe>`);
  }
  out.push("</section>");
  for (const [heading, id] of REVIEW_SECTIONS) {
    if (sections[heading] === null) continue;
    out.push(`<section id="${id}">`, `<h2>${escapeText(heading)}</h2>`, `<pre class="text">${escapeText(sections[heading])}</pre>`, "</section>");
  }
  out.push("</body>", "</html>", "");
  return out.join("\n");
}

// open is a test seam: commands[name] calls with two arguments, so a run starts the real opener.
function review(args, cwd, open = startOpener) {
  const name = slugArg("review", args);
  const { dir, shown } = stagingOf(findRoot(cwd).root, name, { required: true });
  const raw = readStaged(path.join(dir, "spec.md"));
  if (raw === null) throw new Stop(2, `no spec.md at ${shown}/spec.md`);

  const { screens } = stagedScreens(dir, shown);
  const lines = linesOf(raw);
  const fenced = fenceMask(lines);
  const sections = Object.fromEntries(REVIEW_SECTIONS.map(([heading]) => [heading, reviewSection(lines, fenced, heading)]));
  const target = path.join(dir, "review.html");
  realEntry(target, `${shown}/review.html`, "file", () => new Stop(1, `${shown}/review.html must be a regular file`));
  try {
    fs.writeFileSync(target, reviewPage(name, parkedItems(lines, fenced), screens, sections));
  } catch (err) {
    throw fsStop(1, `cannot write ${shown}/review.html`, err);
  }
  open(target, dir);
  return { status: 0, stdout: `${target}\n`, stderr: "" };
}

// A real folder holding a regular spec.md: what approve replaces, and what a .<slug>.old must hold to be restored rather than deleted as a half-deleted leftover.
function holdsSpec(dir) {
  const st = lstatOrNull(dir);
  return st !== null && st.isDirectory() && regularBytes(path.join(dir, "spec.md")) !== null;
}

// A killed approve leaves the committed set at .<slug>.old and no <slug>. Approve restores such a .<slug>.old and deletes any other, so discard and approve read it alike.
const interrupted = (base, name) => lstatOrNull(path.join(base, name)) === null && holdsSpec(path.join(base, `.${name}.old`));

// approve <slug>: prints /milestone-feeder:plan <brief> for a staged set that passes check, and replaces the committed set with it. Exit 0 is success, 1 a failed check (its stderr lines), runtime folder, copy or swap or a refusal to touch a folder that is not a design set, 2 a usage error, an invalid slug or no staged set.
// discard <slug>: deletes the staged set and prints one line. Exit 0 is success or nothing staged, 1 a failed delete, a runtime folder error or a .<slug>.old holding a spec.md beside a missing <slug> (a killed approve), 2 a usage error or an invalid slug.
// Copies regular files and folders only, so a link or any other entry stops the copy and no target outside the set is read. The skip names are matched at the top level only. `keep(rel, st)` drops an entry when it returns false, where rel is the "/" path below `from`.
function copyTree(from, to, skip = [], keep = () => true, rel = "") {
  for (const name of fs.readdirSync(from)) {
    if (rel === "" && skip.includes(name.toLowerCase())) continue;
    const src = path.join(from, name);
    const dst = path.join(to, name);
    const st = fs.lstatSync(src);
    const at = rel === "" ? name : `${rel}/${name}`;
    if (!keep(at, st)) continue;
    if (st.isDirectory()) {
      fs.mkdirSync(dst);
      copyTree(src, dst, skip, keep, at);
    } else if (st.isFile()) {
      fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
    } else {
      throw new Stop(1, `${fold(src)} must be a regular file or folder, not a link`);
    }
  }
}

// The header is the lines before the first "## " line, as check reads it. Each line keeps its own CR, so a CRLF spec stays CRLF.
function withStatus(text, day) {
  const lines = text.split("\n");
  const bare = (l) => l.replace(/\r$/, "");
  const head = headerOf(lines).length;
  const stamp = (l) => `Status: approved ${day}${l.endsWith("\r") ? "\r" : ""}`;
  const has = lines.some((l, i) => i < head && bare(l).startsWith("Status:"));
  const out = [];
  let placed = false;
  lines.forEach((l, i) => {
    const inHead = i < head;
    if (inHead && bare(l).startsWith("Status:")) {
      if (!placed) out.push(stamp(l));
      placed = true;
    } else {
      if (inHead && !has && !placed && /^Brief:/.test(bare(l))) {
        out.push(stamp(l));
        placed = true;
      }
      out.push(l);
    }
  });
  if (!placed) throw new Stop(1, "spec.md has no Brief: line to put Status: above");
  return out.join("\n");
}

// designDocsDir comes from the repo's own designer.json and may name any folder, so approve renames or deletes only a folder that holds a design set. The path approve reads is the one designer.json names, and designDirOf has already followed every link on it, so a different real path means a link would carry the rename and delete into its target, and the same check on each entry keeps one from leaving the real design folder.
// A set is replaceable when it is a real folder holding a regular spec.md; its Brief: line is optional, because a set with none counts as this brief's. The .<slug>.old and .<slug>.new leftovers are recognized by name, so any real folder of that name is deleted, and a link or a file of that name stops the run. start calls this too, so no agent runs on a folder approve would refuse.
function assertReplaceable(designDir, set, leftovers = []) {
  const { dir: base, asked } = designDir;
  if (!samePath(realPath(asked, fs.realpathSync), asked)) {
    throw new Stop(1, `designDocsDir ${fold(asked)} has a link on its path and resolves to ${fold(base)}, so approve leaves it alone`);
  }
  const linked = (entry) => () => new Stop(1, `${fold(entry)} is a link or resolves outside ${fold(base)}, so approve leaves it alone`);
  if (realEntry(set, fold(set), undefined, linked(set)) !== null && !holdsSpec(set)) {
    throw new Stop(1, `${fold(set)} is not a design set, so approve leaves it alone`);
  }
  for (const entry of leftovers) {
    const st = realEntry(entry, fold(entry), undefined, linked(entry));
    if (st !== null && !st.isDirectory()) throw new Stop(1, `${fold(entry)} is not a folder, so approve leaves it alone`);
  }
}

function approve(args, cwd) {
  const name = slugArg("approve", args);
  const { root } = findRoot(cwd);
  const staged = stagingOf(root, name, { required: true, sweep: true });
  const designDir = designDirOf(root, readJsonObject(root, "designer"));
  const base = designDir.dir;
  const design = path.join(base, name);
  const old = path.join(base, `.${name}.old`);
  const fresh = path.join(base, `.${name}.new`);
  assertReplaceable(designDir, design, [old, fresh]);

  // A killed run that left the old set at .<slug>.old and no <slug> is undone before the rules run, so a failing set leaves the old set in place. A .<slug>.old with no spec.md is a half-deleted leftover and is deleted below.
  if (interrupted(base, name)) fs.renameSync(old, design);
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.rmSync(old, { recursive: true, force: true });

  const { failures, spec: read } = setFailures(staged.dir, staged.shown);
  if (failures.length > 0) return { status: 1, stdout: "", stderr: reportOf(failures) };

  // The collision check is start's, run before anything is written: the committed set's Brief: must name the staged set's brief.
  const stagedBrief = briefValueOf(splitLines(read));
  assertNoCollision({
    briefRef: stagedBrief,
    named: stagedBrief,
    bytes: readStaged(path.join(staged.dir, "brief.md")),
    designOnly: true,
    design: `${designDir.shown}/${name}`,
    designAbs: design,
    staging: staged.shown,
    stagingAbs: staged.dir,
  });

  const spec = path.join(staged.dir, "spec.md");
  const text = withStatus(read, new Date().toISOString().slice(0, 10));
  fs.writeFileSync(spec, text);

  fs.mkdirSync(fresh, { recursive: true });
  // spec.md goes first, so a run killed in the copy leaves a .<slug>.new that is a design set, which the next approve may remove.
  fs.copyFileSync(spec, path.join(fresh, "spec.md"), fs.constants.COPYFILE_EXCL);
  copyTree(staged.dir, fresh, ["review.html", "spec.md"]);
  // No <slug> exists between the two renames, so a run killed there is repaired by the restore above.
  if (lstatOrNull(design) !== null) fs.renameSync(design, old);
  fs.renameSync(fresh, design);
  fs.rmSync(old, { recursive: true, force: true });
  deleteStaging(staged.dir);
  return { status: 0, stdout: `/milestone-feeder:plan ${oneLine(briefValueOf(splitLines(text)))}\n`, stderr: "" };
}

function discard(args, cwd) {
  const name = slugArg("discard", args);
  const { root } = findRoot(cwd);
  const staged = stagingOf(root, name, { sweep: true });
  if (!staged.present) return { status: 0, stdout: `nothing is staged at ${staged.shown}\n`, stderr: "" };
  const base = designDirOf(root, readJsonObject(root, "designer")).dir;
  if (interrupted(base, name)) {
    throw new Stop(1, `.${name}.old holds the committed set of ${name} and ${name} is absent, so staging is kept for the next approve`);
  }
  try {
    deleteStaging(staged.dir);
  } catch (err) {
    throw fsStop(1, `cannot delete ${staged.shown}`, err);
  }
  return { status: 0, stdout: `deleted ${staged.shown}\n`, stderr: "" };
}

const commands = { start, check, review, approve, discard };
const PREFIXED = new Set(["check", "approve"]);

function run(argv, cwd = process.cwd()) {
  const name = argv[0];
  if (typeof name !== "string" || !Object.hasOwn(commands, name)) {
    return { status: 1, stdout: "", stderr: `${USAGE}\n` };
  }
  try {
    return commands[name](argv.slice(1), cwd);
  } catch (err) {
    const stop = err instanceof Stop;
    const status = stop ? err.status : 1;
    const line = stop ? err.line : String(err && err.message).split(/\r?\n/)[0];
    // check and approve print rule lines on exit 1 too, so any other exit-1 line carries a prefix the skill can tell apart.
    const prefix = status === 1 && PREFIXED.has(name) ? "error: " : "";
    return { status, stdout: "", stderr: `${prefix}${oneLine(line)}\n` };
  }
}

function main(argv) {
  const out = run(argv);
  process.stdout.write(out.stdout);
  process.stderr.write(out.stderr);
  process.exitCode = out.status;
}

module.exports = { commands, run, spawnTool, Stop, openerFor };

if (require.main === module) main(process.argv.slice(2));
