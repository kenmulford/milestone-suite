"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { tempPool } = require("../../../tests/helpers/temp.js");
const { repoPool } = require("../../../tests/helpers/repo.js");

const PLUGIN = path.resolve(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "scripts", "design-set.js");
const { commands, run, openerFor } = require(SCRIPT);

const temp = tempPool();
const repoOf = repoPool();

const RUNTIME = ".milestone-config/.runtime/designer";
const RULE_LINE = /^[a-z]+(-[a-z]+)+: /;
const POSIX = { skip: process.platform === "win32" && "cmd resolves from the system folder and a PATH stub cannot replace it" };
const fold = (text) => String(text).replace(/\\/g, "/");

const SPEC = `Status: approved 2026-12-01
Brief: docs/designs/login/brief.md

## Flows
Sign in, then land on <home> & "settings".

### Detail
A \`###\` line stays inside its section.

## Per-screen layout
### home
### login
### settings

## Required states
Empty, loading, error.

## Affordances
| Platform | Control | Notes |
|---|---|---|
| web | \`Button\` | Submit |

## Pattern to mirror
The settings screen.

## Gap resolutions
| Question | Resolution | Screen |
|---|---|---|
| Remember me | answered: yes | login |
| Help link | parked, needs input: where does <help> go | \`help\` |
| Avatar | parked, needs input: which size | \`profile\` |

## Copy
| Old | New |
|---|---|
| Sign in | Log in |
`;

const page = (name) => `<!doctype html><html><head><style>body{margin:0}</style></head><body><p>${name}</p></body></html>\n`;
const SCREENS = { "screens/login.html": page("login"), "screens/settings.html": page("settings"), "screens/home.html": page("home") };

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

// A swap that finds nothing would leave the fixture whole and make its test pass for the wrong reason.
function swap(text, from, to) {
  assert.ok(text.includes(from), `fixture lacks ${JSON.stringify(from)}`);
  return text.replace(from, to);
}

let shared = null;
let count = 0;
const sharedRepo = () => {
  if (shared === null) shared = repoOf();
  return shared;
};

// Stages a set under a fresh slug of the shared repo; files maps a path in the set to its content.
function stage(files, repo = sharedRepo(), name = `set-${++count}`) {
  fs.mkdirSync(path.join(repo.root, ...RUNTIME.split("/"), name), { recursive: true });
  for (const [rel, content] of Object.entries(files)) write(repo.root, `${RUNTIME}/${name}/${rel}`, content);
  return { repo, name, dir: path.join(repo.root, ...RUNTIME.split("/"), name) };
}

// The opener is a function the test hands in, so no test of review starts an opener, on any system.
function review(repo, name, cwd = repo.root) {
  const opened = [];
  const out = commands.review([name], cwd, (file) => opened.push(file));
  return { ...out, opened };
}

// run() holds the real opener, so it is called only for a run that fails before the opener starts.
function refused(repo, args, cwd = repo.root) {
  const out = run(["review", ...args], cwd);
  assert.notEqual(out.status, 0, "a refusal exits non-zero");
  assert.equal(out.stdout, "");
  return out;
}

