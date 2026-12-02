"use strict";

// design-set.js <start|check|review|approve|discard> ...
// start <brief>: prints one JSON line {slug, staging, design, briefRef, briefPath, domainSkills, uiSurfaceGlobs, designDocs}.
// Exit 0 is success, 1 a usage, config, gh, git or slug error, 3 the design-doc gate and 4 a name collision. Each failure is one stderr line, and a refusal writes nothing. Each later subcommand records its own codes.
// The slug source, the Brief: line and the real paths are read as milestone-feeder's find-design-set.js reads them, so both scripts find one set for one brief.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { slug } = require("../contracts/slug.js");

const RUNTIME_DIR = path.join(__dirname, "..", "contracts", "runtime-dir.js");
const RUNTIME_REL = ".milestone-config/.runtime/designer";
const NO_CWD_EXE = "NoDefaultCurrentDirectoryInExePath";
const USAGE = "usage: design-set.js <start|check|review|approve|discard>";
const START_USAGE = "usage: design-set.js start <brief>";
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

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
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

function spawnTool(cmd, args, cwd) {
  const had = Object.hasOwn(process.env, NO_CWD_EXE);
  const saved = process.env[NO_CWD_EXE];
  process.env[NO_CWD_EXE] = "1";
  let r;
  try {
    r = spawnSync(cmd, args, { cwd, env: childEnv(), encoding: "utf8", maxBuffer: Infinity, windowsHide: true });
  } finally {
    if (had) process.env[NO_CWD_EXE] = saved;
    else delete process.env[NO_CWD_EXE];
  }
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
  const start = fs.realpathSync(cwd);
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (lstatOrNull(path.join(dir, ".git")) !== null) return { root: dir, git: true };
    if (path.dirname(dir) === dir) return { root: start, git: false };
  }
}

// The real path of a path that may not exist yet: its nearest existing ancestor, resolved, plus the missing rest.
function realPath(p) {
  const rest = [];
  for (let cur = p; ; cur = path.dirname(cur)) {
    try {
      return path.join(fs.realpathSync(cur), ...rest.reverse());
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
    throw new Stop(1, `${rel}: cannot read it (${err.code || "error"})`);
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
  return [...value];
}

function designDirOf(root, designer) {
  const value = Object.hasOwn(designer, "designDocsDir") ? designer.designDocsDir : DEFAULT_DESIGN_DIR;
  const bad = (why) => new Stop(1, `designer.json: designDocsDir ${why}`);
  if (typeof value !== "string" || value.trim() === "") throw bad("must be a non-empty string");
  const dir = realPath(path.resolve(root, value));
  const rel = path.relative(root, dir);
  const inside = isInside(rel);
  if (rel === "" || (inside && fold(rel).split("/")[0].toLowerCase() === ".git")) {
    throw bad("must not be the repo root or inside .git");
  }
  return { dir, shown: inside ? fold(rel) : fold(dir), inside };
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
  for (const line of stripBom(text).split(/\r?\n/)) {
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
    throw new Stop(1, `${DESIGN_SYSTEM}: cannot read it (${err.code || "error"})`);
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
    const text = stripBom(arg);
    return { kind: "inline", label: "the inline text", bytes: Buffer.from(arg, "utf8"), rel: null, source: text.split(/\r?\n/)[0] };
  }
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (err) {
    throw new Stop(1, `cannot read the brief ${fold(file)} (${err.code})`);
  }
  const real = fs.realpathSync(file);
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

function briefValueOf(buf) {
  for (const line of buf.toString("utf8").split(/\r?\n/)) {
    if (line.startsWith("## ")) return null;
    const m = /^Brief:(.*)$/.exec(line);
    if (m !== null) return m[1].trim();
  }
  return null;
}

const readSet = (file) => (isFile(file) ? fs.readFileSync(file) : null);

// The staging folder is trusted only through the runtime-dir.js copy, which has not run yet, so a file in it is read only when no link is on its path.
function readStaged(file) {
  let real;
  try {
    real = fs.realpathSync(file);
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return null;
    throw err;
  }
  if (real !== file) throw new Stop(1, `${fold(file)} must be a real path, not a link`);
  return fs.lstatSync(real).isFile() ? fs.readFileSync(real) : null;
}

// A set's Brief: value names this brief when it equals briefRef, or when it names <design>/brief.md and that file holds this brief's bytes, so a brief copied and later committed does not collide with its own set.
function assertNoCollision(ctx) {
  const sites = [
    { shown: ctx.design, abs: ctx.designAbs, read: readSet },
    { shown: ctx.staging, abs: ctx.stagingAbs, read: readStaged },
  ];
  for (const site of sites) {
    const spec = site.read(path.join(site.abs, "spec.md"));
    const value = spec === null ? null : briefValueOf(spec);
    if (value === null) continue;
    const own = site.read(path.join(site.abs, "brief.md"));
    const copyRef = [`${ctx.design}/brief.md`, "<design>/brief.md"].includes(fold(value));
    const names = value === ctx.briefRef || (copyRef && ctx.bytes !== null && own !== null && own.equals(ctx.bytes));
    if (!names) throw new Stop(4, `the set at ${site.shown} has Brief: ${value}, which names another brief than ${ctx.briefRef}`);
  }
  if (!ctx.copied) return;
  for (const site of sites) {
    const own = site.read(path.join(site.abs, "brief.md"));
    if (own !== null && !own.equals(ctx.bytes)) {
      throw new Stop(4, `${site.shown}/brief.md holds another brief than ${ctx.label}`);
    }
  }
}

function makeStaging(root, name) {
  const out = spawnTool(process.execPath, [RUNTIME_DIR, "designer"], root);
  if (!out.ok) throw new Stop(1, out.problem);
  const real = fs.realpathSync(out.stdout.split(/\r?\n/)[0]);
  if (fold(path.relative(root, real)) !== RUNTIME_REL) {
    throw new Stop(1, `the runtime folder is ${fold(real)}, not ${RUNTIME_REL}`);
  }
  const dir = path.join(real, name);
  try {
    fs.mkdirSync(dir);
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Stop(1, `${RUNTIME_REL}/${name} must be a real folder`);
  return dir;
}

function copyBrief(dir, bytes, shown) {
  const target = path.join(dir, "brief.md");
  const st = lstatOrNull(target);
  if (st === null) {
    fs.writeFileSync(target, bytes, { flag: "wx" });
  } else if (!st.isFile() || !fs.readFileSync(target).equals(bytes)) {
    throw new Stop(4, `${shown}/brief.md holds another brief than this run's`);
  }
}

function start(args, cwd) {
  if (args.length !== 1) throw new Stop(1, START_USAGE);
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
  assertNoCollision({
    briefRef,
    bytes: brief.bytes,
    copied,
    label: brief.label,
    design,
    designAbs: path.join(config.designDir.dir, name),
    staging,
    stagingAbs: path.join(root, ...staging.split("/")),
  });

  const notice = config.designDir.inside ? "" : `designDocsDir is outside the repo: ${config.designDir.shown}. Continuing.\n`;
  const stagingDir = makeStaging(root, name);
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

const commands = { start };

function run(argv, cwd = process.cwd()) {
  const name = argv[0];
  if (typeof name !== "string" || !Object.hasOwn(commands, name)) {
    return { status: 1, stdout: "", stderr: `${USAGE}\n` };
  }
  try {
    return commands[name](argv.slice(1), cwd);
  } catch (err) {
    const stop = err instanceof Stop;
    const line = stop ? err.line : String(err && err.message).split(/\r?\n/)[0];
    return { status: stop ? err.status : 1, stdout: "", stderr: `${oneLine(line)}\n` };
  }
}

function main(argv) {
  const out = run(argv);
  process.stdout.write(out.stdout);
  process.stderr.write(out.stderr);
  process.exitCode = out.status;
}

module.exports = { commands, run, spawnTool, Stop };

if (require.main === module) main(process.argv.slice(2));