const stderrLines = (out) => out.stderr.split("\n").filter((l) => l !== "");
const pageOf = (dir) => fs.readFileSync(path.join(dir, "review.html"), "utf8");
const srcdocs = (html) => [...html.matchAll(/<iframe title="[^"]*" srcdoc="([^"]*)"/g)].map((m) => m[1]);
const decode = (value) => value.replace(/&(amp|quot);/g, (_, entity) => (entity === "amp" ? "&" : '"'));
const section = (html, id) => (new RegExp(`<section id="${id}">([^]*?)</section>`).exec(html) || [null, null])[1];
const items = (html) => [...html.matchAll(/<li>([^]*?)<\/li>/g)].map((m) => m[1]);

function snapshot(dir, skip = () => false) {
  const rows = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(d, e.name);
      const rel = fold(path.relative(dir, full));
      if (skip(rel)) continue;
      const st = fs.lstatSync(full);
      rows.push(`${rel} ${st.isDirectory() ? "dir" : `${st.mtimeMs}:${fs.readFileSync(full).toString("base64")}`}`);
      if (e.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return rows.join("\n");
}

test("commands holds review", () => {
  assert.equal(typeof commands.review, "function");
});

test("openerFor holds one row for darwin, win32 and any other platform", () => {
  assert.deepEqual(openerFor("darwin", "/tmp/r.html"), ["open", ["/tmp/r.html"]]);
  assert.deepEqual(openerFor("win32", "C:\\r\\review.html"), ["cmd", ["/c", "start", "", "C:\\r\\review.html"]]);
  assert.deepEqual(openerFor("linux", "/tmp/r.html"), ["xdg-open", ["/tmp/r.html"]]);
  assert.deepEqual(openerFor("freebsd", "/tmp/r.html"), ["xdg-open", ["/tmp/r.html"]]);
});

test("a three-screen set gives a page of three iframes in file-name order and nothing that loads from the network", () => {
  const { repo, name, dir } = stage({ "spec.md": SPEC, ...SCREENS });
  const out = review(repo, name);
  const target = path.join(dir, "review.html");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  assert.equal(fold(out.stdout), `${fold(target)}\n`);
  assert.deepEqual(out.opened.map(fold), [fold(target)]);

  const html = pageOf(dir);
  assert.match(html, /<meta charset="utf-8">/);
  assert.equal(srcdocs(html).length, 3);
  assert.equal((html.match(/<iframe/g) || []).length, 3);
  assert.deepEqual(srcdocs(html).map(decode), [SCREENS["screens/home.html"], SCREENS["screens/login.html"], SCREENS["screens/settings.html"]]);
  assert.doesNotMatch(html, /<script|<link|\b(?:src|href)\s*=|url\(|@import/i);
  assert.match(html, /iframe\s*\{[^}]*width:\s*100%[^}]*height:\s*800px/);
  for (const stem of ["home", "login", "settings"]) {
    assert.ok(html.indexOf(`<h3>${stem}</h3>`) >= 0 && html.indexOf(`<h3>${stem}</h3>`) < html.indexOf(`<iframe title="${stem}"`), stem);
  }
  assert.ok(html.indexOf("<h3>home</h3>") < html.indexOf("<h3>login</h3>") && html.indexOf("<h3>login</h3>") < html.indexOf("<h3>settings</h3>"));
});

test("every iframe is sandboxed with no tokens, the policy is the first element of the head, and the page still holds no script, link or URL-valued reference", () => {
  const { repo, name, dir } = stage({ "spec.md": SPEC, ...SCREENS });
  assert.equal(review(repo, name).status, 0);
  const html = pageOf(dir);
  const rest = [...html.matchAll(/<iframe title="[^"]*" srcdoc="[^"]*"([^>]*)>/g)].map((m) => m[1]);
  assert.equal(rest.length, 3);
  for (const attrs of rest) assert.equal(attrs, ' sandbox=""');
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;
  assert.ok(html.includes(`<head>\n${csp}\n`), "the policy meta follows <head> directly");
  assert.ok(html.indexOf(csp) < html.indexOf('<meta charset="utf-8">'));
  assert.ok(html.indexOf('<meta charset="utf-8">') < 1024, "the charset sits in the first 1024 bytes");
  assert.doesNotMatch(html, /<script|<link|\b(?:src|href)\s*=|url\(|@import/i);
});

test("a screen holding </iframe>, quotes, an entity and non-ASCII text decodes from its srcdoc to the bytes of its file", () => {
  const tricky = '<!doctype html>\n<p title="a &quot;b&quot; &amp; c">It\'s "quoted" &amp; </iframe><b>caf\u00e9 \u65e5\u672c\u8a9e \ud83d\ude00</b></p>\r\n<p>&lt;end&gt;</p>\n';
  const { repo, name, dir } = stage({ "spec.md": SPEC, "screens/tricky.html": tricky });
  assert.equal(review(repo, name).status, 0);
  const html = pageOf(dir);
  const values = srcdocs(html);
  assert.equal(values.length, 1);
  assert.deepEqual(Buffer.from(decode(values[0]), "utf8"), Buffer.from(tricky, "utf8"));
  assert.equal((html.match(/<iframe/g) || []).length, 1);
});

test("each Gap resolutions row with a parked, needs input: cell is one list item of the parked section, in row order, joined by | and before the first iframe", () => {
  const { repo, name, dir } = stage({ "spec.md": SPEC, ...SCREENS });
  review(repo, name);
  const html = pageOf(dir);
  const parked = section(html, "parked");
  assert.deepEqual(items(parked), ["Help link | parked, needs input: where does &lt;help&gt; go | `help`", "Avatar | parked, needs input: which size | `profile`"]);
  assert.ok(html.indexOf('id="parked"') >= 0 && html.indexOf('id="parked"') < html.indexOf("<iframe"));
  assert.doesNotMatch(parked, /Remember me/);
});

test("a parked cell that is not the first cell counts, and a fenced table or a prose line does not", () => {
  const spec = swap(
    SPEC,
    "| Avatar | parked, needs input: which size | `profile` |\n",
    "| Avatar | `profile` | parked, needs input: which size |\nA prose line: parked, needs input: not a row\n\n```\n| Fenced | parked, needs input: not a row |\n```\n",
  );
  const { repo, name, dir } = stage({ "spec.md": spec });
  review(repo, name);
  assert.deepEqual(items(section(pageOf(dir), "parked")), ["Help link | parked, needs input: where does &lt;help&gt; go | `help`", "Avatar | `profile` | parked, needs input: which size"]);
});

test("a spec.md with no parked row gives No parked questions., and a set with no screens/ folder, an empty one or one with no html file gives No screens drawn.", () => {
  const none = swap(swap(SPEC, "| Help link | parked, needs input: where does <help> go | `help` |\n", ""), "| Avatar | parked, needs input: which size | `profile` |\n", "");
  for (const files of [{ "spec.md": none }, { "spec.md": none, "screens/notes.txt": "not a screen\n" }]) {
    const { repo, name, dir } = stage(files);
    assert.equal(review(repo, name).status, 0);
    const html = pageOf(dir);
    assert.match(section(html, "parked"), /<p>No parked questions\.<\/p>/);
    assert.doesNotMatch(section(html, "parked"), /<li>/);
    assert.match(section(html, "screens"), /<p>No screens drawn\.<\/p>/);
    assert.doesNotMatch(html, /<iframe/);
  }
  const { repo, name, dir } = stage({ "spec.md": SPEC });
  fs.mkdirSync(path.join(dir, "screens"));
  assert.equal(review(repo, name).status, 0);
  assert.match(section(pageOf(dir), "screens"), /<p>No screens drawn\.<\/p>/);
});

test("Flows, Required states and Copy follow the screens as escaped pre-wrapped blocks, a ### line stays in its section, and a fenced ## line is no heading", () => {
  const spec = swap(SPEC, "Sign in, then land", '```\n## Copy\n```\nSign in, then land');
  const { repo, name, dir } = stage({ "spec.md": spec, ...SCREENS });
  review(repo, name);
  const html = pageOf(dir);
  const flows = section(html, "flows");
  assert.match(flows, /<pre class="text">/);
  assert.ok(flows.includes('Sign in, then land on &lt;home&gt; &amp; &quot;settings&quot;.'));
  assert.ok(flows.includes("### Detail\nA `###` line stays inside its section."));
  assert.ok(flows.includes("```\n## Copy\n```"));
  assert.equal(section(html, "required-states").includes("Empty, loading, error."), true);
  const copy = section(html, "copy");
  assert.ok(copy.includes("| Sign in | Log in |"));
  assert.doesNotMatch(copy, /## Copy|Sign in, then/);
  assert.match(html, /\.text\s*\{[^}]*white-space:\s*pre-wrap/);
  const at = (id) => html.indexOf(`id="${id}"`);
  assert.ok(at("parked") < at("screens") && at("screens") < at("flows") && at("flows") < at("required-states") && at("required-states") < at("copy"));
  assert.ok(html.lastIndexOf("</iframe>") < at("flows"));
});

test("a spec.md with no Copy heading gives a page with no copy section, and a missing Flows or Required states heading is left out", () => {
  const noCopy = swap(SPEC, /## Copy[^]*/.exec(SPEC)[0], "");
  const a = stage({ "spec.md": noCopy, ...SCREENS });
  review(a.repo, a.name);
  const html = pageOf(a.dir);
  assert.equal(section(html, "copy"), null);
  assert.doesNotMatch(html, /<h2>Copy<\/h2>/);
  assert.notEqual(section(html, "flows"), null);

  const noStates = swap(swap(SPEC, "## Required states\nEmpty, loading, error.\n\n", ""), "## Flows", "## Notes");
  const b = stage({ "spec.md": noStates });
  review(b.repo, b.name);
  const bare = pageOf(b.dir);
  assert.deepEqual([section(bare, "flows"), section(bare, "required-states")], [null, null]);
  assert.notEqual(section(bare, "copy"), null);
});

test("a spec.md read with CRLF line ends gives the same page text with no carriage return in a spec block or item", () => {
  const lf = stage({ "spec.md": SPEC, ...SCREENS });
  const crlf = stage({ "spec.md": SPEC.replace(/\n/g, "\r\n"), ...SCREENS });
  review(lf.repo, lf.name);
  review(crlf.repo, crlf.name);
  const strip = (html) => html.replace(/<title>[^<]*<\/title>|<h1>[^<]*<\/h1>/g, "");
  assert.equal(strip(pageOf(crlf.dir)), strip(pageOf(lf.dir)));
  assert.doesNotMatch(strip(pageOf(crlf.dir)).replace(/srcdoc="[^"]*"/g, ""), /\r/);
});

test("no slug, a second argument or a slug outside the pattern exits 2 with one stderr line, no rule name and no file", () => {
  const repo = sharedRepo();
  for (const args of [[], ["a", "b"], ["Bad_Slug"], ["../x"], ["-a"], [""], ["a/b"], ["a.b"]]) {
    const out = refused(repo, args);
    assert.equal(out.status, 2, `${JSON.stringify(args)} ${out.stderr}`);
    assert.equal(stderrLines(out).length, 1, out.stderr);
    assert.doesNotMatch(out.stderr, RULE_LINE);
  }
  assert.equal(fs.existsSync(path.join(repo.root, ...RUNTIME.split("/"), "x")), false);
});

test("an absent staging folder, and one with no spec.md, exit 2 with one stderr line naming the path and write no review.html", () => {
  const absent = refused(sharedRepo(), ["never-staged"]);
  assert.equal(absent.status, 2);
  assert.equal(stderrLines(absent).length, 1);
  assert.ok(fold(absent.stderr).includes(`${RUNTIME}/never-staged`), absent.stderr);
  assert.equal(fs.existsSync(path.join(sharedRepo().root, ...RUNTIME.split("/"), "never-staged")), false);

  const { repo, name, dir } = stage({ "screens/login.html": page("login") });
  const out = refused(repo, [name]);
  assert.equal(out.status, 2);
  assert.equal(stderrLines(out).length, 1);
  assert.ok(fold(out.stderr).includes(`${RUNTIME}/${name}/spec.md`), out.stderr);
  assert.doesNotMatch(out.stderr, RULE_LINE);
  assert.equal(fs.existsSync(path.join(dir, "review.html")), false);
});

test("a second review replaces review.html, and a run changes no file other than review.html", () => {
  const repo = repoOf();
  write(repo.root, "docs/designs/login/spec.md", SPEC);
  write(repo.root, "docs/designs/login/screens/login.html", page("login"));
  const { name, dir } = stage({ "spec.md": SPEC, ...SCREENS }, repo, "login");
  const skip = (rel) => rel === "review.html";
  const before = [snapshot(dir, skip), snapshot(path.join(repo.root, "docs"))];

  const first = review(repo, name);
  const html = pageOf(dir);
  fs.writeFileSync(path.join(dir, "review.html"), "stale\n");
  const second = review(repo, name);
  assert.equal(pageOf(dir), html);
  assert.deepEqual([first.status, second.status], [0, 0]);
  assert.equal(first.opened.length + second.opened.length, 2);
  assert.deepEqual([snapshot(dir, skip), snapshot(path.join(repo.root, "docs"))], before);
});

test("a review.html that cannot be written exits 1 with one stderr line and starts no opener", () => {
  const { repo, name, dir } = stage({ "spec.md": SPEC });
  fs.mkdirSync(path.join(dir, "review.html"));
  const out = refused(repo, [name]);
  assert.equal(out.status, 1);
  assert.equal(stderrLines(out).length, 1);
  assert.ok(out.stderr.includes("review.html"), out.stderr);
  assert.doesNotMatch(out.stderr, RULE_LINE);
});

test(
  "a read-only review.html exits 1 with one stderr line",
  { skip: (process.platform === "win32" && "a mode bit does not stop a write on Windows") || (process.getuid && process.getuid() === 0 && "root writes through a mode bit") },
  () => {
    const { repo, name, dir } = stage({ "spec.md": SPEC });
    write(dir, "review.html", "old\n");
    fs.chmodSync(path.join(dir, "review.html"), 0o444);
    const out = refused(repo, [name]);
    assert.equal(out.status, 1);
    assert.equal(stderrLines(out).length, 1);
    assert.equal(fs.readFileSync(path.join(dir, "review.html"), "utf8"), "old\n");
  },
);

test("a tracked file under the runtime folder stops the run with exit 1, the child's line, no rule name and no review.html", () => {
  const repo = repoOf();
  write(repo.root, `${RUNTIME}/tracked/spec.md`, SPEC);
  repo.git(["add", "-f", "--", RUNTIME]);
  const out = refused(repo, ["tracked"]);
  assert.equal(out.status, 1, out.stderr);
  assert.equal(stderrLines(out).length, 1, out.stderr);
  assert.doesNotMatch(out.stderr, RULE_LINE);
  assert.equal(fs.existsSync(path.join(repo.root, ...RUNTIME.split("/"), "tracked", "review.html")), false);
});

test("a link in the runtime folder stops the run with exit 1", { skip: process.platform === "win32" && "a symlink needs a privilege on Windows" }, () => {
  const repo = repoOf();
  const { name, dir } = stage({ "spec.md": SPEC }, repo);
  const elsewhere = temp("review-link-");
  fs.symlinkSync(elsewhere, path.join(dir, "linked"));
  const out = refused(repo, [name]);
  assert.equal(out.status, 1, out.stderr);
  assert.equal(stderrLines(out).length, 1);
  assert.equal(fs.existsSync(path.join(dir, "review.html")), false);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test("review works from a folder below the repo root", () => {
  const { repo, name, dir } = stage({ "spec.md": SPEC });
  const sub = path.join(repo.root, "nested");
  fs.mkdirSync(sub, { recursive: true });
  const out = review(repo, name, sub);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(fold(out.stdout), `${fold(path.join(dir, "review.html"))}\n`);
});

test("review reads a staged set from a temp folder with no git repository around it", () => {
  const dir = temp("review-nogit-");
  const out = spawnSync(process.execPath, [SCRIPT, "review", "none"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(out.status, 0);
  assert.equal(out.stdout, "");
  assert.doesNotMatch(out.stderr, RULE_LINE);
});

// The three spawn cases below start the real script, which starts an opener detached and never waits for it, so each case puts a stub first on PATH.
const OPENER = process.platform === "darwin" ? "open" : "xdg-open";

async function waitFor(file) {
  for (let i = 0; i < 250; i += 1) {
    if (fs.existsSync(file)) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

function cli(repo, name, env) {
  return spawnSync(process.execPath, [SCRIPT, "review", name], { cwd: repo.root, env, encoding: "utf8" });
}

function openerCase(code) {
  const { repo, name, dir } = stage({ "spec.md": SPEC, ...SCREENS });
  const bin = temp("review-opener-");
  const mark = path.join(temp("review-mark-"), "args");
  fs.writeFileSync(path.join(bin, OPENER), `#!/bin/sh\nprintf '%s\\n' "$@" > "$OPENER_MARK.tmp"\nmv "$OPENER_MARK.tmp" "$OPENER_MARK"\nexit ${code}\n`, { mode: 0o755 });
  const env = { ...repo.env, PATH: `${bin}${path.delimiter}${repo.env.PATH}`, OPENER_MARK: mark };
  return { out: cli(repo, name, env), mark, target: path.join(dir, "review.html") };
}

for (const code of [0, 1]) {
  test(`an opener that starts and exits ${code} gets the path of review.html, which review prints as its last stdout line with exit 0`, POSIX, async () => {
    const { out, mark, target } = openerCase(code);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stderr, "");
    assert.equal(fold(out.stdout), `${fold(target)}\n`);
    assert.equal(await waitFor(mark), true, "the stub opener ran");
    assert.deepEqual(fs.readFileSync(mark, "utf8").split("\n").filter((l) => l !== "").map(fold), [fold(target)]);
  });
}

test("a machine with no opener on PATH still prints the path of review.html and exits 0", POSIX, () => {
  const { repo, name, dir } = stage({ "spec.md": SPEC, ...SCREENS });
  const realGit = spawnSync("/bin/sh", ["-c", "command -v git"], { env: repo.env, encoding: "utf8" }).stdout.trim();
  assert.notEqual(realGit, "");
  const bin = temp("review-nopener-");
  fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\nPATH='${repo.env.PATH}' exec '${realGit}' "$@"\n`, { mode: 0o755 });
  const out = cli(repo, name, { ...repo.env, PATH: bin });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  assert.equal(fold(out.stdout), `${fold(path.join(dir, "review.html"))}\n`);
  assert.equal(srcdocs(pageOf(dir)).length, 3);
});
